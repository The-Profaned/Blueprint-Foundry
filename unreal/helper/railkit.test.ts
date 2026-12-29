import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { getSettings } from '../../src/blueprint/settings';
import { blueprintIO } from '../../src/blueprint/io';
import { checkFiles } from '../../src/filecheck/check';
import { KitMaker, describe } from '../../src/railkit/kit';
import type { Blueprint, Vec3 } from '../../src/blueprint/types';
import { freeConnectors } from '../../src/editor/connectors';
import { removeParts } from '../../src/editor/operations';
import { ZERO, add, inverse, rotate, subtract, toWorld, yawOf } from '../../src/editor/math';
import { endsTo, madeStraight, templates } from '../../src/railkit/straights';
import { toPlacedParts } from '../../src/rules';
import { isTrack } from '../../src/rules/families';
import { scale } from '../../src/rules/geometry';
import { Session, type Reply, type Request } from './session';

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');
let root: string;
let world: string;
let session: Session;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-railkit-'));
  world = join(root, 'w');
  await mkdir(world);
  for (const end of ['sbp', 'sbpcfg']) await copyFile(join(FIXTURES, `Double rail.${end}`), join(world, `Double rail.${end}`));
  session = new Session(join(root, 'backups'));
});
afterEach(() => {
  session.close();
  return rm(root, { recursive: true });
});

async function ask<K extends Reply['is']>(is: K, request: Request): Promise<Extract<Reply, { is: K }>> {
  const reply = await session.handle(request);
  expect(reply.is).toBe(is);
  return reply as Extract<Reply, { is: K }>;
}
const open = () => ask('opened', { do: 'open', path: join(world, 'Double rail.sbp') });
const check = async (path: string) => checkFiles({ name: 'x', sbp: await readFile(path), sbpcfg: await readFile(`${path}cfg`) });

it('makes a kit from the open straight and shows its pieces', async () => {
  const opened = await open();
  const kit = await ask('kit', { do: 'kit' });
  expect(kit).toMatchObject({ straight: { length: 4000, tracks: 2 }, mark: 2 });
  expect(kit.slope).toBe(14);
  expect(new Set(kit.pieces.map(({ group }) => group))).toEqual(new Set(kit.groups));
  const turn = kit.pieces.find(({ id }) => id === 'turn-left-5-short')!;
  expect(turn).toMatchObject({ name: 'Turn left 5 short', state: 'ready', parts: expect.any(Number) });
  expect(turn.cost.length).toBeGreaterThan(0);
  const small = await ask('kit', { do: 'kit', mark: 1 });
  expect(small.pieces.find(({ id }) => id === 'split-left')).toMatchObject({ state: 'impossible', message: expect.any(String), parts: 0, cost: [] });
  await expect(session.handle({ do: 'kitPiece', id: 'split-left' })).rejects.toThrow("doesn't fit");
  await ask('kit', { do: 'kit' });

  const shown = await ask('kitPiece', { do: 'kitPiece', id: 'turn-left-5-short' });
  expect(shown.added).toHaveLength(turn.parts);
  expect(shown.room).toEqual(opened.room);
  const known = new Set(opened.added.map(({ id }) => id));
  expect(shown.added.filter(({ id }) => known.has(id))).toEqual([]);
  expect(shown.added.every(({ shape }) => shape in shown.shapes || shape in opened.shapes)).toBe(true);

  const large = await ask('kit', { do: 'kit', mark: 3, slope: 10, turns: [5] });
  expect(large.mark).toBe(3);
  expect(large.slope).toBeLessThanOrEqual(10);
  // A junction is larger than any designer, so it doesn't matter for which one the kit is.
  const crossing = large.pieces.find(({ id }) => id === 'crossing')!;
  expect(crossing.parts).toBeGreaterThan(0);
  expect((await ask('kitPiece', { do: 'kitPiece', id: 'crossing' })).room).toEqual([7200, 7200, 7200]);
  // It is still what was open, unchanged.
  expect((await ask('changed', { do: 'undo' })).isChanged).toBe(false);
});

