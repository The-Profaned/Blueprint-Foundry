import { readFile, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

/** Reads a file inside `root`. Undefined if it isn't there or the path leads outside. */
export async function readInside(root: string, path: string): Promise<Uint8Array<ArrayBuffer> | undefined> {
  try {
    const realRoot = await realpath(root);
    const file = await realpath(resolve(realRoot, path));
    if (!file.startsWith(realRoot.endsWith(sep) ? realRoot : realRoot + sep)) return undefined;
    return new Uint8Array(await readFile(file));
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return undefined;
    throw error;
  }
}
