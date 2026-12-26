import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../../src/blueprint/io';
import type { Blueprint, Vec3 } from '../../src/blueprint/types';
import { catalog } from '../../src/catalog';
import { toPlacedParts } from '../../src/rules';
import { addSpline, addWire } from '../../src/editor/connect';
import { railways, trackEnds } from '../../src/editor/connectors';
import { PartLibrary } from '../../src/editor/library';
import { NO_ROTATION } from '../../src/editor/math';
import { addPart } from '../../src/editor/operations';
import { routeRail } from '../../src/editor/routes';
import { inGameOrder } from '../../src/blueprint/io';
import { withUpdatedHeader } from '../../src/blueprint/costs';
import { checkFiles } from '../../src/filecheck/check';
import { Session, type Change, type Reply, type Request } from './session';
import { boxAround } from './stamp';

const library = new PartLibrary();
library.learnSamples();
const template = (name: string) => library.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!;
const at = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const EAST = at(1, 0, 0);

let root: string;
let session: Session;
let empty: Blueprint;
beforeEach(async () => {
  railways.canBranch = true;
  root = await mkdtemp(join(tmpdir(), 'unreal-modes-'));
  await mkdir(join(root, 'w'));
  session = new Session(join(root, 'backups'));
  await ask('opened', { do: 'new', mark: 3 });
  empty = session.blueprint;
});
afterEach(() => rm(root, { recursive: true }));

async function ask<K extends Reply['is']>(is: K, request: Request): Promise<Extract<Reply, { is: K }>> {
  const reply = await session.handle(request);
  expect(reply.is).toBe(is);
  return reply as Extract<Reply, { is: K }>;
}

const floorAt = (translation: Vec3, blueprint = empty) =>
  addPart(blueprint, template('Foundation_8x1_01'), { translation, rotation: NO_ROTATION, scale3d: at(1, 1, 1) }).blueprint;
const floor = (blueprint: Blueprint, x: number, y = 0) => floorAt(at(x, y, 50), blueprint);
const line = (blueprint: Blueprint, name: string, from: Vec3, to: Vec3) =>
  addSpline(blueprint, template(name), routeRail({ position: from, heading: EAST }, { position: to, heading: EAST }), [undefined, undefined]).blueprint;

/** Takes it in hand, as saved to a file. */
async function hold(blueprint: Blueprint) {
  const path = join(root, 'w', 'piece.sbp');
  const { sbp, sbpcfg } = blueprintIO.write(inGameOrder(withUpdatedHeader({ ...blueprint, name: 'piece' })));
  await Promise.all([writeFile(path, sbp), writeFile(`${path}cfg`, sbpcfg)]);
  return ask('held', { do: 'hold', path });
}
type Mode = Extract<Request, { do: 'stamp' }>['mode'];
type Stamped = Extract<Reply, { extra: unknown }>;
const stamp = async (point: number[], mode: Mode = 'Default', more = {}) =>
  (await ask('carried', { do: 'stamp', turns: 0, point, mode, ...more })) as Stamped;
/** Puts the middle of its designer's floor there, wherever the game holds the blueprint. */
const stampAt = async ([x = 0, y = 0, z = 0]: number[], mode: Mode = 'Default') => {
  const [offX = 0, offY = 0] = (await stamp([0, 0, 0])).move!;
  return stamp([x - offX, y - offY, z], mode);
};
const floorsOf = ({ ghosts }: { ghosts?: { type: string; at: number[] }[] }) =>
  ghosts!.filter(({ type }) => type.includes('Foundation')).map(({ at }) => at.slice(0, 3).map((value) => Math.round(value * 1000) / 1000 + 0));

async function saved() {
  const path = join(root, 'w', 'result.sbp');
  await ask('saved', { do: 'save', path, replace: true });
  const [sbp, sbpcfg] = await Promise.all([readFile(path), readFile(`${path}cfg`)]);
  return checkFiles({ name: 'result', sbp, sbpcfg });
}

it('goes beside the foundation whose edge is pointed at', async () => {
  await hold(floor(floor(empty, -400), 400));
  await stamp([0, 0, 0]);
  const { added } = await ask('changed', { do: 'build' });
  const last = added.find(({ at }) => at[0] === Math.max(...added.map((one) => one.at[0]!)))!;
  const [x, y] = last.at as [number, number];
  const beside = await stamp([x + 350, y, 100], 'Default', { part: last.id });
  expect(floorsOf(beside).sort((a, b) => a[0]! - b[0]!)).toEqual([[x + 800, y, 50], [x + 1600, y, 50]]);
  expect(beside.state).not.toBe('blocked');
  // Not with Ctrl, in the middle, or where another floor goes on.
  expect(floorsOf(await stamp([x + 350, y, 100], 'Default', { part: last.id, fine: true }))[0]![2]).toBe(150);
  expect(floorsOf(await stamp([x, y, 100], 'Default', { part: last.id }))[0]![2]).toBe(150);
  expect(floorsOf(await stamp([x - 380, y, 100], 'Default', { part: last.id }))[0]![2]).toBe(150);
});

