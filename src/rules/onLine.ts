import type { Quat, Transform, Vec3 } from '../blueprint/types';
import type { ConnectionPoint } from '../catalog/types';
import { Curve, endOf } from './curve';
import { isBelt, isHypertube, isPipe } from './families';
import { headLiftOf, liftEndsAround } from './headLift';
import {
  add, closest, cross, distance, dot, length, multiply, rotate, scale, sub, vec, yawOf, yawQuat,
} from './geometry';
import { BELT_MIN_LENGTH, PIPE_MIN_LENGTH } from './limits';
import { facing } from './pathClearance';
import { isFree, isLiftAttachment, liftSpot, snapToLift, type LiftSpot } from './onLift';
import { placementOf } from './placement';
import type { PlacedPart, SplinePoint } from './types';

// Splitters, mergers, junctions, pumps and valves go on a belt, pipe or hypertube that is already there. The game cuts
// it in two around them, or joins them to its end. A throughput monitor goes on a belt without cutting it.

interface Rider {
  isLine(typePath: string): boolean;
  /** The connections that the line runs into and out of, in its own direction. Missing for a monitor. */
  through?: { in: ConnectionPoint; out: ConnectionPoint };
  /** Every connection that can go on the end of a line. */
  ends: ConnectionPoint[];
  /** How far from the middle the line is cut, when that isn't at the connections. */
  splice?: number;
  /** The shortest piece that may stay. */
  shortest: number;
  /** The line may turn at most `angle` degrees within `reach` of the middle. */
  turn: { reach: number; angle: number };
  /**
   * What the wheel does on the line: nothing on belts. Parts that flip get a second step, where it rolls them
   * around the line (mHasPipeRotationBuildStep).
   */
  wheel?: 'flip' | 'roll';
}

/** Its sideways axis stays level on every one in saved worlds, so the wheel doesn't roll it. */
const isEntrance = (typePath: string): boolean => placementOf(typePath)?.native === 'FGPipeHyperStart';

const KINDS = { belt: isBelt, pipe: isPipe, hyper: isHypertube };
const riders = new Map<string, Rider | undefined>();

function readRider(typePath: string): Rider | undefined {
  const { native = '', hologram, connections = [] } = placementOf(typePath) ?? {};
  if (hologram === 'FGSplineBuildableSnapHologram')
    return { isLine: isBelt, ends: [], shortest: 0, turn: { reach: 60, angle: 10 } };
  const kind = /(Merger|MergerPriority|Splitter|SplitterSmart)$/.test(native)
    ? 'belt'
    : /Pipeline(Pump|Junction)$/.test(native) ? 'pipe' : /PipeHyper(Junction|Start)$/.test(native) ? 'hyper' : undefined;
  if (!kind) return undefined;
  const ends = connections.filter((point) => point.kind === kind);
  const straight = ends.filter(({ position: { y, z } }) => Math.abs(y) < 1 && Math.abs(z) < 1);
  const from = straight.find(({ position }) => position.x < 0);
  const to = straight.find(({ position }) => position.x > 0);
  return {
    isLine: KINDS[kind],
    // The hypertube's Y junction and entrance have no two ends in line, and only go on the end of a tube.
    ...(from && to && { through: { in: from, out: to } }),
    ends,
    ...(kind === 'hyper' && { splice: 250 }),
    shortest: kind === 'belt' ? BELT_MIN_LENGTH : PIPE_MIN_LENGTH,
    turn: { reach: kind === 'belt' ? 240 : 140, angle: 3 },
    ...(kind !== 'belt' && !isEntrance(typePath) && { wheel: native.endsWith('PipelineJunction') ? 'roll' : 'flip' }),
  };
}

function riderOf(typePath: string): Rider | undefined {
  if (!riders.has(typePath)) riders.set(typePath, readRider(typePath));
  return riders.get(typePath);
}

