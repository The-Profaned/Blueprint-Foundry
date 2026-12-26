import type * as Files from 'node:fs/promises';
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BlueprintFolder } from './blueprints';

/** Gives the code of an error for a step that must fail, for example `rename Smelter.sbp`. */
let failing: (step: string) => string | undefined = () => undefined;
vi.mock('./patience', async (original) => ({
  ...(await original<object>()),
  // No waiting. The file stays held anyway.
  renamePatiently: async (from: string, to: string) => (await import('node:fs/promises')).rename(from, to),
}));
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof Files>();
  const guard = (name: 'rename' | 'copyFile' | 'writeFile' | 'rm', target: number) => async (...args: [string, string]) => {
    const file = args[target]!;
    const code = failing(`${name} ${basename(file).replace(/^[\da-f-]{36}/, 'ID')}`);
    if (code) {
      // As on a full disk: what was there is gone, and only a part of the new one is there.
      if (code === 'ENOSPC' && (name === 'copyFile' || name === 'writeFile')) await real.writeFile(file, 'pa');
      throw Object.assign(new Error(code), { code });
    }
    return (real[name] as (...args: unknown[]) => Promise<void>)(...args);
  };
  return { ...real, rename: guard('rename', 1), copyFile: guard('copyFile', 1), writeFile: guard('writeFile', 0), rm: guard('rm', 0) };
});

let root: string;
let folder: BlueprintFolder;
const files = (text: string) => ({ name: 'Smelter', sbp: Buffer.from(`${text} parts`), sbpcfg: Buffer.from(`${text} settings`) });
const texts = async () => {
  const names = (await readdir(join(root, 'game', 'W'))).filter((name) => name.startsWith('Smelter')).sort();
  return Promise.all(names.map((name) => readFile(join(root, 'game', 'W', name), 'utf8')));
};
beforeEach(async () => {
  vi.spyOn(console, 'error').mockReturnValue();
  failing = () => undefined;
  root = await mkdtemp(join(tmpdir(), 'saving-'));
  await mkdir(join(root, 'game', 'W'), { recursive: true });
  folder = new BlueprintFolder(join(root, 'game'), join(root, 'backups'));
});
afterEach(() => {
  failing = () => undefined;
  vi.restoreAllMocks();
  return rm(root, { recursive: true });
});

/** Fails each step of a save in turn, with every later one that `also` names. Gives what each failed step left, unless that is right. */
async function failEach(code: string, isThere: boolean, also = /^$/): Promise<string[]> {
  const wrong: string[] = [];
  const world = join(root, 'game', 'W');
  const changed = async () => isThere && (await stat(join(world, 'Smelter.sbp'))).mtimeMs;
  for (let step = 0; ; step++) {
    await rm(world, { recursive: true });
    await mkdir(world);
    if (isThere) await folder.save('W', files('old'), 'never');
    const before = await changed();
    let count = 0;
    let failed = '';
    failing = (name) => {
      const isNow = count++ === step;
      if (isNow) failed = name;
      return isNow || (failed && also.test(name)) ? code : undefined;
    };
    const result = await folder.save('W', files('new'), 'always').then(() => 'saved', (error) => error.code as string);
    failing = () => undefined;
    if (!failed) return wrong;
    const now = (await texts()).join(', ');
    const right = result === 'saved' ? 'new parts, new settings' : isThere ? 'old parts, old settings' : '';
    if (now !== right || (result !== 'saved' && result !== code)) wrong.push(`${failed}: ${result}, ${now}`);
    // Otherwise, trying again would ask whether to replace what another program changed.
    if (result !== 'saved' && (await changed()) !== before) wrong.push(`${failed}: looks changed`);
  }
}

it.each(['EPERM', 'ENOSPC'])('changes nothing and says so when a step of saving fails with %s', async (code) => {
  expect(await failEach(code, true)).toEqual([]);
  expect(await failEach(code, false)).toEqual([]);
  expect(await failEach(code, true, /^(copyFile|rm) /)).toEqual([]);
});

it('keeps the old parts, and only whole files, even when nothing can be put back', async () => {
  expect(await failEach('EBUSY', true, /./)).toEqual(['rename Smelter.sbp: EBUSY, old parts, new settings']);
  expect(await failEach('EBUSY', false, /./)).toEqual(['rename Smelter.sbp: EBUSY, new settings']);
});
