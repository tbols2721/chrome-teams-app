// End-to-end test. It loads the built extension in a real Chrome and uses a
// mock Teams page. Usage: npm run build && npm run e2e
// Set CHROME to the path of Chrome for Testing or Chromium.
import assert from 'node:assert/strict';
import { checkRequestPrivacy } from './request-privacy.mjs';
import { checkChangelog } from './changelog.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dist = path.resolve(process.env.RECAP_EXTENSION_DIR ?? path.join(root, 'dist'));
const manifest = JSON.parse(readFileSync(path.join(dist, 'manifest.json'), 'utf8'));
const optionsPage = manifest.options_ui.page;
const panelPage = manifest.side_panel.default_path;
const popupPage = manifest.action.default_popup;
console.log(`Extension entry: ${dist} (version ${manifest.version})`);
const fixtures = path.join(root, 'tests/fixtures');
const shots = process.env.SHOTS ?? mkdtempSync(path.join(tmpdir(), 'recap-shots-'));
const executablePath = process.env.CHROME ?? '/usr/bin/google-chrome';

const STREAM_PAYLOAD = JSON.stringify({
  entries: Array.from({ length: 25 }, (_, index) => ({
    id: `entry-${index}`,
    text: `Network line ${index + 1}.`,
    speakerDisplayName: index % 2 === 0 ? 'Avery Stone' : 'Blake Rivers',
    startOffset: `00:00:${String(index * 2).padStart(2, '0')}.0000000`,
    endOffset: `00:00:${String(index * 2 + 1).padStart(2, '0')}.5000000`,
  })),
});

const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'recap-profile-')), {
  executablePath,
  headless: false,
  viewport: { width: 1280, height: 720 },
  acceptDownloads: true,
  args: ['--headless=new', '--no-sandbox', `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});

const problems = [];
const watch = (page) => {
  page.on('pageerror', (error) => problems.push(`${page.url()}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`${page.url()}: ${message.text()}`);
  });
};

// The mock page answers for the Teams host, so the content script runs on it.
await context.route('https://teams.microsoft.com/**', async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname.endsWith('/mock-list.js')) {
    return route.fulfill({ contentType: 'text/javascript', body: readFileSync(path.join(fixtures, 'mock-list.js')) });
  }
  if (url.pathname.includes('/transcripts/')) {
    return route.fulfill({ contentType: 'application/json', body: STREAM_PAYLOAD });
  }
  if (url.pathname.startsWith('/meeting')) {
    return route.fulfill({ contentType: 'text/html', body: readFileSync(path.join(fixtures, 'mock-meeting.html')) });
  }
  if (url.pathname.startsWith('/chat')) {
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Chat | Microsoft Teams</title><p>No transcript here.</p>' });
  }
  let html = readFileSync(path.join(fixtures, 'mock-teams.html'), 'utf8');
  if (url.searchParams.get('net')) {
    html = html.replace('</body>', "<script>fetch('/_api/v2.1/drives/d1/items/i1/media/transcripts/t1/streamContent?format=json')</script></body>");
  }
  return route.fulfill({ contentType: 'text/html', body: html });
});

// A mock Claude API: a streamed answer with a line citation, and the model check.
const claudeRequests = [];
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};
function sse(events) {
  return events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join('');
}
function mockAnswer(model) {
  return sse([
    ['message_start', { message: { id: 'msg_e2e', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1200, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }],
    ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Partly accurate. The speaker said ' } }],
    ['content_block_stop', { index: 0 }],
    ['content_block_start', { index: 1, content_block: { type: 'text', text: '', citations: [] } }],
    ['content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'the second caption line' } }],
    ['content_block_delta', { index: 1, delta: { type: 'citations_delta', citation: { type: 'content_block_location', cited_text: 'x', document_index: 0, document_title: null, start_block_index: 1, end_block_index: 2, file_id: null } } }],
    ['content_block_stop', { index: 1 }],
    ['content_block_start', { index: 2, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { index: 2, delta: { type: 'text_delta', text: '.' } }],
    ['content_block_stop', { index: 2 }],
    ['message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 40 } }],
    ['message_stop', {}],
  ]);
}
await context.route('https://api.anthropic.com/**', async (route) => {
  const request = route.request();
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  const url = new URL(request.url());
  if (url.pathname.startsWith('/v1/models/')) {
    return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ type: 'model', id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-01-01T00:00:00Z' }) });
  }
  if (url.pathname === '/v1/messages') {
    const body = request.postDataJSON();
    claudeRequests.push({ body, headers: await request.allHeaders() });
    return route.fulfill({ status: 200, headers: CORS, contentType: 'text/event-stream', body: mockAnswer(body.model) });
  }
  return route.fulfill({ status: 404, headers: CORS, body: '{}' });
});

// A mock OpenAI API (Responses): a streamed answer with a line citation, and the model list.
const openaiRequests = [];
function openaiAnswer(model) {
  const text = 'The action item is on the second line [L2].';
  const base = { id: 'resp_e2e', object: 'response', created_at: 1765900000, model, output: [], usage: null, error: null, incomplete_details: null };
  const part = { type: 'output_text', text, annotations: [] };
  const item = { type: 'message', id: 'msg_e2e', role: 'assistant', status: 'completed', content: [part] };
  const at = { item_id: 'msg_e2e', output_index: 0, content_index: 0 };
  const events = [
    ['response.created', { response: { ...base, status: 'in_progress' } }],
    ['response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress', content: [] } }],
    ['response.content_part.added', { ...at, part: { type: 'output_text', text: '', annotations: [] } }],
    ['response.output_text.delta', { ...at, delta: text }],
    ['response.output_text.done', { ...at, text }],
    ['response.content_part.done', { ...at, part }],
    ['response.output_item.done', { output_index: 0, item }],
    ['response.completed', { response: { ...base, status: 'completed', output: [item], usage: { input_tokens: 900, input_tokens_details: { cached_tokens: 0 }, output_tokens: 30, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 930 } } }],
  ];
  return events.map(([type, data], index) => `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: index, ...data })}\n\n`).join('');
}
await context.route('https://api.openai.com/**', async (route) => {
  const request = route.request();
  if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  const url = new URL(request.url());
  if (url.pathname === '/v1/models') {
    const data = [
      { id: 'gpt-7-sol', object: 'model', created: 2000000000, owned_by: 'openai' },
      { id: 'whisper-1', object: 'model', created: 1, owned_by: 'openai' },
    ];
    return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ object: 'list', data }) });
  }
  if (url.pathname === '/v1/responses') {
    const body = request.postDataJSON();
    openaiRequests.push({ body, headers: await request.allHeaders() });
    return route.fulfill({ status: 200, headers: CORS, contentType: 'text/event-stream', body: openaiAnswer(body.model) });
  }
  return route.fulfill({ status: 404, headers: CORS, body: '{}' });
});

const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const extensionId = new URL(worker.url()).host;
const step = (name) => console.log(`ok - ${name}`);

async function tabIdOf(page) {
  const url = page.url();
  return worker.evaluate(async (target) => (await chrome.tabs.query({})).find((tab) => tab.url === target)?.id, url);
}
async function badge(tabId) {
  return worker.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId);
}
async function waitForBadge(tabId, expected) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if ((await badge(tabId)) === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`badge did not become "${expected}"`);
}
async function patchSettings(patch) {
  await worker.evaluate(async (change) => {
    const stored = (await chrome.storage.local.get('settings')).settings ?? {};
    await chrome.storage.local.set({ settings: { ...stored, ...change } });
  }, patch);
}
const local = (key) => worker.evaluate(async (name) => (await chrome.storage.local.get(name))[name], key);
async function poll(read, done, label, tries = 100) {
  let value;
  for (let attempt = 0; attempt < tries; attempt += 1) {
    value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`${label}: ${JSON.stringify(value)?.slice(0, 300)}`);
}

