// The speed test: the built extension with large meetings, in Chrome for Testing.
// Usage: CHROME=/path/to/chrome node tests/perf/run.mjs [--json out.json] [--check]
// It measures the time to open the side panel, to import and show a long meeting,
// to change an export option, the CPU time of a live meeting in the side panel and
// on the Teams page, a Word download, and a search across saved meetings.
// With --check, it fails when a result is over its budget (tests/perf/budgets.json).
// All text is synthetic.

import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// The benchmark supplies an existing long recording on the *same* live document.
// Delay only the fixture's automatic injection, then start the unmodified production
// content script after the real worker has acknowledged the bounded, scoped save.
const dist = mkdtempSync(path.join(tmpdir(), 'recap-perf-extension-'));
cpSync(path.join(root, 'dist'), dist, { recursive: true });
const manifestPath = path.join(dist, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
for (const script of manifest.content_scripts) script.exclude_matches = [...(script.exclude_matches ?? []), 'https://teams.microsoft.com/meeting*'];
writeFileSync(manifestPath, JSON.stringify(manifest));
const fixtures = path.join(root, 'tests/fixtures');
const executablePath = process.env.CHROME ?? '/usr/bin/google-chrome';
const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const check = args.includes('--check');
// With --profile, the import and the live phase print the functions that use the most time.
const profile = args.includes('--profile');

const LONG = 3000; // lines: a meeting of about three hours
const LIBRARY = 30; // saved meetings for the search
const LIBRARY_LINES = 1000;
const LIVE_SECONDS = 12;

const WORDS = 'budget plan pilot review client scope launch risk owner timeline contract invoice design metric team vendor'.split(' ');
const SPEAKERS = ['Avery Stone', 'Blake Rivers', 'Casey Moreno', 'Devon Hart', 'Emery Lane', 'Finley Brooks'];
function sentence(index) {
  const words = [];
  for (let k = 0; k < 14; k += 1) words.push(WORDS[(index * 7 + k * 3) % WORDS.length]);
  return `Line ${index + 1}: we talked about the ${words.join(' ')} today.`;
}

const results = {};
function record(name, value, unit) {
  results[name] = { value: Math.round(value * 10) / 10, unit };
  console.log(`${name.padEnd(40)} ${String(results[name].value).padStart(9)} ${unit}`);
}

const context = await chromium.launchPersistentContext(mkdtempSync(path.join(tmpdir(), 'recap-perf-')), {
  executablePath,
  headless: false,
  viewport: { width: 1280, height: 900 },
  acceptDownloads: true,
  args: ['--headless=new', '--no-sandbox', `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
});
const problems = [];
const watch = (page) => {
  page.on('pageerror', (error) => problems.push(`${page.url()}: ${error.message}`));
  page.on('console', (message) => message.type() === 'error' && problems.push(`${page.url()}: ${message.text()}`));
};
await context.route('https://teams.microsoft.com/**', async (route) => {
  const url = new URL(route.request().url());
  if (url.pathname.startsWith('/meeting')) {
    return route.fulfill({ contentType: 'text/html', body: readFileSync(path.join(fixtures, 'mock-meeting.html')) });
  }
  return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Chat | Microsoft Teams</title><p>No transcript here.</p>' });
});

const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
const extensionId = new URL(worker.url()).host;
const panelUrl = `chrome-extension://${extensionId}/sidepanel/index.html`;
await worker.evaluate(async () => {
  const stored = (await chrome.storage.local.get('settings')).settings ?? {};
  await chrome.storage.local.set({ settings: { ...stored, noticeAccepted: true, defaultFormat: 'txt' } });
});

/** The main-thread time of a page (script, style, layout, paint), in milliseconds. */
async function cpu(session) {
  const { metrics } = await session.send('Performance.getMetrics');
  return (metrics.find((metric) => metric.name === 'TaskDuration')?.value ?? 0) * 1000;
}
async function profiled(page) {
  const session = await context.newCDPSession(page);
  await session.send('Performance.enable');
  return session;
}
async function startProfile(session) {
  if (!profile) return;
  await session.send('Profiler.enable');
  await session.send('Profiler.setSamplingInterval', { interval: 200 });
  await session.send('Profiler.start');
}
/** The functions with the most self time, with their file, while the profile ran. */
async function stopProfile(session, label) {
  if (!profile) return;
  const { profile: data } = await session.send('Profiler.stop');
  const self = new Map();
  const deltas = data.timeDeltas;
  const byId = new Map(data.nodes.map((node) => [node.id, node]));
  const time = new Map();
  data.samples.forEach((id, index) => time.set(id, (time.get(id) ?? 0) + (deltas[index] ?? 0)));
  for (const [id, micros] of time) {
    const frame = byId.get(id).callFrame;
    const name = `${frame.functionName || '(anonymous)'} ${frame.url.split('/').slice(-2).join('/')}:${frame.lineNumber + 1}`;
    self.set(name, (self.get(name) ?? 0) + micros / 1000);
  }
  console.log(`  profile: ${label}`);
  for (const [name, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 18)) console.log(`    ${ms.toFixed(1).padStart(8)} ms  ${name}`);
}

/** A timeline trace of the page: the time of each kind of browser work (style, layout, paint, messages, ...). */
async function startTrace(session) {
  if (!profile) return;
  await session.send('Tracing.start', { traceConfig: { includedCategories: ['devtools.timeline', 'v8', 'blink', 'disabled-by-default-devtools.timeline'] }, transferMode: 'ReturnAsStream' });
}
async function stopTrace(session, label) {
  if (!profile) return;
  const done = new Promise((resolve) => session.once('Tracing.tracingComplete', resolve));
  await session.send('Tracing.end');
  const { stream } = await done;
  let text = '';
  for (;;) {
    const chunk = await session.send('IO.read', { handle: stream });
    text += chunk.base64Encoded ? Buffer.from(chunk.data, 'base64').toString() : chunk.data;
    if (chunk.eof) break;
  }
  await session.send('IO.close', { handle: stream });
  const events = JSON.parse(text).traceEvents ?? JSON.parse(text);
  const main = events.find((event) => event.name === 'thread_name' && event.args?.name === 'CrRendererMain');
  const totals = new Map();
  for (const event of events) {
    if (event.ph !== 'X' || !event.dur || (main && (event.pid !== main.pid || event.tid !== main.tid))) continue;
    totals.set(event.name, (totals.get(event.name) ?? 0) + event.dur / 1000);
  }
  console.log(`  trace: ${label} (inclusive times; tasks contain the others)`);
  for (const [name, ms] of [...totals].sort((a, b) => b[1] - a[1]).slice(0, 16)) console.log(`    ${ms.toFixed(1).padStart(8)} ms  ${name}`);
}

async function poll(read, done, tries) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    if (done(await read())) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('timed out');
}

/** Waits until the page has no work for two frames. */
const settle = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 0)))));

