import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Sorting } from './categories';
import { madeUpSave, type Places } from './madeUpSave';
import type { ScreenReply } from './screens';
import { Session } from './session';
import { gameMayRun } from './worldSave';

// Somebody may be playing during the tests.
vi.mock(import('./worldSave'), async (original) => ({ ...(await original()), gameMayRun: vi.fn(async () => false) }));

const WORLD = 'My world';
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-categories-'));
  await mkdir(join(root, 'game', WORLD), { recursive: true });
  for (const name of ['Coal', 'Iron', 'Steel'])
    for (const end of ['sbp', 'sbpcfg']) await copyFile(`src/blueprint/fixtures/2Belt Platform.${end}`, join(root, 'game', WORLD, `${name}.${end}`));
});
afterEach(() => rm(root, { recursive: true }));

type Worlds = Extract<ScreenReply, { is: 'worlds' }>;
/** Each time in a new run of the designer. */
const ask = async (change?: Omit<Sorting, 'world'>) =>
  (await new Session(join(root, 'backups'), join(root, 'game')).handle(change ? { do: 'sort', world: WORLD, ...change } : { do: 'worlds' })) as Worlds;
const add = async (id?: string) => (await ask({ add: true, ...(id && { id }) })).added!;
/** Such as { 'Power/Coal': ['Coal'], '': ['Iron', 'Steel'] }. */
async function sorted(): Promise<Record<string, string[]>> {
  const { categories, blueprints } = (await ask()).worlds[0]!;
  const inside = (id?: string) => blueprints.filter(({ subcategory }) => subcategory === id).map(({ name }) => name).sort();
  return Object.fromEntries([
    ...categories.flatMap((category) => category.subcategories.map(({ id, name }) => [`${category.name}/${name}`, inside(id)] as const)),
    ['', inside()] as const,
  ]);
}

it('has no categories at first, and keeps what is sorted between runs', async () => {
  expect((await ask()).worlds[0]!.categories).toEqual([]);
  const power = await add();
  const coal = await add(power);
  await ask({ id: power, name: ' Power ', iconId: 6 });
  await ask({ id: coal, name: 'Coal  plants' });
  await ask({ id: coal, blueprint: 'COAL' });
  expect(await sorted()).toEqual({ 'Power/Coal plants': ['Coal'], '': ['Iron', 'Steel'] });
  expect((await ask()).worlds[0]!.categories).toEqual([
    { id: power, name: 'Power', iconId: 6, icon: expect.stringContaining('/Game/'), subcategories: [{ id: coal, name: 'Coal plants' }] },
  ]);
});

it('moves a blueprint, also to a category without subcategories and out of all of them', async () => {
  const [first, second] = [await add(), await add()];
  await ask({ id: first, blueprint: 'Iron' });
  expect(await sorted()).toEqual({ 'New category/New subcategory': ['Iron'], '': ['Coal', 'Steel'] });
  await ask({ id: second, blueprint: 'Iron' });
  await ask({ id: second, blueprint: 'Steel' });
  expect(await sorted()).toEqual({ 'New category/New subcategory': [], 'New category 2/New subcategory': ['Iron', 'Steel'], '': ['Coal'] });
  await ask({ blueprint: 'Iron' });
  expect(await sorted()).toMatchObject({ '': ['Coal', 'Iron'] });
  await expect(ask({ id: first, blueprint: 'Gone' })).rejects.toThrow('"Gone"');
});

it('takes no name twice, and none that is empty or too long', async () => {
  const [first, second] = [await add(), await add()];
  const [a, b] = [await add(first), await add(first)];
  await ask({ id: first, name: 'Power' });
  await expect(ask({ id: second, name: 'power' })).rejects.toThrow('already');
  await ask({ id: first, name: 'POWER' });
  await ask({ id: a, name: 'Coal' });
  await expect(ask({ id: b, name: 'COAL' })).rejects.toThrow('already');
  // Another category can have one with the same name.
  await ask({ id: await add(second), name: 'Coal' });
  await expect(ask({ id: second, name: '  ' })).rejects.toThrow('name');
  await expect(ask({ id: second, name: 'x'.repeat(41) })).rejects.toThrow('40');
  expect(Object.keys(await sorted())).toEqual(['POWER/Coal', 'POWER/New subcategory 2', 'New category 2/Coal', '']);
});