// The widget is in a closed shadow root. The DevTools protocol can read it.
function walk(node, visit) {
  // Skip what the widget hides.
  if (node.attributes?.includes('hidden')) return;
  visit(node);
  for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? [])]) walk(child, visit);
}
async function widgetTree(page) {
  const cdp = await context.newCDPSession(page);
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  let host = null;
  walk(root, (node) => {
    if (!host && node.attributes?.includes('data-recap-export')) host = node;
  });
  return { cdp, host };
}
async function widgetText(page) {
  const { cdp, host } = await widgetTree(page);
  const texts = [];
  if (host) walk(host, (node) => node.nodeType === 3 && texts.push(node.nodeValue));
  await cdp.detach();
  return texts.join(' ');
}
async function widgetClick(page, label) {
  const { cdp, host } = await widgetTree(page);
  let button = null;
  if (host) walk(host, (node) => {
    if (!button && node.nodeName === 'BUTTON' && node.children?.some((child) => child.nodeValue === label)) button = node;
  });
  assert.ok(button, `the widget has the button "${label}"`);
  const { model } = await cdp.send('DOM.getBoxModel', { nodeId: button.nodeId });
  await cdp.detach();
  const [x1, y1, , , x3, y3] = model.content;
  await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
}

const capture = (tabId, force = false) =>
  worker.evaluate(({ id, force }) => chrome.tabs.sendMessage(id, { type: 'rx-capture', force }).catch(() => undefined), { id: tabId, force });

