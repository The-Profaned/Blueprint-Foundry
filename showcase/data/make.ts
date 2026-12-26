import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { changeRecipe, changeTier, mirrorParts, recipesFor, repeatParts, suggestStep } from '../../src/augment';
import { partLength, withUpdatedHeader } from '../../src/blueprint/costs';
import { blueprintIO, getParts, inGameOrder } from '../../src/blueprint/io';
import type { Blueprint, SaveEntity, Vec3 } from '../../src/blueprint/types';
import { catalog } from '../../src/catalog';
import { freeConnectors } from '../../src/editor/connectors';
import { yaw } from '../../src/editor/math';
import { allWirePoints, isWire } from '../../src/editor/operations';
import { splinePoints } from '../../src/editor/shapes';
import { hologramState } from '../../src/feel/hologram';
import { GROUPS, KitMaker } from '../../src/railkit/kit';
import { madeStraight, templates } from '../../src/railkit/straights';
import { designerSize, rules, toPlacedParts, type PlacedPart, type RulesContext } from '../../src/rules';
import { splinePosition, toWorld } from '../../src/rules/geometry';
import { Session } from '../../unreal/helper/session';
import type * as Stamp from '../../unreal/helper/stamp';
import { refineries, smelter } from './smelters';

// Makes what the showcase draws and says, with the program's own code: `npm run build:showcase-data`.

/** The second blueprint of the last link check. The helper answers with meshes, and the page draws parts. */
let second: SaveEntity[] = [];
vi.mock('../../unreal/helper/stamp', async (original) => {
  const real = await original<typeof Stamp>();
  return {
    ...real,
    joinAll: (...asked: Parameters<typeof real.joinAll>) => {
      const answer = real.joinAll(...asked);
      second = answer.ghosts;
      return answer;
    },
  };
});

const round = (value: number, steps = 1): number => Math.round(value * steps) / steps + 0;
const save = (name: string, data: object): void => writeFileSync(new URL(`${name}.json`, import.meta.url), `${JSON.stringify(data).replaceAll('},{"id"', '},\n{"id"').replaceAll('],"count"', '],\n"count"')}\n`);
const sample = (name: string): Blueprint => {
  const file = (ending: string) => readFileSync(`src/blueprint/fixtures/${name}.${ending}`);
  return blueprintIO.read({ name, sbp: file('sbp'), sbpcfg: file('sbpcfg') });
};
const sizeOf = ({ header }: Blueprint): Vec3 => designerSize(header.designerDimension!);

/** Writes parts down as short lists, in centimetres, which `view.js` reads. */
function packer() {
  const types: { k: string; name: string; shape: unknown }[] = [];
  const typeOf = (typePath: string): number => {
    const k = typePath.split('.').pop()!.replace(/^Build_|_C$/g, '');
    const known = types.findIndex((type) => type.k === k);
    if (known >= 0) return known;
    const part = catalog.get(typePath);
    return types.push({ k, name: part?.name ?? k, shape: part?.shape }) - 1;
  };
  const lineOf = (part: SaveEntity): number[] => {
    const points = splinePoints(part);
    const along = points.slice(1).flatMap((to, i) => {
      const from = points[i]!;
      const long = Math.hypot(from.location.x - to.location.x, from.location.y - to.location.y, from.location.z - to.location.z);
      const steps = Math.max(2, Math.min(24, Math.ceil(long / 160)));
      return Array.from({ length: steps }, (_, step) => splinePosition(from, to, (step + 1) / steps));
    });
    return [points[0]!.location, ...along].flatMap((point) => {
      const { x, y, z } = toWorld(part.transform, point);
      return [round(x), round(y), round(z)];
    });
  };
  /** A wire or a line is [type, points]. Any other part is [type, x, y, z, and its turn as a quaternion times 10,000, then its length if it has one]. */
  const pack = (parts: SaveEntity[]) => parts.map((part) => {
    const type = typeOf(part.typePath);
    if (isWire(part)) return [type, allWirePoints(part).map((ends) => ends.flatMap(({ x, y, z }) => [round(x), round(y), round(z)]))];
    if (splinePoints(part).length > 0) return [type, lineOf(part)];
    const { translation: at, rotation: turn } = part.transform;
    const long: number | undefined = part.properties.mLength?.value ?? part.properties.mTopTransform?.value.properties.Translation?.value.z;
    return [type, ...[at.x, at.y, at.z].map((value) => round(value, 10)), ...[turn.x, turn.y, turn.z, turn.w].map((value) => round(value * 1e4)), ...(long === undefined ? [] : [round(long)])];
  });
  return { types, typeOf, pack };
}