it('previews and writes the matching single kit and switches back to the untouched dual', async () => {
  await open();
  const kit = await ask('kit', { do: 'kit', singleTrack: true, turns: [5] });
  expect(kit.straight).toMatchObject({ tracks: 1, length: 4000 });
  const ids = ['straight-long', 'bend-left-45', 'bend-right-45', 'turn-right-5-short'];
  const shown = await ask('kitPiece', { do: 'kitPiece', id: 'straight-long' });
  expect(shown.added).toHaveLength(25);
  const saved = await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Station', ids });
  expect(saved.paths).toHaveLength(ids.length);
  for (const path of saved.paths) {
    expect(await check(path)).toEqual([]);
    expect(freeConnectors(await session.read(path), 'rail')).toHaveLength(2);
  }
  const dual = await ask('kit', { do: 'kit', turns: [5] });
  expect(dual.straight.tracks).toBe(2);
  expect(dual.pieces.find(p => p.id === 'single-merge-right-45')?.parts).toBeGreaterThan(0);
  expect((await ask('changed', { do: 'undo' })).isChanged).toBe(false);
});

it('previews and saves a one-way road and restores the full deck on switching back', async () => {
  const base = madeStraight({ tracks: 2, mark: 2, isPlain: true });
  const ids = new Set(toPlacedParts(base).filter(p => isTrack(p.typePath)).map(p => p.id));
  const files = blueprintIO.write(removeParts(base, ids));
  const path = join(world, 'Highway.sbp');
  await writeFile(path, files.sbp);
  await writeFile(path + 'cfg', files.sbpcfg);
  await ask('opened', { do: 'open', path });
  const full = await ask('kit', { do: 'kit', turns: [5] });
  expect(full.straight).toEqual({ tracks: 0, length: 4000, width: 1600 });
  const narrow = await ask('kit', { do: 'kit', turns: [5], oneWay: true });
  expect(narrow.straight.width).toBe(800);
  expect((await ask('kitPiece', { do: 'kitPiece', id: 'straight-long' })).added).toHaveLength(7);
  const out = await ask('kitSaved', { do: 'saveKit', folder: world, name: 'One-way', ids: ['straight-long', 'hill-up', 'split-left'] });
  expect(out.paths).toHaveLength(3);
  for (const saved of out.paths) {
    expect(await check(saved)).toEqual([]);
    expect(toPlacedParts(await session.read(saved)).some(p => isTrack(p.typePath))).toBe(false);
  }
  await ask('kit', { do: 'kit', turns: [5] });
  expect((await ask('kitPiece', { do: 'kitPiece', id: 'straight-long' })).added).toHaveLength(12);
  expect((await ask('changed', { do: 'undo' })).isChanged).toBe(false);
});