/** The JavaScript that a page loads before it runs: its entry and the chunks it imports. */
function startupBytes(entry) {
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/^(?:import|export)\s[^;]*?from\s*"([^"]+)";/gms)) visit(path.resolve(path.dirname(file), match[1]));
    for (const match of text.matchAll(/^import\s*"([^"]+)";/gm)) visit(path.resolve(path.dirname(file), match[1]));
  };
  visit(path.join(dist, entry));
  return [...seen].reduce((sum, file) => sum + readFileSync(file).length, 0);
}

try {
  record('startup JS: side panel', startupBytes('sidepanel/panel.js') / 1024, 'KB');
  record('startup JS: options', startupBytes('options/options.js') / 1024, 'KB');
  record('startup JS: content script', startupBytes('content/main.js') / 1024, 'KB');

  // 1. Open the side panel (empty profile). The best of three, after a first load warms the disk cache.
  const opens = [];
  for (let run = 0; run < 4; run += 1) {
    const page = await context.newPage();
    watch(page);
    const started = Date.now();
    await page.goto(panelUrl);
    await page.waitForFunction(() => performance.getEntriesByName('recap:ready').length > 0);
    const ready = await page.evaluate(() => performance.getEntriesByName('recap:ready')[0].startTime);
    if (run > 0) opens.push({ ready, wall: Date.now() - started });
    await page.close();
  }
  record('open side panel (ready mark)', Math.min(...opens.map((open) => open.ready)), 'ms');

  // 2. Import a long meeting.
  const vtt = path.join(mkdtempSync(path.join(tmpdir(), 'recap-perf-file-')), 'long.vtt');
  const cues = ['WEBVTT', ''];
  for (let index = 0; index < LONG; index += 1) {
    const at = (seconds) => new Date(seconds * 1000).toISOString().slice(11, 23);
    cues.push(`${at(index * 3.5)} --> ${at(index * 3.5 + 3)}`, `<v ${SPEAKERS[index % SPEAKERS.length]}>${sentence(index)}</v>`, '');
  }
  writeFileSync(vtt, cues.join('\n'));
  const panel = await context.newPage();
  watch(panel);
  await panel.goto(panelUrl);
  await panel.waitForFunction(() => performance.getEntriesByName('recap:ready').length > 0);
  const panelCpu = await profiled(panel);
  let before = await cpu(panelCpu);
  await startProfile(panelCpu);
  let started = Date.now();
  await panel.locator('input[type=file]').setInputFiles(vtt);
  await panel.getByText(`Imported ${LONG} lines`).waitFor();
  await settle(panel);
  record(`import ${LONG} lines (wall)`, Date.now() - started, 'ms');
  await panel.waitForTimeout(500);
  record(`import ${LONG} lines (CPU)`, (await cpu(panelCpu)) - before, 'ms');
  await stopProfile(panelCpu, 'import');
  assert.equal(await panel.locator('.conversation .line').count() > 0, true);

  // 3. Change an export option: the preview and the conversation follow.
  for (const format of ['txt', 'docx']) {
    await panel.getByLabel('Export format').selectOption(format);
    await panel.waitForTimeout(600);
    before = await cpu(panelCpu);
    await panel.getByLabel('Timestamps').click();
    await panel.waitForTimeout(600);
    record(`option change, ${format} (CPU)`, (await cpu(panelCpu)) - before, 'ms');
  }
  await panel.getByLabel('Export format').selectOption('txt');

  // 4. Word download of the long meeting.
  await panel.getByLabel('Export format').selectOption('docx');
  await panel.waitForTimeout(600);
  const downloadButton = panel.getByRole('button', { name: 'Download', exact: true });
  await downloadButton.scrollIntoViewIfNeeded();
  await startProfile(panelCpu);
  started = Date.now();
  const download = panel.waitForEvent('download');
  await downloadButton.click();
  await download;
  await stopProfile(panelCpu, 'download');
  record(`download Word, ${LONG} lines (wall)`, Date.now() - started, 'ms');
  await panel.getByLabel('Export format').selectOption('txt');
  await panel.close();

  // 5. A live meeting that already has LONG lines: the recording is restored after a page load,
  //    then new caption lines arrive. The side panel follows the meeting tab.
  const meeting = await context.newPage();
  watch(meeting);
  await meeting.goto('https://teams.microsoft.com/meeting?lines=100000&step=40');
  const tabId = await worker.evaluate(async (target) => (await chrome.tabs.query({})).find((tab) => tab.url === target)?.id, meeting.url());
  await worker.evaluate(
    async ({ tabId, count, speakers }) => {
      const now = Date.now();
      const startedAt = now - count * 3500;
      const lines = [];
      for (let index = 0; index < count; index += 1) {
        const at = startedAt + index * 3500;
        lines.push({ id: index + 1, speaker: speakers[index % speakers.length], text: `Restored line ${index + 1} about the budget and the plan of the pilot.`, firstSeen: at, lastChange: at + 2000 });
      }
      const snapshot = { version: 1, startedAt, updatedAt: now, title: 'Long weekly sync', paused: false, hadPause: false, lines };
      const [result] = await chrome.scripting.executeScript({
        target: { tabId }, args: [snapshot],
        func: snapshot => chrome.runtime.sendMessage({ type: 'captions-save', snapshot }),
      });
      if (!result.result?.ok) throw new Error('The current meeting document did not accept its recording.');
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content/main.js'] });
    },
    { tabId, count: LONG, speakers: SPEAKERS },
  );
  const livePanel = await context.newPage();
  watch(livePanel);
  await livePanel.goto(panelUrl);
  await meeting.bringToFront();
  // The count of all lines (the list has only the newest ones).
  const lineCount = () => livePanel.evaluate(() => Number((document.querySelector('.line-count')?.textContent ?? '').match(/^(\d+) lines/)?.[1] ?? 0));
  await poll(lineCount, (count) => count >= LONG + 3, 600);
  const liveCpu = await profiled(livePanel);
  const pageCpu = await profiled(meeting);
  const panelBefore = await cpu(liveCpu);
  const pageBefore = await cpu(pageCpu);
  const linesBefore = await lineCount();
  await startProfile(liveCpu);
  await meeting.waitForTimeout(LIVE_SECONDS * 1000);
  await stopProfile(liveCpu, 'live side panel');
  if (profile) {
    await startProfile(pageCpu);
    await meeting.waitForTimeout(6000);
    await stopProfile(pageCpu, 'live Teams page (content script)');
    await startTrace(liveCpu);
    await meeting.waitForTimeout(6000);
    await stopTrace(liveCpu, 'live side panel, 6 s');
  }
  const linesAfter = await lineCount();
  assert.ok(linesAfter > linesBefore, `new lines arrived (${linesBefore} -> ${linesAfter})`);
  // The reads of the side panel: all of the transcript (when it opens), and one update (the lines after the ones it has).
  const transfer = await livePanel.evaluate(async (tab) => {
    const median = (values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const full = [];
    const update = [];
    let fullSize = 0;
    let updateSize = 0;
    for (let run = 0; run < 5; run += 1) {
      let started = performance.now();
      const all = await chrome.runtime.sendMessage({ type: 'get-model', tabId: tab });
      full.push(performance.now() - started);
      fullSize = JSON.stringify(all).length;
      // The next revision: a new caption, a second later.
      await new Promise((resolve) => setTimeout(resolve, 1200));
      started = performance.now();
      const next = await chrome.runtime.sendMessage({ type: 'get-model', tabId: tab, since: all.rev });
      update.push(performance.now() - started);
      updateSize = Math.max(updateSize, JSON.stringify(next).length);
      if (next.rev === all.rev || next.keep === 0) throw new Error(`no update with kept lines (rev ${next.rev}, keep ${next.keep})`);
    }
    return { full: median(full), update: median(update), fullSize, updateSize };
  }, tabId);
  record('live: read all of the transcript', transfer.full, 'ms');
  record('live: read all of the transcript, size', transfer.fullSize / 1024, 'KB');
  record('live: read one update', transfer.update, 'ms');
  record('live: read one update, size', transfer.updateSize / 1024, 'KB');
  record(`live, ${LONG}+ lines: side panel CPU`, ((await cpu(liveCpu)) - panelBefore) / LIVE_SECONDS, 'ms/s');
  record(`live, ${LONG}+ lines: Teams page CPU`, ((await cpu(pageCpu)) - pageBefore) / LIVE_SECONDS, 'ms/s');
  await meeting.close();
  await livePanel.close();

  // 6. Search across saved meetings (the first search reads them; the next one is warm).
  await worker.evaluate(
    async ({ count, lines, speakers, SCHEMA }) => {
      const index = [];
      const items = {};
      for (let meeting = 0; meeting < count; meeting += 1) {
        const id = `perf-${meeting}`;
        const segments = [];
        for (let line = 0; line < lines; line += 1) {
          segments.push({ i: line, speaker: `s${line % speakers.length}`, startMs: line * 3500, endMs: line * 3500 + 3000, text: `Meeting ${meeting} line ${line}: the budget, the plan, and the owner of item ${line % 97}.` });
        }
        const transcript = {
          schema: SCHEMA,
          meeting: { title: `Saved meeting ${meeting}`, start: new Date(Date.UTC(2026, 10, 1 + meeting, 15)).toISOString(), durationSec: lines * 3.5, host: 'teams.microsoft.com' },
          speakers: speakers.map((name, at) => ({ id: `s${at}`, name })),
          segments,
          notes: [],
          tasks: [],
          capture: { method: 'dom', adapter: 'perf', capturedAt: new Date().toISOString(), complete: true, warnings: [] },
        };
        items[`library:t:${id}`] = transcript;
        index.push({ id, title: transcript.meeting.title, start: transcript.meeting.start, savedAt: Date.now() - meeting * 1000, lines, durationSec: lines * 3.5, method: 'dom', ended: true, projectId: null });
      }
      await chrome.storage.local.set({ ...items, 'library:index': index });
    },
    { count: LIBRARY, lines: LIBRARY_LINES, speakers: SPEAKERS, SCHEMA: 1 },
  );
  const searchPanel = await context.newPage();
  watch(searchPanel);
  await searchPanel.goto(panelUrl);
  await searchPanel.getByText(/^Saved meetings \(\d+\)$/).click();
  // The live meeting's last save can still change the library, and a change repeats the search at once.
  await searchPanel.waitForTimeout(2000);
  const box = searchPanel.getByLabel('Search all saved meetings');
  started = Date.now();
  await box.fill('"item 42."');
  await searchPanel.getByText(/matches? in \d+ meetings?\./).waitFor();
  record(`search ${LIBRARY}x${LIBRARY_LINES} lines, first (wall)`, Date.now() - started - 250, 'ms');
  started = Date.now();
  await box.fill('"item 43."');
  await searchPanel.locator('.search-results .hit', { hasText: 'item 43.' }).first().waitFor();
  record(`search ${LIBRARY}x${LIBRARY_LINES} lines, warm (wall)`, Date.now() - started - 250, 'ms');
  await searchPanel.close();

  assert.deepEqual(problems, [], 'no console errors');
} finally {
  await context.close();
}

if (jsonOut) writeFileSync(jsonOut, `${JSON.stringify(results, null, 2)}\n`);
if (check) {
  const budgets = JSON.parse(readFileSync(path.join(root, 'tests/perf/budgets.json'), 'utf8'));
  const over = Object.entries(budgets)
    .filter(([name]) => !name.startsWith('//'))
    .filter(([name, limit]) => results[name] && results[name].value > limit)
    .map(([name, limit]) => `${name}: ${results[name].value} ${results[name].unit} (budget ${limit})`);
  if (over.length > 0) {
    console.error(`Over budget:\n  ${over.join('\n  ')}`);
    process.exit(1);
  }
  console.log('All results are within their budgets.');
}