it('removes only what is empty, whatever else is asked', async () => {
  const category = await add();
  const [a, b] = [await add(category), await add(category)];
  await ask({ id: a, blueprint: 'Iron' });
  await expect(ask({ id: a, remove: true })).rejects.toThrow('1 blueprint.');
  await expect(ask({ id: category, remove: true })).rejects.toThrow('1 blueprint.');
  await ask({ id: b, remove: true });
  expect(await sorted()).toEqual({ 'New category/New subcategory': ['Iron'], '': ['Coal', 'Steel'] });
  // One that was renamed outside is out of the list, and holds nothing back.
  for (const end of ['sbp', 'sbpcfg']) await rename(join(root, 'game', WORLD, `Iron.${end}`), join(root, 'game', WORLD, `Copper.${end}`));
  expect(await sorted()).toEqual({ 'New category/New subcategory': [], '': ['Coal', 'Copper', 'Steel'] });
  await ask({ id: category, remove: true });
  expect(await sorted()).toEqual({ '': ['Coal', 'Copper', 'Steel'] });
  await expect(ask({ id: category, add: true })).rejects.toThrow('any more');
  await expect(ask({ remove: true })).rejects.toThrow('category');
});

it('keeps the worlds apart', async () => {
  await mkdir(join(root, 'game', 'Other'));
  const id = await add();
  expect((await ask()).worlds.map(({ name, categories }) => [name, categories.length])).toEqual([[WORLD, 1], ['Other', 0]]);
  const session = new Session(join(root, 'backups'), join(root, 'game'));
  await expect(session.handle({ do: 'sort', world: 'Other', id, name: 'Power' })).rejects.toThrow('any more');
  await expect(session.handle({ do: 'sort', world: '../game', add: true })).rejects.toThrow('any more');
});

it('starts anew after a damaged file, and leaves out what it does not understand', async () => {
  const file = join(root, 'categories.json');
  for (const damaged of ['{"my world":[{"id":', 'null', '[]', '{"my world":7}']) {
    await writeFile(file, damaged);
    expect(await sorted(), damaged).toEqual({ '': ['Coal', 'Iron', 'Steel'] });
  }
  // What was in it isn't lost with the next change.
  await add();
  expect(await readFile(`${file}.damaged`, 'utf8')).toBe('{"my world":[{"id":');
  const good = { id: 'a', name: 'Good', iconId: -5, subcategories: [{ id: 'b', name: 'Iron', blueprints: ['iron', 5, null] }, { id: 'c', name: 'IRON' }, { id: 'd', name: 'None', blueprints: 'Coal' }] };
  await writeFile(file, JSON.stringify({ 'my world': [null, 5, { id: 'x' }, { name: 'y' }, { id: 7, name: 'z' }, good, { id: 'e', name: 'good' }] }));
  expect(await sorted()).toEqual({ 'Good/Iron': ['Iron'], 'Good/None': [], '': ['Coal', 'Steel'] });
  expect((await ask()).worlds[0]!.categories[0]!.iconId).toBeUndefined();
  // One that can't be read is never written over.
  await rm(file);
  await mkdir(file);
  expect(await sorted()).toEqual({ '': ['Coal', 'Iron', 'Steel'] });
  await expect(add()).rejects.toThrow('nothing was changed');
});

/** The game saves the world, and the designer lists it until it has read that. */
async function saveInGame(places: Places, at: number) {
  await mkdir(join(root, '111'), { recursive: true });
  await writeFile(join(root, '111', `${at}.sav`), madeUpSave(WORLD, places, at));
  const session = new Session(join(root, 'backups'), join(root, 'game'));
  const isReading = async () => ((await session.handle({ do: 'worlds' })) as Worlds).reading;
  await vi.waitFor(async () => expect(await isReading()).toBeUndefined());
}

