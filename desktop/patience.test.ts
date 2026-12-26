import { expect, it, vi } from 'vitest';
import { renamePatiently, renamePatientlySync } from './patience';

const fail = (code: string) => () => {
  throw Object.assign(new Error(code), { code });
};

it('waits for a file that something else holds for a moment', async () => {
  const later = vi.fn().mockRejectedValueOnce({ code: 'EPERM' }).mockRejectedValueOnce({ code: 'EBUSY' }).mockResolvedValue(undefined);
  await renamePatiently('a', 'b', later);
  expect(later).toHaveBeenCalledTimes(3);
  const sync = vi.fn().mockImplementationOnce(fail('EPERM')).mockImplementationOnce(fail('EACCES'));
  renamePatientlySync('a', 'b', sync);
  expect(sync).toHaveBeenCalledTimes(3);
});

it('gives up at once on anything else, and in the end on a file that stays held', async () => {
  const gone = vi.fn(fail('ENOENT'));
  expect(() => renamePatientlySync('a', 'b', gone)).toThrow('ENOENT');
  expect(gone).toHaveBeenCalledTimes(1);
  await expect(renamePatiently('a', 'b', vi.fn().mockRejectedValue(new Error('full')))).rejects.toThrow('full');
  expect(() => renamePatientlySync('a', 'b', fail('EPERM'))).toThrow('EPERM');
});
