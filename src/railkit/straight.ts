import type { Blueprint, Quat, SaveEntity, Vec3 } from '../blueprint/types';
import { PLATFORM_TRACK } from '../blueprint/parts';
import { roadDeck } from './road';
import { catalog } from '../catalog';
import { translationOnly } from '../editor/math';
import { isPart, moveParts, removeParts } from '../editor/operations';
import { limits, solidOf, toPlacedParts, type PlacedPart } from '../rules';
import { familyOf, isBeam, isBelt, isHypertube, isPipe, isSwitchControl, isTrack } from '../rules/families';
import { add, conjugate, distance, dot, multiply, rotate, scale, sub, vec, yawQuat } from '../rules/geometry';

// Reads a straight piece of railway: which way it runs, and what each part of it is to the tracks. Places are x along
// the tracks from their start, y to the right of their middle, and z above the lowest rail.

/** A track, belt, pipe or hypertube that runs along the straight, as one line of however many pieces. */
export interface Lane {
  kind: 'rail' | 'belt' | 'pipe' | 'hyper';
  /** The part that new ones are made like. */
  like: string;
  right: number;
  up: number;
  from: number;
  to: number;
  /** Drawn from the far end to the start. */
  isBack: boolean;
  /** Where one of its pieces ends and the next begins. */
  joints: number[];
}

/** A part that keeps its shape. */
export interface Fixed {
  id: string;
  typePath: string;
  /** Its own place and turn. */
  at: Vec3;
  turn: Quat;
  /** The box around it. */
  min: Vec3;
  max: Vec3;
  /** Half of the straight's own part, which is another kind of part. */
  isHalf?: boolean;
}

/** Tiles that follow each other along the straight without gaps, such as foundations, railings and walls. */
export interface Row {
  from: number;
  to: number;
  /** How long one is. */
  pitch: number;
  /** From the first to the last. All have the same size and the same place across. */
  tiles: Fixed[];
}

/** A beam along the straight. */
export interface Rod extends Fixed {
  /** Its middle, across. */
  right: number;
  up: number;
}

export interface Straight {
  blueprint: Blueprint;
  /** Width of a road deck in cm. Railway designs use tracks instead. */
  roadWidth?: number;
  /** Bottom of the centered snap pad, relative to the driving surface. */
  roadPad?: number;
  length: number;
  /** From the start of the straight to blueprint space. */
  origin: Vec3;
  heading: number;
  tracks: Lane[];
  lines: Lane[];
  rows: Row[];
  rods: Rod[];
  /** Everything else, one by one. */
  loose: Fixed[];
  /** The box around all of it. */
  min: Vec3;
  max: Vec3;
  /** Kinds of part that can't be brought along. */
  left: string[];
}

const NEAR = 2;
const isNear = (a: number, b: number): boolean => Math.abs(a - b) < NEAR;
const isAlong = (v: Vec3): boolean => Math.abs(v.x) > 0.9999;

const kindOf = (typePath: string): Lane['kind'] | undefined =>
  isTrack(typePath) ? 'rail' : isBelt(typePath) ? 'belt' : isPipe(typePath) ? 'pipe' : isHypertube(typePath) ? 'hyper' : undefined;

/** The box around a part in its own space. A point for those of which the size isn't known. */
function boxOf({ typePath, length, height }: PlacedPart): { min: Vec3; max: Vec3 } {
  const shape = catalog.get(typePath)?.shape;
  const box = solidOf(typePath, length) ?? (shape && 'bounds' in shape ? shape.bounds : undefined) ?? { min: vec(0, 0, 0), max: vec(0, 0, 0) };
  return height ? { min: box.min, max: { ...box.max, z: Math.max(box.max.z, height) } } : box;
}