/** How far from a support's middle its tube may end. Wall supports hold it off the wall. */
const SUPPORT_REACH = 150;
/** The place on a line that is nearest to a point: how far along it is, and the way the line goes there. */
export function nearestOn(line: PlacedPart, point: Vec3): { offset: number; length: number; position: Vec3; way: Vec3 } {
  const curve = Curve.of(line);
  const place = curve.nearest(point);
  return { offset: place.offset, length: curve.length, position: curve.position(place), way: curve.direction(place) };
}

/** Its ends and middle. */
export function pointsAlong(line: PlacedPart): Vec3[] {
  const curve = Curve.of(line);
  return [0, 0.5, 1].map((part) => curve.position(curve.at(part * curve.length)));
}

/** The two pieces of a line that is cut there, with the same shape. */
export function cutLine(line: PlacedPart, offset: number): [SplinePoint[], SplinePoint[]] {
  const curve = Curve.of(line);
  const at = curve.at(offset);
  return [curve.between(curve.at(0), at), curve.between(at, curve.at(curve.length))];
}

/** Items leave a belt at its end 1, so an input goes there. Pipes and tubes run both ways. */
const fitsEnd = (point: ConnectionPoint, end: 0 | 1): boolean =>
  point.kind !== 'belt' || point.direction === (end ? 'input' : 'output');

const roll = (degrees: number): Quat => {
  const { z, w } = yawQuat(degrees);
  return { x: z, y: 0, z: 0, w };
};

/** How far from the middle the line stops on the side of `point`. */
const cutAt = ({ splice }: Rider, point: ConnectionPoint | undefined): number => splice ?? Math.abs(point?.position.x ?? 0);

const isFlipped = (way: Vec3, rotation: Quat): boolean => dot(way, rotate(rotation, vec(1, 0, 0))) < 0;

interface Meeting {
  /** The other part's connection, where it is and which way it faces. */
  to: string;
  at: Vec3;
  out: Vec3;
}

/** The free connections where a hypertube entrance and a junction meet without a tube between them. No other two do in saves. */
function meetingsOn(part: PlacedPart, host: PlacedPart): Meeting[] {
  const rider = riderOf(host.typePath);
  if (rider?.isLine !== isHypertube || riderOf(part.typePath)?.isLine !== isHypertube) return [];
  if (isEntrance(part.typePath) === isEntrance(host.typePath)) return [];
  const { translation, rotation } = host.transform;
  return rider.ends
    .filter(({ name }) => !host.links?.some(({ own }) => own === name))
    .map((point) => ({
      to: point.name,
      at: add(translation, rotate(rotation, point.position)),
      out: rotate(multiply(rotation, point.rotation), vec(1, 0, 0)),
    }));
}

/** The part turned and moved so that its own connection meets one that faces `out`. */
function meet(part: PlacedPart, own: ConnectionPoint, { at, out }: Pick<Meeting, 'at' | 'out'>, turned = 0): Transform {
  const rotation = multiply(multiply(facing(scale(out, -1)), roll(turned)), yawQuat(-yawOf(own.rotation)));
  return { ...part.transform, translation: sub(at, rotate(rotation, own.position)), rotation };
}

/** The tube that ends on a support, for an entrance that is pointed at the support. Of stacked supports, each has its own. */
function tubeOn(part: PlacedPart, host: PlacedPart, parts: readonly PlacedPart[]): PlacedPart | undefined {
  if (!isEntrance(part.typePath) || !/Pole|WallAttachment/.test(placementOf(host.typePath)?.hologram ?? '')) return undefined;
  const { x, y, z } = host.transform.translation;
  // A pole holds nothing below its foot.
  const lowest = placementOf(host.typePath)?.onWalls ? -Infinity : z;
  return parts
    .filter((line) => isHypertube(line.typePath) && (line.spline?.length ?? 0) > 1)
    .flatMap((line) => ([0, 1] as const).filter((end) => isFree(line, end)).map((end) => ({ line, at: endOf(Curve.of(line), end).at })))
    .filter(({ at }) => Math.hypot(at.x - x, at.y - y) < SUPPORT_REACH && at.z >= lowest)
    .sort((a, b) => Math.abs(a.at.z - z) - Math.abs(b.at.z - z))[0]?.line;
}

