import { copyFile, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Session, type Reply, type Request } from './session';

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');
const FOUNDATION = '/Game/FactoryGame/Buildable/Building/Foundation/Build_Foundation_8x4_01.Build_Foundation_8x4_01_C';

let root: string;
let session: Session;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-helper-'));
  for (const file of await readdir(FIXTURES)) await copyFile(join(FIXTURES, file), join(root, file));
  session = new Session(join(root, 'backups'));
});
afterEach(() => rm(root, { recursive: true }));

async function ask<K extends Reply['is']>(is: K, request: Request): Promise<Extract<Reply, { is: K }>> {
  const reply = await session.handle(request);
  expect(reply.is).toBe(is);
  return reply as Extract<Reply, { is: K }>;
}
const open = (name: string) => ask('opened', { do: 'open', path: join(root, `${name}.sbp`) });
const bytes = async (name: string) => [await readFile(join(root, `${name}.sbp`)), await readFile(join(root, `${name}.sbpcfg`))];

/** Points at the floor until the foundation fits somewhere. */
async function aimAtFreeFloor() {
  for (let x = -1200; x <= 1200; x += 400)
    for (let y = -1200; y <= 1200; y += 400) {
      const aimed = await ask('aimed', { do: 'aim', type: FOUNDATION, turns: 0, point: [x, y, 0] });
      if (aimed.state !== 'blocked') return aimed;
    }
  throw new Error('No free floor');
}

