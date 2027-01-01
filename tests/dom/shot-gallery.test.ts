// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { ScreenshotsView } from '../../src/sidepanel/screenshots';
import { buildTranscript } from '../../src/core/model';
import { SHOT_NOTICE, saveShotNow } from '../../src/shared/screenshots';

afterEach(() => vi.unstubAllGlobals());
it('clears a displayed image when switching to another source, even with the same ID and references', async () => {
  const db:Record<string,unknown> = {};
  const get = (keys:string|string[]) => Object.fromEntries((Array.isArray(keys)?keys:[keys]).map(k => [k, db[k]]));
  vi.stubGlobal('chrome',{storage:{local:{get,set:async(data:Record<string,unknown>)=>Object.assign(db,data),getBytesInUse:async()=>0}}});
  const receipt = await saveShotNow('test','data:image/jpeg;base64,AA==',10,'rec-10');
  const captured = {...buildTranscript([], {meeting:{host:'teams.microsoft.com'},method:'captions',adapter:'fixture', recordingId:'rec-10'}),
    screenshots:[{id:'test',receipt:receipt!,takenAt:10,offsetMs:0,width:8,height:8,trigger:'manual' as const}]};
  const gallery = new ScreenshotsView({revealAt:()=>{},remove:async()=>{},setAuto:()=>{}});
  await gallery.update(captured);
  expect(gallery.element.querySelector('.shot-thumb img')).not.toBeNull();
  await gallery.update({...captured,capture:{...captured.capture,method:'import'}});
  expect(gallery.element.querySelector('.shot-thumb img')).toBeNull();
  expect(gallery.element.textContent).toContain(SHOT_NOTICE);
});