/** Where the part goes on the belt, lift, pipe or hypertube under the pointer, or on the tube that ends on the support there. */
export function snapToLine(part: PlacedPart, host: PlacedPart, point: Vec3, wheelStep: number, parts: readonly PlacedPart[]): Transform | undefined {
  const near = ({ at }: Meeting) => distance(at, point);
  const [met] = meetingsOn(part, host).sort((a, b) => near(a) - near(b));
  if (met) {
    const { ends } = riderOf(part.typePath)!;
    const turns = Math.round(yawOf(part.transform.rotation) / wheelStep);
    return meet(part, ends[((turns % ends.length) + ends.length) % ends.length]!, met);
  }
  const line = tubeOn(part, host, parts);
  if (!line) return snapOnLine(part, host, point, wheelStep, parts);
  const { x, y } = host.transform.translation;
  return snapOnLine(part, line, vec(x, y, point.z), wheelStep, parts);
}

/**
 * How near the pointer has to be to where another pump's lift ends, for a pump to go exactly there.
 * shortcut: a guess, as the game has the number in its code. The mark itself reaches this far.
 */
const LIFT_END_REACH = 100;

function snapOnLine(part: PlacedPart, line: PlacedPart, point: Vec3, wheelStep: number, parts: readonly PlacedPart[]): Transform | undefined {
  if (line.liftTop) return snapToLift(part, line, point, wheelStep);
  const rider = riderOf(part.typePath);
  if (!rider?.isLine(line.typePath) || (line.spline?.length ?? 0) < 2) return undefined;
  const curve = Curve.of(line);
  const degrees = closest(yawOf(part.transform.rotation), wheelStep);
  const notches = Math.round(degrees / wheelStep);
  let { offset } = curve.nearest(point);

  const { through } = rider;
  const flip = rider.wheel === 'flip' && notches % 2 !== 0;
  const [before, after] = [cutAt(rider, flip ? through?.out : through?.in), cutAt(rider, flip ? through?.in : through?.out)];
  const [least, most] = [before + rider.shortest, curve.length - after - rider.shortest];
  const isShort = !through || least > most;
  const nearEnd = offset < curve.length / 2 ? 0 : 1;
  if (rider.ends.length > 0) {
    const free = ([nearEnd, 1 - nearEnd] as (0 | 1)[]).filter((end) => isFree(line, end));
    const end = isShort ? free[0] : offset < least ? free.find((e) => e === 0) : offset > most ? free.find((e) => e === 1) : undefined;
    const fitting = end === undefined ? [] : rider.ends.filter((p) => fitsEnd(p, end));
    if (end !== undefined && fitting.length > 0) {
      // The one in line comes first, and the wheel goes on to the next.
      const usual = end ? through?.in : through?.out;
      fitting.sort((a, b) => Number(b === usual) - Number(a === usual));
      const turns = rider.wheel === 'roll' ? 0 : notches;
      const own = fitting[((turns % fitting.length) + fitting.length) % fitting.length]!;
      const { at, out } = endOf(curve, end);
      return meet(part, own, { at, out }, rider.wheel === 'roll' ? degrees : 0);
    }
    if (!through) return undefined;
    if (headLiftOf(part.typePath)) {
      const away = (end: { offset: number }) => Math.abs(end.offset - offset);
      const [end] = liftEndsAround(line, parts).filter(({ pipe }) => pipe === line).sort((a, b) => away(a) - away(b));
      if (end && away(end) <= LIFT_END_REACH) offset = end.offset;
    }
    if (!isShort) offset = Math.min(most, Math.max(least, offset));
  }
  const place = curve.at(offset);
  const turned = rider.wheel === 'roll' ? roll(degrees) : yawQuat(flip ? 180 : 0);
  return {
    ...part.transform,
    translation: curve.position(place),
    rotation: multiply(facing(curve.direction(place)), turned),
  };
}

