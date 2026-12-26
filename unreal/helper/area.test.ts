import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { withUpdatedHeader } from '../../src/blueprint/costs';
import { openConnections } from '../../src/augment/connections';
import { createBlueprint } from '../../src/blueprint/create';
import { blueprintIO, getParts, inGameOrder } from '../../src/blueprint/io';
import type { Blueprint, Vec3 } from '../../src/blueprint/types';
import { addSpline } from '../../src/editor/connect';
import { PartLibrary } from '../../src/editor/library';
import { NO_ROTATION } from '../../src/editor/math';
import { addPart } from '../../src/editor/operations';
import { routeCurve, routeRail } from '../../src/editor/routes';
import { toPlacedParts } from '../../src/rules';
import type { Changed, Opened } from './host';
import type { LinkReply } from './linking';
import { Session, type Request } from './session';

const library = new PartLibrary();
library.learnSamples();
const template = (name: string) => library.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!;
const at = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const EAST = at(1, 0, 0);

let root: string;
let session: Session;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-area-'));
  await mkdir(join(root, 'w'));
  session = new Session(join(root, 'data', 'backups'), join(root, 'no game'));
});
afterEach(async () => {
  session.close();
  await rm(root, { recursive: true });
});

/** A track over a floor. The floor is as long as the track, unless that is said. */
function straight(length = 1600, more = false): Blueprint {
  let blueprint = createBlueprint('Straight', 3);
  for (let x = -length / 2 + 400; x < length / 2; x += 800)
    blueprint = addPart(blueprint, template('Foundation_8x1_01'), { translation: at(x, 0, 50), rotation: NO_ROTATION, scale3d: at(1, 1, 1) }).blueprint;
  if (more) blueprint = addPart(blueprint, template('Foundation_8x1_01'), { translation: at(0, 800, 50), rotation: NO_ROTATION, scale3d: at(1, 1, 1) }).blueprint;
  const ends = [-length / 2, length / 2].map((x) => ({ position: at(x, 0, 100), heading: EAST }));
  return addSpline(blueprint, template('RailroadTrack'), routeRail(ends[0]!, ends[1]!), [undefined, undefined]).blueprint;
}
async function write(blueprint: Blueprint, name = 'Straight'): Promise<string> {
  const path = join(root, 'w', `${name}.sbp`);
  const { sbp, sbpcfg } = blueprintIO.write(inGameOrder(withUpdatedHeader({ ...blueprint, name })));
  await Promise.all([writeFile(path, sbp), writeFile(`${path}cfg`, sbpcfg)]);
  return path;
}
const area = async () => (await session.handle({ do: 'area' })) as Opened;
const links = async () => (await session.handle({ do: 'links' })) as LinkReply;
const both = 'Blueprint Snap & Auto Connect' as const;
/** Places it at a point, against the blueprint that stands there if there is one. */
async function place(path: string, x: number, mode: typeof both | 'Blueprint Snap' = both) {
  await session.handle({ do: 'hold', path });
  // The floor at its end, so that the side is what is pointed at.
  const near = getParts(session.blueprint).filter(({ typePath }) => typePath.includes('Foundation')).sort((a, b) => b.transform.translation.x - a.transform.translation.x)[0];
  const aim: Request = { do: 'stamp', turns: 0, point: [x, 0, near ? 50 : 0], mode, ...(near && { part: near.instanceName }) };
  expect(await session.handle(aim)).toMatchObject({ is: 'carried', state: 'valid' });
  if (((await session.handle({ do: 'build' })) as { is: string }).is === 'locked') {
    await session.handle(aim);
    await session.handle({ do: 'build' });
  }
}
const places = () => getParts(session.blueprint).map(({ typePath, transform: { translation: { x, y, z } } }) => [typePath, x, y, z].join()).sort();