function around({ min, max }: { min: Vec3; max: Vec3 }, turn: Quat, at: Vec3): { min: Vec3; max: Vec3 } {
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => add(at, rotate(turn, vec(i & 1 ? min.x : max.x, i & 2 ? min.y : max.y, i & 4 ? min.z : max.z))));
  const pick = (choose: (...values: number[]) => number) => vec(choose(...corners.map(({ x }) => x)), choose(...corners.map(({ y }) => y)), choose(...corners.map(({ z }) => z)));
  return { min: pick(Math.min), max: pick(Math.max) };
}

/** What stands beside its like without a gap: floors, walls, fences, walkways, and pillars that lie down. */
function isTile(typePath: string, turn: Quat): boolean {
  const family = familyOf(typePath);
  if (family === 'pillar') return Math.abs(rotate(turn, vec(0, 0, 1)).z) < 0.1;
  return family === 'foundation' || family === 'wall' || family === 'walkway';
}

/** A sign on its back along the tracks, such as a glowing line on a road. Its frame is left out, so that the next one starts where it ends. */
function signAlong(sign: Fixed): Fixed | undefined {
  const { typePath, turn, min, max } = sign;
  const long = Math.floor((max.x - min.x) / 50) * 50;
  if (!typePath.includes('Build_StandaloneWidgetSign_') || rotate(turn, vec(0, 1, 0)).z < 0.9999 || long <= max.y - min.y) return undefined;
  const middle = (min.x + max.x) / 2;
  return { ...sign, min: { ...min, x: middle - long / 2 }, max: { ...max, x: middle + long / 2 } };
}

/** Lines in one place across are one line, with joints where its pieces meet. */
function joinLanes(pieces: Lane[]): Lane[] {
  const lanes: Lane[] = [];
  for (const piece of [...pieces].sort((a, b) => a.from - b.from)) {
    const before = lanes.find((lane) => lane.kind === piece.kind && isNear(lane.to, piece.from) && isNear(lane.right, piece.right) && isNear(lane.up, piece.up)
      && (lane.isBack === piece.isBack || lane.kind !== 'belt'));
    if (before) {
      before.joints.push(piece.from);
      before.to = piece.to;
    } else lanes.push({ ...piece, joints: [] });
  }
  return lanes;
}

function findRows(tiles: Fixed[]): Row[] {
  const rows: Row[] = [];
  const long = ({ min, max }: Fixed) => max.x - min.x;
  for (const tile of [...tiles].sort((a, b) => a.min.x - b.min.x)) {
    const row = rows.find(({ to, pitch, tiles: [first] }) =>
      isNear(to, tile.min.x) && isNear(pitch, long(tile)) &&
      isNear(first!.min.y, tile.min.y) && isNear(first!.max.y, tile.max.y) && isNear(first!.min.z, tile.min.z) && isNear(first!.max.z, tile.max.z));
    if (row) {
      row.tiles.push(tile);
      row.to = tile.max.x;
    } else rows.push({ from: tile.min.x, to: tile.max.x, pitch: long(tile), tiles: [tile] });
  }
  return rows;
}

