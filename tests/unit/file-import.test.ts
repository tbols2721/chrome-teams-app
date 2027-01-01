import { describe, expect, it, vi } from 'vitest';
import { buildTranscript, type Transcript } from '../../src/core/model';
import { IMPORT_BYTES, IMPORT_ROWS, parseTranscriptFile, readTranscriptFile } from '../../src/core/file-import';
import { renderCsv, renderJson } from '../../src/core/exporters/data';
import { renderHtml } from '../../src/core/exporters/html';
import { transcriptId } from '../../src/core/library';
import { MAX_FIELD, recordBytes } from '../../src/core/record-limits';
import { withShotImages } from '../../src/shared/screenshots';

const model = buildTranscript([{key:'line',index:0,speaker:'Avery',text:'Project note',timestamp:null,startMs:100,endMs:200}],
  { meeting:{ title:'Design',host:'local' }, method:'captions', adapter:'test', recordingId:'private-recording' });
const shot = { id:'local-shot', takenAt:1, width:640, height:480, offsetMs:0, trigger:'manual' as const, data:'data:image/jpeg;base64,AA==' };
const native = { ...model, screenshots:[shot], notes:['Bookmark'], tasks:['Follow up'] };
const options = { timestamps:true,header:true,participants:true,merge:false,chunkTokens:6000,chunkOverlapTokens:200 };
const file = (x:unknown) => parseTranscriptFile(JSON.stringify(x), 'Fixture')!;

describe('portable transcript files', () => {
  it('keeps local ownership out of file reads, image resolution, shared JSON and library keys', async () => {
    const result = file(native);
    expect(result.capture.method).toBe('import');
    expect(result.screenshots).toBeUndefined();
    // With no global chrome, any attempted storage read here would fail.
    expect(await withShotImages(result)).toBe(result);
    expect(transcriptId(result)).not.toBe(transcriptId(native));
    expect(transcriptId(file(native))).not.toBe(transcriptId(result));
    const json = renderJson(native);
    expect(json).not.toContain(shot.id);
    expect(json).not.toContain(shot.data);
    expect(json).not.toContain('private-recording');
    expect(JSON.parse(json).screenshots[0].width).toBe(640);
    expect(file(JSON.parse(json))).toMatchObject({segments:[{i:0,startMs:100,endMs:200,text:'Project note'}],notes:['Bookmark'],tasks:['Follow up']});
  });
  it('bounds bytes before decoding or parsing and rejects too many records in all formats', async () => {
    const read = vi.fn(async () => '');
    await expect(readTranscriptFile({size:IMPORT_BYTES + 1,name:'limit.json',text:read})).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
    expect(() => parseTranscriptFile('é'.repeat(IMPORT_BYTES/2 + 1),'utf')).toThrow();
    expect(() => file({...native,segments:Array(IMPORT_ROWS + 1).fill(model.segments[0])})).toThrow();
    expect(() => file({entries:Array(IMPORT_ROWS + 1).fill({text:'a',startOffset:0})})).toThrow();
    const cue='00:00:00.000 --> 00:00:00.100\nA';
    expect(() => parseTranscriptFile('WEBVTT\n\n'+Array(IMPORT_ROWS + 1).fill(cue).join('\n\n'),'vtt')).toThrow();
    expect(() => file({...native,notes:['a'.repeat(16385)]})).toThrow();
    expect(() => file({...native,speakers:[{id:'s1',name:{}}]})).toThrow();
  });
  it('accepts and can persist each field at its shared limit, then rejects rather than truncating', () => {
    const text = 'x'.repeat(MAX_FIELD);
    for (const value of [text, text+'x']) {
      const fixtures = [
        () => file({...native,meetingNotes:value}),
        () => file({...native,segments:[{...model.segments[0],text:value}]}),
        () => file({...native,notes:[value]}),
        () => file({entries:[{text:value,speakerDisplayName:'Avery',startOffset:0}]}),
        () => parseTranscriptFile('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n'+value,'fixture'),
      ];
      for (const parse of fixtures) {
        if (value.length > MAX_FIELD) expect(parse).toThrow(/8,192-character limit/);
        else {const m = parse(); expect(m).not.toBeNull(); expect(recordBytes(m)).not.toBeNull();}
      }
    }
  });
  it('keeps the largest supported number of native transcript lines intact', () => {
    expect(file({...native,segments:Array(IMPORT_ROWS).fill(model.segments[0])}).segments.at(-1)?.i).toBe(IMPORT_ROWS-1);
  });
  it('requires numeric indices at import and never emits arbitrary values in numeric CSV cells', () => {
    const broken = {...native,segments:[{...model.segments[0],i:'not-a-number'}]};
    expect(() => file(broken)).toThrow();
    expect(renderCsv(broken as unknown as Transcript).split('\r\n')[1]).toMatch(/^,/);
    expect(renderCsv(file(native)).split('\r\n')[1]).toMatch(/^0,/);
  });
  it('emits images only with integer dimensions in the local capture range', () => {
    expect(renderHtml(native, options)).toContain('width="640" height="480"');
    for (const width of [0,1.5,Infinity,99999,'wide']) {
      expect(renderHtml({...native,screenshots:[{...shot,width}]} as Transcript, options)).not.toContain('<img ');
    }
  });
});