it('joins a row of tracks, lists what links up, and is there again the next time', async () => {
  const path = await write(straight());
  const file = await readFile(path);
  expect(await area()).toMatchObject({ is: 'opened', isArea: true, isChanged: false, room: [120000, 120000, 120000] });
  await expect(links()).rejects.toThrow('Place some saved blueprints here first.');
  await place(path, 0);
  await place(path, 800);
  await place(path, 2400);
  expect(session.isChanged).toBe(false);
  const reply = await links();
  expect(reply.done).toBe("3 blueprints, 2 connections between them, and 0 ends that could meet but don't.");
  expect(reply.lines).toMatchObject([
    { is: 'joined', text: '2 × Railway of "Straight" to Railway of "Straight"' },
    { is: 'open', text: '2 × Nothing is near these ends' },
  ]);
  expect(reply.targets).toHaveLength(6);

  const stood = places();
  await session.handle({ do: 'new', mark: 1 });
  session.close();
  session = new Session(join(root, 'data', 'backups'), join(root, 'no game'));
  expect(await area()).toMatchObject({ message: 'The open area, with 3 blueprints.' });
  expect(places()).toEqual(stood);
  expect((await links()).done).toBe(reply.done);
  // What stands there is known as placed blueprints, so the next one snaps to it.
  await place(path, 4000);
  expect((await links()).done).toMatch(/^4 blueprints, 3 connections/);
  // Nothing was written to the files or beside them.
  expect(await readFile(path)).toEqual(file);
  expect((await readdir(join(root, 'w'))).sort()).toEqual(['Straight.sbp', 'Straight.sbpcfg']);
});

it('shows an edited file in its new form, in the same place', async () => {
  const path = await write(straight());
  await area();
  await place(path, 0);
  await place(path, 800);
  const before = places();
  await write(straight(1600, true));
  await area();
  // A floor more at one side of each moves nothing else.
  expect(places().filter((one) => !before.includes(one))).toHaveLength(2);
  expect(before.every((one) => places().includes(one))).toBe(true);
  await write(straight());
  await session.handle({ do: 'clear' });
  await write(straight(3200));
  await place(path, 0);
  await place(path, 1600);
  await write(straight());
  await area();
  // Now they are 16 m apart, which a new track goes over.
  expect(getParts(session.blueprint).filter(({ typePath }) => typePath.includes('RailroadTrack'))).toHaveLength(3);
});

it('follows undo, dismantling and moving, and waits for a file that is away', async () => {
  const path = await write(straight());
  await area();
  await place(path, 0);
  await place(path, 800);
  await session.handle({ do: 'undo' });
  expect(await area()).toMatchObject({ message: 'The open area, with 1 blueprint.' });
  await session.handle({ do: 'move', by: [0, 800, 0] });
  const moved = places();
  await area();
  expect(places()).toEqual(moved);

  await rename(path, `${path}.away`);
  expect((await area()).message).toContain('aren\'t shown: "Straight"');
  await session.handle({ do: 'new', mark: 1 });
  await rename(`${path}.away`, path);
  await area();
  expect(places()).toEqual(moved);
});

it('says why ends stay apart', async () => {
  const path = await write(straight());
  await area();
  await place(path, 0);
  await place(path, 800, 'Blueprint Snap');
  const reply = await links();
  expect(reply.done).toBe("2 blueprints, 0 connections between them, and 2 ends that could meet but don't.");
  expect(reply.lines[0]!.text).toContain('Auto Connect was off');
  expect(reply.lines[0]!.partIds).toHaveLength(2);
});

it("isn't saved as a blueprint, nor turned into a designer", async () => {
  await area();
  await place(await write(straight()), 0);
  await expect(session.handle({ do: 'save', path: join(root, 'w', 'Area.sbp') })).rejects.toThrow('only for trying blueprints out');
  await expect(session.handle({ do: 'settings', mark: 3 } as never)).rejects.toThrow('no size to choose');
  // Leaving it changes nothing in it.
  const file = join(root, 'data', 'area.json');
  const kept = await readFile(file, 'utf8');
  const { name } = (await session.handle({ do: 'new', mark: 1 })) as Opened;
  expect(name).toBe('New blueprint');
  const { is } = (await session.handle({ do: 'undo' })) as Changed;
  expect(is).toBe('changed');
  expect(await readFile(file, 'utf8')).toBe(kept);
});

