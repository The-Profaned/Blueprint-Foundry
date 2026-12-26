import type { Blueprint, Quat, Vec3 } from '../blueprint/types';
import { createBlueprint } from '../blueprint/create';
import type { DesignerMark } from '../blueprint/designers';
import { addSpline, addWire, endOf, join } from '../editor/connect';
import { freeConnectors, type Connector } from '../editor/connectors';
import { joinTouching } from '../augment/connections';
import { PartLibrary } from '../editor/library';
import { ZERO, add, subtract, yaw } from '../editor/math';
import { addPart, insertBlueprint, isPart, isWire, moveParts, nameSource } from '../editor/operations';
import { routeRail } from '../editor/routes';
import { settle } from '../editor/settle';
import { scale } from '../rules/geometry';

// Straights to test the kit with.

const library = new PartLibrary();
library.learnSamples();
export const templates = library.all();
const template = (type: string) => templates.find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;

/** Upright parts lie down along the tracks, or across them. */
const ALONG = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
const ACROSS = { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 };

/** One or two tracks on foundations, with railings, a signal in the middle, and poles with a power line. Or all that over a wider road, with edges and beams made of pillars. */
export function madeStraight({ tracks = 1, mark = 3 as DesignerMark, isPlain = false, isOverRoad = false } = {}): Blueprint {
  const empty = createBlueprint('Main line', mark);
  const newName = nameSource(empty);
  let result = empty;
  const long = 800 * (mark + 3);
  const up = isOverRoad ? 700 : 0;
  const put = (type: string, translation: Vec3, turn: number | Quat = 0): string => {
    const added = addPart(result, template(type), { translation, rotation: typeof turn === 'number' ? yaw(turn) : turn, scale3d: { x: 1, y: 1, z: 1 } }, newName);
    result = added.blueprint;
    return added.ids[0]!;
  };
  const rows = tracks === 2 ? [-400, 400] : [0];
  for (let x = -long / 2 + 400; x < long / 2; x += 800) {
    for (const y of rows) put('Foundation_8x1_01', { x, y, z: up + 50 });
    if (isOverRoad) for (const y of [-800, 0, 800]) {
      put('Foundation_Asphalt_8x1', { x, y, z: 250 });
      put('Pillar_Small_Concrete', { x, y, z: 100 }, ACROSS);
    }
    if (isOverRoad) for (const y of [-1200, 1200]) for (const by of [-200, 200]) put('Pillar_Small_Concrete', { x: x + by, y, z: 250 }, ALONG);
    if (isPlain) continue;
    // Fences face along their own X, which points outwards.
    put('Fence_01', { x, y: rows.at(-1)! + 390, z: up + 100 }, 90);
    put('Fence_01', { x, y: rows[0]! - 390, z: up + 100 }, -90);
  }
  const lane = (y: number, isBack: boolean) => {
    const way = { x: isBack ? -1 : 1, y: 0, z: 0 };
    const at = (x: number) => ({ x: isBack ? -x : x, y, z: up + 100 });
    const ends = isPlain ? [-long / 2, long / 2] : [-long / 2, 0, long / 2];
    const ids = ends.slice(1).map((end, i) => {
      const added = addSpline(result, template('RailroadTrack'), routeRail({ position: at(ends[i]!), heading: way }, { position: at(end), heading: way }), [undefined, undefined], newName);
      result = added.blueprint;
      return added.id;
    });
    if (isPlain) return;
    result = join(result, endOf(result, ids[0]!, 1), endOf(result, ids[1]!, 0));
    put('RailroadBlockSignal', { x: 0, y, z: up + 100 }, isBack ? 180 : 0);
  };
  if (tracks === 2) {
    lane(400, false);
    lane(-400, true);
  } else lane(0, false);
  if (!isPlain) {
    const poles = [-long / 2 + 400, 0, long / 2 - 400].map((x) => put('PowerPoleMk1', { x, y: rows[0]! - 350, z: up + 100 }));
    const at = (id: string) => freeConnectors(result, 'power').find(({ partId }) => partId === id)!;
    poles.slice(1).forEach((pole, i) => (result = addWire(result, template('PowerLine'), at(poles[i]!), at(pole), newName).blueprint));
  }
  return settle(empty, result);
}

const turnOf = ({ facing }: Connector): number => (Math.atan2(facing.y, facing.x) * 180) / Math.PI;
const isTurn = (a: number, b: number): boolean => Math.abs((((a - b) % 360) + 540) % 360 - 180) < 0.5;
export const middleOf = (ends: readonly Connector[]): Vec3 => scale(ends.reduce((sum, { position }) => add(sum, position), ZERO), 1 / ends.length);

/** The open track ends on one side of a blueprint, by the way they face in degrees. */
export const endsTo = (blueprint: Blueprint, heading: number): Connector[] =>
  freeConnectors(blueprint, 'rail').filter((end) => isTurn(turnOf(end), heading));

/**
 * Puts pieces of a kit one after another, as a player would, and joins what touches. Each goes on from the one before in the
 * direction `out` says, seen from the start of that one, which is straight ahead for pieces that don't turn.
 */
export function lineUp(pieces: readonly { blueprint: Blueprint; out?: number }[]): Blueprint {
  let result: Blueprint | undefined;
  let heading = 0;
  let before: string[] = [];
  for (const { blueprint, out = 0 } of pieces) {
    const starts = endsTo(blueprint, 180);
    const base: Blueprint = result ?? { ...blueprint, objects: [] };
    const { blueprint: both, ids } = insertBlueprint(base, blueprint);
    const outs = new Set(endsTo(blueprint, out).map(({ id }) => id));
    const names = new Map(blueprint.objects.filter((object) => isPart(object) && !isWire(object)).map(({ instanceName }, i) => [instanceName, ids[i]!]));
    const from = middleOf(starts);
    const target = result ? middleOf(freeConnectors(result, 'rail').filter(({ id }) => before.includes(id))) : from;
    const move = { pivot: from, rotation: yaw(heading), translation: subtract(target, from) };
    result = joinTouching(moveParts(both, new Set(ids), move).blueprint, new Set(ids));
    heading += out;
    before = [...outs].map((id) => id.replace(/^.*(?=\.)/, (owner) => names.get(owner)!));
  }
  return result!;
}