it('snaps saved roads through turns, grade changes, junctions and one-way branches', async () => {
  const base = madeStraight({ tracks: 2, mark: 2, isPlain: true });
  const ids = new Set(toPlacedParts(base).filter(p => isTrack(p.typePath)).map(p => p.id));
  const files = blueprintIO.write(removeParts(base, ids));
  const path = join(world, 'Road.sbp');
  await writeFile(path, files.sbp);
  await writeFile(path + 'cfg', files.sbpcfg);
  await ask('opened', { do: 'open', path });
  for (const oneWay of [false, true]) {
    await ask('kit', { do: 'kit', turns: [5], oneWay });
    await ask('kitSaved', { do: 'saveKit', folder: world, name: oneWay ? 'Lane' : 'Road' });
  }
  // A pad's local +X points out. Use the same aim and nudges as the player,
  // then measure the joint after placing the pieces in the open area.
  type Pad = ReturnType<typeof toPlacedParts>[number];
  const end = (pad: Pad, y = 0) => toWorld(pad.transform, { x: 200, y, z: 0 });
  async function place(name: string, pad?: Pad, row = 0) {
    const path = join(world, name + '.sbp');
    await ask('held', { do: 'hold', path });
    const { description } = getSettings(await session.read(path));
    const [, how, meters, side] = /(Point|nudge it) (\d+) m to the (left|right)/.exec(description ?? '') ?? [];
    const by = side ? Number(meters) * (side === 'left' ? -100 : 100) : 0;
    const { x, y, z } = pad ? end(pad, how === 'Point' ? by : 0) : { ...ZERO, y: row };
    const nudge = pad && how === 'nudge it' ? rotate(pad.transform.rotation, { x: 0, y: by, z: 0 }) : ZERO;
    const aim = { do: 'stamp' as const, turns: 0, point: [x, y, z], part: pad?.id, mode: 'Auto Connect' as const };
    await ask('carried', { ...aim, nudge: [nudge.x, nudge.y, nudge.z] });
    const before = new Set(session.blueprint.objects.map(p => p.instanceName));
    await session.handle({ do: 'build' });
    const added = toPlacedParts(session.blueprint).filter(p => !before.has(p.id));
    const ports = added.slice(/One-way/.test(name) ? -3 : /crossing/.test(name) ? -4 : -2);
    expect(ports.every(p => /QuarterPipeMiddle/.test(p.typePath)), name).toBe(true);
    const [start, out] = /merge/.test(name) ? [ports[1]!, ports[0]!] : [ports[0]!, ports[1]!];
    if (pad) {
      const gap = subtract(end(start), end(pad));
      expect(Math.hypot(gap.x, gap.y, gap.z), name).toBeLessThan(0.5);
    }
    return { out, branch: ports[2]! };
  }
  await ask('opened', { do: 'area' });
  let { out } = await place('Road Straight long');
  for (const piece of ['Bend right 45', 'Bend left 45', 'Hill up start', 'Hill up', 'Hill up end',
    'Hill down start', 'Hill down', 'Hill down end', '4 way crossing', 'Straight long'])
    out = (await place('Road ' + piece, out)).out;
  expect(end(out).z).toBeCloseTo(50, 2);
  for (const angle of [45, 90]) {
    const exit = await place('Road One-way exit right ' + angle, undefined, -angle * 400);
    const main = await place('Road Straight long', exit.out);
    const merge = await place('Road One-way merge right ' + angle, main.out);
    await place('Road Straight long', merge.out);
    if (angle === 45) {
      const bend = await place('Lane Bend left 45', exit.branch);
      expect(end(bend.out).y - end(exit.out).y).toBeCloseTo(1800, 1);
      await place('Lane Straight short', bend.out);
      await place('Lane Bend right 45', merge.branch);
    } else {
      await place('Lane Straight long', exit.branch);
      await place('Lane Straight long', merge.branch);
    }
  }
}, 60_000);

it('makes pieces from the straight as it is now', async () => {
  const { added } = await open();
  await ask('kit', { do: 'kit', turns: [5] });
  const before = await ask('kitPiece', { do: 'kitPiece', id: 'turn-left-5-short' });
  const beam = added.find(({ type }) => /Beam/.test(type))!;
  await ask('changed', { do: 'remove', ids: [beam.id] });
  const after = await ask('kitPiece', { do: 'kitPiece', id: 'turn-left-5-short' });
  expect(after.added.length).toBeLessThan(before.added.length);
  await expect(session.handle({ do: 'kitPiece', id: 'turn-left-10-short' })).rejects.toThrow('no such piece');
});

