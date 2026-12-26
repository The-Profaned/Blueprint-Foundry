import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { catalog } from '../../src/catalog';
import { movePoint, yaw } from '../../src/editor/math';
import { addPart } from '../../src/editor/operations';
import { solidOf } from '../../src/rules';
import { isBeam, isFoundation, isWire } from '../../src/rules/families';
import { Session, type Placed, type Reply, type Request } from './session';

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');

let root: string;
let session: Session;
/** What Unreal would have on screen, kept only from the replies. */
let shown: Map<string, Placed>;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-design-'));
  for (const file of await readdir(FIXTURES)) await copyFile(join(FIXTURES, file), join(root, file));
  session = new Session(join(root, 'backups'));
  shown = new Map();
});
afterEach(() => rm(root, { recursive: true }));

async function ask<K extends Reply['is']>(is: K, request: Request): Promise<Extract<Reply, { is: K }>> {
  const reply = await session.handle(request);
  expect(reply.is).toBe(is);
  if (reply.is === 'opened') shown.clear();
  if (reply.is === 'opened' || reply.is === 'changed') {
    for (const id of reply.removed) shown.delete(id);
    for (const part of reply.added) shown.set(part.id, part);
    if (reply.is === 'changed') for (const id of reply.selected ?? []) expect(shown.has(id)).toBe(true);
  }
  return reply as Extract<Reply, { is: K }>;
}
const change = (request: Request) => ask('changed', request);
const open = (name: string) => ask('opened', { do: 'open', path: join(root, `${name}.sbp`) });
const idsOf = (pattern: RegExp) => [...shown.values()].filter(({ type }) => pattern.test(type)).map(({ id }) => id);
const place = (id: string) => shown.get(id)!.at.slice(0, 3);
const everything = () => new Map([...shown].map(([id, { type, at }]) => [id, { type, at }]));

/** The file has exactly what the replies said, and undoing everything gives the original file. */
async function expectSound(name: string, steps: number) {
  const expected = everything();
  const path = join(root, 'result.sbp');
  await ask('saved', { do: 'save', path, replace: true });
  for (let i = 0; i < steps; i++) await change({ do: 'undo' });
  await ask('saved', { do: 'save', path: join(root, 'undone.sbp'), replace: true });
  expect(await readFile(join(root, 'undone.sbp'))).toEqual(await readFile(join(root, `${name}.sbp`)));
  await open('result');
  const read = everything();
  expect([...read.keys()].sort()).toEqual([...expected.keys()].sort());
  for (const [id, { type, at }] of expected) {
    expect(read.get(id)!.type).toBe(type);
    at.forEach((value, i) => expect(read.get(id)!.at[i]).toBeCloseTo(value, 2));
  }
}

/** Opens a sample and adds a beam to it, since no sample has one. */
async function openWithBeam(): Promise<[name: string, id: string]> {
  const name = '2-3 Balancer';
  await open(name);
  const beam = session.library.all().find(({ typePath }) => isBeam(typePath))!;
  const { blueprint, ids: [id] } = addPart(session.blueprint, beam, {
    translation: { x: 0, y: 0, z: 1500 }, rotation: yaw(90), scale3d: { x: 1, y: 1, z: 1 },
  });
  for (const part of session.commit(blueprint).added) shown.set(part.id, part);
  return [name, id!];
}

