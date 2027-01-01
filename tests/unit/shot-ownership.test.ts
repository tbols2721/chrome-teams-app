import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildTranscript } from '../../src/core/model';
import { entryFor, LIBRARY_INDEX_KEY, libraryItemKey } from '../../src/core/library';
import { shotKey } from '../../src/core/screenshots';
import { deleteEntriesNow, deleteMeetingShotNow } from '../../src/shared/library';
import { saveShotNow, withShotImages, SHOT_INDEX_KEY } from '../../src/shared/screenshots';

const frame = 'data:image/jpeg;base64,AA==';
const ref = {id:'fixture-shot',takenAt:5,width:8,height:8,offsetMs:0,trigger:'manual' as const};
function meeting(id: string) {
  return {...buildTranscript([{key:'row',index:0,speaker:'Example',timestamp:null,text:'Fixture'}], {
    method:'captions',adapter:'fixture',recordingId:id,meeting:{host:'teams.microsoft.com'}}),screenshots:[ref]};
}
function storage() {
  const first = meeting('first'), second = meeting('second');
  const old = entryFor(second,1,true);
  delete old.shots; // Retained index made by an older release.
  const db: Record<string, unknown> = {[LIBRARY_INDEX_KEY]:[entryFor(first,1,true),old],
    [libraryItemKey('first')]:first,[libraryItemKey('second')]:second,[SHOT_INDEX_KEY]:{[ref.id]:5},[shotKey(ref.id)]:frame};
  const list = (keys:string|string[]) => Array.isArray(keys) ? keys : [keys];
  vi.stubGlobal('chrome',{storage:{local:{
    get:async(keys:string|string[])=>Object.fromEntries(list(keys).filter(k=>k in db).map(k=>[k,db[k]])),
    set:async(data:Record<string,unknown>)=>Object.assign(db,data),
    remove:async(keys:string|string[])=>{for(const k of list(keys)) delete db[k];},
    getBytesInUse:async()=>0,
  }}});
  return {db,first,second};
}
afterEach(()=>vi.unstubAllGlobals());
describe('historical screenshot ownership',()=>{
  it('does not reveal a legacy image merely because a local or imported recording refers to it',async()=>{
    const {first,second}=storage();
    for (const m of [first,second]) expect((await withShotImages(m)).screenshots).toEqual([]);
  });
  it('accepts a new capture in its recording only; a colliding or copied reference cannot replace or delete it',async()=>{
    const {db,first}=storage();
    const id = 'fresh', meetingId = 'rec-123';
    expect(await saveShotNow(ref.id, frame, 5, meetingId)).toBeNull();
    const receipt = (await saveShotNow(id, frame, 6, meetingId))!;
    expect(receipt).toBeTruthy();
    const capture = {...meeting(meetingId),screenshots:[{...ref,id,receipt}]};
    expect((await withShotImages(capture)).screenshots?.[0]?.data).toBe(frame);
    for (const other of [
      {...first,screenshots:capture.screenshots},
      {...capture,screenshots:[{...ref,id,receipt:'0'.repeat(36),data:frame}]},
      {...capture,capture:{...capture.capture,method:'import' as const}},
    ]) expect((await withShotImages(other)).screenshots).toEqual([]);
    expect(await deleteMeetingShotNow('other',{id,receipt})).toBe(false);
    const retained = {...first,screenshots:[{...ref,id}]};
    db[LIBRARY_INDEX_KEY] = [entryFor(retained,1,true)];
    expect(await deleteMeetingShotNow(meetingId,{id,receipt})).toBe(false);
    expect(db[shotKey(id)]).toBe(frame);
    await deleteEntriesNow(['first'],false);
    expect(await deleteMeetingShotNow(meetingId,{id,receipt})).toBe(true);
    expect(db[shotKey(id)]).toBeUndefined();
  });
  it('keeps another saved record and its underlying image when a shared reference is removed',async()=>{
    const {db,second}=storage();
    await deleteEntriesNow(['first'],false);
    expect(db[libraryItemKey('second')]).toEqual(second);
    expect(db[shotKey(ref.id)]).toBe(frame);
  });
});
