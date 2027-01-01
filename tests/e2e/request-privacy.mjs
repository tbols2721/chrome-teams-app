import assert from 'node:assert/strict';

// Runs with the synthetic page and both local provider intercepts in run.mjs.
// It never needs an API account or a user's data.
export async function checkRequestPrivacy({ context, worker, extensionId, panelPage, claudeRequests, openaiRequests }) {
  const initialClaude = claudeRequests.length;
  const initialOpenAI = openaiRequests.length;
  await worker.evaluate(async () => {
    const id = 'captions-fixture';
    const now = new Date().toISOString();
    const title = 'Privacy fixture';
    const entry = { id, title, start: now, savedAt: Date.now(), lines: 1, speakers: 1,
      durationSec: 2, method: 'captions', ended: true, projectId: null, shots: [] };
    await chrome.storage.local.set({
      settings: { aiEnabled: true, aiProvider: 'anthropic', aiNoticeAccepted: true,
        redactPhone: false, redactEmail: false, anonymize: false, saveToLibrary: true },
      'ai:key': 'sk-ant-test-e2e', 'ai:key:openai': 'sk-test-e2e-openai',
      ['notes:' + id]: { marks: {}, notes: [], summary: { text: 'Ordinary fixture notes.', template: 'standard', model: 'edited', createdAt: Date.now() } },
      'library:index': [entry], ['library:t:' + id]: {
        schema: 1, meeting: { title, host: 'test', start: now, durationSec: 2 },
        speakers: [{ id: 's1', name: 'Room Reader' }],
        segments: [{ i: 0, key: 'row1', speaker: 's1', text: 'Ordinary fixture; call 555 555 2468 or mail row@example.invalid.', startMs: 0, endMs: 2000 }],
        capture: { method: 'captions', adapter: 'fixture', capturedAt: now, complete: true, recordingId: id, warnings: [] },
        notes: [], tasks: [],
      },
    });
  });
  const panel = await context.newPage();
  panel.setDefaultTimeout(12_000);
  try {
    await panel.goto('chrome-extension://' + extensionId + '/' + panelPage);
    await panel.getByText(/^Saved meetings \(1\)$/).click();
    await panel.locator('.library .saved').getByRole('button', { name: 'Open' }).click();
    await panel.getByText('A saved meeting.').waitFor();
    const input = panel.getByLabel('Question for the AI');
    const send = panel.getByRole('button', { name: 'Ask', exact: true });
    await input.fill('Remember the ordinary fixture, history-only@example.invalid.');
    await send.click();
    await panel.locator('.chat .answer:not(.streaming)').nth(0).waitFor();
    assert.equal(claudeRequests.length, initialClaude + 1);
    assert.match(JSON.stringify(claudeRequests.at(-1).body), /history-only@example\.invalid/);

    // Hold the settings write and use the form in the same browser turn.
    await panel.evaluate(() => {
      const storage = chrome.storage.local;
      const set = storage.set.bind(storage);
      let release;
      const wait = new Promise((resolve) => { release = resolve; });
      Object.defineProperty(storage, 'set', { configurable: true, value: async (items) => {
        if (items.settings) { globalThis.__waitingForWrite = true; await wait; }
        return set(items);
      } });
      globalThis.__releasePrivacy = release;
      for (const label of document.querySelectorAll('label')) {
        if (['Remove email addresses', 'Remove phone numbers', 'Hide speaker names'].includes(label.textContent.trim())) {
          const checkbox = label.querySelector('input'); if (!checkbox.checked) checkbox.click();
        }
      }
      const input = document.querySelector('textarea[aria-label="Question for the AI"]');
      input.value = 'Summarize this for next@example.invalid.';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await panel.waitForFunction(() => globalThis.__waitingForWrite);
    assert.equal(claudeRequests.length, initialClaude + 1);
    await panel.evaluate(() => globalThis.__releasePrivacy());
    await panel.locator('.chat .answer:not(.streaming)').nth(1).waitFor();
    const body = claudeRequests.at(-1).body;
    const serialized = JSON.stringify(body);
    for (const value of ['Room Reader', '555 555 2468', 'row@example.invalid', 'next@example.invalid', 'history-only@example.invalid', 'Partly accurate.']) {
      assert.ok(!serialized.includes(value), 'private field or previous chat was sent');
    }
    assert.ok(serialized.includes('Ordinary fixture') && serialized.includes('Speaker 1'));
    assert.equal(body.messages.length, 1);
    await worker.evaluate(async () => {
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...settings, aiProvider: 'openai', aiNoticeAccepted: false } });
    });
    await panel.getByText('Ask ChatGPT', { exact: true }).waitFor();
    await input.fill('Summarize again.');
    await send.click();
    await panel.getByText(/Ask ChatGPT sends the text/).waitFor();
    assert.equal(openaiRequests.length, initialOpenAI);
    await panel.getByRole('button', { name: 'Send', exact: true }).click();
    await panel.locator('.chat .answer:not(.streaming)').nth(2).waitFor();
    assert.equal(openaiRequests.length, initialOpenAI + 1);
    assert.equal(openaiRequests.at(-1).body.input.length, 1);
    assert.ok(!JSON.stringify(openaiRequests.at(-1).body).includes('history-only@example.invalid'));
    // Managed controls must agree. Policy can also change after a button
    // was rendered, so the clipboard sink has its own independent gate.
    await panel.evaluate(async () => {
      const managed = chrome.storage.managed;
      Object.defineProperty(managed, 'get', { configurable: true, value: async () => ({ clipboardDisabled: true }) });
      const { settings } = await chrome.storage.local.get('settings');
      await chrome.storage.local.set({ settings: { ...settings, anonymize: false } });
    });
    await panel.locator('.conversation .line .time').first().click();
    await panel.waitForFunction(() => {
      const copy = [...document.querySelectorAll('button')].filter((b) =>
        ['Copy', 'Copy quote', 'Copy diagnostics'].includes(b.textContent.trim()));
      return copy.length >= 5 && copy.every((b) => b.disabled || b.hidden);
    });
    assert.ok(await panel.getByRole('button', { name: 'Copy quote' }).isDisabled());
    // A rejected setting write must not send a question with the old value.
    await panel.evaluate(() => {
      const local = chrome.storage.local;
      const previous = local.set.bind(local);
      Object.defineProperty(local, 'set', { configurable: true, value: (items) => items.settings ?
        Promise.reject(new Error('Intentional fixture storage failure')) : previous(items) });
      const check = [...document.querySelectorAll('label')].find((x) => x.textContent.trim() === 'Hide speaker names').querySelector('input');
      check.click();
      const input = document.querySelector('textarea[aria-label="Question for the AI"]');
      input.value = 'Do not send on a failed setting save.';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await panel.locator('.ai [role=status]').filter({ hasText: 'could not be saved' }).waitFor();
    assert.equal(openaiRequests.length, initialOpenAI + 1);
    console.log('ok - managed policy disables the panel copy controls; a failed edit blocks AI dispatch');
    console.log('ok - Ask waits for queued privacy edits, rebuilds the request, and does not send previous-context chat after redaction or provider changes');
  } catch (error) {
    const status = await panel.locator('[role=status],.ai .box').allTextContents();
    console.error('Privacy fixture status:', status);
    throw error;
  } finally { await panel.close(); }
}