describe('tools for whole designs', () => {
  it('says what the parts are and could be', async () => {
    await open('Smelter row');
    const all = await ask('described', { do: 'describe' });
    expect(all.kinds.reduce((total, { count }) => total + count, 0)).toBe(shown.size);
    const [smelters] = all.recipes;
    expect(smelters).toMatchObject({ name: 'Smelter recipe', count: 3, mixed: false });
    expect(smelters!.options.map(({ path }) => path)).toContain(smelters!.recipe);
    for (const { mark, marks } of all.tiers) if (mark !== null) expect(marks).toContain(mark);

    const wires = await ask('described', { do: 'describe', ids: idsOf(/PowerLine/) });
    expect(wires.kinds).toHaveLength(1);
    expect(wires.tiers).toEqual([]);
    await expect(session.handle({ do: 'move', by: [100, 0, 0], ids: idsOf(/PowerLine/) })).rejects.toThrow();
  });

  it('treats FICSMAS power lights as the power line they are', async () => {
    await open('Smelter row');
    const { blueprint } = session;
    const lights = session.library.all().find(({ typePath }) => typePath.endsWith('Build_XmassLightsLine_C'))!.typePath;
    const objects = blueprint.objects.map((part) => (part.typePath.endsWith('Build_PowerLine_C') ? { ...part, typePath: lights } : part));
    const { added, removed } = session.commit({ ...blueprint, objects });
    for (const id of removed) shown.delete(id);
    for (const part of added) shown.set(part.id, part);
    const ids = idsOf(/XmassLightsLine/);
    expect(ids.length).toBeGreaterThan(0);

    await expect(session.handle({ do: 'exact', id: ids[0]! })).rejects.toThrow('follows the parts');
    await expect(session.handle({ do: 'move', by: [100, 0, 0], ids })).rejects.toThrow();
    const { ghosts } = await ask('carried', { do: 'carry', ids: idsOf(/SmelterMk1/), copy: false, turns: 0, point: [0, 0, 3000], fine: false, nudge: [0, 0, 0], shown: false });
    expect(ghosts!.filter(({ type }) => type === lights)).not.toHaveLength(0);
  });

  it('knows power lines by the word that Unreal looks for', () => {
    // IsPowerLine in DesignTools.h looks for it anywhere in the class path. The lights have it in their folder only.
    const named = catalog.all().filter(({ typePath }) => /PowerLine/i.test(typePath));
    expect(named.map(({ typePath }) => typePath).sort()).toEqual(catalog.all().filter(({ typePath }) => isWire(typePath)).map(({ typePath }) => typePath).sort());
    expect(named).toHaveLength(2);
  });

  it('changes tiers, keeps the parts selected under their new names, and goes back', async () => {
    await open('Smelter row');
    const belts = idsOf(/ConveyorBeltMk/);
    const { mark, marks } = (await ask('described', { do: 'describe', ids: belts })).tiers.find(({ family }) => family === 'belt')!;
    const next = marks.find((one) => one !== mark)!;
    const { selected, done } = await change({ do: 'tier', ids: belts, family: 'belt', mark: next });
    expect(done).toBe(`Changed ${belts.length} parts to Mk.${next}.`);
    expect([...selected!].sort()).toEqual(idsOf(new RegExp(`ConveyorBeltMk${next}`)).sort());

    const nothing = await change({ do: 'tier', ids: selected!, family: 'belt', mark: next });
    expect(nothing).toMatchObject({ added: [], removed: [], done: '', selected });
    expect((await change({ do: 'undo' })).selected).toEqual(belts);
    expect((await change({ do: 'redo' })).selected).toEqual(selected);
    await change({ do: 'undo' });
    // Without a selection, nothing is selected afterwards either.
    expect((await change({ do: 'tier', family: 'belt', mark: next })).selected).toEqual([]);
    await expectSound('Smelter row', 1);
  });

  it('changes recipes of one kind of machine', async () => {
    await open('Smelter row');
    const [smelters] = (await ask('described', { do: 'describe' })).recipes;
    const other = smelters!.options.find(({ path }) => path !== smelters!.recipe)!;
    const [one] = idsOf(/Smelter/);
    await change({ do: 'recipe', ids: [one!], machine: smelters!.machine, recipe: other.path });
    expect((await ask('described', { do: 'describe' })).recipes[0]).toMatchObject({ recipe: null, mixed: true });
    const { done } = await change({ do: 'recipe', machine: smelters!.machine, recipe: other.path });
    expect(done).toBe('Changed the recipe of 2 machines.');
    await expectSound('Smelter row', 2);
  });

  it('mirrors, and offers to leave out what has no mirror image', async () => {
    await open('2Belt Platform');
    const count = shown.size;
    const { done, selected } = await change({ do: 'mirror', axis: 'x', copy: true });
    expect(done).toMatch(/^Added a mirrored copy/);
    expect(shown.size).toBeGreaterThanOrEqual(count + selected!.length);
    await expectSound('2Belt Platform', 1);

    await open('Refinery pair');
    const refused = await change({ do: 'mirror', axis: 'x', copy: false });
    expect(refused).toMatchObject({ added: [], removed: [], done: '', canSkip: true });
    expect(refused.notes!.some(({ severity }) => severity === 'blocked')).toBe(true);
    expect((await change({ do: 'mirror', axis: 'x', copy: false, skipBlocked: true })).done).toMatch(/^Mirrored/);
    await expectSound('Refinery pair', 1);
  });

  it('repeats with the suggested spacing', async () => {
    await open('2Belt Platform');
    const floor = idsOf(/Foundation/).slice(0, 1);
    const { cm } = await ask('spacing', { do: 'spacing', axis: 'z', ids: floor });
    expect(cm).toBeGreaterThan(0);
    const { selected, done } = await change({ do: 'repeat', ids: floor, step: [0, 0, 1600], count: 1 });
    expect(done).toBe('Added 1 copy.');
    expect(place(selected![0]!)).toEqual([place(floor[0]!)[0], place(floor[0]!)[1], place(floor[0]!)[2]! + 1600]);
    await expectSound('2Belt Platform', 1);
  });

  it('moves and turns by typed numbers, and says which joints came apart', async () => {
    await open('Smelter row');
    const [smelter] = idsOf(/Smelter/);
    const from = place(smelter!);
    const { done, selected } = await change({ do: 'move', ids: [smelter!], by: [0, 0, 300], degrees: 90 });
    expect(selected).toEqual([smelter]);
    expect(done).toMatch(/^Moved 1 part\. \d+ belt, pipe or rail joints? came apart/);
    expect(place(smelter!)).toEqual([from[0], from[1], from[2]! + 300]);
    await expectSound('Smelter row', 1);
  });
});

