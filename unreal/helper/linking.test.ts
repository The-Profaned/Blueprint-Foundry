import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { withUpdatedHeader } from '../../src/blueprint/costs';
import { blueprintIO, inGameOrder } from '../../src/blueprint/io';
import type { Blueprint, Vec3 } from '../../src/blueprint/types';
import { addSpline } from '../../src/editor/connect';
import { PartLibrary } from '../../src/editor/library';
import { NO_ROTATION } from '../../src/editor/math';
import { addPart } from '../../src/editor/operations';
import { routeRail } from '../../src/editor/routes';
import type { LinkReply, LinkRequest } from './linking';
import { Session, type Reply, type Request } from './session';

const library = new PartLibrary();
library.learnSamples();
const template = (name: string) => library.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!;
const at = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const EAST = at(1, 0, 0);

let root: string;
let session: Session;
let empty: Blueprint;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-linking-'));
  await mkdir(join(root, 'w'));
  session = new Session(join(root, 'backups'));
  await session.handle({ do: 'new', mark: 3 });
  empty = session.blueprint;
});
afterEach(async () => {
  session.close();
  await rm(root, { recursive: true });
});

const part = (blueprint: Blueprint, name: string, x: number, y: number, z: number) =>
  addPart(blueprint, template(name), { translation: at(x, y, z), rotation: NO_ROTATION, scale3d: at(1, 1, 1) }).blueprint;
const floor = (blueprint: Blueprint) => part(blueprint, 'Foundation_8x1_01', 0, 0, 50);
const line = (blueprint: Blueprint, name: string, from: Vec3, to: Vec3) =>
  addSpline(blueprint, template(name), routeRail({ position: from, heading: EAST }, { position: to, heading: EAST }), [undefined, undefined]).blueprint;

async function write(blueprint: Blueprint, name = 'piece'): Promise<string> {
  const path = join(root, 'w', `${name}.sbp`);
  const { sbp, sbpcfg } = blueprintIO.write(inGameOrder(withUpdatedHeader({ ...blueprint, name })));
  await Promise.all([writeFile(path, sbp), writeFile(`${path}cfg`, sbpcfg)]);
  return path;
}
const open = async (blueprint: Blueprint) => session.handle({ do: 'open', path: await write(blueprint) });
const link = async (more: Partial<LinkRequest> = {}) => (await session.handle({ do: 'link', side: '+x', ...more })) as LinkReply;
const texts = ({ lines }: LinkReply, is: string) => lines.filter((one) => one.is === is).map(({ text }) => text);

it('joins ends that touch, and changes nothing', async () => {
  await open(line(line(floor(empty), 'ConveyorBeltMk1', at(-400, 0, 200), at(400, 0, 200)), 'Pipeline', at(-400, 200, 200), at(400, 200, 200)));
  const before = session.blueprint;
  const reply = await link();
  expect(reply).toMatchObject({ done: '2 connections, and 0 ends left open.', state: 'valid', targets: [] });
  expect(texts(reply, 'joined').every((text) => text.endsWith('end to end'))).toBe(true);
  expect(reply.ghosts).toHaveLength(3);
  // Lines can be clicked, so they name parts that are there.
  const names = new Set(before.objects.map(({ instanceName }) => instanceName));
  expect(reply.lines.flatMap(({ partIds }) => partIds).every((id) => names.has(id))).toBe(true);
  expect(session.blueprint).toBe(before);
  expect(session.isChanged).toBe(false);
  expect(await session.handle({ do: 'undo' })).toMatchObject({ added: [], removed: [], canUndo: false });
});

it('finds what placing it in the game mode for both finds', async () => {
  const piece = line(floor(empty), 'ConveyorBeltMk1', at(-300, 0, 200), at(300, 0, 200));
  await open(piece);
  const reply = await link();
  expect(reply.lines.map(({ text }) => text)).toEqual(['Conveyor Belt Mk.1 to Conveyor Belt Mk.1, with a new belt over 2.0 m']);

  const path = await write(piece);
  await session.handle({ do: 'new', mark: 3 });
  await session.handle({ do: 'hold', path });
  await session.handle({ do: 'stamp', turns: 0, point: [0, 0, 0] });
  const built = (await session.handle({ do: 'build' })) as Extract<Reply, { is: 'changed' }>;
  const { id, at: [x, y, z] } = built.added.find(({ type }) => type.includes('Foundation'))! as { id: string; at: number[] };
  const request: Request = { do: 'stamp', turns: 0, point: [x! + 400, y!, z!], part: id, mode: 'Blueprint Snap & Auto Connect' };
  const placed = (await session.handle(request)) as Extract<Reply, { extra: unknown }>;
  const places = (ghosts: LinkReply['ghosts'], from: number[]) =>
    ghosts!.map(({ type, at }) => [type, ...at.slice(0, 3).map((value, i) => Math.round(value - from[i]!))].join()).sort();
  expect(placed.lines).toBe(1);
  expect(places(reply.ghosts, [0, 0, 50])).toEqual(places(placed.ghosts, [x!, y!, z!]));
});