it('holds a blueprint by the middle of its box, on the floor that it was made on', async () => {
  const high = floorAt(at(800, 0, 850));
  await hold(high);
  expect(floorsOf(await stamp([0, 0, 0]))).toEqual([[0, 0, 850]]);
  expect(floorsOf(await stamp([400, 0, 0], 'Default', { turns: 1 }))).toEqual([[400, 0, 850]]);

  await hold(floor(empty, 0));
  await stamp([0, 0, 0]);
  const { added } = await ask('changed', { do: 'build' });
  const part = added[0]!.id;
  await hold(high);
  // That floor stands on the foundation, as in saved worlds.
  expect(floorsOf(await stamp([0, 0, 100], 'Default', { part }))).toEqual([[0, 0, 950]]);
  expect(floorsOf(await stamp([400, 100, 60], 'Blueprint Snap', { part }))).toEqual([[800, 0, 850]]);
  // Beside a foundation it is level with the underside. Parts under it stay under it, as downhill pieces of the railroad kit do in the game.
  await hold(floorAt(at(800, 0, -250)));
  expect(floorsOf(await stamp([400, 0, 60], 'Default', { part }))).toEqual([[800, 0, -250]]);
  // Half of 30.66 m goes up to 16 m, so its box starts 1 m before it does.
  await hold(floor(floor(empty, -1600), 666));
  expect(floorsOf(await stamp([400, 0, 60], 'Default', { part }))).toEqual([[900, 0, 50], [3166, 0, 50]]);
});

// What the game keeps for these in saved worlds: how far to both sides along x and y, and up.
it.each([
  ['2-3 Balancer', 700, 700, 680],
  ['Double rail', 2000, 900, 1100],
])('gives a blueprint the box that the game gives it: %s', async (name, x, y, z) => {
  const [sbp, sbpcfg] = await Promise.all(['sbp', 'sbpcfg'].map((end) => readFile(`src/blueprint/fixtures/${name}.${end}`)));
  const blueprint = blueprintIO.read({ name, sbp: sbp!, sbpcfg: sbpcfg! });
  const { min, max } = boxAround(blueprint, new Set(blueprint.objects.map(({ instanceName }) => instanceName)), catalog);
  expect([min, { ...max, z: Math.round(max.z * 10) / 10 }]).toEqual([at(-x, -y, 0), at(x, y, z)]);
});

// The same for pieces of the railroad kit in a saved world, by how far they reach to both sides along one axis.
it.each([
  ['a slope', [-2000, 2051], [-2000, 2000]],
  ['a turn', [-2000, -412], [-2000, -400]],
  ['the arm of a junction', [-2000, 1066.4], [-2100, 1100]],
  ['the arm of a junction, across', [-890, 1148.7], [-900, 1100]],
  ['the other arm, across', [-1148.7, 890], [-1100, 900]],
  ['the foot of a junction, across', [-1148.7, 1148.7], [-1200, 1200]],
  ['the middle of a junction, across', [-890, 1987.6], [-1000, 2000]],
])('rounds the middle and the length of a box to whole metres: %s', (_, [low = 0, high = 0], box) => {
  const blueprint = floor(floor(empty, low + 400), high - 400);
  const { min, max } = boxAround(blueprint, new Set(blueprint.objects.map(({ instanceName }) => instanceName)), catalog);
  expect([min.x, max.x]).toEqual(box);
});

it('goes against another blueprint, in line with it', async () => {
  await hold(floor(floor(empty, -400), 400));
  await stamp([-800, 0, 0]);
  const { added } = await ask('changed', { do: 'build' });
  const [first] = added;
  const [x, y] = first!.at as [number, number];
  const middle = (added[0]!.at[0]! + added[1]!.at[0]!) / 2;
  const beside = await stamp([x + 100, y + 400, 60], 'Blueprint Snap', { part: first!.id });
  expect(floorsOf(beside).map(([a, b, c]) => [a! - middle, b, c]).sort((a, b) => a[0]! - b[0]!)).toEqual([[-400, y + 800, 50], [400, y + 800, 50]]);
  expect(floorsOf(await stamp([x + 100, y, 100], 'Blueprint Snap', { part: first!.id }))[0]![2]).toBe(150);
  expect(floorsOf(await stamp([x + 100, y + 400, 60], 'Blueprint Snap', { part: first!.id, turns: 1 })).every(([a]) => Math.abs(a! - middle) < 0.01)).toBe(true);
  // It is still one after it was moved.
  await ask('changed', { do: 'move', ids: added.map(({ id }) => id), by: [0, -800, 0] });
  expect(floorsOf(await stamp([x + 100, y - 400, 60], 'Blueprint Snap', { part: first!.id }))[0]!.slice(1)).toEqual([y, 50]);
});