describe('carrying parts', () => {
  const FOUNDATION = /Build_Foundation/;
  const carry = (request: Omit<Extract<Request, { do: 'carry' }>, 'do' | 'turns' | 'copy'> & { turns?: number; copy?: boolean }) =>
    ask('carried', { do: 'carry', turns: 0, copy: false, ...request });
  /** Applies a move the way Unreal does. */
  const moved = ([tx, ty, tz, x, y, z, w]: number[], [px, py, pz]: number[]) => {
    const at = movePoint(
      { pivot: { x: 0, y: 0, z: 0 }, rotation: { x: x!, y: y!, z: z!, w: w! }, translation: { x: tx!, y: ty!, z: tz! } },
      { x: px!, y: py!, z: pz! },
    );
    return [at.x, at.y, at.z];
  };
  const expectNear = (a: number[], b: number[]) => a.forEach((value, i) => expect(value).toBeCloseTo(b[i]!, 2));

  /** Points at the floor until the parts fit somewhere. */
  async function findRoom(ids: string[], copy: boolean, turns = 0) {
    for (let x = -1400; x <= 1400; x += 200)
      for (let y = -1400; y <= 1400; y += 200) {
        const carried = await carry({ ids, copy, turns, point: [x, y, 0] });
        if (carried.state !== 'blocked') return carried;
      }
    throw new Error('No free floor');
  }

  /** A blueprint with a lift in it, and the lift's class. */
  async function findLift(): Promise<[string, string]> {
    for (const file of await readdir(FIXTURES)) {
      if (!file.endsWith('.sbp')) continue;
      await open(file.slice(0, -4));
      const [lift] = idsOf(/ConveyorLift/);
      if (lift) return [file.slice(0, -4), shown.get(lift)!.type];
    }
    throw new Error('No lift');
  }

  it.each([false, true])('puts a machine down exactly where it was shown (copy: %s)', async (copy) => {
    await open('2-3 Balancer');
    const ids = idsOf(/Splitter|Merger/).slice(0, 1);
    const before = everything();
    const { move, held, ghosts } = await findRoom(ids, copy, 1);
    expect(ids).toContain(held);
    // Copies get their final names when they are put down, and originals keep theirs.
    if (!copy) expect(ghosts!.map(({ id }) => id)).toContain(ids[0]);
    const { selected } = await change({ do: 'drop' });
    expectNear(place(selected![0]!), moved(move, before.get(ids[0]!)!.at));
    for (const { type, at } of ghosts!) expect([...shown.values()].some((part) => part.type === type && `${part.at}` === `${at}`)).toBe(true);
    expect(shown.has(ids[0]!)).toBe(true);
    if (copy) {
      expect(selected).not.toEqual(ids);
      expect(shown.get(ids[0]!)!.at).toEqual(before.get(ids[0]!)!.at);
    }
    expect((await change({ do: 'undo' })).selected).toEqual(ids);
    await expectSound('2-3 Balancer', 0);
  });

  it.each(['Foundation_Frame_01', 'Ramp_8x2_01'])('takes parts to the right side of a %s, also when the shape that was hit lies deeper', async (name) => {
    await ask('opened', { do: 'new', mark: 3 });
    const add = (part: string, x: number, z: number) => {
      const template = session.library.all().find(({ typePath }) => typePath.endsWith(`.Build_${part}_C`))!;
      const { blueprint, ids: [id] } = addPart(session.blueprint, template, { translation: { x, y: x, z }, rotation: yaw(0), scale3d: { x: 1, y: 1, z: 1 } });
      session.commit(blueprint);
      return { id: id!, ...solidOf(template.typePath)! };
    };
    const host = add(name, 0, 1500);
    const faces = [{ hit: 1500 + host.min.z, inside: 1, normal: [0, 0, -1] }];
    if (name.startsWith('Foundation')) faces.push({ hit: 1500 + host.max.z, inside: -1, normal: [0, 0, 1] });
    for (const { id } of [add('Foundation_8x1_01', -1200, 50), add('CeilingLight', 1200, 800)])
      for (const { hit, inside, normal } of faces) {
        const at = async (deeper: number) => {
          const { move, state } = await carry({ ids: [id], point: [100, 100, hit + inside * deeper], normal, part: host.id });
          return { state, move: move.map((value) => Math.round(value * 100) / 100 + 0) };
        };
        const plain = await at(0);
        for (const deeper of [0.6, 5, 11]) expect(await at(deeper)).toEqual(plain);
      }
  });

  it('refuses a place outside the room or on top of other parts', async () => {
    await open('2Belt Platform');
    const [floor] = idsOf(FOUNDATION);
    const outside = await carry({ ids: [floor!], point: [9000, 0, 0] });
    expect(outside).toMatchObject({ state: 'blocked', problem: 'This is outside the Blueprint Designer.' });
    await expect(session.handle({ do: 'drop' })).rejects.toThrow("doesn't fit");
    // A copy that isn't moved at all stands inside the original.
    const ask = { ids: [floor!], copy: true, point: place(floor!) };
    const { move } = await carry(ask);
    const stay = await carry({ ...ask, nudge: move.slice(0, 3).map((value) => -value) });
    expect(stay).toMatchObject({ state: 'blocked', problem: 'An identical part is already here.' });
  });

  it('turns a group as one, and nudges it after snapping', async () => {
    await open('Smelter row');
    const ids = [...shown.keys()];
    const { move, held } = await carry({ ids, point: [0, 0, 0], turns: 1 });
    // Upright, and turned by a quarter.
    expectNear(move.slice(3), [0, 0, Math.SQRT1_2, Math.SQRT1_2, 1, 1, 1]);
    const nudged = await carry({ ids, held, point: [0, 0, 0], turns: 1, nudge: [100, 0, 50] });
    expectNear(nudged.move.slice(0, 3), [move[0]! + 100, move[1]!, move[2]! + 50]);
  });

  it('keeps a group on its grid, whichever part it is held by', async () => {
    await open('Beam frame');
    const ids = [...shown.keys()].filter((id) => !isFoundation(shown.get(id)!.type));
    for (const held of ids.slice(0, 40)) {
      const { move } = await carry({ ids, held, point: [130, 270, 0] });
      for (const [i, step] of [100, 100, 50].entries()) expect(Math.abs(move[i]! % step)).toBeCloseTo(0, 6);
    }
  });

  it('shows the power lines that follow, also before anything has moved', async () => {
    await open('Smelter row');
    const [smelter] = idsOf(/Smelter/);
    const carried = await carry({ ids: [smelter!], point: place(smelter!), nudge: [0, 0, 0] });
    const back = await carry({ ids: [smelter!], point: place(smelter!), nudge: carried.move.slice(0, 3).map((value) => -value) });
    for (const { ghosts } of [carried, back]) {
      expect(ghosts!.map(({ id }) => id)).toContain(smelter);
      expect(ghosts!.some(({ type }) => /PowerLine/.test(type))).toBe(true);
    }
    const nudge = carried.move.slice(0, 3).map((value) => -value);
    const same = await carry({ ids: [smelter!], point: place(smelter!), nudge, shown: true });
    expect(same).toMatchObject({ move: back.move, state: back.state, shapes: {} });
    expect(same.ghosts).toBeUndefined();
  });

  it('sends the shapes of lines again only when they change', async () => {
    await open('2-3 Balancer');
    const ids = [...shown.keys()];
    const lines = (await carry({ ids, copy: true, point: [0, 0, 0] })).shapes;
    expect(Object.keys(lines).length).toBeGreaterThan(0);
    const next = await carry({ ids, copy: true, point: [400, 0, 0], shown: true });
    expect(next.ghosts!.length).toBeGreaterThan(0);
    expect(next.shapes).toEqual({});
    // Without the ghosts on screen, everything is sent.
    expect(Object.keys((await carry({ ids, copy: true, point: [800, 0, 0] })).shapes)).toEqual(Object.keys(lines));
  });

  it('shows copied lifts joined to what is copied with them', async () => {
    const names = ['mBottomMesh', 'mTopMesh', 'mMidMesh', 'mHalfMidMesh', 'mBellowMesh'];
    const pieces = Object.fromEntries(names.map((name) => [name, `${name}.glb`]));
    const [name, lift] = await findLift();
    await writeFile(join(root, 'parts.json'), JSON.stringify({ [lift]: { pieces } }));
    session = new Session(join(root, 'backups'), undefined, root);
    await open(name);
    const looksOf = (parts: Iterable<Placed>) =>
      [...parts].filter(({ type }) => type === lift).map((part) => JSON.stringify(part.pieces)).sort();
    const before = looksOf(shown.values());
    expect(before.length).toBeGreaterThan(0);
    for (const copy of [true, false])
      expect(looksOf((await carry({ ids: [...shown.keys()], copy, point: [0, 0, 0] })).ghosts!)).toEqual(before);
  });

  it('forgets what was carried once the blueprint changes', async () => {
    await open('2-3 Balancer');
    const ids = idsOf(/Splitter|Merger/).slice(0, 1);
    await findRoom(ids, true);
    await change({ do: 'move', ids, by: [0, 0, 100] });
    await expect(session.handle({ do: 'drop' })).rejects.toThrow('Nothing is being moved.');
  });

  it('answers a carry question fast enough to follow the crosshair', async () => {
    await open('Beam frame');
    const ids = [...shown.keys()];
    await carry({ ids, copy: true, point: [0, 0, 0] });
    const started = performance.now();
    for (let i = 1; i <= 10; i++) await carry({ ids, copy: true, point: [i * 100, 0, 0] });
    const each = (performance.now() - started) / 10;
    // It took 13 ms for 182 parts when this was written.
    expect(each).toBeLessThan(200);
  });
});