it('says why ends stay open', async () => {
  const belt = line(floor(empty), 'ConveyorBeltMk1', at(-400, 0, 200), at(400, 0, 200));
  await open(belt);
  // Turned around, both let items out there.
  const facing = await link({ turns: 2 });
  expect(facing).toMatchObject({ done: '0 connections, and 2 ends left open.' });
  expect(texts(facing, 'open')[0]).toMatch(/of this one: .* is opposite, but items come out of both/);
  expect(facing.targets.slice(0, 3).map(Math.round)).toEqual([400, 0, 200]);
  expect((await link({ side: '+y' })).done).toBe('No open ends face each other there. This one has 1 at +X, 1 at -X.');

  const pipe = await write(line(floor(empty), 'Pipeline', at(-400, 0, 200), at(400, 0, 200)), 'pipe');
  expect(texts(await link({ path: pipe }), 'open')).toEqual(['Conveyor Belt Mk.1 of this one: no open belt end is opposite.', 'Pipeline Mk.1 of the second one: no open pipe end is opposite.']);
  const high = await write(line(floor(empty), 'ConveyorBeltMk1', at(0, 0, 900), at(400, 0, 900)), 'high');
  expect(texts(await link({ path: high }), 'open')[0]).toMatch(/no belt fits to the Conveyor Belt Mk\.1 opposite\. This belt climbs at/);
});

it('says in one line which ends are only too far apart', async () => {
  const wide = [-800, 0, 800].reduce((piece, x) => part(piece, 'Foundation_8x1_01', x, 0, 50), empty);
  const starts = (y: number, from = -1200) => line(wide, 'ConveyorBeltMk1', at(from, y, 200), at(from + 300, y, 200));
  // The one at the edge has an end across from it that starts 21 m further in, and the other way round.
  await open(line(starts(0), 'ConveyorBeltMk1', at(-1200, 400, 200), at(1200, 400, 200)));
  const reply = await link();
  expect(reply.done).toBe('1 connection, and 2 ends left open.');
  expect(texts(reply, 'open')).toEqual(['2 belt ends with one opposite, 21.0 m away. That is too far: Auto Connect reaches 16 m.']);

  // A track of 8 m, which the game refuses the whole blueprint for.
  await open(line(wide, 'RailroadTrack', at(-1200, 0, 100), at(400, 0, 100)));
  const short = await link();
  expect(short).toMatchObject({ done: "1 connection, and 0 ends left open. But it can't be placed there.", state: 'blocked' });
  expect(texts(short, 'blocked')).toEqual(['This track is 8 m long. The shortest allowed is 12 m.']);

  // Not of 57 m, which no belt can be.
  for (const [step, isTold] of [[2400, true], [2600, false]] as const) {
    const long = [-step, 0, step].reduce((piece, x) => part(piece, 'Foundation_8x1_01', x, 0, 50), empty);
    await open(line(long, 'ConveyorBeltMk1', at(-step - 400, 0, 200), at(-step - 100, 0, 200)));
    expect((await link()).lines.some(({ text }) => text.includes('too far')), `${step}`).toBe(isTold);
  }
});

it('counts what joins only after further clicks, and says when a better end is in the way', async () => {
  const starts = (...ys: number[]) => ys.reduce((piece, y) => line(piece, 'ConveyorBeltMk1', at(-300, y, 200), at(-200, y, 200)), floor(empty));
  await open([0, 200].reduce((piece, y) => line(piece, 'ConveyorBeltMk1', at(200, y, 200), at(300, y, 200)), floor(empty)));
  expect((await link({ path: await write(starts(0, -200), 'aside') })).done).toBe('2 connections, and 0 ends left open.');

  // The belt that is best in line starts too high up, and the other isn't tried.
  await open(line(floor(empty), 'ConveyorBeltMk1', at(200, 0, 200), at(300, 0, 200)));
  const two = line(starts(300), 'ConveyorBeltMk1', at(-300, 0, 420), at(-200, 0, 420));
  const reply = await link({ path: await write(two, 'two') });
  expect(reply.done).toBe('0 connections, and 3 ends left open.');
  expect(texts(reply, 'open').filter((text) => text.includes("The game doesn't try the next best."))).toHaveLength(1);
});

it('says that a splitter only waits for a connection', async () => {
  await open(part(floor(empty), 'ConveyorAttachmentSplitter', 0, 0, 200));
  const reply = await link();
  expect(texts(reply, 'open').some((text) => /neither is a belt, pipe or track .* A guess about the game\./.test(text))).toBe(true);
});

it('refuses what it can not check', async () => {
  await session.handle({ do: 'new', mark: 1 });
  await expect(link()).rejects.toThrow('There are no parts to link up with yet.');
  await open(floor(empty));
  await expect(link({ path: await write(empty, 'nothing') })).rejects.toThrow('"nothing" is empty.');
  expect((await link()).done).toBe('This blueprint has no open belt, pipe or track ends.');
});