// The game's solid shape of a track goes on for half a metre past its end.
it.each([
  ['past one side', [450, 0, 90], [800, 0]],
  ['past two sides, more past the first', [450, 420, 90], [800, 0]],
  ['past two sides, more past the second', [420, 450, 90], [0, 800]],
])('goes against the side that a point sticks out of: %s', async (_, past, [x, y]) => {
  await hold(floor(empty, 0));
  await stamp([0, 0, 0]);
  const { added } = await ask('changed', { do: 'build' });
  const { id } = added[0]!;
  const [px, py, pz] = added[0]!.at as [number, number, number];
  // Its top is at 100, which is nearer than the side in each of them.
  const point = [px + past[0]!, py + past[1]!, pz - 50 + past[2]!];
  expect(floorsOf(await stamp(point, 'Blueprint Snap', { part: id }))).toEqual([[px + x!, py + y!, pz]]);
});

it('goes against the blueprint that stands there now, also after undo and redo', async () => {
  const place = async (blueprint: Blueprint) => {
    await hold(blueprint);
    await stamp([0, 0, 0]);
    return (await ask('changed', { do: 'build' })).added[0]!;
  };
  /** How high the next one goes on top of it. */
  const onTop = async ({ id, at: [x, y, z] }: { id: string; at: number[] }) =>
    floorsOf(await stamp([x!, y!, z! + 50], 'Blueprint Snap', { part: id }))[0]![2];
  const one = floor(empty, 0);
  const tall = addPart(one, template('Foundation_8x1_01'), { translation: at(0, 0, 150), rotation: NO_ROTATION, scale3d: at(1, 1, 1) }).blueprint;
  await place(tall);
  await ask('changed', { do: 'undo' });
  const low = await place(one);
  expect(await onTop(low)).toBe(150);
  await ask('changed', { do: 'undo' });
  await ask('changed', { do: 'redo' });
  expect(await onTop(low)).toBe(150);
  await ask('changed', { do: 'undo' });
  const high = await place(tall);
  await hold(one);
  expect(await onTop(high)).toBe(250);
  // It still counts after one of its parts was dismantled and brought back.
  await ask('changed', { do: 'remove', ids: [high.id] });
  await ask('changed', { do: 'undo' });
  expect(await onTop(high)).toBe(250);
});

it('connects belts and pipes on the second click, and leaves them open in the plain mode', async () => {
  const lines = line(line(floor(empty, 0), 'ConveyorBeltMk1', at(-300, 0, 200), at(300, 0, 200)), 'Pipeline', at(-300, 200, 200), at(300, 200, 200));
  const held = await hold(lines);
  expect(held.modes).toEqual(['Default', 'Blueprint Snap', 'Auto Connect', 'Blueprint Snap & Auto Connect']);
  await stamp([-1200, 0, 0]);
  await ask('changed', { do: 'build' });
  expect((await stamp([0, 100, 0], 'Default'))).toMatchObject({ lines: 0, extra: [] });

  const carried = await stamp([0, 100, 0], 'Auto Connect');
  expect(carried).toMatchObject({ lines: 2, locked: 0, state: 'valid' });
  expect(carried.ghosts).toHaveLength(held.parts + 2);
  expect(carried.extra.length).toBeGreaterThan(0);
  expect(await ask('locked', { do: 'build' })).toEqual({ is: 'locked', lines: 2 });
  // Moved on, but the lines hold.
  expect(await stamp([200, 100, 0], 'Auto Connect')).toMatchObject({ lines: 2, locked: 2 });
  const built = await ask('changed', { do: 'build' });
  expect(built.done).toMatch(/connected it with 2 new parts/);
  expect(await saved()).toEqual([]);
  // The next one starts without them.
  expect(await stamp([1400, 100, 0], 'Auto Connect')).toMatchObject({ locked: 0 });
});

