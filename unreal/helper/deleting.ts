import { readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BlueprintFolder } from '../../desktop/blueprints';
import { renamePatiently } from '../../desktop/patience';
import type { Calls } from './host';

// Deleting a saved blueprint. Only Unreal can reach the Recycle Bin, so it moves the files there between
// two calls: `delete` says which files, and `deleted` puts them back when that didn't work.

export type DeletingRequest = { do: 'delete'; path: string } | { do: 'deleted'; path: string; isInBin: boolean };
export type DeletingReply = { is: 'deleting'; path: string; files: string[] } | { is: 'deleted'; message: string };

interface Kept {
  path: string;
  bytes: Buffer;
  modified: Date;
}

/**
 * Windows takes a name in capitals for the same file. It goes letter by letter, so a sign that only turns into a letter,
 * such as the one for Kelvin into k, is another name.
 */
export const fileKey = (path: string): string =>
  [...resolve(path)].map((letter) => (letter.toUpperCase().toLowerCase() === letter ? letter.toUpperCase() : letter)).join('');

const keep = async (path: string): Promise<Kept> => ({ path, bytes: await readFile(path), modified: (await stat(path)).mtime });

const isGone = (path: string): Promise<boolean> => stat(path).then(() => false, (error) => error.code === 'ENOENT');

async function putBack({ path, bytes, modified }: Kept): Promise<void> {
  const temporary = `${path}.saving`;
  try {
    await writeFile(temporary, bytes, { flush: true });
    await utimes(temporary, modified, modified);
    await renamePatiently(temporary, path);
  } finally {
    await rm(temporary, { force: true }).catch(console.error);
  }
}

/** `root` is the game's folder. `lose` hears that a file is gone, and says whether the open blueprint is the one from it. */
export function deleting(root: string, lose: (path: string) => boolean): Calls<DeletingReply> {
  /** By path. The next one may be asked for before the last one is in the bin. */
  const asked = new Map<string, { name: string; files: Kept[] }>();
  return {
    delete: async ({ path }: { path: string }) => {
      const worlds = await new BlueprintFolder(root, '').list();
      const all = worlds.flatMap((world) => world.blueprints.map(({ name }) => ({ name, path: resolve(root, world.name, `${name}.sbp`) })));
      const found = all.find((each) => each.path === resolve(path)) ?? all.find((each) => fileKey(each.path) === fileKey(path));
      if (!found) throw new Error("That blueprint isn't in the game's folder, so nothing was deleted.");
      const files = await Promise.all([keep(found.path), keep(`${found.path}cfg`)]).catch((error) => {
        console.error(error);
        throw new Error(`"${found.name}" wasn't deleted, because it can't be read now. Another program may be using it.`);
      });
      asked.set(found.path, { name: found.name, files });
      return { is: 'deleting', path: found.path, files: files.map((file) => file.path) };
    },
    deleted: async ({ path, isInBin }: { path: string; isInBin: boolean }) => {
      const its = asked.get(path);
      if (!its) throw new Error('Nothing was being deleted.');
      const { name, files } = its;
      asked.delete(path);
      if (isInBin) {
        const isOpen = lose(path);
        return { is: 'deleted', message: `Moved "${name}" to the Recycle Bin.${isOpen ? ' It is still open here, as unsaved work.' : ''}` };
      }
      try {
        for (const file of files) if (await isGone(file.path)) await putBack(file);
      } catch (error) {
        console.error(error);
        lose(path);
        throw new Error(`Only a part of "${name}" could be moved to the Recycle Bin, and it couldn't be put back. You can restore it from there.`);
      }
      throw new Error(`"${name}" wasn't deleted, because Windows couldn't move it to the Recycle Bin. Another program may be using it, or its drive has no Recycle Bin.`);
    },
  };
}
