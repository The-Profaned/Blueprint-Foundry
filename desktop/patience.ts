import { renameSync } from 'node:fs';
import { rename } from 'node:fs/promises';

/** In ms, 1.2 s together. */
const WAITS = [20, 50, 130, 300, 700];
/** On Windows, a virus scanner or another program often holds a file for a moment after it was written. */
export const isHeld = (error: unknown) => ['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '');

export async function renamePatiently(from: string, to: string, move = rename): Promise<void> {
  for (const wait of WAITS) {
    try {
      return await move(from, to);
    } catch (error) {
      if (!isHeld(error)) throw error;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
  return move(from, to);
}

export function patientlySync<T>(act: () => T): T {
  for (const wait of WAITS) {
    try {
      return act();
    } catch (error) {
      if (!isHeld(error)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
  return act();
}

export const renamePatientlySync = (from: string, to: string, move = renameSync): void => patientlySync(() => move(from, to));
