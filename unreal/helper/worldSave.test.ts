import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { madeUpSave } from './madeUpSave';
import { gameCategories, gameMayRun, newestSave } from './worldSave';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-saves-'));
  for (const player of ['blueprints', '111', '222']) await mkdir(join(root, player));
});
afterEach(() => rm(root, { recursive: true }));

const PLACES = { 'Rail/Bends': ['Curve'], 'Power/Coal': ['Plant', 'Größe'], 'Power/Fuel': [], '': ['New one'] };
const CATEGORIES = [
  { name: 'Undefined', isUndefined: true, subcategories: [{ name: 'Undefined', blueprints: ['New one'] }] },
  { name: 'Power', iconId: 6, isUndefined: false, subcategories: [{ name: 'Coal', blueprints: ['Plant', 'Größe'] }, { name: 'Fuel', blueprints: [] }] },
  { name: 'Rail', iconId: 6, isUndefined: false, subcategories: [{ name: 'Bends', blueprints: ['Curve'] }] },
];

it('reads the categories of a save, in the order of the menu, wherever the packed pieces end', async () => {
  const file = join(root, '111', 'a.sav');
  for (const piece of [131072, ...Array.from({ length: 60 }, (_, i) => 80 + 3 * i)]) {
    await writeFile(file, madeUpSave('My world', PLACES, 1000, piece));
    expect(await gameCategories(file), `pieces of ${piece}`).toEqual(CATEGORIES);
  }
});

it('never takes a save that is cut off for a whole one', async () => {
  const whole = madeUpSave('My world', PLACES, 1000, 200);
  const file = join(root, '111', 'a.sav');
  for (let length = 0; length < whole.length; length++) {
    await writeFile(file, whole.subarray(0, length));
    await expect(gameCategories(file), `cut at ${length} of ${whole.length}`).rejects.toThrow();
  }
});

it('takes the newest save of the world from any player, and passes over what is no save', async () => {
  await writeFile(join(root, '111', 'a.sav'), madeUpSave('My world', {}, 3000));
  await writeFile(join(root, '222', 'b.sav'), madeUpSave('my World', {}, 5000));
  await writeFile(join(root, '222', 'c.sav'), madeUpSave('Another', {}, 9000));
  await writeFile(join(root, '222', 'd.sav'), 'no save');
  // The length of its name was damaged: two billion letters. That one, too, is only looked at for a moment.
  const damaged = madeUpSave('My world', {}, 9000);
  new DataView(damaged.buffer, damaged.byteOffset).setInt32(12, -2_000_000_000, true);
  await writeFile(join(root, '222', 'e.sav'), damaged);
  const from = performance.now();
  expect(await newestSave(join(root, 'blueprints'), 'My world')).toMatchObject({ file: join(root, '222', 'b.sav'), at: 5000 });
  expect(performance.now() - from).toBeLessThan(1000);
  expect(await newestSave(join(root, 'blueprints'), 'None')).toBeUndefined();
  expect(await newestSave(join(root, 'gone', 'blueprints'), 'None')).toBeUndefined();
});

it('is done at once with a save whose header is damaged anywhere', async () => {
  const save = madeUpSave('My world', {}, 9000);
  const header = Buffer.from(save.buffer, save.byteOffset, save.byteLength).indexOf(Buffer.from([0xc1, 0x83, 0x2a, 0x9e]));
  expect(header).toBeGreaterThan(50);
  const file = join(root, '111', 'a.sav');
  for (let at = 0; at < header; at++)
    for (const number of [-2_000_000_000, 2_000_000_000]) {
      const damaged = new Uint8Array(save);
      new DataView(damaged.buffer).setInt32(at, number, true);
      // Another time for each, or it would count as known.
      await writeFile(file, damaged);
      await utimes(file, 1, 2 * at + (number > 0 ? 1 : 0));
      const from = performance.now();
      await newestSave(join(root, 'blueprints'), 'My world');
      expect(performance.now() - from, `${number} at ${at}`).toBeLessThan(1000);
    }
});

it.runIf(process.platform === 'win32')('knows whether the game runs, and takes no answer for a yes', async () => {
  // These tests run in Node.
  vi.stubEnv('DESIGNER_GAME_PROGRAM', 'node');
  expect(await gameMayRun()).toBe(true);
  vi.stubEnv('DESIGNER_GAME_PROGRAM', 'no such program');
  expect(await gameMayRun()).toBe(false);
  vi.stubEnv('SystemRoot', join(root, 'gone'));
  expect(await gameMayRun()).toBe(true);
  vi.unstubAllEnvs();
});