try {
  if (process.env.RECAP_PRIVACY_ONLY === '1') {
    await checkRequestPrivacy({ context, worker, extensionId, panelPage, claudeRequests, openaiRequests });
    await context.close();
    process.exit(0);
  }
  // 1. Stream layout, 600 rows, rows arrive 20 ms after each scroll.
  const page = await context.newPage();
  watch(page);
  await page.goto('https://teams.microsoft.com/v2/?count=600&layout=stream&async=20');
  const tabId = await tabIdOf(page);
  await waitForBadge(tabId, 'ON');
  step('the content script finds the transcript panel and the badge shows ON');

  await page.screenshot({ path: path.join(shots, '1-widget.png') });
  const first = await capture(tabId);
  assert.equal(first.ok, true);
  assert.equal(first.model.segments.length, 600);
  assert.equal(first.model.capture.adapter, 'stream-2026');
  assert.equal(first.model.capture.complete, true, JSON.stringify(first.model.capture.warnings));
  assert.equal(first.model.meeting.title, 'Design review');
  assert.equal(first.model.segments[599].text, 'Line 600. Synthetic sentence number 600 about the project plan.');
  assert.equal(first.model.segments[599].startMs, 599 * 7000);
  assert.deepEqual(first.model.speakers.map((speaker) => speaker.name), ['Avery Stone', 'Blake Rivers', 'Casey Lin', 'Devon Marsh']);
  step('DOM capture reads 600 of 600 lines from a virtual list in a real browser');

  // A complete recap capture is saved in Saved meetings. The same capture again is the same meeting.
  const recapIndex = await poll(() => local('library:index'), (value) => value?.some((entry) => entry.method === 'dom' && entry.lines === 600), 'the recap is saved');
  assert.equal(recapIndex.length, 1);
  assert.equal(recapIndex[0].ended, true);
  assert.equal((await capture(tabId)).ok, true);
  await page.waitForTimeout(500);
  assert.equal((await local('library:index')).length, 1, 'a second capture of the same recap is not a second meeting');
  step('a complete recap capture is saved in Saved meetings once');

  // 2. The widget: Download shows the notice one time, then saves a file.
  await page.screenshot({ path: path.join(shots, '2-after-capture.png') });
  await widgetClick(page, 'Download');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(shots, '3-notice.png') });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), widgetClick(page, 'I understand')]);
  const saved = path.join(shots, download.suggestedFilename());
  await download.saveAs(saved);
  const markdown = readFileSync(saved, 'utf8');
  assert.match(download.suggestedFilename(), /^Design_review_\d{4}-\d{2}-\d{2}\.md$/);
  assert.match(markdown, /^# Design review\n/);
  assert.match(markdown, /\*\*Devon Marsh\*\* `\d+:\d{2}:\d{2}`/);
  assert.ok(markdown.includes('Synthetic sentence number 600'));
  await page.screenshot({ path: path.join(shots, '4-saved.png') });
  step(`the widget shows the notice, then saves ${download.suggestedFilename()}`);

  // 3. A page with no useful class names: the heuristic adapter.
  const generic = await context.newPage();
  watch(generic);
  await generic.goto('https://teams.microsoft.com/v2/?count=250&layout=generic');
  const genericTab = await tabIdOf(generic);
  await waitForBadge(genericTab, 'ON');
  const second = await capture(genericTab);
  assert.equal(second.ok, true);
  assert.equal(second.model.capture.adapter, 'heuristic');
  assert.equal(second.model.segments.length, 250);
  assert.equal(second.model.segments[100].text, 'Line 101. Synthetic sentence number 101 about the project plan.');
  assert.equal(second.model.speakers.length, 4);
  step('the heuristic adapter reads 250 of 250 lines with correct speakers');
  await generic.close();

  // A slow virtual list: the displayed rows update later than the usual
  // 150 ms quiet interval. Start in its middle and require the full capture.
  const slow = await context.newPage();
  watch(slow);
  await slow.goto('https://teams.microsoft.com/v2/?count=32&layout=stream&async=350');
  const slowTab = await tabIdOf(slow);
  await waitForBadge(slowTab, 'ON');
  await slow.evaluate(() => { document.querySelector('.ms-FocusZone').scrollTop = 900; });
  await slow.waitForFunction(() => Number(document.querySelector('[data-list-index]')?.getAttribute('data-list-index')) > 0);
  const slowResult = await capture(slowTab);
  assert.equal(slowResult.ok, true, slowResult.error);
  assert.equal(slowResult.model.capture.complete, true, JSON.stringify(slowResult.model.capture.warnings));
  assert.equal(slowResult.model.segments.length, 32);
  const slowTexts = await slow.evaluate(() => Array.from({ length: 32 }, (_, index) => window.mockLineData(index).text));
  assert.deepEqual(slowResult.model.segments.map((line) => line.text), slowTexts);
  assert.equal(await slow.locator('.ms-FocusZone').evaluate((scroller) => scroller.scrollTop), 900);
  await slow.close();
  step('a slow known-count virtual list captures all 32 lines in order and restores the original scroll');

  // A scroller that does not advance must never present an unknown-count
  // capture as complete. This is synthetic, not a real Teams selector claim.
  const stalled = await context.newPage();
  watch(stalled);
  await stalled.goto('https://teams.microsoft.com/v2/?count=120&layout=generic');
  const stalledTab = await tabIdOf(stalled);
  await waitForBadge(stalledTab, 'ON');
  // Use actual layout, not an expando property that would be invisible to
  // the content script in Chrome's isolated world. This panel advertises
  // scrolling but CSS prevents the scroll position from changing.
  const stalledLayout = await stalled.evaluate(() => {
    const scroller = document.querySelector('.box');
    scroller.setAttribute('data-is-scrollable', 'true');
    scroller.style.overflow = 'clip';
    scroller.scrollTop = 360;
    return { top: scroller.scrollTop, height: scroller.scrollHeight, viewport: scroller.clientHeight };
  });
  assert.equal(stalledLayout.top, 0);
  assert.ok(stalledLayout.height > stalledLayout.viewport);
  const stalledResult = await capture(stalledTab);
  assert.equal(stalledResult.ok, true, stalledResult.error);
  assert.ok(stalledResult.model.segments.length > 0 && stalledResult.model.segments.length < 120);
  assert.equal(stalledResult.model.capture.complete, false);
  assert.match(stalledResult.model.capture.warnings.join(' '), /stopped scrolling or updating/);
  await stalled.close();
  step('a stalled unknown-count virtual list reports a partial capture instead of a false complete result');

  // 4. A page with no transcript.
  const chat = await context.newPage();
  await chat.goto('https://teams.microsoft.com/chat');
  await chat.waitForTimeout(1500);
  const chatTab = await tabIdOf(chat);
  assert.equal(await badge(chatTab), '');
  assert.equal(await capture(chatTab), undefined);
  step('a page with no transcript gets no badge and no capture');
  await chat.close();

  // 5. Options page and network capture.
  const options = await context.newPage();
  watch(options);
  await options.goto(`chrome-extension://${extensionId}/${optionsPage}`);
  await options.getByLabel('Read the transcript data that the page loads').check();
  await options.waitForTimeout(500);
  await options.screenshot({ path: path.join(shots, '5-options.png'), fullPage: true });
  const registered = await worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).map((script) => `${script.id}:${script.world}`));
  assert.deepEqual(registered, ['recap-export-observer:MAIN']);
  step('the options page registers the MAIN-world observer only when the setting is on');

  const net = await context.newPage();
  watch(net);
  await net.goto('https://teams.microsoft.com/v2/?count=50&layout=stream&net=1');
  const netTab = await tabIdOf(net);
  await waitForBadge(netTab, 'ON');
  await net.waitForTimeout(500);
  const third = await capture(netTab);
  assert.equal(third.ok, true);
  assert.equal(third.model.capture.method, 'network');
  assert.equal(third.model.segments.length, 25);
  assert.equal(third.model.segments[3].endMs, 7500);
  step('network capture reads the transcript payload that the page loads');
  await net.close();

  await options.getByLabel('Read the transcript data that the page loads').uncheck();
  await options.waitForTimeout(500);
  assert.deepEqual(await worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length), 0);
  step('the observer is removed when the setting is off');
  await options.close();

  // 6. Side panel page: file import, filters, preview, DOCX download.
  const vtt = path.join(shots, 'sample.vtt');
  writeFileSync(
    vtt,
    'WEBVTT\n\n00:00:01.125 --> 00:00:03.875\n<v Avery Stone>Mail avery@example.com about the plan.</v>\n\n' +
      '00:00:04.250 --> 00:00:06.500\n<v Blake Rivers>The second line.</v>\n',
  );
  const panel = await context.newPage();
  watch(panel);
  await panel.goto(`chrome-extension://${extensionId}/${panelPage}`);
  await panel.locator('input[type=file]').setInputFiles(vtt);
  await panel.getByText('Imported 2 lines').waitFor();
  await panel.getByLabel('Remove email addresses').check();
  await panel.getByLabel('New name for Blake Rivers').fill('Reviewer');
  await panel.getByLabel('New name for Blake Rivers').blur();
  await panel.getByLabel('Export format').selectOption('txt');
  await panel.waitForTimeout(400);
  const preview = await panel.locator('pre.preview').first().textContent();
  assert.ok(preview.includes('Avery Stone: Mail [REDACTED] about the plan.'), preview);
  assert.ok(preview.includes('Reviewer: The second line.'), preview);
  await panel.screenshot({ path: path.join(shots, '6-sidepanel.png'), fullPage: true });
  step('the side panel imports a VTT file and applies redaction and a speaker alias');

  await panel.getByLabel('Export format').selectOption('docx');
  await panel.waitForTimeout(300);
  const [docx] = await Promise.all([panel.waitForEvent('download'), panel.getByRole('button', { name: 'Download' }).click()]);
  const docxPath = path.join(shots, docx.suggestedFilename());
  await docx.saveAs(docxPath);
  execFileSync('unzip', ['-tq', docxPath]);
  const documentXml = execFileSync('unzip', ['-p', docxPath, 'word/document.xml']).toString();
  assert.ok(documentXml.includes('Reviewer') && documentXml.includes('[REDACTED]') && !documentXml.includes('example.com'));
  execFileSync('python3', ['-c', 'import sys, xml.dom.minidom as m, zipfile as z; [m.parseString(z.ZipFile(sys.argv[1]).read(n)) for n in z.ZipFile(sys.argv[1]).namelist()]', docxPath]);
  step(`the side panel saves ${docx.suggestedFilename()}, a valid ZIP with well-formed XML`);

  // Export and reimport the same synthetic transcript through the actual UI.
  // Voice annotations allow entities; the label must not become markup or be truncated.
  const specialAlias = 'Alias & <Lab>';
  const aliasInput = panel.getByLabel('New name for Blake Rivers');
  // Leave an unredacted preview cached, then change all controls and export
  // without waiting for the preview render or the settings write.
  await panel.getByLabel('Remove email addresses').uncheck();
  await poll(() => local('settings'), (value) => value?.redactEmail === false, 'redaction is disabled for the synthetic input');
  await aliasInput.fill(specialAlias);
  await aliasInput.blur();
  await panel.getByLabel('Export format').selectOption('vtt');
  await panel.getByLabel('Remove email addresses').check();
  const exportVtt = async (target, filename) => {
    const [file] = await Promise.all([target.waitForEvent('download'), target.getByRole('button', { name: 'Download' }).click()]);
    assert.match(file.suggestedFilename(), /\.vtt$/);
    const destination = path.join(shots, filename);
    await file.saveAs(destination);
    return { destination, text: readFileSync(destination, 'utf8') };
  };
  const cues = (text) => text.split('\n').filter((line) => line.includes(' --> ') || line.startsWith('<v '));
  const expectedCues = [
    '00:00:01.125 --> 00:00:03.875',
    '<v Avery Stone>Mail [REDACTED] about the plan.</v>',
    '00:00:04.250 --> 00:00:06.500',
    '<v Alias &amp; &lt;Lab&gt;>The second line.</v>',
  ];
  const escaped = await exportVtt(panel, 'special-alias.vtt');
  assert.deepEqual(cues(escaped.text), expectedCues);
  assert.ok(!escaped.text.includes('avery@example.com') && !escaped.text.includes('Blake Rivers'));
  const roundtrip = await context.newPage();
  watch(roundtrip);
  await roundtrip.goto(`chrome-extension://${extensionId}/${panelPage}`);
  await roundtrip.locator('input[type=file]').setInputFiles(escaped.destination);
  await roundtrip.getByText('Imported 2 lines from special-alias.vtt.', { exact: true }).waitFor();
  await roundtrip.getByLabel(`New name for ${specialAlias}`, { exact: true }).waitFor();
  await poll(() => roundtrip.locator('.conversation .line').count(), (count) => count === 2, 'the reimported conversation is visible');
  assert.equal(await roundtrip.locator('.speakers tbody tr').last().locator('td').nth(1).textContent(), specialAlias);
  assert.equal(await roundtrip.locator('.speakers lab, .conversation lab').count(), 0, 'the alias is rendered as text, not markup');
  assert.equal(await roundtrip.locator('.conversation .line').count(), 2);
  assert.ok((await roundtrip.locator('.conversation .line').last().textContent()).includes(specialAlias));
  await roundtrip.getByLabel('Export format').selectOption('vtt');
  const reexported = await exportVtt(roundtrip, 'special-alias-roundtrip.vtt');
  assert.deepEqual(cues(reexported.text), expectedCues, 'reimport preserves both timestamps, exact label and redacted text');
  assert.ok(!reexported.text.includes('avery@example.com') && !reexported.text.includes('Blake Rivers'));
  assert.equal(claudeRequests.length, 0);
  assert.equal(openaiRequests.length, 0);
  await roundtrip.close();
  // Restore the alias that the existing live-caption checks use.
  await aliasInput.fill('Reviewer');
  await aliasInput.blur();
  await poll(() => local('settings'), (value) => value?.aliases?.['Blake Rivers'] === 'Reviewer', 'the original test alias is restored');
  // The later notes test expects the original Word format's text preview.
  await panel.getByLabel('Export format').selectOption('docx');
  await poll(() => local('settings'), (value) => value?.defaultFormat === 'docx', 'the original export format is restored');
  step('WebVTT downloads and reimports the exact escaped speaker alias and millisecond times, with redaction and no AI calls');

  // A portable JSON file has its own local identity on each import.
  // Exercise the actual picker and Save button against this test profile only.
  const portable = {
    schema: 1, meeting: { title:'Portable fixture', start:null, durationSec:1, host:'file' },
    speakers:[{id:'s1',name:'Reader'}], segments:[{i:0,speaker:'s1',text:'Offline note.',startMs:0,endMs:1000}],
    notes:[], tasks:[], capture:{method:'import',adapter:'fixture',capturedAt:'2026-01-01T00:00:00Z',complete:true,warnings:[]},
  };
  for (let n = 1; n <= 2; n++) {
    await panel.locator('input[type=file]').setInputFiles({name:'portable.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(portable))});
    await panel.getByText('Imported 1 lines from portable.json.', {exact:true}).waitFor();
    await panel.getByRole('button', {name:'Save to library'}).click();
    await poll(() => local('library:index'), items => items?.filter(x => x.title === 'Portable fixture').length === n, 'each import saves a separate meeting');
  }
  const portableEntries = (await local('library:index')).filter(x => x.title === 'Portable fixture');
  assert.notEqual(portableEntries[0].id, portableEntries[1].id);
  step('two imports of one JSON file create separate saved meetings');

  // The recap captures above are in Saved meetings. The meeting steps count from an empty library.
  await worker.evaluate(async () => {
    const keys = Object.keys(await chrome.storage.local.get(null)).filter((key) => key.startsWith('library:'));
    await chrome.storage.local.remove(keys);
  });

  // 7. Live captions in a meeting: lines grow, old lines leave the list, and the container is replaced.
  await patchSettings({ alertKeywords: ['line 7'] });
  const meeting = await context.newPage();
  watch(meeting);
  await meeting.goto('https://teams.microsoft.com/meeting?lines=30&step=30');
  const meetingTab = await tabIdOf(meeting);
  // The side panel page in a background tab follows the active tab: the meeting.
  const livePanel = await context.newPage();
  watch(livePanel);
  await livePanel.goto(`chrome-extension://${extensionId}/${panelPage}`);
  await meeting.bringToFront();
  await waitForBadge(meetingTab, 'ON');
  const liveLines = () => livePanel.locator('.conversation .line').count();
  for (let attempt = 0; attempt < 100 && (await liveLines()) < 3; attempt += 1) await meeting.waitForTimeout(100);
  const duringMeeting = await liveLines();
  assert.equal(await meeting.evaluate(() => window.mockDone), false, 'the meeting is still running');
  assert.ok(duringMeeting >= 3, `the side panel shows lines while the meeting runs (${duringMeeting})`);
  assert.equal(await livePanel.locator('.live').isVisible(), true);
  await meeting.waitForFunction(() => window.mockDone === true, null, { timeout: 60_000 });
  for (let attempt = 0; attempt < 40 && (await liveLines()) !== 30; attempt += 1) await meeting.waitForTimeout(100);
  assert.equal(await liveLines(), 30);
  // textContent, not innerText: the lines off the screen are not laid out (content-visibility), and this panel is a background tab.
  const lastLine = await livePanel.locator('.conversation .line').last().textContent();
  assert.match(lastLine, /\d{1,2}:\d{2}:\d{2}/, 'the line has a clock time');
  // Step 6 renamed Blake Rivers to Reviewer. The name applies to the live view too.
  assert.ok(lastLine.includes('Reviewer') && lastLine.includes('Caption line 30,'), lastLine);
  // The keyword "line 7" marks one line (not line 17 or 27).
  assert.equal(await livePanel.locator('.conversation .line.alert').count(), 1);
  // A bookmark, an action item, and a note.
  await livePanel.getByRole('button', { name: 'Bookmark' }).nth(1).click();
  await livePanel.getByRole('button', { name: 'Action item' }).nth(2).click();
  await livePanel.getByLabel('New note').fill('Remember the budget');
  await livePanel.getByLabel('New note').press('Enter');
  const notes = await poll(
    () => worker.evaluate(async () => Object.entries(await chrome.storage.local.get(null)).find(([key]) => key.startsWith('notes:rec-'))),
    (entry) => entry && entry[1].notes.length === 1 && Object.keys(entry[1].marks).length === 2,
    'the bookmarks and the note are saved',
  );
  assert.deepEqual(Object.values(notes[1].marks).sort(), ['action', 'important']);
  await livePanel.waitForTimeout(300);
  const livePreview = await livePanel.locator('pre.preview').first().textContent();
  assert.ok(livePreview.includes('Notes and bookmarks') && livePreview.includes('Note: Remember the budget'), livePreview.slice(0, 400));
  assert.ok(/Action items\n- \[\d+:\d{2}\] Avery Stone: Caption line 3,/.test(livePreview), livePreview.slice(0, 600));
  assert.equal(await livePanel.locator('.conversation .line.note').count(), 1);
  await livePanel.screenshot({ path: path.join(shots, '7-live-panel.png') });
  await livePanel.getByLabel('Search the conversation').fill('line 3');
  // "line 3" matches lines 3 and 30.
  assert.equal(await liveLines(), 2);
  assert.equal(await livePanel.locator('.conversation mark').first().textContent(), 'line 3');
  await livePanel.getByLabel('Show the lines of').selectOption('Avery Stone');
  assert.equal(await liveLines(), 1);
  assert.ok((await livePanel.getByText('1 of 30 lines').count()) === 1);
  await livePanel.screenshot({ path: path.join(shots, '7-live-search.png') });
  await livePanel.close();
  step(`the side panel shows the conversation live (${duringMeeting} lines during the meeting, then 30 with times and speakers), with search and a speaker filter`);
  await meeting.waitForTimeout(800);
  await meeting.screenshot({ path: path.join(shots, '7-captions.png') });
  const captions = await capture(meetingTab);
  assert.equal(captions.ok, true, captions.error);
  assert.equal(captions.model.capture.method, 'captions');
  const expectedLines = await meeting.evaluate(() => Array.from({ length: 30 }, (_, index) => window.mockLine(index)));
  assert.deepEqual(captions.model.segments.map((segment) => segment.text), expectedLines);
  assert.deepEqual(captions.model.speakers.map((speaker) => speaker.name), ['Avery Stone', 'Blake Rivers']);
  assert.equal(captions.model.segments[1].speaker, captions.model.speakers[1].id);
  const starts = captions.model.segments.map((segment) => segment.startMs);
  assert.ok(starts.every((start, index) => index === 0 || start >= starts[index - 1]), 'times go up');
  // The content script saves a copy at most every 3 seconds.
  let savedCaptions;
  for (let attempt = 0; attempt < 50 && savedCaptions?.lines.length !== 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    savedCaptions = await worker.evaluate(async (id) => (await chrome.storage.session.get(`captions:${id}:0`))[`captions:${id}:0`]?.snapshot, meetingTab);
  }
  assert.equal(savedCaptions?.lines.length, 30);
  step('live captions: 30 of 30 lines with speakers, no copies after the container is replaced, and a saved copy');

  // The meeting ends and the captions leave the page. The lines stay.
  await meeting.evaluate(() => document.querySelector('[data-tid="closed-caption-renderer-wrapper"]').remove());
  await meeting.waitForTimeout(600);
  const afterEnd = await capture(meetingTab);
  assert.equal(afterEnd.ok, true, afterEnd.error);
  assert.equal(afterEnd.model.segments.length, 30);
  step('the caption lines stay after the captions leave the page');

  // The call ends: the recording goes to the library as a finished meeting.
  await meeting.evaluate(() => window.mockEndCall());
  const index = await poll(() => local('library:index'), (value) => value?.[0]?.ended === true, 'the library has the ended meeting', 150);
  assert.equal(index.length, 1);
  assert.equal(index[0].lines, 30);
  assert.equal(index[0].title, 'Weekly sync');
  assert.match(await widgetText(meeting), /The meeting ended\. 30 caption lines are saved in Saved meetings/);
  const stored = await local(`library:t:${index[0].id}`);
  assert.equal(stored.segments.length, 30);
  step('the meeting end saves the 30 lines to the library, and the page control says so');
  // A new document in the same tab does not inherit the closed meeting's tab copy.
  await meeting.goto('https://teams.microsoft.com/chat/new-document');
  const fresh = await worker.evaluate(async tabId => {
    const [read] = await chrome.scripting.executeScript({target: {tabId},
      func: () => chrome.runtime.sendMessage({type: 'captions-load'})});
    return read.result;
  }, meetingTab);
  assert.deepEqual(fresh, {current: null, previous: null});
  assert.equal((await local('library:index'))[0].lines, 30);
  step('a new document starts empty; the saved meeting stays in the extension library');
  await meeting.close();

  // The library in a new side panel: open the saved meeting with its bookmarks.
  const libraryPanel = await context.newPage();
  watch(libraryPanel);
  await libraryPanel.goto(`chrome-extension://${extensionId}/${panelPage}`);
  await libraryPanel.getByText('Saved meetings (1)').click();
  // Closing the tab saved again. The meeting stays marked as ended.
  assert.equal((await local('library:index'))[0].ended, true);
  assert.ok(!(await libraryPanel.locator('.library .saved').innerText()).includes('recording'));
  // Search all saved meetings: a phrase finds one line; its result opens the meeting at that line.
  await libraryPanel.getByLabel('Search all saved meetings').fill('nothing like this');
  await libraryPanel.getByText('Nothing found in 1 saved meeting.').waitFor();
  await libraryPanel.getByLabel('Search all saved meetings').fill('"line 27,"');
  await libraryPanel.getByText('1 match in 1 meeting.').waitFor();
  assert.equal(await libraryPanel.locator('.search-results mark').innerText(), 'line 27,');
  assert.ok(await libraryPanel.locator('.library').isHidden(), 'the list gives way to the results');
  await libraryPanel.locator('.search-results .hit').click();
  await libraryPanel.getByText('A saved meeting.').waitFor();
  await libraryPanel.locator('.conversation .line.flash', { hasText: 'Caption line 27,' }).waitFor();
  await libraryPanel.getByLabel('Search all saved meetings').fill('');
  await libraryPanel.locator('.library .saved').waitFor();
  step('the search across saved meetings finds a phrase, marks it, and opens the meeting at its line');
  await libraryPanel.locator('.library .saved').getByRole('button', { name: 'Open' }).click();
  await libraryPanel.getByText('A saved meeting.').waitFor();
  assert.equal(await libraryPanel.locator('.conversation .line:not(.note)').count(), 30);
  // The bookmarks load after the lines.
  await libraryPanel.locator('.conversation .line.marked-important').waitFor();
  assert.equal(await libraryPanel.locator('.conversation .line.marked-important').count(), 1);
  await libraryPanel.getByLabel('Only bookmarks, action items, and notes').check();
  assert.equal(await libraryPanel.locator('.conversation .line').count(), 3);
  await libraryPanel.screenshot({ path: path.join(shots, '8-library.png'), fullPage: true });
  // Delete asks for a second click.
  const deleteButton = libraryPanel.locator('.library .saved').getByRole('button', { name: 'Delete' });
  await deleteButton.click();
  await libraryPanel.locator('.library .saved').getByRole('button', { name: 'Delete now' }).click();
  await libraryPanel.getByText('No saved meetings.').waitFor();
  assert.equal(await local(`library:t:${index[0].id}`), undefined);
  assert.equal(await local(`notes:${index[0].id}`), undefined);
  await libraryPanel.close();
  step('the side panel lists the saved meeting, opens it with its bookmarks, and deletes it with its notes');

  // 7b. A meeting with the captions off: the warning, the button, and a download at the end.
  await patchSettings({ downloadOnEnd: true, noticeAccepted: true });
  const quiet = await context.newPage();
  watch(quiet);
  await quiet.goto('https://teams.microsoft.com/meeting?lines=4&step=15&cc=off');
  await poll(() => widgetText(quiet), (text) => text.includes('Live captions are off'), 'the captions-off warning shows', 120);
  await quiet.screenshot({ path: path.join(shots, '9-captions-off.png') });
  await widgetClick(quiet, 'Turn on captions');
  await quiet.waitForFunction(() => window.mockDone === true, null, { timeout: 20_000 });
  await poll(() => widgetText(quiet), (text) => /Recording captions: 4 lines/.test(text), 'the widget counts 4 lines');
  assert.ok(!(await widgetText(quiet)).includes('Live captions are off'));
  const [ended] = await Promise.all([quiet.waitForEvent('download', { timeout: 15_000 }), quiet.evaluate(() => window.mockEndCall())]);
  assert.match(ended.suggestedFilename(), /^Weekly_sync_\d{4}-\d{2}-\d{2}\./);
  const quietIndex = await poll(() => local('library:index'), (value) => value?.[0]?.ended === true, 'the second meeting is saved');
  assert.equal(quietIndex[0].lines, 4);

  // The next meeting in the same tab two seconds later is its own recording, not lines added to the first.
  await quiet.evaluate(() => window.mockNextMeeting(2));
  await quiet.waitForFunction(() => window.mockDone === true, null, { timeout: 20_000 });
  await poll(() => widgetText(quiet), (text) => /Recording captions: 2 lines/.test(text) && /Earlier meeting: 4 lines/.test(text), 'the widget shows the new recording and the earlier meeting');
  const nextDownloadEvent = quiet.waitForEvent('download', { timeout: 15_000 }).catch((error) => error);
  await quiet.evaluate(() => window.mockEndCall());
  const twoMeetings = await poll(() => local('library:index'), (value) => value?.length === 2 && value.every((entry) => entry.ended), 'two separate meetings');
  assert.deepEqual(twoMeetings.map((entry) => entry.lines).sort(), [2, 4]);
  const secondModel = await local(`library:t:${twoMeetings.find((entry) => entry.lines === 2).id}`);
  assert.deepEqual(secondModel.speakers.map((speaker) => speaker.name), ['Casey Moss']);
  const nextDownload = await nextDownloadEvent;
  assert.ok(!(nextDownload instanceof Error), 'the second meeting downloads at its end');
  await quiet.screenshot({ path: path.join(shots, '10-second-end.png') });
  step(`a meeting right after another one in the same tab is saved and downloaded (${nextDownload.suggestedFilename()}) on its own`);
  await quiet.close();
  step(`captions off: the page warns, "Turn on captions" starts them, and the end saves and downloads ${ended.suggestedFilename()}`);

  // 7c. Projects and Ask AI with a mock Claude API.
  const projectOptions = await context.newPage();
  watch(projectOptions);
  await projectOptions.goto(`chrome-extension://${extensionId}/${optionsPage}`);
  await projectOptions.getByLabel('New project name').fill('Northwind');
  await projectOptions.getByRole('button', { name: 'Add project' }).click();
  await projectOptions.getByLabel('Background for Northwind').waitFor();
  await projectOptions.getByLabel('Background for Northwind').fill('Northwind is a retail client. Casey Moss is their buyer.');
  await projectOptions.getByLabel('Background for Northwind').blur();
  const projects = await poll(() => local('library:projects'), (value) => value?.[0]?.context?.includes('retail client'), 'the project is saved');
  const projectId = projects[0].id;
  // The first project becomes the project of new meetings.
  assert.equal((await local('settings')).activeProjectId, projectId);
  await projectOptions.screenshot({ path: path.join(shots, '11-options-projects.png'), fullPage: true });
  await projectOptions.close();
  step('the options page adds a project with a background, and new meetings go to it');

  // The user turned on Ask AI and saved a key (the key is a test value, set in storage).
  await patchSettings({ aiEnabled: true, redactEmail: true });
  await worker.evaluate(() => chrome.storage.local.set({ 'ai:key': 'sk-ant-test-e2e' }));
  const aiPanel = await context.newPage();
  watch(aiPanel);
  await aiPanel.goto(`chrome-extension://${extensionId}/${panelPage}`);
  await aiPanel.getByText(/^Saved meetings \(2\)$/).click();
  const fourLines = aiPanel.locator('.library .saved').filter({ hasText: '4 lines' });
  await fourLines.getByLabel(/^Project of /).selectOption(projectId);
  const moved = await poll(() => local('library:index'), (value) => value?.find((entry) => entry.lines === 4)?.projectId === projectId, 'the meeting moves to the project');
  const askedId = moved.find((entry) => entry.lines === 4).id;
  await aiPanel.getByLabel('Show the meetings of').selectOption(projectId);
  await poll(() => aiPanel.locator('.library .saved').count(), (count) => count === 1, 'the project filter shows one meeting');
  await aiPanel.locator('.library .saved').getByRole('button', { name: 'Open' }).click();
  await aiPanel.getByText('A saved meeting.').waitFor();
  step('the side panel moves a saved meeting to a project and filters the meetings by project');

  // A click on the time of a line opens the questions; the first question shows the notice.
  await aiPanel.locator('.conversation .line .time').nth(1).click();
  await aiPanel.locator('.ask-menu').waitFor();
  await aiPanel.screenshot({ path: path.join(shots, '12-line-menu.png'), fullPage: true });
  await aiPanel.getByRole('button', { name: 'Verify this' }).click();
  await aiPanel.getByText(/Ask Claude sends the text of this meeting/).waitFor();
  assert.equal(claudeRequests.length, 0, 'nothing goes before the notice');
  await aiPanel.getByRole('button', { name: 'Send', exact: true }).click();
  await aiPanel.locator('.chat .answer .cite').waitFor();
  const answer = await aiPanel.locator('.chat .answer').first().innerText();
  assert.match(answer, /Partly accurate\. The speaker said the second caption line/);
  assert.match(await aiPanel.locator('.chat .question').first().innerText(), /^Verify this /);
  const sent = claudeRequests[0];
  // SDK 1.x sends the API key as a bearer token.
  assert.equal(sent.headers.authorization, 'Bearer sk-ant-test-e2e');
  assert.equal(sent.headers['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(sent.body.model, 'claude-opus-5-5');
  assert.deepEqual(sent.body.output_config, { effort: 'low' });
  assert.equal(sent.body.fallbacks, 'default');
  assert.deepEqual(sent.body.tools.map((tool) => tool.type), ['web_search_20260318']);
  assert.ok(JSON.stringify(sent.body.system).includes('Casey Moss is their buyer'), 'the project background goes with the question');
  const documentBlock = sent.body.messages[0].content[0];
  assert.equal(documentBlock.type, 'document');
  assert.equal(documentBlock.source.content.length, 4);
  assert.match(sent.body.messages[0].content[1].text, /^About this meeting:/);
  assert.match(sent.body.messages[0].content[2].text, /^Fact-check this statement/);
  assert.ok(!JSON.stringify(sent.body).includes('@example.com'), 'the redaction applies before the text goes');
  // The citation goes to the line.
  await aiPanel.locator('.chat .answer .cite').first().click();
  await aiPanel.locator('.conversation .line.flash').waitFor();
  assert.equal(await aiPanel.locator('.conversation .line').nth(1).evaluate((node) => node.classList.contains('flash')), true);
  step('a click on a line asks Claude after the notice; the answer streams with a source that goes to the line');

  // A quick question sends the chat so far; the chat stays with the meeting.
  await aiPanel.getByRole('button', { name: 'Summarize' }).click();
  await poll(() => aiPanel.locator('.chat .answer:not(.streaming)').count(), (count) => count === 2, 'the second answer shows');
  assert.deepEqual(claudeRequests[1].body.messages.map((message) => message.role), ['user', 'assistant', 'user']);
  const storedChat = await poll(() => local(`chat:${askedId}`), (value) => value?.turns?.length === 4, 'the chat is saved');
  assert.equal(storedChat.turns[1].answer.citedKeys.length, 1);
  await aiPanel.screenshot({ path: path.join(shots, '13-ask-claude.png'), fullPage: true });
  // 7d. ChatGPT: the options select the provider and refresh the model list; the panel asks OpenAI.
  const aiOptions = await context.newPage();
  watch(aiOptions);
  await aiOptions.goto(`chrome-extension://${extensionId}/${optionsPage}`);
  await worker.evaluate(() => chrome.storage.local.set({ 'ai:key:openai': 'sk-test-e2e-openai' }));
  await aiOptions.getByLabel('Provider').selectOption('openai');
  await poll(() => local('settings'), (value) => value?.aiProvider === 'openai' && value.aiNoticeAccepted === false, 'the provider is saved and the notice shows again');
  await aiOptions.getByText(/Get a key in the OpenAI Platform/).waitFor();
  await aiOptions.getByRole('button', { name: 'Refresh the model list' }).click();
  await aiOptions.getByText('1 model is available to your key.').waitFor();
  const modelOptions = await aiOptions.getByLabel('Model', { exact: true }).locator('option').allInnerTexts();
  assert.ok(modelOptions[0].startsWith('GPT-6.2 Sol'), 'the recommended model comes first');
  assert.ok(modelOptions.includes('GPT-7 Sol'), 'a new model of the account shows');
  assert.ok(!modelOptions.some((text) => /whisper/i.test(text)), 'models that do not answer questions are left out');
  // Quick questions: one for all meetings, and one for the Northwind project.
  await aiOptions.getByLabel('New button text (all meetings)').fill('Risks');
  await aiOptions.getByLabel('New question (all meetings)').fill('What risks were raised, and who owns each one?');
  await aiOptions.getByRole('button', { name: 'Add question' }).click();
  await poll(() => local('settings'), (value) => value?.quickQuestions?.[0]?.label === 'Risks', 'the quick question is saved');
  await aiOptions.locator('summary', { hasText: 'Quick questions for Northwind' }).click();
  await aiOptions.getByLabel('New button text (Northwind)').fill('KPIs');
  await aiOptions.getByLabel('New question (Northwind)').fill('Which KPIs did Northwind mention?');
  await aiOptions.locator('details[open]').getByRole('button', { name: 'Add question' }).click();
  await poll(() => local('library:projects'), (value) => value?.[0]?.questions?.[0]?.label === 'KPIs', 'the project question is saved');
  await aiOptions.locator('summary', { hasText: 'Quick questions for Northwind (1)' }).waitFor();
  assert.equal(await aiOptions.locator('details[open]').count() >= 1, true, 'the list stays open after the save');
  await aiOptions.screenshot({ path: path.join(shots, '14-options-ask-ai.png'), fullPage: true });
  await aiOptions.close();
  step('the options select ChatGPT, refresh the model list from the account, and add quick questions for all meetings and for a project');

  await aiPanel.reload();
  await aiPanel.getByText(/^Saved meetings \(2\)$/).click();
  await aiPanel.getByLabel('Show the meetings of').selectOption(projectId);
  await aiPanel.locator('.library .saved').getByRole('button', { name: 'Open' }).click();
  await aiPanel.getByText('A saved meeting.').waitFor();
  await aiPanel.getByText('Ask ChatGPT', { exact: true }).waitFor();
  await aiPanel.getByRole('button', { name: 'Action items' }).click();
  await aiPanel.getByText(/Ask ChatGPT sends the text of this meeting/).waitFor();
  assert.equal(openaiRequests.length, 0, 'nothing goes to OpenAI before the notice');
  await aiPanel.getByRole('button', { name: 'Send', exact: true }).click();
  // The answer streams as text; when it ends, its line number becomes a source button.
  await aiPanel.locator('.chat .answer').nth(2).locator('.cite').waitFor();
  const openaiAnswerText = await aiPanel.locator('.chat .answer').nth(2).innerText();
  assert.match(openaiAnswerText, /The action item is on the second line/);
  assert.ok(!openaiAnswerText.includes('[L2]'), 'the line number becomes a source button');
  assert.equal(await aiPanel.locator('.chat .answer').nth(2).locator('.cite').count(), 1);
  const openaiSent = openaiRequests[0];
  assert.equal(openaiSent.headers.authorization, 'Bearer sk-test-e2e-openai');
  assert.equal(openaiSent.body.model, 'gpt-6.2-sol');
  assert.equal(openaiSent.body.store, false);
  assert.equal(openaiSent.body.stream, true);
  assert.deepEqual(openaiSent.body.reasoning, { effort: 'low' });
  assert.deepEqual(openaiSent.body.tools, [{ type: 'web_search' }]);
  assert.ok(openaiSent.body.instructions.includes('Casey Moss is their buyer'), 'the project background goes with the question');
  assert.match(openaiSent.body.input[0].content[0].text, /\[L4\]/);
  assert.ok(!JSON.stringify(openaiSent.body).includes('@example.com'), 'the redaction applies before the text goes');
  assert.equal(claudeRequests.length, 2, 'nothing goes to Claude when ChatGPT is selected');
  await aiPanel.locator('.chat .answer').nth(2).locator('.cite').click();
  await aiPanel.locator('.conversation .line.flash').waitFor();
  await aiPanel.screenshot({ path: path.join(shots, '15-ask-chatgpt.png'), fullPage: true });
  // The quick questions: the panel shows them for a meeting of the project, and one sends its question.
  await aiPanel.getByRole('button', { name: 'Risks', exact: true }).waitFor();
  await aiPanel.getByRole('button', { name: 'KPIs', exact: true }).click();
  await poll(() => openaiRequests.length, (count) => count === 2, 'the project question goes to OpenAI');
  const kpiInput = openaiRequests[1].body.input;
  assert.equal(kpiInput[kpiInput.length - 1].content, 'Which KPIs did Northwind mention?');
  await aiPanel.locator('.chat .question', { hasText: 'KPIs' }).waitFor();
  await aiPanel.locator('.chat .answer').nth(3).locator('.cite').waitFor();
  // Meeting notes: Ask AI writes them from a template; they are saved with the meeting and go at the top of the export.
  await aiPanel.locator('summary', { hasText: 'Meeting notes' }).click();
  await aiPanel.getByLabel('Template of the meeting notes').selectOption('client');
  await aiPanel.getByRole('button', { name: 'Write notes' }).click();
  await aiPanel.getByText('The meeting notes are saved with the meeting.').waitFor();
  const notesPrompt = openaiRequests[2].body.input.at(-1).content;
  assert.match(notesPrompt, /"Action items: our side"/, 'the template goes with the question');
  const notesId = (await local('library:index')).find((entry) => entry.projectId === projectId).id;
  const savedNotes = (await local(`notes:${notesId}`)).summary;
  assert.equal(savedNotes.template, 'client');
  assert.match(savedNotes.text, /The action item is on the second line/);
  await aiPanel.locator('summary', { hasText: 'Meeting notes (Client status)' }).waitFor();
  await poll(() => aiPanel.locator('pre[aria-label="Preview"]').innerText(), (text) => /Meeting notes/.test(text), 'the export has the meeting notes');
  // Edit: the user's text replaces the notes.
  await aiPanel.getByRole('button', { name: 'Edit', exact: true }).click();
  await aiPanel.locator('textarea[aria-label="Meeting notes"]').fill('## Summary\nInvented edited summary.');
  await aiPanel.getByRole('button', { name: 'Save', exact: true }).click();
  await aiPanel.getByText(/^Edited by you on /).waitFor();
  assert.equal((await local(`notes:${notesId}`)).summary.text, '## Summary\nInvented edited summary.');
  await poll(() => aiPanel.locator('pre[aria-label="Preview"]').innerText(), (text) => text.includes('Invented edited summary.'), 'the export has the edited notes');
  // The panel notices when the ChatGPT key is removed or added in Options, without a reload.
  await worker.evaluate(() => chrome.storage.local.remove('ai:key:openai'));
  await aiPanel.getByText('Add your OpenAI API key in Options > Ask AI.').first().waitFor();
  await worker.evaluate(() => chrome.storage.local.set({ 'ai:key:openai': 'sk-test-e2e-openai' }));
  await poll(() => aiPanel.getByText('Add your OpenAI API key in Options > Ask AI.').count(), (count) => count === 0, 'the panel sees the key again');
  step('with ChatGPT selected, the panel asks OpenAI after its notice; a line number becomes a source that goes to the line; quick questions of the user and the project send their question; meeting notes from a template are saved, exported, and edited; the panel follows the key in Options');

  // Delete the meeting: its chat goes with it.
  await aiPanel.locator('.library .saved').getByRole('button', { name: 'Delete' }).click();
  await aiPanel.locator('.library .saved').getByRole('button', { name: 'Delete now' }).click();
  await poll(() => local(`chat:${askedId}`), (value) => value === undefined, 'the chat is deleted with the meeting');
  await aiPanel.close();
  step('a quick question sends the chat history; the chat is saved with the meeting and deleted with it');

  // 7e. New meeting: the side panel ends the recording of the tab, saves it, and starts empty.
  const nextMeeting = await context.newPage();
  watch(nextMeeting);
  // The People panel is open: it lists one person who never speaks.
  await nextMeeting.goto('https://teams.microsoft.com/meeting?lines=3&step=15&people=1');
  const newPanel = await context.newPage();
  watch(newPanel);
  await newPanel.goto(`chrome-extension://${extensionId}/${panelPage}`);
  await nextMeeting.bringToFront();
  await nextMeeting.waitForFunction(() => window.mockDone === true, null, { timeout: 20_000 });
  await poll(() => newPanel.locator('.conversation .line').count(), (count) => count === 3, 'the side panel shows the 3 lines');
  await poll(() => widgetText(nextMeeting), (text) => /Recording captions: 3 lines, 3 people/.test(text), 'the page control counts the people');
  await newPanel.locator('summary', { hasText: 'Participants (3)' }).click();
  await newPanel.getByText('Quinn Silent <quinn@example.org> - External - did not speak').waitFor();
  // The export lists them at the top; step 7c turned on "Remove email addresses", so the preview has no addresses.
  await poll(() => newPanel.locator('pre[aria-label="Preview"]').innerText(), (text) => text.includes('Participants (3)'), 'the preview lists the participants');
  const previewText = await newPanel.locator('pre[aria-label="Preview"]').innerText();
  assert.ok(previewText.includes('- Quinn Silent - External - did not speak'), previewText);
  assert.ok(previewText.indexOf('Participants (3)') < previewText.indexOf('Caption line 1'), 'the list is at the top');
  const before = (await local('library:index'))?.length ?? 0;
  // Step 7b turned on the download at the end of a meeting: New meeting is a meeting end.
  const newMeetingDownload = nextMeeting.waitForEvent('download', { timeout: 15_000 });
  await newPanel.getByRole('button', { name: 'New meeting' }).click();
  await newPanel.getByText(/^New meeting\. The last meeting \(3 lines\) is in Saved meetings\./).waitFor();
  assert.equal(await newPanel.locator('.conversation .line').count(), 0, 'the side panel starts empty');
  assert.match((await newMeetingDownload).suggestedFilename(), /\.docx$/);
  const savedThree = await poll(
    () => local('library:index'),
    (value) => value?.length === before + 1 && value.some((entry) => entry.lines === 3 && entry.ended),
    'the 3 lines are saved as an ended meeting',
  );
  const threeId = savedThree.find((entry) => entry.lines === 3).id;
  const savedPeople = (await local(`library:t:${threeId}`)).participants;
  assert.deepEqual(savedPeople.map((person) => person.name), ['Avery Stone', 'Blake Rivers', 'Quinn Silent']);
  assert.equal(savedPeople[0].email, 'avery.stone@example.com');
  assert.equal(savedPeople[0].role, 'Organizer');
  // The page control counts from 0 again (its message is the one of the download).
  await poll(() => widgetText(nextMeeting), (text) => /Recording captions: 0 lines/.test(text), 'the page control starts a new recording');
  // The captions still on the screen are not recorded again; new captions start a new recording.
  await nextMeeting.evaluate(() => window.mockNextMeeting(2));
  await nextMeeting.waitForFunction(() => window.mockDone === true, null, { timeout: 20_000 });
  await poll(() => newPanel.locator('.conversation .line').count(), (count) => count === 2, 'the new recording has only the new lines');
  assert.match(await newPanel.locator('.conversation .line').first().textContent(), /Second meeting line 1/);
  assert.equal((await local(`library:t:${threeId}`)).segments.length, 3, 'the saved meeting keeps its 3 lines');
  await newPanel.screenshot({ path: path.join(shots, '16-new-meeting.png'), fullPage: true });
  await newPanel.close();
  await nextMeeting.close();
  step('the People panel lists a person who never speaks; New meeting saves the recording with its participants, downloads it, empties the side panel, and the next captions start a new recording');

  // 7f. Screenshots of shared content: by hand, then automatic, in the gallery and in the Word and Web page exports.
  const shareMeeting = await context.newPage();
  watch(shareMeeting);
  await shareMeeting.goto('https://teams.microsoft.com/meeting?lines=3&step=15&share=1');
  const sharePanel = await context.newPage();
  watch(sharePanel);
  await sharePanel.goto(`chrome-extension://${extensionId}/${panelPage}`);
  await shareMeeting.bringToFront();
  await shareMeeting.waitForFunction(() => window.mockDone === true, null, { timeout: 20_000 });
  await shareMeeting.waitForFunction(() => document.querySelector('video')?.readyState >= 2, null, { timeout: 10_000 });
  await poll(() => sharePanel.locator('.conversation .line').count(), (count) => count === 3, 'the side panel shows the 3 lines');
  await sharePanel.getByRole('button', { name: 'Screenshot', exact: true }).click();
  await sharePanel.getByText(/^Screenshot 1 is saved\./).waitFor();
  await sharePanel.locator('summary', { hasText: 'Screenshots (1)' }).waitFor();
  assert.match(await sharePanel.locator('.shot-meta').first().innerText(), /Shared by Avery Stone/);
  await poll(() => widgetText(shareMeeting), (text) => /1 screenshot/.test(text), 'the page control counts the screenshot');
  // Automatic: a new slide, still for one check, gives a second screenshot. The same slide gives none.
  await sharePanel.getByLabel(/Take screenshots automatically/).check();
  await poll(() => worker.evaluate(async () => (await chrome.storage.local.get('settings')).settings.autoScreenshots), (on) => on === true, 'automatic screenshots are on');
  await shareMeeting.evaluate(() => window.mockSlide(2));
  await poll(() => sharePanel.locator('.shot').count(), (count) => count === 2, 'a new slide gives an automatic screenshot', 150);
  await shareMeeting.waitForTimeout(5_000);
  assert.equal(await sharePanel.locator('.shot').count(), 2, 'a slide that does not change gives no other screenshot');
  assert.match(await sharePanel.locator('.shot').nth(1).innerText(), /automatic/);
  const shotIndex = await local('shots:index');
  // The saved meeting lists its screenshots in the library index, so the clean-up does not read the transcripts.
  await poll(() => local('library:index'), (value) => value?.some((entry) => entry.shots?.length === 2), 'the saved meeting lists its 2 screenshots', 250);
  assert.equal(Object.keys(shotIndex).length >= 2, true, 'the images are stored');
  // The larger view.
  await sharePanel.locator('.shot-thumb').first().click();
  await sharePanel.locator('dialog.shot-dialog[open] img').waitFor();
  await sharePanel.screenshot({ path: path.join(shots, '17-screenshot-view.png') });
  await sharePanel.getByRole('button', { name: 'Close' }).click();
  await sharePanel.screenshot({ path: path.join(shots, '18-screenshots.png'), fullPage: true });
  // The panel can hold an older, shorter copy (an earlier capture). Download takes the whole transcript again.
  const shareTab = await tabIdOf(shareMeeting);
  const fullCopy = await worker.evaluate(async (key) => (await chrome.storage.session.get(key))[key], `model:${shareTab}`);
  // Upgrade path: an old file could have saved the same model ID and screenshot IDs.
  // The gallery must clear even when switching between otherwise identical references.
  const legacy = { ...fullCopy, screenshots: fullCopy.screenshots.map(({ receipt, ...ref }) => ref) };
  await sharePanel.evaluate(([tabId, model]) => chrome.runtime.sendMessage({type:'set-model',tabId,model}), [shareTab,legacy]);
  await sharePanel.getByText(/Older images without proof of capture/).waitFor();
  assert.equal(await sharePanel.locator('.shot-thumb img').count(), 0);
  assert.equal(await sharePanel.locator('dialog.shot-dialog img').getAttribute('src'), null);
  assert.equal(typeof (await local(`shot:${legacy.screenshots[0].id}`)), 'string', 'legacy inspection did not erase the image');
  await sharePanel.evaluate(
    ([tabId, model]) => chrome.runtime.sendMessage({ type: 'set-model', tabId, model }),
    [shareTab, { ...fullCopy, segments: fullCopy.segments.slice(0, 1), capture: { ...fullCopy.capture, capturedAt: '2026-01-01T00:00:00.000Z' } }],
  );
  await poll(() => sharePanel.locator('.conversation .line').count(), (count) => count === 1, 'the panel shows the older copy of 1 line');
  // Web page: all the lines, both images after the line before them, with escaped text.
  await sharePanel.getByLabel('Export format').selectOption('html');
  await sharePanel.waitForTimeout(300);
  const [htmlFile] = await Promise.all([sharePanel.waitForEvent('download'), sharePanel.getByRole('button', { name: 'Download' }).click()]);
  const htmlPath = path.join(shots, htmlFile.suggestedFilename());
  await htmlFile.saveAs(htmlPath);
  const html = readFileSync(htmlPath, 'utf8');
  assert.equal(html.match(/<img src="data:image\/jpeg;base64,/g)?.length, 2, 'the web page has the two images');
  assert.ok(html.includes('shared by Avery Stone</figcaption>'));
  assert.ok(html.includes('Caption line 3'), 'Download exports all the lines of the page, not the older copy');
  assert.ok(html.indexOf('Caption line 3') < html.indexOf('<figure>'), 'the screenshots come after the lines before them');
  await poll(() => sharePanel.locator('.conversation .line').count(), (count) => count === 3, 'the panel shows the lines that it exported');
  // Word: the images are parts of the file.
  await sharePanel.getByLabel('Export format').selectOption('docx');
  await sharePanel.waitForTimeout(300);
  const [shotDocx] = await Promise.all([sharePanel.waitForEvent('download'), sharePanel.getByRole('button', { name: 'Download' }).click()]);
  const shotDocxPath = path.join(shots, `shots-${shotDocx.suggestedFilename()}`);
  await shotDocx.saveAs(shotDocxPath);
  execFileSync('unzip', ['-tq', shotDocxPath]);
  const parts = execFileSync('unzip', ['-Z1', shotDocxPath]).toString().split('\n').filter(Boolean);
  assert.ok(parts.includes('word/media/shot1.jpeg') && parts.includes('word/media/shot2.jpeg'), parts.join(', '));
  execFileSync('python3', ['-c', 'import sys, xml.dom.minidom as m, zipfile as z; f = z.ZipFile(sys.argv[1]); [m.parseString(f.read(n)) for n in f.namelist() if not n.endswith(".jpeg")]', shotDocxPath]);
  const jpeg = execFileSync('unzip', ['-p', shotDocxPath, 'word/media/shot1.jpeg']);
  assert.equal(jpeg.subarray(0, 3).toString('hex'), 'ffd8ff', 'the image is a JPEG');
  // Delete one (two steps): it leaves the gallery and the storage.
  const firstId = Object.keys(shotIndex).sort()[0];
  await sharePanel.locator('.shot').first().getByRole('button', { name: 'Delete' }).click();
  await sharePanel.locator('.shot').first().getByRole('button', { name: 'Delete now' }).click();
  await poll(() => sharePanel.locator('.shot').count(), (count) => count === 1, 'the deleted screenshot leaves the gallery');
  assert.equal(await local(`shot:${firstId}`), undefined, 'the image is deleted');
  await sharePanel.getByLabel(/Take screenshots automatically/).uncheck();
  await sharePanel.close();
  await shareMeeting.close();
  step('Screenshot takes only the shared video with the name of the person who shares; automatic screenshots follow a new slide; Download takes the whole transcript again; Word and Web page show the images at their time; Delete removes the image');

  // 8. Popup page loads.
  const popup = await context.newPage();
  watch(popup);
  await popup.goto(`chrome-extension://${extensionId}/${popupPage}`);
  await popup.getByRole('button', { name: 'Open the side panel' }).waitFor();
  await popup.screenshot({ path: path.join(shots, '7-popup.png') });
  step('the popup loads');
  await checkChangelog(context, extensionId, popupPage, optionsPage, JSON.parse(readFileSync(path.join(root, 'changelog.json'), 'utf8')));

  assert.deepEqual(problems, [], 'console errors or page errors');
  step('no console errors and no content security policy violations');
  await checkRequestPrivacy({ context, worker, extensionId, panelPage, claudeRequests, openaiRequests });
  console.log(`\nAll end-to-end checks passed. Screenshots: ${shots}`);
} catch (error) {
  console.error('\nFAILED:', error);
  console.error('Problems:', problems);
  console.error(`Screenshots: ${shots}`);
  process.exitCode = 1;
} finally {
  await context.close();
}