it('connects to the belt that is best in line, and not to a nearer one', async () => {
  const [near, ahead] = [at(-300, 300, 200), at(300, 0, 200)];
  await hold(line(line(floor(empty, 0), 'ConveyorBeltMk1', near, at(-100, 300, 200)), 'ConveyorBeltMk1', ahead, at(400, 0, 200)));
  await stamp([400, 0, 0]);
  const placed = (await ask('changed', { do: 'build' })).added.map(({ id }) => id);
  const target = Math.max(...toPlacedParts(session.blueprint).filter(({ id, spline }) => spline && placed.includes(id)).map(({ transform }) => transform.translation.x));
  await hold(line(floor(empty, 0), 'ConveyorBeltMk1', at(-300, 0, 200), at(-100, 0, 200)));
  expect(await stamp([-600, 0, 0], 'Auto Connect')).toMatchObject({ lines: 1 });
  await ask('locked', { do: 'build' });
  await ask('changed', { do: 'build' });
  const added = toPlacedParts(session.blueprint).filter(({ id, spline }) => spline && !placed.includes(id));
  const ends = added.map(({ transform, spline }) => transform.translation.x + spline!.at(-1)!.location.x);
  expect(Math.max(...ends)).toBeCloseTo(target, 0);
  expect(await saved()).toEqual([]);
});

it('leaves an end open when no belt fits to its best place, as the game does', async () => {
  // A belt that starts beside the end and just ahead of it, where no belt can bend to, and one further on.
  const place = async (starts: readonly (readonly [number, number])[]) => {
    await session.handle({ do: 'new', mark: 3 });
    await hold(starts.reduce((piece, [x, y]) => line(piece, 'ConveyorBeltMk1', at(x, y, 200), at(x + 100, y, 200)), floor(empty, 0)));
    await stamp([400, 0, 0]);
    await ask('changed', { do: 'build' });
    await hold(line(floor(empty, 0), 'ConveyorBeltMk1', at(100, 0, 200), at(400, 0, 200)));
    return (await stamp([-400, 0, 0], 'Auto Connect')).lines;
  };
  expect(await place([[300, 300]])).toBe(1);
  expect(await place([[-350, 100], [300, 300]])).toBe(0);
});

it('gives a place to the end that is best for it, and what is left with the next click', async () => {
  // The first belt is in line with the one ahead, and nearer in line with the one aside than the second belt is.
  await hold(line(line(floor(empty, 0), 'ConveyorBeltMk1', at(300, 0, 200), at(400, 0, 200)), 'ConveyorBeltMk1', at(300, 200, 200), at(400, 200, 200)));
  await stamp([400, 0, 0]);
  await ask('changed', { do: 'build' });
  await hold(line(line(floor(empty, 0), 'ConveyorBeltMk1', at(-400, 0, 200), at(-300, 0, 200)), 'ConveyorBeltMk1', at(-400, -200, 200), at(-300, -200, 200)));
  expect(await stamp([-400, 0, 0], 'Auto Connect')).toMatchObject({ lines: 1, locked: 0 });
  expect(await ask('locked', { do: 'build' })).toMatchObject({ lines: 1 });
  expect(await stamp([-400, 0, 0], 'Auto Connect')).toMatchObject({ lines: 2, locked: 1 });
  expect(await ask('locked', { do: 'build' })).toMatchObject({ lines: 2 });
  await stamp([-400, 0, 0], 'Auto Connect');
  expect((await ask('changed', { do: 'build' })).done).toMatch(/2 new parts/);
  expect(await saved()).toEqual([]);
});

it('reaches as far as the game did, and refuses the blueprint when a track comes out too short', async () => {
  // The lines at the back of a blueprint tried in the game, held 32 m behind itself: 20 m between the tracks, 28 m between belts and between pipes.
  const test = ([['RailroadTrack', 0, 100, 600], ['ConveyorBeltMk1', -400, 200, -200], ['Pipeline', 400, 275, -200]] as const)
    .reduce((piece, [name, y, z, end]) => line(piece, name, at(-600, y, z), at(end, y, z)), empty);
  await hold(test);
  await stamp([1800, 0, 0]);
  await ask('changed', { do: 'build' });
  const nudged = (metres: number) => stamp([-1400, 0, 0], 'Auto Connect', { nudge: [metres * 100, 0, 0] });
  // The hologram is locked in place before anything joins, and then nudged, which is how most people do it.
  const seen = [];
  for (const metres of [0, 3, 4, 8, 9, 12]) {
    const { lines, locked, state } = await nudged(metres);
    seen.push([metres, lines, locked, state]);
  }
  expect(seen).toEqual([[0, 0, 0, 'valid'], [3, 0, 0, 'valid'], [4, 1, 0, 'valid'], [8, 1, 0, 'valid'], [9, 1, 0, 'blocked'], [12, 3, 0, 'blocked']]);
  const tooShort = 'This track is 8 m long. The shortest allowed is 12 m.';
  await expect(ask('changed', { do: 'build' })).rejects.toThrow(tooShort);

  // The same when a click held on to the track before.
  await nudged(4);
  await ask('locked', { do: 'build' });
  expect(await nudged(12)).toMatchObject({ lines: 3, locked: 1, state: 'blocked' });
  await expect(ask('changed', { do: 'build' })).rejects.toThrow(tooShort);
});