export type LineSpot =
  | LiftSpot
  /** The line is cut in two, and each piece ends at a connection of the part. Belts under a monitor stay whole. */
  | { kind: 'on'; line: PlacedPart; offset: number; pieces?: { route: SplinePoint[]; connection: string }[]; problem?: 'bend' | 'short' }
  /** The part's connection is on the free end of the line. */
  | { kind: 'end'; line: PlacedPart; end: 0 | 1; connection: string }
  /** The part's connection is on the free connection of another part. */
  | ({ kind: 'part'; host: PlacedPart; connection: string } & Meeting);

/** Rounding in snapToLine stays far below this. */
const NEAR = 1;
/** How much too short a piece may be from rounding. */
const ROUNDING = 0.05;
const STRAIGHT = Math.cos((2 * Math.PI) / 180);

const angleBetween = (a: Vec3, b: Vec3): number => (Math.atan2(length(cross(a, b)), dot(a, b)) * 180) / Math.PI;

/** Ends a piece exactly at the part's connection. */
function meetAt(route: SplinePoint[], index: 0 | -1, location: Vec3, way: Vec3): SplinePoint[] {
  const own = route.at(index)!;
  const tangent = scale(way, length(own.leaveTangent));
  const met = { location, arriveTangent: tangent, leaveTangent: tangent };
  return index === 0 ? [met, ...route.slice(1)] : [...route.slice(0, -1), met];
}

/** What the part does to the line it stands on or at. Undefined when it is on none. */
export function lineSpot(part: PlacedPart, parts: readonly PlacedPart[]): LineSpot | undefined {
  const { typePath, transform } = part;
  if (isLiftAttachment(typePath)) return liftSpot(part, parts);
  const rider = riderOf(typePath);
  if (!rider) return undefined;
  const { translation, rotation } = transform;
  const inWorld = (at: Vec3) => add(translation, rotate(rotation, at));
  /** The part's own connection that is at `at`, and faces it. */
  const ownAt = ({ at, out }: Pick<Meeting, 'at' | 'out'>, ends = rider.ends) =>
    ends.find((p) => distance(inWorld(p.position), at) < NEAR && dot(rotate(multiply(rotation, p.rotation), vec(1, 0, 0)), out) < -STRAIGHT);
  for (const line of parts) {
    for (const met of meetingsOn(part, line)) {
      const own = ownAt(met);
      if (own) return { kind: 'part', host: line, connection: own.name, ...met };
    }
    if (!rider.isLine(line.typePath) || (line.spline?.length ?? 0) < 2) continue;
    const curve = Curve.of(line);
    for (const end of [0, 1] as const) {
      if (!isFree(line, end)) continue;
      const own = ownAt(endOf(curve, end), rider.ends.filter((p) => fitsEnd(p, end)));
      if (own) return { kind: 'end', line, end, connection: own.name };
    }
    const place = curve.nearest(translation);
    if (distance(curve.position(place), translation) > NEAR) continue;
    const way = curve.direction(place);
    const own = rotate(rotation, vec(1, 0, 0));
    const isAlong = rider.wheel ? Math.abs(dot(own, way)) > STRAIGHT : dot(own, way) > STRAIGHT;
    if (!isAlong || (rider.ends.length > 0 && !rider.through)) continue;

    const { offset } = place;
    const { angle } = rider.turn;
    // The pieces end straight at the connections, so the line has to be straight up to there.
    const reach = Math.max(rider.turn.reach, ...(rider.through ? [cutAt(rider, rider.through.in), cutAt(rider, rider.through.out)] : []));
    const isBent = [offset - reach, offset + reach].some(
      (near) => angleBetween(way, curve.direction(curve.at(Math.min(curve.length, Math.max(0, near))))) > angle,
    );
    const spot = { kind: 'on', line, offset, ...(isBent && { problem: 'bend' as const }) } as const;
    if (!rider.through) return spot;

    const flipped = isFlipped(way, rotation);
    const [first, last] = flipped ? [rider.through.out, rider.through.in] : [rider.through.in, rider.through.out];
    const [stop, start] = [offset - cutAt(rider, first), offset + cutAt(rider, last)];
    if (stop < rider.shortest - ROUNDING || curve.length - start < rider.shortest - ROUNDING) return { ...spot, problem: 'short' };
    const along = flipped ? scale(own, -1) : own;
    const cut = (at: number) => add(translation, scale(along, at - offset));
    return {
      ...spot,
      pieces: [
        { route: meetAt(curve.between(curve.at(0), curve.at(stop)), -1, cut(stop), along), connection: first.name },
        { route: meetAt(curve.between(curve.at(start), curve.at(curve.length)), 0, cut(start), along), connection: last.name },
      ],
    };
  }
  return undefined;
}