/** Reads the straight, or throws an error that tells the player what stops it. */
export function readStraight(blueprint: Blueprint, oneWay = false): Straight {
  let parts = toPlacedParts(blueprint);
  if (parts.some(({ typePath }) => typePath === PLATFORM_TRACK)) throw new Error("A train station can't bend, so take it out of the straight first.");
  if (parts.some(({ typePath }) => isSwitchControl(typePath))) throw new Error('The straight has a switch in it. Take the branch away first: the kit makes its own.');
  const rails = parts.filter(({ typePath }) => isTrack(typePath));
  if (oneWay && rails.length) throw new Error('One-way roads need a straight road without railway tracks.');
  const road = rails.length ? undefined : roadDeck(blueprint, parts, oneWay);
  if (road && road.blueprint !== blueprint) {
    blueprint = road.blueprint;
    parts = toPlacedParts(blueprint);
  }

  const endsOf = ({ transform, spline = [] }: PlacedPart): [Vec3, Vec3] =>
    [spline[0]!, spline.at(-1)!].map(({ location }) => add(transform.translation, rotate(transform.rotation, location))) as [Vec3, Vec3];
  const isStraight = (part: PlacedPart): boolean => {
    const [a, b] = endsOf(part);
    const way = scale(sub(b, a), 1 / (distance(a, b) || 1));
    return part.spline!.every(({ location, arriveTangent, leaveTangent }) => {
      const at = sub(add(part.transform.translation, rotate(part.transform.rotation, location)), a);
      const aside = distance(at, scale(way, dot(at, way)));
      const turned = [arriveTangent, leaveTangent].map((tangent) => rotate(part.transform.rotation, tangent));
      return aside < NEAR && turned.every((tangent) => dot(tangent, way) > 0.9999 * Math.hypot(tangent.x, tangent.y, tangent.z));
    });
  };
  const bent = rails.find((rail) => !isStraight(rail));
  if (bent) throw new Error('The railway in this blueprint already bends. Start from a straight one.');
  const railHeading = () => {
    const [a, b] = endsOf(rails[0]!);
    if (Math.abs(b.z - a.z) > NEAR) throw new Error('The railway in this blueprint climbs. Start from a level one.');
    const drawn = Math.atan2(b.y - a.y, b.x - a.x);
    return Math.cos(drawn) + Math.sin(drawn) > 1e-6 ? drawn : drawn + Math.PI;
  };
  const heading = road?.heading ?? railHeading();
  const back = yawQuat((-heading * 180) / Math.PI);
  const turned = rails.flatMap(endsOf).map((end) => rotate(back, end));
  const first = road?.first ?? Math.min(...turned.map(({ x }) => x));
  const rail = road?.top ?? Math.min(...turned.map(({ z }) => z));

  const lay = (middle: number) => {
    const corner = vec(first, middle, rail);
    const local = (point: Vec3) => sub(rotate(back, point), corner);
    const lanes: Lane[] = [], tiles: Fixed[] = [], rods: Rod[] = [], loose: Fixed[] = [];
    for (const part of parts) {
      if (part.wire) continue;
      const kind = kindOf(part.typePath);
      if (kind) {
        const [start, end] = endsOf(part).map(local) as [Vec3, Vec3];
        const isLane = isStraight(part) && isNear(start.y, end.y) && isNear(start.z, end.z);
        if (isLane) {
          lanes.push({ kind, like: part.id, right: start.y, up: start.z, from: Math.min(start.x, end.x), to: Math.max(start.x, end.x), isBack: end.x < start.x, joints: [] });
          continue;
        }
        if (kind === 'rail') throw new Error("The tracks in this blueprint don't run side by side in one direction.");
      }
      const at = local(part.transform.translation);
      const turn = multiply(back, part.transform.rotation);
      const fixed: Fixed = { id: part.id, typePath: part.typePath, at, turn, ...around(boxOf(part), turn, at) };
      if (isBeam(part.typePath) && isAlong(rotate(turn, vec(1, 0, 0)))) rods.push({ ...fixed, right: at.y, up: at.z });
      else if (isTile(part.typePath, turn)) tiles.push(fixed);
      else {
        const sign = signAlong(fixed);
        if (sign) tiles.push(sign);
        else loose.push(fixed);
      }
    }
    return { lanes: joinLanes(lanes), tiles, rods, loose };
  };
  const sides = lay(0).lanes.filter(({ kind }) => kind === 'rail').map(({ right }) => right);
  const middle = road?.middle ?? (Math.min(...sides) + Math.max(...sides)) / 2;
  const { lanes, tiles, rods, loose } = lay(middle);
  const tracks = lanes.filter(({ kind }) => kind === 'rail');
  const length = road?.length ?? Math.max(...tracks.map(({ to }) => to));
  if (tracks.some(({ from, to }) => !isNear(from, 0) || !isNear(to, length)))
    throw new Error('Every track has to go from one end of the straight to the other, so that the next piece can join it.');

  const entities = new Map(blueprint.objects.filter(isPart).map((part) => [part.instanceName, part]));
  const canKeep = ({ id, typePath }: Fixed): boolean => familyOf(typePath) !== 'elevator' && familyOf(typePath) !== 'elevatorStop' && !splineOf(entities.get(id)!);
  const boxes = [...tiles, ...rods, ...loose];
  const edge = (choose: (...values: number[]) => number, side: 'min' | 'max', extra: number) => vec(
    choose(...boxes.map((box) => box[side].x), side === 'min' ? 0 : length),
    choose(...boxes.map((box) => box[side].y), ...tracks.map(({ right }) => right + extra)),
    choose(...boxes.map((box) => box[side].z), ...tracks.map(({ up }) => up)));
  return {
    blueprint, length, heading, ...(road && { roadWidth: road.width, roadPad: road.pad }),
    origin: rotate(yawQuat((heading * 180) / Math.PI), vec(first, middle, rail)),
    tracks, lines: lanes.filter(({ kind }) => kind !== 'rail'), rows: findRows(tiles), rods, loose: loose.filter(canKeep),
    min: edge(Math.min, 'min', -HALF_TRACK), max: edge(Math.max, 'max', HALF_TRACK),
    left: [...new Set(loose.filter((part) => !canKeep(part)).map(({ typePath }) => typePath))],
  };
}

