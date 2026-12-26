import { copyFile, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as Patience from '../../desktop/patience';
import { swatchPath, SWATCHES } from '../../src/blueprint/swatches';
import type { HandsAction, HandsReply } from './hands';
import { Session } from './session';

const FIRST = [/PowerPoleMk1/, /PowerLine/, /ConveyorBeltMk1/, /ConveyorPole/].map((name) => ({ kind: 'part', typePath: expect.stringMatching(name) }));
const FOUNDATION = { kind: 'part' as const, typePath: '/Game/FactoryGame/Buildable/Building/Foundation/Build_Foundation_8x4_01.Build_Foundation_8x4_01_C' };

const patience = vi.hoisted(() => ({ isHeld: false }));
vi.mock('../../desktop/patience', async (original) => {
  const real = await original<typeof Patience>();
  const patientlySync = <T>(act: () => T): T => {
    if (patience.isHeld) throw Object.assign(new Error('held'), { code: 'EBUSY' });
    return real.patientlySync(act);
  };
  return { ...real, patientlySync };
});

let root: string;
beforeEach(async () => void (root = await mkdtemp(join(tmpdir(), 'unreal-hotbars-'))));
afterEach(() => {
  patience.isHeld = false;
  vi.restoreAllMocks();
  return rm(root, { recursive: true });
});

/** A run of the designer from its start. */
async function run(...actions: HandsAction[]): Promise<HandsReply> {
  const session = new Session(join(root, 'backups'), root);
  await session.handle({ do: 'new', mark: 1 });
  let reply: unknown;
  for (const action of [undefined, ...actions])
    reply = await session.handle({ do: 'hands', aim: { origin: [0, 0, 0], direction: [1, 0, 0], heading: 0 }, ...(action && { action }) });
  return reply as HandsReply;
}

it('starts with the parts that a new game has, and keeps the hotbar rows between runs', async () => {
  const slots = [...FIRST, ...Array(6).fill(null)];
  expect((await run()).slots).toEqual(slots);
  expect(await run({ type: 'hotbarUse', slot: 3 })).toMatchObject({ mode: 'build', name: 'Conveyor Pole' });
  await run({ type: 'hotbarCycle', steps: 1 }, { type: 'openMenu', tab: 'build' }, { type: 'hotbarAssign', slot: 3, item: FOUNDATION });
  expect((await run()).slots).toEqual(slots);
  expect((await run({ type: 'hotbarCycle', steps: 1 })).slots[3]).toEqual(FOUNDATION);
});

it('starts anew after a damaged file, and leaves out parts it does not know', async () => {
  const file = join(root, 'hotbars.json');
  await writeFile(file, '[[{"kind":"part","typePath":"/Game/Gone.Gone_C"},');
  expect((await run()).slots.slice(0, 4)).toEqual(FIRST);
  expect(await readFile(`${file}.damaged`, 'utf8')).toContain('Gone');
  await writeFile(file, 'null');
  expect((await run()).slots.slice(0, 4)).toEqual(FIRST);
  await writeFile(file, JSON.stringify([[{ kind: 'part', typePath: '/Game/Gone.Gone_C' }, FOUNDATION]]));
  expect((await run()).slots.slice(0, 2)).toEqual([null, FOUNDATION]);
  expect(await readFile(file, 'utf8')).toContain('Gone');
});

it('finds the materials that a slot holds under their old names', async () => {
  const slots = ['Standard', 'Coated concrete', 'Tar', 'Concrete Wall'].map((name) => ({ kind: 'swatch', id: `material:${name}` }));
  await writeFile(join(root, 'hotbars.json'), JSON.stringify([slots]));
  const names = (await run()).slots.slice(0, 4).map((slot) => slot?.kind === 'swatch' && slot.id);
  expect(names).toEqual(['FICSIT Foundation', 'Coated Concrete Foundation', 'Tar Roof', 'Concrete Wall'].map((name) => `material:${name}`));
});

it('keeps a saved blueprint, with its picture, and leaves the hands empty when its slot is used', async () => {
  const id = join(root, 'Platform.sbp');
  for (const end of ['', 'cfg']) await copyFile(`src/blueprint/fixtures/2Belt Platform.sbp${end}`, `${id}${end}`);
  const assign: HandsAction = { type: 'hotbarAssign', slot: 2, item: { kind: 'blueprint', id } };
  const { slots, mode } = await run(assign, { type: 'hotbarUse', slot: 2 });
  expect(slots[2]).toEqual({ kind: 'blueprint', id, name: 'Platform', icon: expect.stringContaining('/Game/'), color: { r: expect.any(Number), g: expect.any(Number), b: expect.any(Number), a: 1 } });
  expect(mode).toBe('look');
  // A row holds it once, as it does a part.
  expect((await run({ ...assign, slot: 5 })).slots.map((slot) => slot?.kind === 'blueprint').indexOf(true)).toBe(5);
  // Without its settings it still has a name, and without the blueprint there is nothing to keep.
  await rm(`${id}cfg`);
  expect((await run()).slots[5]).toEqual({ kind: 'blueprint', id, name: 'Platform' });
  // While the file is away, its slot looks empty, and changing another slot doesn't forget it.
  await rename(id, `${id}.away`);
  expect((await run({ type: 'hotbarAssign', slot: 7, item: FOUNDATION })).slots.slice(5, 8)).toEqual([null, null, FOUNDATION]);
  await rename(`${id}.away`, id);
  expect((await run()).slots[5]).toMatchObject({ kind: 'blueprint', id });
});

it('writes nothing over files that something held at the start, and reads them once it can', async () => {
  vi.spyOn(console, 'error').mockReturnValue();
  const [belt, copper] = [swatchPath('Slot3'), SWATCHES.find(({ id }) => id.includes('Copper'))!.id];
  await run({ type: 'hotbarAssign', slot: 8, item: FOUNDATION }, { type: 'newSwatch', group: 'pipe', swatch: copper });
  const files = () => Promise.all(['hotbars.json', 'swatches.json'].map((file) => readFile(join(root, file), 'utf8')));
  const before = await files();

  /** A run that starts while another program holds the files. */
  const startHeld = async () => {
    patience.isHeld = true;
    const held = new Session(join(root, 'backups'), root);
    await held.handle({ do: 'new', mark: 1 });
    return async (action: HandsAction) => (await held.handle({ do: 'hands', aim: { origin: [0, 0, 0], direction: [1, 0, 0], heading: 0 }, action })) as HandsReply;
  };

  const still = await startHeld();
  expect((await still({ type: 'hotbarAssign', slot: 5, item: FOUNDATION })).message).toContain("couldn't be saved");
  expect((await still({ type: 'newSwatch', group: 'foundation', swatch: belt })).message).toContain("couldn't be saved");
  // What was changed in the meantime stays on screen, and the files stay as they are.
  patience.isHeld = false;
  expect((await still({ type: 'hotbarAssign', slot: 6, item: { kind: 'swatch', id: belt } })).slots[5]).toEqual(FOUNDATION);
  await still({ type: 'newSwatch', group: 'factory', swatch: belt });
  expect(await files()).toEqual(before);

  const late = await startHeld();
  patience.isHeld = false;
  expect((await late({ type: 'hotbarAssign', slot: 6, item: { kind: 'swatch', id: belt } })).slots.slice(5)).toEqual([null, { kind: 'swatch', id: belt }, null, FOUNDATION, null]);
  await late({ type: 'newSwatch', group: 'foundation', swatch: belt });
  expect((await run()).slots[8]).toEqual(FOUNDATION);
  expect(JSON.parse((await files())[1]!)).toEqual({ pipe: copper, foundation: belt });
});

it('leaves out a material that is gone', async () => {
  const swatch = (id: string) => ({ kind: 'swatch', id });
  await writeFile(join(root, 'hotbars.json'), JSON.stringify([[swatch('material:Tar Roof'), swatch('material:Cheese')]]));
  expect((await run()).slots.slice(0, 2)).toEqual([swatch('material:Tar Roof'), null]);
});

const part = (typePath: string) => ({ kind: 'part' as const, typePath });
const concrete = (size: string) => part(`/Game/FactoryGame/Buildable/Building/Foundation/ConcreteSet/Build_Foundation_Concrete_${size}.Build_Foundation_Concrete_${size}_C`);
const material = { kind: 'swatch' as const, id: 'material:Concrete Foundation' };

it('puts the parts of a row in a material, by its slot or by name', async () => {
  const constructor = part('/Game/FactoryGame/Buildable/Factory/ConstructorMk1/Build_ConstructorMk1.Build_ConstructorMk1_C');
  const fill = [FOUNDATION, constructor, material].map((item, slot): HandsAction => ({ type: 'hotbarAssign', slot, item }));
  const changed = await run(...fill, { type: 'hotbarAssign', slot: 2 });
  expect(changed.slots.slice(0, 3)).toEqual([concrete('8x4'), constructor, material]);
  expect(changed.message).toBe('Changed 1 part in the hotbar to Concrete Foundation.');
  expect((await run()).slots[0]).toEqual(concrete('8x4'));
  // A slot with a part has no material to give, and empty hands have nothing to keep.
  expect((await run({ type: 'hotbarAssign', slot: 0 }, { type: 'hotbarAssign', slot: 5 })).slots.slice(0, 3)).toEqual([concrete('8x4'), constructor, material]);
  // The row already has the foundation in this material, so the other one stays.
  const both = await run({ type: 'hotbarAssign', slot: 1, item: FOUNDATION }, { type: 'hotbarMaterial', material: 'Concrete Foundation' });
  expect(both.slots.slice(0, 2)).toEqual([concrete('8x4'), FOUNDATION]);
  expect(both.message).toContain('Nothing');
});

it('keeps the item it is told in the hotbar, and not what is in hand', async () => {
  const { slots } = await run({ type: 'choose', item: concrete('8x1') }, { type: 'hotbarAssign', slot: 0, item: FOUNDATION }, { type: 'hotbarAssign', slot: 1 });
  expect(slots.slice(0, 2)).toEqual([FOUNDATION, concrete('8x1')]);
});

it('keeps the swatch chosen for new parts between runs', async () => {
  const [mine, foundation, copper] = [swatchPath('Slot3'), swatchPath('Slot16'), SWATCHES.find(({ id }) => id.includes('Copper'))!.id];
  const menu: HandsAction = { type: 'openMenu', tab: 'customize' };
  const { newSwatches: first } = await run(menu);
  expect(first).toMatchObject({ factory: swatchPath('Slot0'), foundation, concreteWall: swatchPath('Concrete'), pipe: swatchPath('Slot17') });
  await run({ type: 'newSwatch', group: 'foundation', swatch: mine }, { type: 'newSwatch', group: 'pipe', swatch: copper });
  expect((await run(menu)).newSwatches).toEqual({ ...first, foundation: mine, pipe: copper });
  await run({ type: 'newSwatch', group: 'foundation', swatch: foundation }, { type: 'newSwatch', group: 'pipe', swatch: 'gone' });
  expect((await run(menu)).newSwatches).toEqual({ ...first, pipe: copper });
  expect(JSON.parse(await readFile(join(root, 'swatches.json'), 'utf8'))).toEqual({ pipe: copper });
});