/** The part turned around the line it is on or at. Undefined when the game has no step for that. */
export function rollOnLine(part: PlacedPart, parts: readonly PlacedPart[], degrees: number): Transform | undefined {
  const spot = riderOf(part.typePath)?.wheel === 'flip' ? lineSpot(part, parts) : undefined;
  if (!spot || spot.kind === 'lift') return undefined;
  const { translation, rotation } = part.transform;
  const middle = (curve: Curve, offset: number) => ({ at: translation, out: curve.direction(curve.at(offset)) });
  const { at, out } = spot.kind === 'part' ? spot : spot.kind === 'end' ? endOf(Curve.of(spot.line), spot.end) : middle(Curve.of(spot.line), spot.offset);
  const half = (degrees * Math.PI) / 360;
  const turn = { ...scale(out, Math.sin(half)), w: Math.cos(half) };
  return { ...part.transform, translation: add(at, rotate(turn, sub(translation, at))), rotation: multiply(turn, rotation) };
}

/** Why the game would refuse a part on a line, or what is wrong with one that stands on it. */
export function lineProblem(
  part: PlacedPart, parts: readonly PlacedPart[], isBuilt: boolean,
): { severity: 'error' | 'warning'; message: string } | undefined {
  const rider = riderOf(part.typePath);
  // A part that is joined already stands between two lines.
  if (!(rider || isLiftAttachment(part.typePath)) || part.links) return undefined;
  const error = (message: string) => ({ severity: 'error', message }) as const;
  const spot = lineSpot(part, parts);
  if (!spot) return rider?.ends.length === 0 ? error('This has to be on a conveyor belt.') : undefined;
  if (spot.kind === 'end' || spot.kind === 'part') return undefined;
  // The line is cut when a part is built on it, and not when one is moved there.
  if (isBuilt && (spot.kind === 'lift' || rider?.through)) {
    return { severity: 'warning', message: 'This stands on a line without being joined to it. Build it there instead of moving it.' };
  }
  if (spot.problem) return error(spot.problem === 'bend' ? 'The bend is too sharp here.' : 'There is no room for it here.');
  if (spot.kind === 'lift') return undefined;
  const cut = rider?.through && Math.max(cutAt(rider, rider.through.in), cutAt(rider, rider.through.out));
  const isWatched = parts.some((other) => {
    if (!cut || riderOf(other.typePath)?.ends.length !== 0) return false;
    const watched = lineSpot(other, [spot.line]);
    return watched?.kind === 'on' && Math.abs(watched.offset - spot.offset) < cut;
  });
  return isWatched ? error('A throughput monitor is in the way.') : undefined;
}