/** Where a piece ends, with all tracks that leave on one side as one end. The first is the one it is placed by. */
function endsOf(piece: Blueprint) {
  const ends: { a: number; steep: number; at: Vec3[] }[] = [];
  for (const { position, facing } of freeConnectors(piece, 'rail')) {
    const a = Math.atan2(facing.y, facing.x);
    const same = ends.find((end) => Math.abs(Math.sin((end.a - a) / 2)) < 0.01 && Math.abs(end.steep - facing.z) < 0.02);
    if (same) same.at.push(position);
    else ends.push({ a, steep: facing.z, at: [position] });
  }
  return ends
    .map(({ a, steep, at }) => {
      const middle = (axis: 'x' | 'y' | 'z') => round(at.reduce((sum, one) => sum + one[axis], 0) / at.length, 10);
      return { x: middle('x'), y: middle('y'), z: middle('z'), a: round(a, 1e5), up: steep > 0.1 ? 1 : steep < -0.1 ? -1 : 0 };
    })
    .sort((one, other) => Math.cos(one.a) - Math.cos(other.a));
}

it.each([
  ['kit-a', 'Double rail', () => sample('Double rail')],
  ['kit-b', 'Main line', () => madeStraight({ tracks: 2, mark: 2 })],
] as const)('makes %s from the straight "%s"', (file, prefix, straight) => {
  const { types, pack } = packer();
  const maker = new KitMaker(straight(), templates);
  const made = maker.all().pieces;
  const pieces = [{ id: 'straight', name: 'Straight', group: 'Straights', blueprint: straight(), aim: undefined }, ...made].map(({ id, name, group, aim, blueprint }) => {
    const parts = getParts(blueprint!);
    const track = parts.reduce((sum, part) => sum + (part.typePath.endsWith('RailroadTrack_C') ? partLength(part)! : 0), 0);
    return { id, name, group, aim, track: round(track / 100), count: parts.length, ends: endsOf(blueprint!), parts: pack(parts) };
  });
  const by = Object.fromEntries(GROUPS.map((group) => [group, made.filter((piece) => piece.group === group).length]).filter(([, count]) => count));
  console.log(prefix, made.length, 'pieces,', made.filter(({ same }) => !same).length, 'of them different', by);
  save(file, { prefix, groups: GROUPS, by, types, pieces });
});

