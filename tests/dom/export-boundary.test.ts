// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { copyText, downloadRendered } from '../../src/shared/actions';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('does not place private clipboard fallback text into a website document', async () => {
  const append = vi.spyOn(document.body, 'append');
  vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new Error('unavailable')) } });
  expect(await copyText('Synthetic export')).toBe(false);
  expect(append).not.toHaveBeenCalled();
});

it('does not publish an export link in the website document', () => {
  const append = vi.spyOn(document.body, 'append');
  vi.stubGlobal('URL', {createObjectURL: () => 'blob:fixture', revokeObjectURL: vi.fn()});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
    expect(this.isConnected).toBe(false);
  });
  downloadRendered({ format:'txt', data:'Sample', binary:false, mime:'text/plain', filename:'sample.txt' });
  expect(click).toHaveBeenCalledOnce();
  expect(append).not.toHaveBeenCalled();
});