it('saves the pieces, and again after a change, but never over a file of the player', async () => {
  await open();
  const kit = await ask('kit', { do: 'kit', turns: [5] });
  const saved = await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Main' });
  expect(saved.exists).toEqual([]);
  expect(saved.paths).toHaveLength(kit.pieces.filter(({ state }) => state !== 'impossible').length);
  expect(saved.paths).toContain(join(world, 'Main Turn left 5 short.sbp'));
  for (const path of saved.paths) expect(await check(path)).toEqual([]);
  // In the game, only the description can still say how a piece is used.
  for (const { name, message, state } of kit.pieces) {
    if (state === 'impossible') continue;
    const { description } = getSettings(await session.read(join(world, `Main ${name}.sbp`)));
    if (message) expect(message.startsWith(description)).toBe(true);
    else expect(description.replace(/ Point .* what it snaps to(, and nudge it \d+ m to the (left|right))?\.$/, '')).toBe(`${name}, made from Main.`);
    expect(description).toMatch(/^.{10,199}\.$/);
    if (/middle/.test(name)) expect(description).toContain('Place it first');
  }

  const ids = ['turn-left-5-short', 'hill-up'];
  const [left, hill] = [join(world, 'Main Turn left 5 short.sbp'), join(world, 'Main Hill up.sbp')];
  expect(await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Main', ids })).toMatchObject({ paths: [left, hill], exists: [] });
  // Another run of the program still knows them.
  session.close();
  session = new Session(join(root, 'backups'));
  await open();
  expect((await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Main', ids })).exists).toEqual([]);

  // Only the settings of one were changed since, such as its icon.
  await utimes(`${left}cfg`, new Date(), new Date(Date.now() + 5000));
  expect(await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Main', ids })).toEqual({ is: 'kitSaved', paths: [], exists: [left] });
  expect((await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Main', ids, replace: true })).paths).toEqual([left, hill]);

  // One was changed since, in the game for example.
  await utimes(left, new Date(), new Date(Date.now() + 5000));
  const old = await readFile(hill);
  expect(await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Main', ids })).toEqual({ is: 'kitSaved', paths: [], exists: [left] });
  expect(await readFile(hill)).toEqual(old);
  expect((await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Main', ids, replace: true })).paths).toEqual([left, hill]);
  expect(await readdir(join(root, 'backups', 'w'))).toContain('Main Turn left 5 short');
});

it('opens a saved junction, which no designer has room for, and saves it as large as it was', async () => {
  await open();
  const { paths: [path] } = await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Main', ids: ['t-junction'] });
  const before = await session.read(path!);
  expect(getSettings(before).description).toContain('Start with it, or put its foot at the end of a line.');
  const { room } = await ask('opened', { do: 'open', path: path! });
  expect(room).toEqual([7200, 7200, 7200]);
  await ask('saved', { do: 'save', path: path!, replace: true });
  expect(await check(path!)).toEqual([]);
  const after = await session.read(path!);
  expect(after.header.designerDimension).toEqual(before.header.designerDimension);
  expect(after.objects).toHaveLength(before.objects.length);
});

it('stops at names and folders that are none, and at a blueprint without a straight', async () => {
  await open();
  await expect(session.handle({ do: 'saveKit', folder: world, name: '../Main' })).rejects.toThrow("can't be the name");
  await expect(session.handle({ do: 'saveKit', folder: join(root, 'nowhere'), name: 'Main', ids: ['hill-up'] })).rejects.toThrow("folder isn't there");
  for (const name of ['', '  ']) await expect(session.handle({ do: 'saveKit', folder: world, name })).rejects.toThrow('Enter a name');
  await expect(session.handle({ do: 'saveKit', folder: world, name: 'x'.repeat(240) })).rejects.toThrow("can't be the name");
  // Spaces around it are left out.
  const { paths: [path] } = await ask('kitSaved', { do: 'saveKit', folder: world, name: '  Main ', ids: ['hill-up'] });
  expect(path).toBe(join(world, 'Main Hill up.sbp'));
  expect(getSettings(await session.read(path!)).description).toBe('Hill up, made from Main.');
  // A long one isn't in the description. As a file, its path would be too long for Windows here.
  expect(describe({ name: 'Hill up' }, 'x'.repeat(200))).toBe('Hill up.');
  await ask('kit', { do: 'kit', mark: 1 });
  await expect(session.handle({ do: 'saveKit', folder: world, name: 'Main', ids: ['split-left'] })).rejects.toThrow('no pieces');
  await ask('opened', { do: 'new', mark: 2 });
  await expect(session.handle({ do: 'kit' })).rejects.toThrow('There is no railway');
});

it.each(['Double rail', 'two tracks over a road'])('has something at the end of a turn that the next piece snaps to, for %s', async (design) => {
  const { sbp, sbpcfg } = blueprintIO.write(design === 'two tracks over a road' ? madeStraight({ tracks: 2, mark: 2, isPlain: true, isOverRoad: true }) : await session.read(join(world, 'Double rail.sbp')));
  await writeFile(join(world, 'Line.sbp'), sbp);
  await writeFile(join(world, 'Line.sbpcfg'), sbpcfg);
  await ask('opened', { do: 'open', path: join(world, 'Line.sbp') });
  await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Line' });
  const middle = (ends: readonly { position: Vec3 }[]) => scale(ends.reduce((sum, { position }) => add(sum, position), ZERO), 1 / ends.length);
  await ask('opened', { do: 'area' });
  const chain = ['Straight long', 'Turn left 5 short', 'Turn left 5 short', 'Turn left 15 long', 'Turn right 90', 'Turn right 1 short', 'Straight long', 'Hill up start',
    'Hill up', 'Hill up left 5', 'Hill up end', 'Turn left 5 short', 'Hill up start', 'Hill up', 'Hill up', 'Hill up', 'Hill up end', 'Turn right 90',
    'Hill down start', 'Hill down', 'Hill down right 15', 'Hill down', 'Hill down left 5', 'Hill down end left 5', 'Turn left 10 short'];
  let heading = 0;
  let last: { anchor: string; end: Vec3 } | undefined;
  for (const name of chain) {
    await ask('held', { do: 'hold', path: join(world, `Line ${name}.sbp`) });
    const own = await session.read(join(world, `Line ${name}.sbp`));
    const start = middle(endsTo(own, 180));
    const from = last && toPlacedParts(session.blueprint).find(({ id }) => id === last!.anchor)!;
    // The player points at the middle of its far edge, or as far beside that as the description says.
    const [, how, meters, side] = /(Point|nudge it) (\d+) m to the (left|right)/.exec(getSettings(own).description ?? '') ?? [];
    const beside = side ? Number(meters) * (side === 'left' ? -100 : 100) : 0;
    const { x, y, z } = from ? toWorld(from.transform, { x: 200, y: how === 'Point' ? beside : 0, z: 0 }) : { x: 0, y: 0, z: 0 };
    const aim = { do: 'stamp' as const, turns: 0, point: [x, y, z], ...(from && { part: from.id }), mode: 'Auto Connect' as const };
    const [atX = 0, atY = 0, atZ = 0, ...turn] = (await ask('carried', aim)).move!;
    const rotation = { x: turn[0]!, y: turn[1]!, z: turn[2]!, w: turn[3]! };
    let nudge = ZERO;
    if (last) {
      // It goes on from the last one without a nudge, but for the one that its description tells of.
      const gap = rotate(inverse(rotation), subtract(last.end, add(rotate(rotation, start), { x: atX, y: atY, z: atZ })));
      expect(yawOf(rotation), name).toBeCloseTo(heading, 3);
      expect(Math.abs(gap.x), name).toBeLessThan(0.5);
      expect(Math.abs(gap.z), name).toBeLessThan(0.5);
      expect(Math.abs(gap.y - (how === 'nudge it' ? beside : 0)), name).toBeLessThan(0.5);
      nudge = rotate(rotation, { x: 0, y: Math.round(gap.y / 50) * 50, z: Math.round(gap.z / 50) * 50 });
    }
    const found = await ask('carried', { ...aim, nudge: [nudge.x, nudge.y, nudge.z] }) as { lines: number; extra: unknown[]; problem: string };
    expect(found, name).toMatchObject({ lines: last ? 2 : 0, extra: [] });
    const before = new Set(session.blueprint.objects.map(({ instanceName }) => instanceName));
    await session.handle({ do: 'build' });
    if (last) await session.handle({ do: 'build' });
    heading += (/left/.test(name) ? -1 : 1) * Number(/(?:Turn|up|down|end) (?:left|right) (\d+)/.exec(name)?.[1] ?? 0) * (/long/.test(name) ? 2 : 1);
    const open = freeConnectors(session.blueprint, 'rail').filter(({ partId, facing }) => !before.has(partId) && facing.x * Math.cos((heading * Math.PI) / 180) + facing.y * Math.sin((heading * Math.PI) / 180) > 0.9);
    expect(open, name).toHaveLength(2);
    const end = middle(open);
    const anchors = toPlacedParts(session.blueprint).filter(({ id, typePath }) => !before.has(id) && typePath.includes('QuarterPipeMiddle'));
    // Of the parts of its kind at the end, the one that hangs lowest. The others are in the floors.
    const near = anchors.filter(({ transform: { translation, rotation } }) => {
      const back = rotate(inverse(rotation), subtract(translation, end));
      // Farther back where the next one leans out over the end.
      return Math.abs(back.y) < 1 && [0, 2].some((lean) => Math.abs(Math.abs(back.x) - 200 - lean * 100) < 1);
    });
    last = { anchor: near.reduce((a, b) => (a.transform.translation.z < b.transform.translation.z ? a : b)).id, end };
  }
}, 60_000);

/** The last foundation or ramp of what is open, which stands at the end of the piece, and the middle of its far edge. */
const lastFloor = () => {
  const floors = session.blueprint.objects.flatMap((one) => (one.type === 'SaveEntity' && /Foundation|\/Ramp\//.test(one.typePath) ? [one] : []));
  const { instanceName, typePath, transform } = floors.reduce((a, b) => (a.transform.translation.x > b.transform.translation.x ? a : b));
  // Ramps climb towards their back.
  const edge = !typePath.includes('Ramp') ? { x: 400, y: 0, z: 0 } : rotate(transform.rotation, { x: 1, y: 0, z: 0 }).x > 0 ? { x: 400, y: 0, z: -100 } : { x: -400, y: 0, z: 90 };
  const { x, y, z } = toWorld(transform, edge);
  return { part: instanceName, point: [x, y, z] };
};

it.each([[false, 1], [false, 2], [true, 1], [true, 2]])('puts a piece against another one as in Unreal, and their tracks join (plain: %s, %i tracks)', async (isPlain, tracks) => {
  const { sbp, sbpcfg } = blueprintIO.write(madeStraight({ isPlain, tracks }));
  await writeFile(join(world, 'Line.sbp'), sbp);
  await writeFile(join(world, 'Line.sbpcfg'), sbpcfg);
  await ask('opened', { do: 'open', path: join(world, 'Line.sbp') });
  await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Line' });
  const middle = (ends: readonly { position: Vec3 }[]) => scale(ends.reduce((sum, { position }) => add(sum, position), ZERO), 1 / ends.length);
  const level = ['Line', 'Line Turn right 15 short', 'Line Turn left 90', 'Line Hill up start', 'Line Split left', 'Line Merge left'];
  const [up, down] = ['up', 'down'].map((way) => ['', ' end', ' left 5', ' end right 10'].map((what) => `Line Hill ${way}${what}`));
  const first: [string, string[]][] = [
    ...['Line', 'Line Turn left 5 short', 'Line Turn right 1 long', 'Line Hill up end', 'Line Hill down end'].map((name): [string, string[]] => [name, level]),
    ['Line Hill up start', up!], ['Line Hill up', up!], ['Line Hill up left 5', up!], ['Line Hill down start', down!], ['Line Hill down', down!],
  ];
  for (const [name, all] of first) {
    await ask('opened', { do: 'open', path: join(world, `${name}.sbp`) });
    const ends = freeConnectors(session.blueprint, 'rail').filter(({ facing }) => facing.x > 0.5);
    for (const next of all) {
      await ask('held', { do: 'hold', path: join(world, `${next}.sbp`) });
      const stamp = async (turns: number) => {
        const aim = { do: 'stamp', turns, ...lastFloor(), mode: 'Auto Connect' } as const;
        const [x = 0, y = 0, z = 0, ...turn] = (await ask('carried', aim)).move!;
        return { aim, x, y, z, rotation: { x: turn[0]!, y: turn[1]!, z: turn[2]!, w: turn[3]! } };
      };
      // It turns with what it is put against, and ramps that go up lie the other way round. The player turns it back then.
      const found = await stamp(0);
      const isBack = rotate(found.rotation, { x: 1, y: 0, z: 0 }).x < 0;
      const { aim, x, y, z, rotation } = isBack ? await stamp(2) : found;
      // What is left to go is nudged, by half metres along its own sides.
      const start = middle(endsTo(await session.read(join(world, `${next}.sbp`)), 180));
      const end = middle(ends);
      const gap = rotate(inverse(rotation), subtract(end, add(rotate(rotation, start), { x, y, z })));
      const steps = Object.values(gap).map((value) => value / 50);
      for (const step of steps) expect(Math.abs(step - Math.round(step)), `${name}, ${next}, ${steps}`).toBeLessThan(0.02);
      const { x: right, y: ahead, z: up } = rotate(rotation, { x: Math.round(steps[0]!) * 50, y: Math.round(steps[1]!) * 50, z: Math.round(steps[2]!) * 50 });
      const { lines, extra } = await ask('carried', { ...aim, nudge: [right, ahead, up] }) as { lines: number; extra: unknown[] };
      expect({ lines, extra }, `${name}, ${next}`).toEqual({ lines: tracks, extra: [] });
    }
  }
}, 60_000);

const WHOLE = [
  ['a T junction and three lines', ['t-junction', 'straight-long', 'straight-long', 'straight-long'], [2, 2, 2]],
  ['a line and the foot of a T junction', ['straight-long', 't-junction'], [2]],
  ['a crossing and four lines', ['crossing', 'straight-long', 'straight-long', 'straight-long', 'straight-long'], [2, 2, 2, 2]],
  ['a line and a crossing', ['straight-long', 'crossing'], [2]],
] as const;
it.each([true, false].flatMap((isOverRoad) => WHOLE.map((one) => [...one, isOverRoad] as const)))('puts %s against each other without a nudge (order %s, joining %s, over a road: %s)', async (_, order, joins, isOverRoad) => {
  const straight = madeStraight(isOverRoad ? { tracks: 2, mark: 2, isPlain: true, isOverRoad } : { tracks: 2 });
  const maker = new KitMaker(straight, templates);
  // One with a floor to snap to has no other straight than itself.
  const pieces = new Map([...new Set(order)].map((id) => [id, maker.ids.includes(id) ? maker.piece(id).blueprint! : straight]));
  for (const [id, blueprint] of pieces) {
    const { sbp, sbpcfg } = blueprintIO.write(blueprint);
    await writeFile(join(world, `${id}.sbp`), sbp);
    await writeFile(join(world, `${id}.sbpcfg`), sbpcfg);
  }
  /** What there is to point at near the open ends: half foundations, or else the ends of the floor. */
  const platforms = () => {
    const open = freeConnectors(session.blueprint, 'rail').map(({ position }) => position);
    const floors = toPlacedParts(session.blueprint).filter(({ typePath, transform: { translation: { x, y, z } } }) =>
      /Foundation|QuarterPipeMiddle_/.test(typePath) && z < 51 && open.some((end) => Math.hypot(end.x - x, end.y - y) < 700));
    const halves = floors.filter(({ typePath }) => typePath.includes('QuarterPipeMiddle_'));
    return halves.length ? halves : floors;
  };
  await ask('opened', { do: 'area' });
  await ask('held', { do: 'hold', path: join(world, `${order[0]}.sbp`) });
  await ask('carried', { do: 'stamp', turns: 0, point: [0, 0, 0] });
  await session.handle({ do: 'build' });
  for (const [i, id] of order.slice(1).entries()) {
    await ask('held', { do: 'hold', path: join(world, `${id}.sbp`) });
    const found: { aim: Request; lines: number }[] = [];
    for (const { id: part, typePath, transform } of platforms())
      // In the middle of a side, or at a corner, which is in the middle where two floors lie beside each other.
      for (const [across, along] of [[-1, 0], [1, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]] as const)
        for (const turns of [0, 1, 2, 3]) {
          const { x, y, z } = toWorld(transform, { x: across * (typePath.includes('QuarterPipeMiddle_') ? 200 : 400), y: along * 400, z: 0 });
          const aim = { do: 'stamp' as const, turns, part, point: [x, y, z], mode: 'Auto Connect' as const };
          const reply = await session.handle(aim) as { lines?: number; extra?: unknown[] };
          if (reply.lines && !reply.extra?.length) found.push({ aim, lines: reply.lines });
        }
    const best = found.reduce((a, b) => (b.lines > a.lines ? b : a), { lines: 0 } as (typeof found)[number]);
    expect(best.lines, `${order} ${id}`).toBe(joins[i]);
    await session.handle(best.aim);
    await session.handle({ do: 'build' });
    await session.handle({ do: 'build' });
  }
  // Two tracks on each side, and none that the game had to add.
  expect(freeConnectors(session.blueprint, 'rail')).toHaveLength(order.some((id) => id === 'crossing') ? 8 : 6);
  const tracks = (blueprint: Blueprint) => toPlacedParts(blueprint).filter(({ typePath }) => isTrack(typePath)).length;
  expect(tracks(session.blueprint)).toBe(order.reduce((sum, id) => sum + tracks(pieces.get(id)!), 0));
}, 60_000);

it('says that a whole junction only goes in the open area', async () => {
  await open();
  await ask('kit', { do: 'kit' });
  const { paths } = await ask('kitSaved', { do: 'saveKit', folder: world, name: 'Main', ids: ['t-junction'] });
  await expect(session.handle({ do: 'hold', path: paths[0]! })).rejects.toThrow('larger than any designer. The open area has room for it.');
  await ask('opened', { do: 'area' });
  await ask('held', { do: 'hold', path: paths[0]! });
});