it('puts open ends exactly together, also after a turn of a few degrees and up a hill', async () => {
  const way = (turn: number, climb: number) => at(Math.cos(turn) * Math.cos(climb), Math.sin(turn) * Math.cos(climb), Math.sin(climb));
  const track = (name: string, end: Vec3, from: Vec3, to: Vec3) => write(addSpline(createBlueprint(name, 3), template('RailroadTrack'),
    routeRail({ position: at(-1000, 0, 100), heading: from }, { position: end, heading: to }), [undefined, undefined]).blueprint, name);
  const bend = await track('Bend', at(1000, 87, 100), EAST, way(Math.PI / 36, 0));
  const start = await track('Hill start', at(1000, 0, 300), EAST, way(0, 0.2));
  const slope = await track('Slope', at(1000, 0, 100 + 2000 * Math.tan(0.2)), way(0, 0.2), way(0, 0.2));
  await area();
  /** One click each, because no line has to be chosen. Points at the last end in the row. */
  const put = async (path: string, turns = 0) => {
    const mode = 'End to End (only here)' as const;
    expect(await session.handle({ do: 'hold', path })).toMatchObject({ modes: [mode, 'Default', 'Blueprint Snap', 'Auto Connect', both] });
    const ends = openConnections(session.blueprint).sort((a, b) => b.position.x - a.position.x);
    const { x, y, z } = ends[0]?.position ?? at(0, 0, 0);
    const reply = (await session.handle({ do: 'stamp', turns, point: [x, y, z], mode })) as unknown as { state: string; lines: number; move: number[] };
    expect(reply.state).toBe('valid');
    expect(await session.handle({ do: 'build' })).toMatchObject({ is: 'changed' });
    return { lines: reply.lines, turned: Math.round((2 * Math.asin(reply.move[5]!) * 180) / Math.PI) };
  };
  await put(bend);
  expect(await put(bend)).toEqual({ lines: 1, turned: 5 });
  expect(await put(start)).toEqual({ lines: 1, turned: 10 });
  expect(await put(slope)).toEqual({ lines: 1, turned: 10 });
  expect((await links()).done).toBe('4 blueprints, 3 connections between them, and 0 ends that could meet but don\'t.');
  // The wheel takes its other end, so it comes from there.
  expect(await put(slope, 1)).toMatchObject({ lines: 0 });
  // A level start on a slope is a kink, which the game wouldn't join.
  await session.handle({ do: 'undo' });
  expect(await put(bend)).toEqual({ lines: 0, turned: 10 });
  const stood = places();
  await area();
  expect(places()).toEqual(stood);
});

it('lines up both tracks of a pair, whichever of them is pointed at', async () => {
  const along = (y: number) => [-800, 800].map((x) => ({ position: at(x, y, 100), heading: EAST }));
  const pair = [0, 600].reduce((blueprint, y) => addSpline(blueprint, template('RailroadTrack'), routeRail(along(y)[0]!, along(y)[1]!), [undefined, undefined]).blueprint, createBlueprint('Pair', 3));
  await area();
  await session.handle({ do: 'hold', path: await write(pair, 'Pair') });
  const mode = 'End to End (only here)' as const;
  await session.handle({ do: 'stamp', turns: 0, point: [0, 0, 0], mode });
  await session.handle({ do: 'build' });
  for (const { position: { x, y, z } } of openConnections(session.blueprint))
    expect(await session.handle({ do: 'stamp', turns: 0, point: [x, y, z], mode })).toMatchObject({ state: 'valid', lines: 2, locked: 2 });
});

it('says that ends are too far apart, unless one within reach is there too', async () => {
  const path = await write(straight());
  await area();
  const put = async (x: number) => {
    await session.handle({ do: 'hold', path });
    await session.handle({ do: 'stamp', turns: 0, point: [x, 0, 0], mode: 'Default' });
    await session.handle({ do: 'build' });
  };
  const open = async () => (await links()).lines.filter(({ is }) => is === 'open').map(({ text }) => text).join('\n');
  await put(0);
  await put(4000);
  expect(await open()).toMatch(/2 track ends with one opposite, 24\.0 m away\. That is too far: Auto Connect reaches 16 m\.$/);
  // In between, 4 m from both.
  await put(2000);
  expect(await open()).not.toContain('too far');
});

