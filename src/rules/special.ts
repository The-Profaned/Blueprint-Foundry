import type { Quat, Transform, Vec3 } from '../blueprint/types';
import { faceAt, mounted } from './attach';
import { familyOf, isTrack } from './families';
import { add, closest, conjugate, distance, multiply, rotate, scale, sub, vec, yawOf, yawQuat } from './geometry';
import { PLATFORM, solidOf } from './joins';
import { ELEVATOR_FLOOR, ELEVATOR_STOPS_APART, GRID, LADDER_SEGMENT, RAIL_MIN_LENGTH, TOUCH_TOLERANCE } from './limits';
import { nearestOn } from './onLine';
import { placementOf } from './placement';
import type { PlacedPart } from './types';

// Parts that the game places in a way of their own.

/** The lowest part of a wall, where a ladder starts at its foot (mLadderBottomSnapThreshold). */
const LADDER_FOOT = 0.4;
/** Where ladders stand in saved worlds: this far from the middle of a wall, and from the side of a foundation. */
const LADDER_OFF_WALL = 50;
const LADDER_OFF_SIDE = 10;

const inside = (host: PlacedPart, point: Vec3): Vec3 =>
  rotate(conjugate(host.transform.rotation), sub(point, host.transform.translation));

const placeOn = (part: PlacedPart, host: PlacedPart, at: Vec3, turned: Quat): Transform => ({
  ...part.transform,
  translation: add(host.transform.translation, rotate(host.transform.rotation, at)),
  rotation: multiply(host.transform.rotation, turned),
});

/** How far a part is turned against another one, in whole steps. */
const turnOn = (part: PlacedPart, host: PlacedPart, step: number): Quat =>
  yawQuat(closest(yawOf(multiply(conjugate(host.transform.rotation), part.transform.rotation)), step));

/** Ladders go on above or below another one, and stand against walls and the sides of foundations. */
function placeLadder(part: PlacedPart, host: PlacedPart, local: Vec3): Transform | undefined {
  const family = familyOf(host.typePath);
  if (family === 'ladder') {
    const height = host.height ?? LADDER_SEGMENT;
    const z = local.z > height / 2 ? height : -(part.height ?? LADDER_SEGMENT);
    return placeOn(part, host, vec(0, 0, z), yawQuat(0));
  }
  const solid = solidOf(host.typePath);
  if (!solid || (family !== 'wall' && family !== 'foundation')) return undefined;
  const { min, max } = solid;
  if (family === 'foundation' && (local.z > max.z - 1 || local.z < min.z + 1)) return undefined;
  const up = local.z - min.z;
  const z = min.z + (up <= (max.z - min.z) * LADDER_FOOT ? 0 : Math.floor(up / GRID) * GRID);
  const out =
    family === 'wall'
      ? vec(local.x < 0 ? -1 : 1, 0, 0)
      : faceAt({ ...local, z: 0 }, { min: { ...min, z: -Infinity }, max: { ...max, z: Infinity } });
  const x = out.x ? out.x * (family === 'wall' ? LADDER_OFF_WALL : max.x + LADDER_OFF_SIDE) : closest(local.x, GRID);
  const y = out.y ? out.y * (max.y + LADDER_OFF_SIDE) : closest(local.y, GRID);
  return placeOn(part, host, vec(x, y, z), mounted('x', out));
}

/** Whether a ladder that starts with a piece here can go on up or down: not from the floor, nor into the ladder it goes on from. */
export function ladderWays({ translation: { x, y, z } }: Transform, parts: readonly PlacedPart[]): { up: boolean; down: boolean } {
  const ladders = parts.filter(({ typePath, transform: { translation: at } }) => familyOf(typePath) === 'ladder' && Math.hypot(at.x - x, at.y - y) < TOUCH_TOLERANCE);
  const isAt = (one: number, other: number) => Math.abs(one - other) < TOUCH_TOLERANCE;
  return {
    up: !ladders.some(({ transform }) => isAt(transform.translation.z, z + LADDER_SEGMENT)),
    down: z >= LADDER_SEGMENT - TOUCH_TOLERANCE && !ladders.some(({ transform, height = LADDER_SEGMENT }) => isAt(transform.translation.z + height, z)),
  };
}

/** The elevator that a stop belongs to: the one whose shaft it is on. */
export const elevatorAt = (stop: PlacedPart, parts: readonly PlacedPart[]): PlacedPart | undefined =>
  parts.find((part) => {
    if (familyOf(part.typePath) !== 'elevator') return false;
    const { x, y, z } = inside(part, stop.transform.translation);
    return Math.hypot(x, y) < TOUCH_TOLERANCE && z > -TOUCH_TOLERANCE && z < (part.height ?? 0) + TOUCH_TOLERANCE;
  });

/** How high the elevator's stops are, without this one. */
export const stopHeights = (elevator: PlacedPart, parts: readonly PlacedPart[], except?: string): number[] =>
  parts
    .filter((part) => part.id !== except && familyOf(part.typePath) === 'elevatorStop' && elevatorAt(part, [elevator]))
    .map((part) => inside(elevator, part.transform.translation).z);

/** Stops go anywhere along the shaft, in steps of its shortest piece, 1 m, where there is room for a floor. */
function placeStop(part: PlacedPart, elevator: PlacedPart, height: number, parts: readonly PlacedPart[]): Transform {
  const top = Math.max(0, (elevator.height ?? 0) - ELEVATOR_FLOOR);
  const others = stopHeights(elevator, parts, part.id);
  const isFree = (z: number) => others.every((other) => Math.abs(z - other) >= ELEVATOR_STOPS_APART - TOUCH_TOLERANCE);
  const wanted = Math.min(top, Math.max(0, closest(height, GRID)));
  const free = Array.from({ length: Math.floor(top / GRID) + 1 }, (_, i) => i * GRID).filter(isFree);
  const z = free.reduce((best, next) => (Math.abs(next - wanted) < Math.abs(best - wanted) ? next : best), free[0] ?? wanted);
  return placeOn(part, elevator, vec(0, 0, z), turnOn(part, elevator, 90));
}

