import { describe, it, expect } from 'vitest';
import { recordingScope, snapshotFor, recordBytes, isCapturePattern, MAX_FIELD, MAX_RECORD_BYTES, MAX_RECORD_LINES } from '../../src/shared/capture-boundary';
const url = 'https://teams.microsoft.com/meet/fixture';
const sender = { tab: { id: 3, url }, frameId: 0, documentId: 'document-a', url, origin: new URL(url).origin } as chrome.runtime.MessageSender;
describe('recording boundaries', () => {
  it('uses the same document and route for restart recovery', () => {
    const owner = recordingScope(sender);
    expect(owner).toBeTruthy();
    const fixture = { owner, snapshot: { lines: [] } };
    expect(snapshotFor(fixture, recordingScope({...sender}))).toEqual(fixture.snapshot);
    for (const changed of [{ documentId: 'document-b' }, { url: url + '/new' }, { frameId: 1 }, { tab: {...sender.tab!, url: url + '/new'} }, { url: 'https://example.test/', origin: 'https://example.test' }, { tab: {...sender.tab!, url: 'https://example.test/'} }]) {
      expect(snapshotFor(fixture, recordingScope({...sender, ...changed}))).toBeNull();
    }
    expect(snapshotFor(fixture.snapshot, owner)).toBeNull();
    expect(recordingScope({...sender, documentId: undefined})).toBeNull();
  });
  it('restricts optional registrations to capture hosts', () => {
    expect(isCapturePattern('https://gov.teams.microsoft.us/*')).toBe(true);
    expect(isCapturePattern('https://*.sharepoint.com/*')).toBe(true);
    expect(isCapturePattern('https://api.openai.com/*')).toBe(false);
  });
  it('checks field, line and serialized UTF-8 budgets before storage', () => {
    expect(recordBytes({lines:[{text:'sample'}]})).toBe(29);
    expect(recordBytes({lines:['a'.repeat(MAX_FIELD+1)]})).toBeNull();
    expect(recordBytes(Array(MAX_RECORD_LINES+1).fill(1))).toBeNull();
    const field = '中'.repeat(MAX_FIELD);
    const over = Array(Math.ceil(MAX_RECORD_BYTES/(MAX_FIELD*3))).fill(field);
    expect(recordBytes(over)).toBeNull();
  });
});

import { vi, afterEach } from 'vitest';
import { buildTranscript } from '../../src/core/model';
import { entryFor, LIBRARY_INDEX_KEY } from '../../src/core/library';
import { writeTranscriptNow } from '../../src/shared/library';
import { MAX_LIBRARY_ENTRIES, MAX_LOCAL_BYTES } from '../../src/shared/capture-boundary';

describe('saved meeting budgets', () => {
  const model = buildTranscript([{key:'line',index:0,speaker:'Recorder',timestamp:null,text:'Synthetic check'}],
    {method:'captions',meeting:{host:'teams.microsoft.com'},adapter:'test',recordingId:'fixture'});
  function storage(count: number, used: number) {
    const items = Array.from({length:count}, (_,i) => ({...entryFor(model, 1, true), id:'fixture-'+i}));
    const set = vi.fn();
    vi.stubGlobal('chrome', {storage:{session:{get: async () => ({})},local:{
      get: async (key: string) => key === LIBRARY_INDEX_KEY ? {[key]:items} : {},
      getBytesInUse: async (key: unknown) => key === null ? used : 0,
      set,
    }}});
    return set;
  }
  afterEach(() => vi.unstubAllGlobals());
  it('accepts an ordinary complete meeting without evicting existing data', async () => {
    const set = storage(1, 4096);
    await expect(writeTranscriptNow(model, true)).resolves.toMatchObject({ id:'fixture' });
    expect(set).toHaveBeenCalledOnce();
  });
  it('refuses full entry and byte budgets without writing anything', async () => {
    for (const [count, used] of [[MAX_LIBRARY_ENTRIES,0],[0,MAX_LOCAL_BYTES]] as const) {
      const set = storage(count, used);
      await expect(writeTranscriptNow(model, true)).rejects.toThrow('full');
      expect(set).not.toHaveBeenCalled();
    }
  });
});
