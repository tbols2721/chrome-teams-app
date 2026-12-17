import { describe, expect, it } from 'vitest';
import { newMeetingText } from '../../src/shared/messages';

describe('New meeting', () => {
  it('says where the last meeting went', () => {
    expect(newMeetingText({ ok: true, lines: 0, saved: false })).toMatch(/^New meeting: nothing was recorded yet\./);
    expect(newMeetingText({ ok: true, lines: 12, saved: true })).toBe(
      'New meeting. The last meeting (12 lines) is in Saved meetings. The next captions start a new recording.',
    );
    expect(newMeetingText({ ok: true, lines: 12, saved: false })).toMatch(/earlier recording in the page control: select Save to download it\.$/);
  });
});
