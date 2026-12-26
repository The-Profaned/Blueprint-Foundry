import type { Transform, Vec3 } from '../blueprint/types';
import { isLift } from './families';
import { closest, distance, multiply, rotate, vec, yawOf, yawQuat } from './geometry';
import { LIFT_LOWEST_SEEN } from './limits';
import { placementOf } from './placement';
import type { PlacedPart } from './types';

// A splitter or merger on a lift is a part of its own, which the game takes when a normal one is pointed at a lift. The
// lift goes through it from top to bottom, and its two other connections stay on the sides.

const VERSIONS = /CA_(Merger|Splitter)(?:Lift)?(Smart|Programmable|Priority)?\/Build_ConveyorAttachment\1\2(Lift)?\.\w+$/;

export const isLiftAttachment = (typePath: string): boolean => VERSIONS.exec(typePath)?.[3] !== undefined;

/** The splitter or merger that the game builds on a lift, or anywhere else. Other parts stay what they are. */
export const versionFor = (typePath: string, onLift: boolean): string =>
  typePath.replace(VERSIONS, (_, kind: string, extra = '') => {
    const name = `Build_ConveyorAttachment${kind}${extra}${onLift ? 'Lift' : ''}`;
    return `CA_${kind}${onLift ? 'Lift' : ''}${extra}/${name}.${name}_C`;
  });

/** The connections at the top and the bottom. */
const uprights = (typePath: string) =>
  placementOf(typePath)!.connections.filter(({ rotation }) => Math.abs(rotate(rotation, vec(1, 0, 0)).z) > 0.9);

/** An end in a floor hole is taken too, even while no line comes from the other side. */
export const isFree = (line: PlacedPart, end: 0 | 1): boolean =>
  !line.holeEnds?.includes(end) && !line.links?.some(({ own }) => own.endsWith(`${end}`));

/** Rounding stays far below this. */
const NEAR = 1;

/** A free end that a connection of the part can meet, and where the part's origin then is. */
function endsFor(typePath: string, lift: PlacedPart) {
  const { translation } = lift.transform;
  const heights = [translation.z, translation.z + lift.liftTop!.translation.z];
  if (lift.liftReversed) heights.reverse();
  return ([0, 1] as const).filter((end) => isFree(lift, end)).map((end) => {
    const isTop = heights[end]! > heights[1 - end]!;
    // The connection above meets what is over the part, and the one below what is under it.
    const own = uprights(typePath).find(({ rotation }) => rotate(rotation, vec(1, 0, 0)).z > 0 !== isTop)!;
    return { end, isTop, connection: own.name, z: heights[end]! - own.position.z };
  });
}

const spanOf = ({ transform, liftTop }: PlacedPart): [number, number] => {
  const ends = [transform.translation.z, transform.translation.z + liftTop!.translation.z];
  return [Math.min(...ends), Math.max(...ends)];
};

/** Where the part goes on the lift under the pointer. */
export function snapToLift(part: PlacedPart, lift: PlacedPart, point: Vec3, wheelStep: number): Transform | undefined {
  if (!lift.liftTop || !isLiftAttachment(part.typePath)) return undefined;
  const [low, high] = spanOf(lift);
  const [least, most] = [low + LIFT_LOWEST_SEEN, high - LIFT_LOWEST_SEEN];
  const isShort = least > most;
  const isUpper = point.z > (low + high) / 2;
  const free = endsFor(part.typePath, lift);
  const end = isShort
    ? (free.find(({ isTop }) => isTop === isUpper) ?? free[0])
    : free.find(({ isTop }) => (isTop ? point.z > most : point.z < least));
  const z = end?.z ?? (isShort ? (low + high) / 2 : Math.min(most, Math.max(least, point.z)));
  const { x, y } = lift.transform.translation;
  // In every saved one, the sides look the same way as the lift's output or straight back.
  // shortcut: whether the wheel turns it by 90 or 180 degrees isn't known, until someone looks in the game.
  const turn = yawOf(multiply(lift.transform.rotation, lift.liftTop.rotation)) + 90 + closest(yawOf(part.transform.rotation), wheelStep);
  return { ...part.transform, translation: vec(x, y, z), rotation: yawQuat(turn) };
}

export type LiftSpot =
  /** The lift is cut in two where the part's origin is. */
  | { kind: 'lift'; line: PlacedPart; problem?: 'short' }
  /** The part's connection is on the free end of the lift. */
  | { kind: 'end'; line: PlacedPart; end: 0 | 1; connection: string };

/** What a splitter or merger does to the lift it stands on or at. */
export function liftSpot({ typePath, transform }: PlacedPart, parts: readonly PlacedPart[]): LiftSpot | undefined {
  const { translation } = transform;
  for (const line of parts) {
    if (!line.liftTop || !isLift(line.typePath)) continue;
    const { x, y } = line.transform.translation;
    if (distance(vec(x, y, 0), vec(translation.x, translation.y, 0)) > NEAR) continue;
    const met = endsFor(typePath, line).find(({ z }) => Math.abs(z - translation.z) < NEAR);
    if (met) return { kind: 'end', line, end: met.end, connection: met.connection };
    const [low, high] = spanOf(line);
    const shorter = Math.min(translation.z - low, high - translation.z);
    if (shorter < NEAR) continue;
    return { kind: 'lift', line, ...(shorter < LIFT_LOWEST_SEEN - NEAR && { problem: 'short' as const }) };
  }
  return undefined;
}
