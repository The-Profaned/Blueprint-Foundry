import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renamePatiently } from './patience';
import type { BlueprintFiles } from '../src/blueprint/types';
import type { BlueprintEntry, Replace, World } from '../src/desktop/bridge';

const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f]/;
/** What Windows programs can open without special care, which the game may not take. */
const MAX_PATH = 259;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** Whether Windows accepts the name as one file or folder, so it can't lead anywhere else. */
export const isPlainName = (name: unknown): name is string =>
  typeof name === 'string' &&
  name.length > 0 &&
  // Windows allows 255 characters, and the longest ending is .sbpcfg.
  name.length <= 248 &&
  !FORBIDDEN.test(name) &&
  !RESERVED.test(name) &&
  !/[. ]$/.test(name);

function requirePlainName(name: string): void {
  if (!isPlainName(name)) throw new Error(`Not a usable name: ${JSON.stringify(name)}`);
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

/** When a file last changed, or undefined if there is none. */
const modified = (path: string): Promise<number | undefined> =>
  stat(path).then(
    (info) => info.mtimeMs,
    (error) => {
      if (isMissing(error)) return undefined;
      throw error;
    },
  );

/** The game's blueprint folder: one subfolder for each world. */
export class BlueprintFolder {
  constructor(
    private readonly root: string,
    private readonly backups: string,
  ) {}

  async list(): Promise<World[]> {
    const folders = await readdir(this.root, { withFileTypes: true }).catch((error) => {
      if (isMissing(error)) return [];
      throw error;
    });
    const worlds = await Promise.all(
      folders
        .filter((entry) => entry.isDirectory())
        .map(async ({ name }) => ({ name, blueprints: await this.listWorld(name) })),
    );
    const newest = ({ blueprints }: World) => blueprints[0]?.modified ?? 0;
    return worlds.sort((a, b) => newest(b) - newest(a) || a.name.localeCompare(b.name));
  }

  private async listWorld(world: string): Promise<BlueprintEntry[]> {
    const files = await readdir(join(this.root, world));
    const present = new Set(files.map((file) => file.toLowerCase()));
    const names = files
      .filter((file) => /\.sbp$/i.test(file) && present.has(`${file.toLowerCase()}cfg`))
      .map((file) => file.slice(0, -4));
    const entries = await Promise.all(
      names.map(async (name) => {
        // The game may delete a blueprint while we are looking.
        const info = await stat(join(this.root, world, `${name}.sbp`)).catch(() => undefined);
        return info && { name, modified: info.mtimeMs };
      }),
    );
    return entries.filter((entry) => entry !== undefined).sort((a, b) => b.modified - a.modified);
  }

  private paths(world: string, name: string) {
    requirePlainName(world);
    requirePlainName(name);
    const base = join(this.root, world, name);
    return { sbp: `${base}.sbp`, sbpcfg: `${base}.sbpcfg` };
  }

  async read(world: string, name: string): Promise<BlueprintFiles> {
    const paths = this.paths(world, name);
    const [sbp, sbpcfg] = await Promise.all([readFile(paths.sbp), readFile(paths.sbpcfg)]);
    return { name, sbp, sbpcfg };
  }

  /** Both files change, or neither does. If the old settings are held when they have to go back, only those are new. */
  async save(world: string, files: BlueprintFiles, replace: Replace): Promise<BlueprintEntry | 'exists' | 'tooLong'> {
    const paths = this.paths(world, files.name);
    if (!(files.sbp instanceof Uint8Array) || !(files.sbpcfg instanceof Uint8Array)) throw new Error('Not a blueprint');
    if (paths.sbpcfg.length > MAX_PATH) return 'tooLong';
    const kinds = ['sbp', 'sbpcfg'] as const;
    const old = { sbp: await modified(paths.sbp), sbpcfg: await modified(paths.sbpcfg) };
    const taken = old.sbp !== undefined || old.sbpcfg !== undefined;
    const mayReplace = typeof replace === 'object' ? replace.modified === old.sbp : replace === 'always';
    if (taken && !mayReplace) return 'exists';

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = join(this.backups, world, files.name, stamp);
    if (taken) {
      await mkdir(backup, { recursive: true });
      for (const kind of kinds) if (old[kind] !== undefined) await copyFile(paths[kind], join(backup, `${files.name}.${kind}`));
    }

    const id = randomUUID();
    const temporary = (kind: string) => join(this.root, world, `${id}.${kind}.saving`);
    const before = temporary('before');
    try {
      for (const kind of kinds) await writeFile(temporary(kind), files[kind], { flush: true });
      // Made now, so that putting it back needs no room on the disk, and can't leave half a file.
      if (old.sbpcfg !== undefined) await copyFile(join(backup, `${files.name}.sbpcfg`), before);
      // The parts come last. Whatever stops this in between, they are still the old ones.
      await renamePatiently(temporary('sbpcfg'), paths.sbpcfg);
      try {
        await renamePatiently(temporary('sbp'), paths.sbp);
      } catch (error) {
        await (old.sbpcfg !== undefined ? renamePatiently(before, paths.sbpcfg) : rm(paths.sbpcfg, { force: true })).catch(console.error);
        throw error;
      }
    } finally {
      // One that can't be removed changes nothing about the save.
      for (const kind of [...kinds, 'before']) await rm(temporary(kind), { force: true }).catch(console.error);
    }
    return { name: files.name, modified: (await stat(paths.sbp)).mtimeMs };
  }
}