/** Use the same half as a single-track exit, even for a turned or off-center
 * straight. Work on a copy so component ownership, wires and paint are kept. */
export function rightTrackOf({ blueprint, tracks, heading, origin, length }: Straight): Straight {
  const right = Math.max(...tracks.map(lane => lane.right));
  if (tracks.length !== 2 || right < NEAR) throw new Error('Single track needs two tracks side by side.');
  const forward = yawQuat((heading * 180) / Math.PI);
  const back = conjugate(forward);
  const drop = new Set<string>();
  for (const part of toPlacedParts(blueprint)) {
    if (part.wire) continue;
    const { translation, rotation } = part.transform;
    const at = rotate(back, sub(translation, origin));
    const turn = multiply(back, rotation);
    if (part.spline?.length) {
      // Test every segment of a lane, including tracks drawn backwards.
      if (at.y + rotate(turn, part.spline[0]!.location).y < -NEAR) drop.add(part.id);
      continue;
    }
    const { min, max } = around(boxOf(part), turn, at);
    const center = scale(add(min, max), 0.5);
    // A previously generated straight may already carry snap pads between
    // its tracks. Let the new kit put its own pads under the remaining rail.
    const pad = part.typePath.includes('Build_QuarterPipeMiddle_') && isNear(center.y, 0) &&
      (isNear(min.x, 0) || isNear(max.x, length)) && isNear(max.x - min.x, 400);
    if (center.y < -5 || pad) drop.add(part.id);
  }
  const kept = removeParts(blueprint, drop);
  const ids = new Set(kept.objects.filter(isPart).map(p => p.instanceName));
  return readStraight(moveParts(kept, ids, translationOnly(rotate(forward, vec(0, -right, 0)))).blueprint);
}

/** How much lower than a floor the parts under it may reach, for an anchor to go there too. */
const NEAR_FLOOR = 250;

/**
 * Where a piece needs a part of its own that the next one can snap to: how far its underside is above the tracks. In the game, a
 * blueprint only turns with a foundation that is pointed at, and goes beside it with its underside level. So a floor from end to end
 * does, when nothing is under it. Without one, the next piece can't be brought in line with a turn. It is at a whole metre of the
 * designer, and nothing is lower. `fit` puts the lowest one on the designer's floor.
 */