it('looks 16 m far for tracks too', async () => {
  await hold(line(empty, 'RailroadTrack', at(-600, 0, 0), at(600, 0, 0)));
  await stamp([-1500, 0, 0]);
  await ask('changed', { do: 'build' });
  const end = Math.max(...trackEnds(session.blueprint).map(({ position }) => position.x));
  const linesOver = async (gap: number) => {
    const { lines, state } = await stamp([end + 600 + gap, 0, 0], 'Auto Connect');
    return state === 'blocked' ? 'too short' : lines;
  };
  expect([await linesOver(0), await linesOver(1100), await linesOver(1200), await linesOver(1600), await linesOver(1700)]).toEqual([1, 'too short', 1, 1, 0]);
});

it('joins ends that touch without a new line', async () => {
  const held = await hold(line(floor(empty, 0), 'ConveyorBeltMk1', at(-400, 0, 200), at(400, 0, 200)));
  await stamp([-800, 0, 0]);
  await ask('changed', { do: 'build' });
  const carried = await stamp([0, 0, 0], 'Auto Connect');
  expect(carried).toMatchObject({ lines: 1, extra: [] });
  expect(carried.ghosts).toHaveLength(held.parts);
  await ask('locked', { do: 'build' });
  await ask('changed', { do: 'build' });
  const ends = session.blueprint.objects.filter(({ properties }) => properties.mConnectedComponent?.value.pathName);
  expect(ends).toHaveLength(2);
  expect(await saved()).toEqual([]);
});

it('lets tracks part on one side of a joint only', async () => {
  const joint = at(900, 0, 0);
  const [bent, straight] = [Math.sqrt(1 - 0.81), at(-600, 0, 0)];
  const ending = addSpline(line(empty, 'RailroadTrack', straight, joint), template('RailroadTrack'),
    routeRail({ position: at(-600, -400, 0), heading: at(0.9, bent, 0) }, { position: joint, heading: EAST }), [undefined, undefined]).blueprint;
  const starting = addSpline(line(empty, 'RailroadTrack', straight, joint), template('RailroadTrack'),
    routeRail({ position: straight, heading: EAST }, { position: at(900, 400, 0), heading: at(0.9, bent, 0) }), [undefined, undefined]).blueprint;
  await hold(ending);
  await stampAt([-1400, 0, 0]);
  await ask('changed', { do: 'build' });
  await hold(starting);
  const end = Math.max(...trackEnds(session.blueprint).map(({ position }) => position.x));
  const meeting = await stampAt([end + 600, 0, 0], 'Auto Connect');
  expect([meeting.lines, meeting.ghosts!.length]).toEqual([1, 3]);
  await ask('locked', { do: 'build' });
  await ask('changed', { do: 'build' });
  const controls = session.blueprint.objects.filter(({ typePath }) => typePath.endsWith('.Build_RailroadSwitchControl_C'));
  expect(controls.map(({ properties }) => properties.mControlledConnections.values.length)).toEqual([1]);
  expect(await saved()).toEqual([]);
});

it('joins only one of several tracks while branches are turned off', async () => {
  railways.canBranch = false;
  const joint = at(-600, 0, 0);
  const two = addSpline(line(empty, 'RailroadTrack', joint, at(900, 0, 0)), template('RailroadTrack'),
    routeRail({ position: joint, heading: EAST }, { position: at(900, 400, 0), heading: at(0.9, Math.sqrt(1 - 0.81), 0) }), [undefined, undefined]).blueprint;
  await hold(line(empty, 'RailroadTrack', joint, at(900, 0, 0)));
  await stamp([-1400, 0, 0]);
  await ask('changed', { do: 'build' });
  await hold(two);
  const start = Math.max(...trackEnds(session.blueprint).map(({ position }) => position.x));
  const meeting = await stampAt([start + 600, 0, 0], 'Auto Connect');
  expect([meeting.lines, meeting.ghosts!.length]).toEqual([1, 2]);
  await ask('locked', { do: 'build' });
  await ask('changed', { do: 'build' });
  expect(session.blueprint.objects.map(({ properties }) => properties.mConnectedComponents?.values.length ?? 0).filter(Boolean)).toEqual([1, 1]);
  expect(await saved()).toEqual([]);
});