it('makes what the tools for whole designs do, and where a part fits', async () => {
  const { types, typeOf, pack } = packer();
  const scenes: Record<string, object> = {};
  const show = (name: string, blueprint: Blueprint, more: object = {}): Blueprint => {
    const parts = getParts(blueprint);
    scenes[name] = { parts: pack(parts), count: parts.length, ...more };
    return blueprint;
  };
  const answer = ({ ids, notes }: { ids: string[]; notes: { severity: string; message: string }[] }) => ({ changed: ids.length, notes: notes.map(({ severity, message }) => [severity, message]) });
  const solid = (blueprint: Blueprint) => new Set(getParts(blueprint).filter((part) => !isWire(part)).map(({ instanceName }) => instanceName));
  const smelts = (blueprint: Blueprint, item: string) => {
    const { typePath } = getParts(blueprint).find((part) => part.typePath.includes('Smelter'))!;
    return changeRecipe(blueprint, undefined, recipesFor(typePath).find(({ name }) => name === item)!.path);
  };

  const one = show('one', smelts(smelter(), 'Iron Ingot').blueprint);
  const step = suggestStep(one, solid(one), 'x');
  const repeated = repeatParts(one, { ids: solid(one), step: { x: step, y: 0, z: 0 }, count: 5 });
  const row = show('repeat', repeated.blueprint, { step, added: repeated.added, ...answer(repeated) });
  expect(rules.check(toPlacedParts(row), { parts: [], catalog, designerSize: sizeOf(row) })).toEqual([]);
  const belts = changeTier(row, undefined, 'belt', 5);
  const poles = changeTier(belts.blueprint, undefined, 'pole', 2);
  show('tier', poles.blueprint, { belts: belts.ids.length, poles: poles.ids.length, ...answer(poles) });
  const copper = smelts(row, 'Copper Ingot');
  show('recipe', copper.blueprint, answer(copper));
  const mirrored = mirrorParts(one, { axis: 'x', at: -800, copy: true });
  show('mirror', mirrored.blueprint, answer(mirrored));
  const refused = mirrorParts(refineries(), { axis: 'x', at: 0 });
  show('refuse', refineries(), answer(refused));

  const folder = mkdtempSync(join(tmpdir(), 'showcase-'));
  const session = new Session(join(folder, 'backups'));
  const files = blueprintIO.write(inGameOrder(withUpdatedHeader(row)));
  writeFileSync(join(folder, 'Smelter row.sbp'), files.sbp);
  writeFileSync(join(folder, 'Smelter row.sbpcfg'), files.sbpcfg);
  await session.handle({ do: 'open', path: join(folder, 'Smelter row.sbp') });
  for (const [side, turns] of [['+x', 0], ['+x', 2], ['+y', 3]] as const) {
    const linked = await session.handle({ do: 'link', side, turns });
    if (linked.is !== 'linked') throw new Error(`No link check: ${JSON.stringify(linked)}`);
    show(`link${side}${turns}`, { ...row, objects: second }, { done: linked.done, lines: linked.lines.map(({ is, text }) => [is, text]) });
  }
  session.close();
  rmSync(folder, { recursive: true });

  // A part in hand over two smelters: the answer for each metre and quarter turn.
  const two = show('host', repeatParts(one, { ids: solid(one), step: { x: 800, y: 0, z: 0 }, count: 1 }).blueprint);
  const parts = toPlacedParts(two);
  const size = sizeOf(two);
  const msgs: string[] = [];
  const numberOf = (message: string): number => (msgs.includes(message) ? msgs.indexOf(message) : msgs.push(message) - 1);
  const metres = Array.from({ length: 35 }, (_, i) => i - 17);
  const answerAt = (typePath: string, turn: number, x: number, y: number): number[] => {
    const floor = parts.find((part) => part.typePath.includes('Foundation') && Math.abs(part.transform.translation.x - x) <= 400 && Math.abs(part.transform.translation.y - y) <= 400);
    const point = { x, y, z: floor ? 100 : 0 };
    const context: RulesContext = { parts, catalog, designerSize: size, hit: { point, normal: { x: 0, y: 0, z: 1 }, ...(floor && { partId: floor.id }) } };
    const held: PlacedPart = { id: 'new', typePath, transform: { translation: point, rotation: yaw(turn * 90), scale3d: { x: 1, y: 1, z: 1 } } };
    held.transform = rules.snap(held, context);
    const issues = rules.check([held], context);
    const said = [...new Set(issues.map(({ message }) => message))].slice(0, 2).map(numberOf);
    const { translation, rotation } = held.transform;
    const state = ['valid', 'warning', 'blocked'].indexOf(hologramState(issues));
    return [round(translation.x), round(translation.y), round(translation.z), round((Math.atan2(rotation.z, rotation.w) * 360) / Math.PI), state, ...said];
  };
  const place = Object.fromEntries(['ConstructorMk1', 'StorageContainerMk1', 'Foundation_8x1_01'].map((k) => {
    const { typePath } = catalog.all().find((part) => part.typePath.endsWith(`.Build_${k}_C`))!;
    return [k, { t: typeOf(typePath), rows: [0, 1, 2, 3].flatMap((turn) => metres.flatMap((y) => metres.map((x) => answerAt(typePath, turn, x * 100, y * 100)))) }];
  }));
  save('tools', { types, scenes, size, msgs, place });
});