export function anchorOf({ length, rows, rods, min, origin, roadPad }: Straight): number | undefined {
  if (roadPad !== undefined) return roadPad;
  const goesThrough = ({ from, to }: { from: number; to: number }) => isNear(from, 0) && isNear(to, length);
  const floor = Math.min(...rows.filter((row) => goesThrough(row) && familyOf(row.tiles[0]!.typePath) === 'foundation').map(({ tiles }) => tiles[0]!.min.z));
  if (floor - min.z < 10 || (floor < Infinity && floor - min.z > NEAR_FLOOR)) return undefined;
  const beams = Math.min(...rows.filter(goesThrough).map(({ tiles }) => tiles[0]!.min.z), ...rods.filter((rod) => goesThrough({ from: rod.min.x, to: rod.max.x })).map((rod) => rod.min.z));
  const lowest = floor < Infinity ? min.z : Math.min(beams, 0);
  return Math.floor((origin.z + lowest + NEAR) / limits.GRID) * limits.GRID - origin.z;
}

/** Tracks are 6 m wide (satisfactory.wiki.gg/wiki/Railway). */
export const HALF_TRACK = 300;
const splineOf = (part: SaveEntity) => part.properties.mSplineData;

/** The same straight, travelled the other way. */
export function turnedRound(straight: Straight): Straight {
  const { length } = straight;
  const point = ({ x, y, z }: Vec3): Vec3 => vec(length - x, -y, z);
  const box = <T extends { min: Vec3; max: Vec3 }>({ min, max }: T) => ({
    min: vec(length - max.x, -max.y, min.z), max: vec(length - min.x, -min.y, max.z),
  });
  const half = yawQuat(180);
  const fixed = <T extends Fixed>(part: T): T => ({ ...part, ...box(part), at: point(part.at), turn: multiply(half, part.turn) });
  const lane = (one: Lane): Lane => ({
    ...one, right: -one.right, from: length - one.to, to: length - one.from, isBack: !one.isBack, joints: one.joints.map((x) => length - x).reverse(),
  });
  return {
    ...straight, ...box(straight),
    tracks: straight.tracks.map(lane), lines: straight.lines.map(lane),
    rows: straight.rows.map((row) => ({ ...row, from: length - row.to, to: length - row.from, tiles: row.tiles.map(fixed).reverse() })),
    rods: straight.rods.map((rod) => ({ ...fixed(rod), right: -rod.right })),
    loose: straight.loose.map(fixed),
  };
}

/** Whether it looks the same from both ends, so that a piece that climbs is also the one that goes down, turned round. */
export function isSameBothWays(straight: Straight): boolean {
  const other = turnedRound(straight);
  const middle = ({ min, max }: Fixed) => scale(add(min, max), 0.5);
  const all = ({ rows, rods, loose }: Straight): Fixed[] => [...rows.flatMap(({ tiles }) => tiles), ...rods, ...loose];
  const [mine, theirs] = [all(straight), all(other)];
  const lanes = ({ tracks, lines }: Straight) => [...tracks, ...lines];
  return mine.every((part) => theirs.some((match) => match.typePath === part.typePath && distance(middle(part), middle(match)) < NEAR && isTurnedAlike(part, match)))
    && lanes(straight).every((lane) => lanes(other).some((match) =>
      match.kind === lane.kind && isNear(match.right, lane.right) && isNear(match.up, lane.up) && (lane.kind !== 'belt' || match.isBack === lane.isBack)));
}

/** Boxes look the same turned right round. What has a front doesn't. */
function isTurnedAlike(a: Fixed, b: Fixed): boolean {
  const between = multiply(conjugate(a.turn), b.turn);
  const isSame = Math.abs(between.w) > 0.9999;
  const isBox = ['foundation', 'pillar', 'beam', 'walkway'].includes(familyOf(a.typePath) ?? '') && !/Ramp|Stair|QuarterPipe|Corner/.test(a.typePath);
  return isSame || isBox;
}

