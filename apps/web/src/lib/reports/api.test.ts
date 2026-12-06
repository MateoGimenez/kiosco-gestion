import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api', () => ({
  api: { get: vi.fn() },
  apiDownload: vi.fn(async () => ({ blob: new Blob(['x']), fileName: 'ventas.xlsx' })),
}));

import { REVOKE_DELAY_MS, downloadExcel } from './api';

describe('downloadExcel', () => {
  const createObjectURL = vi.fn(() => 'blob:x');
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('no libera la URL justo después del click, sino pasado un rato', async () => {
    const name = await downloadExcel('/api/reports/sales/export', 'respaldo.xlsx');

    expect(name).toBe('ventas.xlsx');
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(REVOKE_DELAY_MS - 1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:x');
  });

  it('quita el link del documento después del click', async () => {
    await downloadExcel('/api/reports/sales/export', 'respaldo.xlsx');
    expect(document.body.querySelector('a[download]')).toBeNull();
  });
});
