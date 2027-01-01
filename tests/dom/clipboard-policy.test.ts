// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from '../../src/shared/actions';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('clipboard capability', () => {
  function setup(protocol = 'chrome-extension:') {
    const get = vi.fn();
    const writeText = vi.fn();
    const execCommand = vi.fn(() => true);
    vi.stubGlobal('chrome', { storage: { managed: { get } } });
    vi.stubGlobal('location', { protocol });
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    return { get, writeText, execCommand };
  }
  it.each([{ clipboardDisabled: true }, { exportDisabled: true }, { allowedFormats: [] }])('denies both paths for a restrictive policy', async (policy) => {
    const { get, writeText, execCommand } = setup();
    get.mockResolvedValue(policy);
    expect(await copyText('fixture')).toBe(false);
    expect(writeText).not.toHaveBeenCalled(); expect(execCommand).not.toHaveBeenCalled();
  });
  it('fails closed on unreadable policy and on revocation before the legacy fallback', async () => {
    const { get, writeText, execCommand } = setup();
    get.mockRejectedValueOnce(new Error('unavailable'));
    expect(await copyText('fixture')).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
    get.mockResolvedValueOnce({}).mockResolvedValueOnce({ clipboardDisabled: true });
    writeText.mockRejectedValueOnce(new Error('unsupported'));
    expect(await copyText('fixture')).toBe(false); expect(execCommand).not.toHaveBeenCalled();
  });
  it('does not use the legacy copy path in a site document', async () => {
    const { get, writeText, execCommand } = setup('https:');
    get.mockResolvedValue({});
    writeText.mockRejectedValueOnce(new Error('unsupported'));
    expect(await copyText('fixture')).toBe(false);
    expect(execCommand).not.toHaveBeenCalled();
  });
  it('allows both normal paths when policy permits copying in an extension page', async () => {
    const { get, writeText, execCommand } = setup();
    get.mockResolvedValue({});
    expect(await copyText('fixture')).toBe(true);
    writeText.mockRejectedValueOnce(new Error('unsupported'));
    expect(await copyText('fixture')).toBe(true); expect(execCommand).toHaveBeenCalledOnce();
  });
});