it('gives tracks that part a switch control', async () => {
  const joint = at(-600, 0, 0);
  // Two tracks that start in the same place, and one that will end there.
  const two = addSpline(line(empty, 'RailroadTrack', joint, at(900, 0, 0)), template('RailroadTrack'),
    routeRail({ position: joint, heading: EAST }, { position: at(900, 400, 0), heading: at(0.9, Math.sqrt(1 - 0.81), 0) }), [undefined, undefined]).blueprint;
  await hold(line(empty, 'RailroadTrack', at(-600, 0, 0), at(900, 0, 0)));
  await stamp([-1400, 0, 0]);
  await ask('changed', { do: 'build' });
  await hold(two);
  const start = Math.max(...trackEnds(session.blueprint).map(({ position }) => position.x));
  const controls = ({ ghosts }: Stamped) => ghosts!.filter(({ type }) => type.includes('SwitchControl')).length;
  const joined = await stampAt([start + 600, 0, 0], 'Auto Connect');
  expect([joined.lines, controls(joined), joined.ghosts!.length]).toEqual([1, 1, 3]);
  // Too near for a track of 12 m.
  expect((await stampAt([start + 1100, 0, 0], 'Auto Connect')).state).toBe('blocked');
  const drawn = await stampAt([start + 1900, 0, 0], 'Auto Connect');
  expect([drawn.lines, controls(drawn), drawn.ghosts!.length]).toEqual([1, 1, 4]);
  await ask('locked', { do: 'build' });
  await ask('changed', { do: 'build' });
  expect(await saved()).toEqual([]);  await ask('changed', { do: 'undo' });
  await stampAt([start + 600, 0, 0], 'Auto Connect');
  await ask('locked', { do: 'build' });
  await ask('changed', { do: 'build' });
  expect(await saved()).toEqual([]);

  // What is marked is what goes: the control does with any of the three tracks.
  const tracks = getParts(session.blueprint).filter(({ typePath }) => typePath.includes('RailroadTrack_')).map(({ instanceName }) => instanceName);
  expect(tracks).toHaveLength(3);
  const hands = (part: string, type?: 'dismantle' | 'primary' | 'sample') =>
    ask('hands', { do: 'hands', ...(type && { action: { type } }), aim: { origin: [0, 0, 500], direction: [0, 0, -1], heading: 0, point: [0, 0, 0], part } });
  await hands(tracks[0]!, 'dismantle');
  // The control itself can't be picked or dismantled.
  const control = getParts(session.blueprint).find(({ typePath }) => typePath.includes('SwitchControl'))!.instanceName;
  expect(await hands(control, 'sample')).toMatchObject({ mode: 'dismantle', along: [] });
  expect((await hands(control, 'primary')).change).toBeUndefined();
  // E sets it to the next track.
  const isSetTo = async () => (await ask('machine', { do: 'machine', id: control })).railSwitch;
  expect(await isSetTo()).toEqual({ position: 0, count: 2 });
  const arrow = ({ added }: Change) => added.find(({ id }) => id === control)?.state;
  // Its sign points right, and then left again.
  expect(arrow(await ask('changed', { do: 'turnSwitch', id: control }))).toEqual([3]);
  expect(await isSetTo()).toEqual({ position: 1, count: 2 });
  expect(arrow(await ask('changed', { do: 'undo' }))).toEqual([2]);
  for (const track of tracks) {
    const { along } = await hands(track);
    expect(along).toHaveLength(2);
    expect((await hands(track, 'primary')).change!.removed.sort()).toEqual(along.sort());
    await ask('changed', { do: 'undo' });
  }
});

it('counts the lines that connect a blueprint as part of it, and not of the one it is connected to', async () => {
  await hold(line(line(floor(empty, 0), 'ConveyorBeltMk1', at(-300, 0, 200), at(300, 0, 200)), 'Pipeline', at(-300, 200, 200), at(300, 200, 200)));
  await stamp([-1200, 0, 0]);
  const first = (await ask('changed', { do: 'build' })).added.map(({ id }) => id).sort();
  await stamp([200, 0, 0], 'Auto Connect');
  await ask('locked', { do: 'build' });
  const second = (await ask('changed', { do: 'build' })).added.map(({ id }) => id).sort();
  expect([first.length, second.length]).toEqual([3, 5]);
  const hands = async (part: string, type?: 'dismantle' | 'nextBuildMode') =>
    (await ask('hands', { do: 'hands', ...(type && { action: { type } }), aim: { origin: [0, 0, 500], direction: [0, 0, -1], heading: 0, point: [0, 0, 100], part } })).along.sort();
  await hands(first[0]!, 'dismantle');
  expect(await hands(first[0]!, 'nextBuildMode')).toEqual(first);
  for (const part of second) expect(await hands(part)).toEqual(second);
});