describe('one part exactly', () => {
  it('puts one part exactly where it is told to', async () => {
    const name = 'Smelter row';
    await open(name);
    const [id] = idsOf(/SmelterMk1/) as [string];
    const before = await ask('exact', { do: 'exact', id });
    expect(before).toMatchObject({ at: place(id), length: null });
    const at = [before.at[0]! + 12.5, before.at[1]!, 800];
    const heading = 33;
    const { selected, done } = await change({ do: 'adjust', id, at, heading });
    expect([selected, done]).toEqual([[id], expect.stringContaining('Changed Smelter.')]);
    const after = await ask('exact', { do: 'exact', id });
    after.at.forEach((value, i) => expect(value).toBeCloseTo(at[i]!, 6));
    expect(after.heading).toBeCloseTo(heading, 6);
    // Nothing given, or the same again, is no edit.
    expect(await change({ do: 'adjust', id })).toMatchObject({ added: [], removed: [], done: '' });
    expect((await change({ do: 'adjust', id, at: [0, 0, 50_000] })).notes).not.toEqual([]);
    await expectSound(name, 2);
  });

  it('refuses an exact place that makes no sense', async () => {
    await open('Smelter row');
    const [id] = idsOf(/SmelterMk1/) as [string];
    const [wire] = idsOf(/PowerLine/) as [string];
    const refuse = (request: object, why: string) =>
      expect(session.handle({ do: 'adjust', id, ...request } as Request)).rejects.toThrow(why);
    await refuse({ at: [0, null, 0] }, "isn't a number");
    await refuse({ at: [0, 0] }, "isn't a number");
    await refuse({ heading: null }, "isn't a number");
    await refuse({ at: [1e9, 0, 0] }, 'too far');
    await refuse({ length: 500 }, 'Only beams');
    await refuse({ id: wire }, 'follows the parts');
    await refuse({ id: 'gone' }, 'gone');
    expect(await change({ do: 'undo' })).toMatchObject({ canRedo: false, isChanged: false });
  });

  it('changes the length of a beam', async () => {
    const [name, id] = await openWithBeam();
    const { length, at, heading } = await ask('exact', { do: 'exact', id });
    const { min, max } = length!;
    const shape = shown.get(id)!.shape;
    const { shapes } = await change({ do: 'adjust', id, length: 1234 });
    expect(shown.get(id)!.shape).not.toBe(shape);
    expect(Object.keys(shapes)).toContain(shown.get(id)!.shape);
    expect(await ask('exact', { do: 'exact', id })).toMatchObject({ at, heading, length: { cm: 1234 } });
    await change({ do: 'adjust', id, length: 1e6 });
    expect((await ask('exact', { do: 'exact', id })).length!.cm).toBe(max);
    await change({ do: 'adjust', id, length: -5 });
    expect((await ask('exact', { do: 'exact', id })).length!.cm).toBe(min);
    await expectSound(name, 4);
  });

  it('turns an upright beam, which has no front seen from above', async () => {
    await open('Refinery pair');
    const [id] = idsOf(/Beam_Cross/) as [string];
    for (const heading of [90, 30, -45]) {
      await change({ do: 'adjust', id, heading });
      expect((await ask('exact', { do: 'exact', id })).heading).toBeCloseTo(heading, 3);
    }
    await expectSound('Refinery pair', 3);
  });

  it('names a part on screen with every problem', async () => {
    const [, id] = await openWithBeam();
    await change({ do: 'adjust', id, at: [0, 0, 20_000] });
    const { problems } = await ask('about', { do: 'about' });
    expect(problems.map((problem) => problem.id)).toContain(id);
    for (const problem of problems) expect(shown.has(problem.id)).toBe(true);
  });
});