/** The ends of a track, and the direction in which it would go on from there. */
function trackEnds(track: PlacedPart): { name: string; at: Vec3; out: Vec3 }[] {
  const points = track.spline ?? [];
  const [first, last] = [points[0], points.at(-1)];
  if (!first || !last) return [];
  const toWorld = (v: Vec3) => rotate(track.transform.rotation, v);
  return [
    { name: 'TrackConnection0', at: first.location, out: scale(first.leaveTangent, -1) },
    { name: 'TrackConnection1', at: last.location, out: last.arriveTangent },
  ].map(({ name, at, out }) => ({ name, at: add(track.transform.translation, toWorld(at)), out: toWorld(out) }));
}

/** The track that is pointed at. That of a train platform goes through its middle, and its outline is in front of it. */
function trackAt(host: PlacedPart, parts: readonly PlacedPart[]): PlacedPart | undefined {
  if (isTrack(host.typePath)) return host;
  if (familyOf(host.typePath) !== 'platform') return undefined;
  return parts.find((part) => {
    const [a, b] = isTrack(part.typePath) ? trackEnds(part) : [];
    return a && b && distance(scale(add(a.at, b.at), 0.5), host.transform.translation) < TOUCH_TOLERANCE;
  });
}

/** Where a track can be cut in two for what is pointed at. Not near its ends, and never the track of a platform. */
export function cutOfTrack(track: PlacedPart, point: Vec3): { position: Vec3; way: Vec3; offset: number } | undefined {
  if (!isTrack(track.typePath) || track.typePath.endsWith('Integrated_C') || (track.spline?.length ?? 0) < 2) return undefined;
  const { offset, length, position, way } = nearestOn(track, point);
  return Math.min(offset, length - offset) < RAIL_MIN_LENGTH - TOUCH_TOLERANCE ? undefined : { position, way, offset };
}

/** Pointing along a direction, without leaning sideways. */
function along({ x, y, z }: Vec3): Quat {
  const half = Math.atan2(z, Math.hypot(x, y)) / 2;
  return multiply(yawQuat((Math.atan2(y, x) * 180) / Math.PI), { x: 0, y: -Math.sin(half), z: 0, w: Math.cos(half) });
}

/** Buffer stops close a free end of a track. Signals stand at an end or cut the track in two, on the side that is pointed at. */
function placeOnTrack(part: PlacedPart, track: PlacedPart, point: Vec3): Transform | undefined {
  const isBuffer = familyOf(part.typePath) === 'bufferStop';
  const taken = (name: string) => track.links?.some((link) => link.own.toLowerCase() === name.toLowerCase());
  const [end] = trackEnds(track)
    .filter(({ name }) => !isBuffer || !taken(name))
    .sort((a, b) => distance(a.at, point) - distance(b.at, point));
  if (!end) return undefined;
  if (isBuffer) {
    const joint = placementOf(part.typePath)?.connections[0];
    if (!joint) return undefined;
    const rotation = multiply(along(scale(end.out, -1)), conjugate(joint.rotation));
    return { ...part.transform, translation: sub(end.at, rotate(rotation, joint.position)), rotation };
  }
  // The post stands on the right of the direction that the signal is for.
  const cut = cutOfTrack(track, point);
  const [at, way] = cut ? [cut.position, cut.way] : [end.at, end.out];
  const facing = along({ ...way, z: 0 });
  const isRight = rotate(conjugate(facing), sub(point, at)).y >= 0;
  return { ...part.transform, translation: at, rotation: isRight ? facing : multiply(facing, yawQuat(180)) };
}

/** Whether a station or platform has another one at either end. */
export const joinsPlatform = (part: PlacedPart, parts: readonly PlacedPart[]): boolean =>
  parts.some((other) => {
    if (other.id === part.id || familyOf(other.typePath) !== 'platform') return false;
    const { x, y, z } = inside(part, other.transform.translation);
    return Math.abs(Math.abs(x) - PLATFORM) < TOUCH_TOLERANCE && Math.hypot(y, z) < TOUCH_TOLERANCE;
  });

export function snapSpecial(part: PlacedPart, host: PlacedPart, local: Vec3, parts: readonly PlacedPart[]): Transform | undefined {
  switch (familyOf(part.typePath)) {
    case 'ladder':
      return placeLadder(part, host, local);
    case 'elevatorStop': {
      const elevator = familyOf(host.typePath) === 'elevator' ? host : elevatorAt(host, parts);
      const height = elevator && inside(elevator, add(host.transform.translation, rotate(host.transform.rotation, local))).z;
      return elevator && placeStop(part, elevator, height!, parts);
    }
    case 'ceilingLight': {
      // It hangs from its origin, so it needn't be turned over.
      const solid = familyOf(host.typePath) === 'foundation' ? solidOf(host.typePath) : undefined;
      if (!solid || local.z > solid.min.z + 1) return undefined;
      return placeOn(part, host, vec(closest(local.x, GRID), closest(local.y, GRID), solid.min.z), turnOn(part, host, 45));
    }
    case 'bufferStop':
    case 'signal': {
      const track = trackAt(host, parts);
      return track && placeOnTrack(part, track, add(host.transform.translation, rotate(host.transform.rotation, local)));
    }
    default:
      return undefined;
  }
}