it('dismantles a placed blueprint as a whole', async () => {
  await hold(floor(floor(empty, -400), 400));
  const place = async (point: number[]) => {
    await stamp(point);
    return (await ask('changed', { do: 'build' })).added.map(({ id }) => id).sort();
  };
  const [one, two] = [await place([-1600, 0, 0]), await place([-1600, 1600, 0])];
  const hands = (part: string | undefined, type?: 'dismantle' | 'nextBuildMode' | 'primary' | 'toggleFilter', multi = false) =>
    ask('hands', { do: 'hands', ...(type && { action: { type } }), aim: { origin: [0, 0, 500], direction: [0, 0, -1], heading: 0, point: [0, 0, 100], ...(part && { part }), multi } });
  const alone = await hands(one[0], 'dismantle');
  expect([alone.along, alone.buildModes, alone.buildMode]).toEqual([[one[0]], ['Default', 'Blueprint'], 0]);
  const whole = await hands(one[0], 'nextBuildMode');
  expect([whole.along.sort(), whole.buildMode, whole.skips]).toEqual([one, 1, undefined]);
  expect((await hands(one[0], 'primary')).change!.removed.sort()).toEqual(one);

  // Undo brings it back as one, and both can be marked.
  await ask('changed', { do: 'undo' });
  await hands(one[1], undefined, true);
  const both = await hands(two[0], undefined, true);
  expect([both.marked.length, both.along.length]).toEqual([2, 4]);
  await hands(undefined);
  expect((await hands(undefined, 'primary')).change!.removed.sort()).toEqual([...one, ...two].sort());
  await ask('changed', { do: 'undo' });

  // A part that belongs to none is left alone.
  await hands(undefined, 'dismantle');
  const target = { kind: 'part' as const, typePath: template('Foundation_8x1_01').typePath };
  const aim = { origin: [1200, 0, 500], direction: [0, 0, -1], heading: 0, point: [1200, -1200, 0] };
  await ask('hands', { do: 'hands', action: { type: 'choose', item: target }, aim });
  const { change } = await ask('hands', { do: 'hands', action: { type: 'primary' }, aim });
  const loose = change!.added[0]!.id;
  const skipped = await hands(loose, 'dismantle');
  expect([skipped.buildMode, skipped.skips, skipped.along]).toEqual([1, true, []]);
  expect([whole.takesBlueprint, skipped.takesBlueprint]).toEqual([true, undefined]);
  expect((await hands(loose, 'primary')).change).toBeUndefined();
  expect((await hands(one[0], 'toggleFilter')).onlyType).toBe('piece');
  expect((await hands(two[0])).along.length).toBe(2);
});

it('picks a placed blueprint with the middle button while whole ones are dismantled', async () => {
  await hold(floor(empty, 0));
  await stamp([-1600, 0, 0]);
  const part = (await ask('changed', { do: 'build' })).added[0]!.id;
  const hands = (type: 'dismantle' | 'nextBuildMode' | 'sample') =>
    ask('hands', { do: 'hands', action: { type }, aim: { origin: [0, 0, 500], direction: [0, 0, -1], heading: 0, point: [0, 0, 100], part } });
  await hands('dismantle');
  const alone = await hands('sample');
  expect([alone.mode, alone.type, alone.blueprint]).toEqual(['build', template('Foundation_8x1_01').typePath, undefined]);
  await hands('dismantle');
  await hands('nextBuildMode');
  const { mode, blueprint } = await hands('sample');
  expect([mode, (await ask('held', { do: 'hold', path: blueprint! })).name]).toEqual(['look', 'piece']);
});

