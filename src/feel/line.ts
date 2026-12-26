import type { Transform, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import type { PartDef } from '../catalog/types';
import { className, familyOf, isHypertube, isPipe } from '../rules/families';
import { add, closest, conjugate, cross, dot, rotate, scale, sub, vec } from '../rules/geometry';
import { placementOf } from '../rules/placement';

/** The most parts the game places in one line. */
export const MAX_LINE = 10;

/** In the order that R steps through them. No part has Vertical without Zoop. */
export const BUILD_MODES = ['Default', 'Zoop', 'Vertical'] as const;
const VERTICAL = 2;

export type Axis = 'x' | 'y' | 'z';

/**
 * The part's own axes that Zoop can go along, by the hologram that places the part: those with
 * mBuildModeZoop in the game's files, without the directions in mDefaultBlockedZoopDirections.
 * A barrier could go along x too, but how far apart isn't known.
 */
const ZOOP: Record<string, readonly Axis[]> = {
  Holo_Foundation_C: ['x', 'y'],
  Holo_FoundationSideZoop_C: ['x'],
  Holo_Ramp_C: ['x', 'y'],
  Holo_RampDouble_C: ['x', 'y'],
  Holo_Roof_C: ['x', 'y'],
  Holo_Wall_C: ['y', 'z'],
  Holo_Railing_C: ['y'],
  Holo_Barrier_C: ['y'],
  Holo_Barrier_Corner_C: ['x', 'y', 'z'],
  Holo_Pillar_C: ['x', 'y', 'z'],
  Holo_WalkwayStraight_C: ['x'],
  Holo_WalkwayCross_C: ['x', 'y'],
  Holo_WalkwayT_C: ['y'],
  Holo_ConveyorStackable_C: ['z'],
  Holo_PipelineStackable_C: ['z'],
  Holo_StackableShelf_C: ['x', 'y', 'z'],
};

export const zoopAxes = (part: PartDef): readonly Axis[] => ZOOP[className(part.hologram ?? '')] ?? (isSign(part.hologram) ? FACE : []);

/** How many of BUILD_MODES the part has. */
export function buildModesFor(part: PartDef | undefined): number {
  const hologram = className(part?.hologram ?? '');
  if (hologram === 'Holo_Foundation_C') return VERTICAL + 1;
  return ZOOP[hologram] || isSign(hologram) ? 2 : 1;
}

/** Not the ones made from it that say otherwise: `mBuildModeCategory` in Holo_Barrier. */
const ARCHITECTURE = /^Holo_(Foundation|FoundationSideZoop|Ramp|RampDouble|Roof|Wall|Railing|Barrier_Corner|Walkway\w+|\w+Stackable|StackableShelf)_C$/;

/**
 * Parts with the same answer share the build mode that was used last (EHologramBuildModeCategory). Which holograms are
 * architecture is set in code. Those based on the factory building hologram are likely.
 */
export function modeGroup(typePath: string): string {
  if (isPipe(typePath) || isHypertube(typePath)) return 'pipe';
  return ARCHITECTURE.test(className(catalog.get(typePath)?.hologram ?? '')) ? 'architecture' : typePath;
}

/** The build mode to start with. One that this part doesn't have makes it the first. */
export function lastMode(used: Readonly<Record<string, number>>, typePath: string): number {
  const group = modeGroup(typePath);
  const last = used[group] ?? 0;
  return group === 'architecture' && last >= buildModesFor(catalog.get(typePath)) ? 0 : last;
}

/** Signs zoop since 1.2. That is set in code, so their directions are a guess: along the face, sideways and up. */
const isSign = (hologram = '') => className(hologram).startsWith('Holo_StandaloneSign_');
const FACE: readonly Axis[] = ['x', 'z'];

/** From one part of a line to the next, in the part's own space. */
export function stepAlong(typePath: string, axis: Axis): Vec3 {
  const { hologram, shape } = catalog.get(typePath) ?? {};
  if (isSign(hologram) && shape && 'bounds' in shape) {
    // Without the frame, this is the sign's mWorldDimensions.
    const wide = closest(shape.bounds.max[axis] - shape.bounds.min[axis], 50);
    return vec(axis === 'x' ? wide : 0, axis === 'y' ? wide : 0, axis === 'z' ? wide : 0);
  }
  const { size = {}, noSnapOn = [] } = placementOf(typePath) ?? {};
  const [x = 800, y = 800, z = 400] = Array.isArray(size.size)
    ? size.size
    : [size.depth ?? size.size, size.width ?? size.size, size.height ?? size.stackHeight];
  // Sloped railings go on climbing.
  if (axis === 'y') return vec(0, y, familyOf(typePath) === 'wall' ? (size.elevation ?? 0) : 0);
  // Tilted walls lean out along x.
  if (axis === 'z') return vec(size.angularDepth ?? 0, 0, z);
  // Walkways climb towards the front and ramps towards the back. What slopes underneath goes the other way.
  const rise = size.elevation ?? 0;
  const isUp = familyOf(typePath) === 'walkway' || !noSnapOn.includes('top');
  return vec(x, 0, rise && (isUp ? rise : -rise));
}

/** Where the camera is and which way the middle of the screen points. */
export interface Ray {
  origin: Vec3;
  direction: Vec3;
}

/**
 * A row of touching parts from `start` to where the ray points. The first is always `start`.
 * Zoop goes flat, along the slope of a ramp, or sideways and up for walls. Other parts that can
 * also go up do so when the ray passes over the first one. Vertical makes a stack.
 */
export function lineOf(
  part: PartDef, start: Transform, ray: Ray, reach: number, buildMode: number, ways = zoopAxes(part),
): Transform[] {
  if (!('bounds' in part.shape)) return [start];
  const { min, max } = part.shape.bounds;
  const axes: readonly Axis[] = buildMode === VERTICAL ? ['z'] : ways;
  const [x, y, z] = [stepAlong(part.typePath, 'x'), stepAlong(part.typePath, 'y'), stepAlong(part.typePath, 'z')];
  const steps = { x, y, z };
  // From here on, everything is in the first part's own space.
  const toPart = conjugate(start.rotation);
  const eye = rotate(toPart, sub(ray.origin, start.translation));
  const look = rotate(toPart, ray.direction);

  // Walls and signs are followed along their own face, everything else along the ground.
  const isWall = axes.includes('z') && axes.length === 2;
  const sides = isWall ? axes : axes.filter((axis) => axis !== 'z');
  const plane = isWall ? cross(steps[axes[0]!], steps[axes[1]!]) : cross(x, y);
  const hit = -dot(eye, plane) / dot(look, plane);
  const isHit = hit > 0 && hit <= reach;
  let options: { axis: Axis; along: number }[];
  if (sides.length > 0 && (isHit || sides.length === axes.length)) {
    // Past the horizon, as far that way as it goes.
    const at = add(eye, scale(look, isHit ? hit : reach));
    options = sides.map((axis) => ({ axis, along: at[axis] }));
  } else {
    // The height at which the ray passes closest to the first part.
    const flat = look.x ** 2 + look.y ** 2;
    const passes = flat < 1e-6 ? 0 : -(eye.x * look.x + eye.y * look.y) / flat;
    if (passes <= 0 || !axes.includes('z')) return [start];
    options = [{ axis: 'z', along: eye.z + look.z * passes }];
  }

  // Counted from the part's face, so that pointing at the part itself adds nothing.
  const past = ({ axis, along }: (typeof options)[number]) =>
    axis === 'z' ? Math.max(min.z - along, along - max.z) : Math.abs(along) - steps[axis][axis] / 2;
  const way = options.reduce((a, b) => (past(b) > past(a) ? b : a));
  const count = Math.min(MAX_LINE - 1, Math.max(0, Math.ceil(past(way) / steps[way.axis][way.axis] - 1e-3)));
  const step = rotate(start.rotation, scale(steps[way.axis], way.along < 0 ? -1 : 1));
  return Array.from({ length: count + 1 }, (_, i) => ({ ...start, translation: add(start.translation, scale(step, i)) }));
}