it('takes over what was sorted in the game, but not over what was sorted here', async () => {
  const mine = await add();
  await ask({ id: mine, name: 'Mine' });
  await ask({ id: mine, blueprint: 'Steel' });
  await saveInGame({ '': ['Steel'], 'Power/Coal': ['Coal', 'Deleted long ago'], 'Metal/Ingots': ['iron', 'Steel'], 'Metal/Empty': [] }, 1000);
  expect(await sorted()).toEqual({ 'Mine/New subcategory': ['Steel'], 'Metal/Ingots': ['Iron'], 'Metal/Empty': [], 'Power/Coal': ['Coal'], '': [] });
  expect((await ask()).worlds[0]!.categories[1]).toMatchObject({ name: 'Metal', iconId: 6 });
});

it('follows later changes in the game, and leaves the rest as it was sorted here', async () => {
  await saveInGame({ 'Power/Coal': ['Coal'], 'Metal/Ingots': ['Iron', 'Steel'] }, 1000);
  const { categories } = (await ask()).worlds[0]!;
  const power = categories.find(({ name }) => name === 'Power')!;
  await ask({ id: power.id, name: 'Energy' });
  await ask({ blueprint: 'Steel' });
  // Nothing new is said about Coal and Steel. "Metal" got another name.
  await saveInGame({ 'Power/Coal': ['Coal'], 'Smelting/Ingots': ['Iron'], '': ['Steel'] }, 2000);
  expect(await sorted()).toEqual({ 'Energy/Coal': ['Coal'], 'Smelting/Ingots': ['Iron'], '': ['Steel'] });
  // An older save says nothing any more.
  await saveInGame({ 'Old/Things': ['Coal', 'Iron', 'Steel'] }, 1500);
  expect(await sorted()).toEqual({ 'Energy/Coal': ['Coal'], 'Smelting/Ingots': ['Iron'], '': ['Steel'] });
  // Taken out of its category in the game.
  await saveInGame({ 'Power/Coal': ['Coal'], '': ['Iron', 'Steel'] }, 3000);
  expect(await sorted()).toEqual({ 'Energy/Coal': ['Coal'], '': ['Iron', 'Steel'] });
});

it('gives up on a save that is cut off, until it is whole', async () => {
  const whole = madeUpSave(WORLD, { 'Power/Coal': ['Coal'] }, 1000);
  await mkdir(join(root, '111'));
  await writeFile(join(root, '111', '1000.sav'), whole.subarray(0, whole.length - 20));
  const session = new Session(join(root, 'backups'), join(root, 'game'));
  const isReading = async () => ((await session.handle({ do: 'worlds' })) as Worlds).reading;
  await vi.waitFor(async () => expect(await isReading()).toBeUndefined());
  expect(await sorted()).toEqual({ '': ['Coal', 'Iron', 'Steel'] });
  await saveInGame({ 'Power/Coal': ['Coal'] }, 1000);
  expect(await sorted()).toEqual({ 'Power/Coal': ['Coal'], '': ['Iron', 'Steel'] });
});

it('opens no save while the game runs, and catches up once it is closed', async () => {
  await mkdir(join(root, '111'), { recursive: true });
  await writeFile(join(root, '111', 'a.sav'), madeUpSave(WORLD, { 'Power/Coal': ['Coal'] }, 1000));
  const session = new Session(join(root, 'backups'), join(root, 'game'));
  const now = async () => {
    const { worlds, reading, gameRuns } = (await session.handle({ do: 'worlds' })) as Worlds;
    return { categories: worlds[0]!.categories.map(({ name }) => name), reading, gameRuns };
  };
  vi.mocked(gameMayRun).mockClear().mockResolvedValue(true);
  await vi.waitFor(async () => expect(await now()).toEqual({ categories: [], reading: undefined, gameRuns: true }));
  // Asking again at once doesn't look again.
  await now();
  expect(gameMayRun).toHaveBeenCalledTimes(1);
  vi.mocked(gameMayRun).mockResolvedValue(false);
  await vi.waitFor(async () => expect(await now()).toEqual({ categories: ['Power'], reading: undefined, gameRuns: undefined }), { timeout: 10_000, interval: 100 });
});