it('counts what takes the place of a part as part of its placed blueprint', async () => {
  // A belt between two poles, and a power line between two others.
  let piece = line(floor(empty, 0), 'ConveyorBeltMk1', at(-350, 0, 200), at(350, 0, 200));
  const stand = (type: string, x: number, y: number) => {
    const added = addPart(piece, template(type), { translation: at(x, y, 100), rotation: NO_ROTATION, scale3d: at(1, 1, 1) });
    piece = added.blueprint;
    return { id: `${added.ids[0]}.PowerConnection`, position: at(x, y, 100) };
  };
  const [from, to] = [stand('PowerPoleMk1', -300, 300), stand('PowerPoleMk1', 300, 300)];
  stand('Stairs_Left_01', 0, -200);
  piece = addWire(piece, template('PowerLine'), from, to).blueprint;
  await hold(piece);
  await stamp([0, 0, 0]);
  const { added } = await ask('changed', { do: 'build' });
  const idOf = (type: string, parts = getParts(session.blueprint)) => parts.find(({ typePath }) => typePath.includes(`.Build_${type}`))!.instanceName;

  const aim = (part?: string, point = [0, 0, 100]) => ({ origin: [0, 0, 900], direction: [0, 0, -1], heading: 0, point, ...(part && { part }) });
  const act = (type: 'dismantle' | 'nextBuildMode' | 'primary' | 'cancel', part?: string, point?: number[]) =>
    ask('hands', { do: 'hands', action: { type }, aim: aim(part, point) });
  const build = async (type: string, part: string, point: number[]) => {
    await ask('hands', { do: 'hands', action: { type: 'choose', item: { kind: 'part', typePath: template(type).typePath } }, aim: aim(part, point) });
    const { change } = await act('primary', part, point);
    await ask('hands', { do: 'hands', action: { type: 'putAway' }, aim: aim() });
    return change!;
  };
  /** What stays when the whole blueprint goes, pointed at by this part. */
  const left = async (part: string) => {
    let mode = await act('dismantle');
    if (mode.buildMode !== 1) mode = await act('nextBuildMode');
    expect((await act('primary', part)).change).toBeDefined();
    const names = getParts(session.blueprint).map(({ typePath }) => /Build_(\w+)_C$/.exec(typePath)![1]);
    await ask('changed', { do: 'undo' });
    await act('dismantle');
    return names;
  };

  // The line itself belongs to it too.
  expect(added).toHaveLength(6);
  expect(await left(idOf('PowerLine'))).toEqual([]);

  const belt = getParts(session.blueprint).find(({ typePath }) => typePath.includes('Belt'))!;
  const { x, y, z } = belt.transform.translation;
  expect((await build('ConveyorBeltMk3', belt.instanceName, [x + 350, y, z])).removed).toEqual([belt.instanceName]);
  expect(await left(idOf('ConveyorBeltMk3'))).toEqual([]);
  expect((await build('ConveyorAttachmentSplitter', idOf('ConveyorBeltMk3'), [x + 350, y, z])).added).toHaveLength(3);
  expect(await left(idOf('ConveyorBeltMk3'))).toEqual(['ConveyorAttachmentSplitter']);

  expect((await build('PowerPoleMk2', idOf('PowerPoleMk1'), [0, 0, 100])).removed).toContain(idOf('PowerPoleMk1', added.map(({ id, type }) => ({ instanceName: id, typePath: type }) as never)));
  expect(await left(idOf('PowerPoleMk2'))).toEqual(['ConveyorAttachmentSplitter']);

  await ask('changed', { do: 'mirror', axis: 'x', copy: false, ids: getParts(session.blueprint).filter(({ typePath }) => !typePath.includes('PowerLine')).map(({ instanceName }) => instanceName) });
  expect(await left(idOf('Stairs_Right'))).toEqual(['ConveyorAttachmentSplitter']);
});

it('counts both halves of a power line that a pole goes into', async () => {
  const pole = (blueprint: Blueprint, x: number) => addPart(blueprint, template('PowerPoleMk1'), { translation: at(x, 0, 0), rotation: NO_ROTATION, scale3d: at(1, 1, 1) });
  const one = pole(empty, -800);
  const two = pole(one.blueprint, 800);
  const height = 700;
  const end = (id: string, x: number) => ({ id: `${id}.PowerConnection`, position: at(x, 0, height) });
  await hold(addWire(two.blueprint, template('PowerLine'), end(one.ids[0]!, -800), end(two.ids[0]!, 800)).blueprint);
  await stamp([0, 0, 0]);
  await ask('changed', { do: 'build' });
  const parts = () => getParts(session.blueprint);
  const wires = () => parts().filter(({ typePath }) => typePath.includes('PowerLine')).map(({ instanceName }) => instanceName);
  const [wire] = wires();
  const [x, y] = [0, parts()[0]!.transform.translation.y];
  const aim = { origin: [x, y - 500, 500], direction: [0, 1, 0], heading: 90, point: [x, y, 690], part: wire! };
  await ask('hands', { do: 'hands', action: { type: 'choose', item: { kind: 'part', typePath: template('PowerPoleMk1').typePath } }, aim });
  for (let clicks = 0; clicks < 2 && wires().length === 1; clicks++) await ask('hands', { do: 'hands', action: { type: 'primary' }, aim });
  expect(wires()).toHaveLength(2);
  expect(wires()).not.toContain(wire);
  for (const type of ['putAway', 'dismantle', 'nextBuildMode'] as const) await ask('hands', { do: 'hands', action: { type }, aim });
  for (const half of wires()) expect((await ask('hands', { do: 'hands', aim: { ...aim, part: half } })).along).toHaveLength(4);
});