it('says that pieces of track are too close for a new one between them, also after an edit', async () => {
  const path = await write(straight(2400));
  const short = 'This track is 8 m long. The shortest allowed is 12 m.';
  await area();
  const put = async (x: number, mode: 'Default' | 'Auto Connect') => {
    await session.handle({ do: 'hold', path });
    return session.handle({ do: 'stamp', turns: 0, point: [x, 0, 0], mode });
  };
  await put(0, 'Default');
  await session.handle({ do: 'build' });
  await put(2400, 'Auto Connect');
  // They touch, so the first click fixes the joint, and the second builds.
  await session.handle({ do: 'build' });
  await session.handle({ do: 'build' });
  expect((await links()).done).toMatch(/^2 blueprints, 1 connection/);
  await write(straight());
  await area();
  const edited = await links();
  expect(edited).toMatchObject({ state: 'blocked' });
  expect(edited.lines.map(({ text }) => text)).toContain(short);

  await session.handle({ do: 'clear' });
  await put(0, 'Default');
  await session.handle({ do: 'build' });
  expect(await put(2400, 'Auto Connect')).toMatchObject({ state: 'blocked', problem: short });
  await put(2400, 'Default');
  await session.handle({ do: 'build' });
  expect((await links()).lines[0]!.text).toContain('only 8.0 m away. No track is shorter than 12 m');
});

it('brings back a line that was fixed by a click before the blueprint moved on', async () => {
  const belt = addSpline(createBlueprint('Belt', 3), template('ConveyorBeltMk1'),
    routeCurve({ position: at(-400, 0, 100), heading: EAST }, { position: at(400, 0, 100), heading: EAST })!, [undefined, undefined]).blueprint;
  const path = await write(belt, 'Belt');
  await area();
  const stamp = (x: number, y: number, mode: 'Default' | 'Auto Connect') => session.handle({ do: 'stamp', turns: 0, point: [x, y, 0], mode });
  for (const y of [0, 800]) {
    await session.handle({ do: 'hold', path });
    await stamp(0, y, 'Default');
    await session.handle({ do: 'build' });
  }
  await session.handle({ do: 'hold', path });
  await stamp(1800, 0, 'Auto Connect');
  expect(await session.handle({ do: 'build' })).toMatchObject({ is: 'locked' });
  // The other belt is nearer now, but the line stays where it was fixed.
  await stamp(1800, 700, 'Auto Connect');
  expect(await session.handle({ do: 'build' })).toMatchObject({ is: 'changed' });
  const lines = () => toPlacedParts(session.blueprint).map(({ transform, spline }) => JSON.stringify([transform.translation, spline?.map(({ location }) => location)])).sort();
  const built = lines();
  expect(built).toHaveLength(4);
  session.close();
  session = new Session(join(root, 'data', 'backups'), join(root, 'no game'));
  await area();
  expect(lines()).toEqual(built);
});

it('puts a blueprint on the ground in End to End, away from any end', async () => {
  const path = await write(straight());
  const mode = 'End to End (only here)' as const;
  await area();
  await place(path, 0);
  await session.handle({ do: 'hold', path });
  const part = getParts(session.blueprint)[0]!.instanceName;
  expect(await session.handle({ do: 'stamp', turns: 0, point: [0, 5000, 0], mode })).toMatchObject({ state: 'valid', lines: 0, move: [0, 5000, 0, 0, 0, 0, 1, 1, 1, 1] });
  // On the ground near an end, or anywhere on the other one.
  expect(await session.handle({ do: 'stamp', turns: 0, point: [1500, 0, 0], mode })).toMatchObject({ lines: 1 });
  expect(await session.handle({ do: 'stamp', turns: 0, point: [10, 0, 100], part, mode })).toMatchObject({ lines: 1 });
});

it('brings back a line at a place where another blueprint has an end for the other way', async () => {
  const belt = addSpline(createBlueprint('Belt', 3), template('ConveyorBeltMk1'),
    routeCurve({ position: at(-400, 0, 100), heading: EAST }, { position: at(400, 0, 100), heading: EAST })!, [undefined, undefined]).blueprint;
  const path = await write(belt, 'Belt');
  await area();
  // The first one runs the other way, right where the second one is.
  for (const [turns, x, mode] of [[2, 0, 'Default'], [0, 0, 'Default'], [0, 1800, 'Auto Connect']] as const) {
    await session.handle({ do: 'hold', path });
    await session.handle({ do: 'stamp', turns, point: [x, 0, 0], mode });
    if ((await session.handle({ do: 'build' })).is === 'locked') await session.handle({ do: 'build' });
  }
  const lines = () => toPlacedParts(session.blueprint).map(({ transform, spline }) => JSON.stringify([transform.translation, spline?.map(({ location }) => location)])).sort();
  const built = lines();
  expect(built).toHaveLength(4);
  await area();
  expect(lines()).toEqual(built);
});