describe('the Unreal helper', async () => {
  const names = (await readdir(FIXTURES)).filter((file) => file.endsWith('.sbp')).map((file) => file.slice(0, -4));

  it.each(names)('gives every part of %s a shape, and saves the same file', async (name) => {
    const { added, shapes, room } = await open(name);
    expect(added.length).toBeGreaterThan(0);
    for (const part of added) {
      expect(part.at.every(Number.isFinite)).toBe(true);
      expect(shapes[part.shape]!.length % 9).toBe(0);
      expect(shapes[part.shape]!.length).toBeGreaterThan(0);
    }
    expect(added.some(({ swatch }) => swatch?.includes('SwatchDesc_'))).toBe(true);
    expect(room.every((side) => [3200, 4000, 4800].includes(side))).toBe(true);
    await ask('saved', { do: 'save', path: join(root, 'copy.sbp') });
    expect(await bytes('copy')).toEqual(await bytes(name));
  });

  it('says which finish a part has on top of its swatch', async () => {
    const finishes = new Set<string | undefined>();
    for (const name of names) for (const { finish } of (await open(name)).added) finishes.add(finish?.split('.').pop());
    expect(finishes).toEqual(new Set([undefined, 'PaintFinishDesc_Copper_C', 'PaintFinishDesc_Shiny_C', 'PaintFinishDesc_Chrome_C']));
  });

  it('places a foundation where it aimed, and removing it gives the original file', async () => {
    const { added: before } = await open('2-3 Balancer');
    const aimed = await aimAtFreeFloor();
    const { added, removed, cost } = await ask('changed', { do: 'place' });
    expect(removed).toEqual([]);
    expect(added).toMatchObject([{ type: FOUNDATION, at: aimed.ghosts[0]!.at }]);
    // Five concrete, which the game throws at it.
    expect(cost).toEqual([{ itemPath: '/Game/FactoryGame/Resource/Parts/Cement/Desc_Cement.Desc_Cement_C', amount: 5 }]);

    await ask('saved', { do: 'save', path: join(root, 'edited.sbp') });
    const again = await open('edited');
    expect(again.added.length).toBe(before.length + 1);
    expect(again.added.find(({ id }) => id === added[0]!.id)?.at).toEqual(added[0]!.at);

    expect((await ask('changed', { do: 'remove', ids: [added[0]!.id] })).removed).toEqual([added[0]!.id]);
    await ask('saved', { do: 'save', path: join(root, 'restored.sbp') });
    expect(await bytes('restored')).toEqual(await bytes('2-3 Balancer'));
  });

  it.each(names)('clears %s in one step that can be undone, and keeps its settings', async (name) => {
    const { added } = await open(name);
    const about = await ask('about', { do: 'about' });
    const { removed, ...cleared } = await ask('changed', { do: 'clear' });
    expect(removed.sort()).toEqual(added.map(({ id }) => id).sort());
    expect(cleared).toMatchObject({ added: [], message: expect.stringContaining('Undo brings them back') });
    expect(session.blueprint.objects).toEqual([]);
    const { description, iconId, color, mark } = about;
    expect(await ask('about', { do: 'about' })).toMatchObject({ name, description, iconId, color, mark, parts: 0, isChanged: true });
    await expect(session.handle({ do: 'clear' })).rejects.toThrow('no parts');
    await expect(session.handle({ do: 'save', path: join(root, 'empty.sbp') })).rejects.toThrow('no parts');

    expect(await ask('changed', { do: 'undo' })).toMatchObject({ canUndo: false, isChanged: false });
    await ask('saved', { do: 'save', path: join(root, 'undone.sbp') });
    expect(await bytes('undone')).toEqual(await bytes(name));
  });

  it('refuses to place a part outside the room, and undoes the last change', async () => {
    await open('2-3 Balancer');
    const outside = await ask('aimed', { do: 'aim', type: FOUNDATION, turns: 0, point: [9000, 0, 0] });
    expect(outside.state).toBe('blocked');
    await expect(session.handle({ do: 'place' })).rejects.toThrow();

    await aimAtFreeFloor();
    const { added } = await ask('changed', { do: 'place' });
    const undone = await ask('changed', { do: 'undo' });
    expect(undone.removed).toEqual([added[0]!.id]);
    // The effects of building and dismantling stay away then.
    expect(undone.isReplay).toBe(true);
    await ask('saved', { do: 'save', path: join(root, 'undone.sbp') });
    expect(await bytes('undone')).toEqual(await bytes('2-3 Balancer'));
  });

  it('replaces a blueprint only when told to, and keeps the old one', async () => {
    await open('2-3 Balancer');
    const path = join(root, '2Belt Platform.sbp');
    const old = await bytes('2Belt Platform');
    await ask('exists', { do: 'save', path });
    expect(await bytes('2Belt Platform')).toEqual(old);
    await ask('saved', { do: 'save', path, replace: true });
    expect(await bytes('2Belt Platform')).toEqual(await bytes('2-3 Balancer'));
    expect((await readdir(join(root, 'backups'), { recursive: true })).filter((f) => f.endsWith('.sbp'))).toHaveLength(1);
  });

  it('asks again before it replaces a file that another program changed', async () => {
    await open('2-3 Balancer');
    const path = join(root, 'Shared.sbp');
    const save = () => session.handle({ do: 'save', path, replace: true });
    expect((await save()).is).toBe('saved');
    expect((await save()).is).toBe('saved');
    await copyFile(join(root, '2Belt Platform.sbp'), path);
    await utimes(path, new Date(), new Date(Date.now() + 5000));
    expect((await save()).is).toBe('exists');
    expect(await readFile(path)).toEqual(await readFile(join(root, '2Belt Platform.sbp')));
    expect((await save()).is).toBe('saved');
  });

  it('takes a save for no edit', async () => {
    const { added } = await open('Refinery pair');
    const id = added.find(({ type }) => type.includes('Foundation'))!.id;
    await ask('changed', { do: 'remove', ids: [id] });
    await ask('carried', { do: 'carry', ids: [added.find(({ type }) => type.includes('Refinery'))!.id], copy: false, turns: 0, point: [0, 0, 0] });
    await ask('saved', { do: 'save', path: join(root, 'Other.sbp') });
    expect(await ask('about', { do: 'about' })).toMatchObject({ name: 'Other', isChanged: false });
    // What is being carried can still be put down, or refused for its place.
    await session.handle({ do: 'drop' }).catch(({ message }) => expect(message).toContain("doesn't fit"));
    while ((await ask('changed', { do: 'undo' })).canUndo);
    expect(await ask('changed', { do: 'redo' })).toMatchObject({ isChanged: false });
    expect(await ask('about', { do: 'about' })).toMatchObject({ name: 'Other' });
  });

  it('says in plain words why a file was not saved', async () => {
    await open('2-3 Balancer');
    await expect(session.handle({ do: 'save', path: join(root, 'gone', 'x.sbp') })).rejects.toThrow("that folder isn't there");
  });

  it('draws a lift again when what it was joined to is gone', async () => {
    const { added } = await open('Refinery pair');
    const isLift = ({ type }: { type: string }) => type.includes('ConveyorLift');
    const refineries = added.filter(({ type }) => type.includes('OilRefinery')).map(({ id }) => id);
    const change = await ask('changed', { do: 'remove', ids: refineries });
    expect(change.added.filter(isLift)).toHaveLength(added.filter(isLift).length);
    expect(change.removed).toEqual(expect.arrayContaining(change.added.map(({ id }) => id)));
  });

  it('goes back and forth through edits, and says when there is something to save', async () => {
    const { added: all, canUndo, isChanged } = await open('Refinery pair');
    expect([canUndo, isChanged]).toEqual([false, false]);
    const [first, second] = all.filter(({ type }) => type.includes('Foundation')).map(({ id }) => id);
    await ask('changed', { do: 'remove', ids: [first!] });
    await ask('changed', { do: 'remove', ids: [second!] });
    expect(await ask('changed', { do: 'undo' })).toMatchObject({ canUndo: true, canRedo: true, isChanged: true });
    expect(await ask('changed', { do: 'undo' })).toMatchObject({ canUndo: false, canRedo: true, isChanged: false });
    expect((await ask('changed', { do: 'redo' })).removed).toContain(first);
    // Another edit leaves nothing to redo.
    expect((await ask('changed', { do: 'remove', ids: [second!] })).canRedo).toBe(false);
    expect(await ask('changed', { do: 'redo' })).toMatchObject({ added: [], removed: [] });
    expect((await ask('saved', { do: 'save', path: join(root, 'saved.sbp') })).isChanged).toBe(false);
  });

  it('tells the new size of the room when a change of designer is undone', async () => {
    const { room } = await open('2-3 Balancer');
    await ask('about', { do: 'settings', mark: 3 });
    expect(await ask('changed', { do: 'undo' })).toMatchObject({ room, added: [], removed: [] });
    expect((await ask('changed', { do: 'redo' })).room).toEqual([4800, 4800, 4800]);
    expect((await ask('changed', { do: 'redo' })).room).toBeUndefined();
  });

  it('shows and sets the clock speed of machines', async () => {
    const { added } = await open('Smelter row');
    const ids = added.filter(({ type }) => type.includes('Build_SmelterMk1.')).map(({ id }) => id);
    const machine = await ask('machine', { do: 'machine', id: ids[0]! });
    const { clock, recipe, recipes, power } = machine;
    expect(clock).toMatchObject({ percent: 200, shards: 2, sloops: 0, maxSloops: 1 });
    // Iron ingots at 100%: 30 a minute for 4 MW.
    expect(recipes.filter(({ group }) => group === 'Ingots').map(({ name }) => name)).toEqual(
      ['Iron Ingot', 'Copper Ingot', 'Caterium Ingot', 'Alternate: Pure Aluminum Ingot'],
    );
    const ingots = recipes.find(({ path }) => path === recipe)!;
    expect(ingots.products[0]).toMatchObject({ name: 'Iron Ingot', perMinute: 60 });
    expect(power.use).toBeCloseTo(4 * 2 ** 1.321929, 2);

    const changed = await ask('changed', { do: 'clock', ids, percent: 100 });
    expect(changed).toMatchObject({ selected: ids, done: 'Changed 3 machines.', notes: [] });
    expect((await ask('machine', { do: 'machine', id: ids[0]! })).clock).toMatchObject({ percent: 100, shards: 0 });
    expect((await ask('changed', { do: 'undo' })).selected).toEqual(ids);
    await ask('saved', { do: 'save', path: join(root, 'undone.sbp') });
    expect(await bytes('undone')).toEqual(await bytes('Smelter row'));

    const belt = added.find(({ type }) => type.includes('ConveyorBelt'))!.id;
    expect(await ask('machine', { do: 'machine', id: belt })).toMatchObject({ recipe: null, recipes: [], clock: null, sign: null });
    // Such as one of the blueprint that was open before.
    expect(await ask('machine', { do: 'machine', id: 'gone' })).toMatchObject({ id: 'gone', recipes: [], clock: null });
    expect(await ask('changed', { do: 'clock', ids: [belt], percent: 50 })).toMatchObject({ done: '', canUndo: false });
  });

  it('keeps the open blueprint when another one is missing or broken', async () => {
    await open('2-3 Balancer');
    await expect(open('No such file')).rejects.toThrow("isn't there");
    await writeFile(join(root, '2Belt Platform.sbp'), 'x');
    await expect(open('2Belt Platform')).rejects.toThrow("couldn't be read safely");
    await ask('saved', { do: 'save', path: join(root, 'kept.sbp') });
    expect(await bytes('kept')).toEqual(await bytes('2-3 Balancer'));
  });

  it('has a description of every call', async () => {
    const guide = await readFile(join(import.meta.dirname, 'README.md'), 'utf8').then((text) => text.replaceAll('\r\n', '\n'));
    const missing = Object.keys(session['calls']).filter((name) => !guide.includes(`\n### \`${name}\`\n`));
    expect(missing, 'add these to unreal/helper/README.md').toEqual([]);
  });
});
