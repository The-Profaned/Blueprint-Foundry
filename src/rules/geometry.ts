import type { Quat, Transform, Vec3 } from '../blueprint/types';
import type { SplinePoint } from './types';

export const vec = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => vec(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => vec(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, s: number): Vec3 => vec(a.x * s, a.y * s, a.z * s);
export const mul = (a: Vec3, b: Vec3): Vec3 => vec(a.x * b.x, a.y * b.y, a.z * b.z);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 =>
  vec(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);
export const distance = (a: Vec3, b: Vec3): number => length(sub(a, b));

export function rotate(q: Quat, v: Vec3): Vec3 {
  const t = scale(cross(q, v), 2);
  return add(add(v, scale(t, q.w)), cross(q, t));
}

export function multiply(a: Quat, b: Quat): Quat {
  const v = add(add(scale(b, a.w), scale(a, b.w)), cross(a, b));
  return { ...v, w: a.w * b.w - dot(a, b) };
}

export const conjugate = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

export function yawQuat(degrees: number): Quat {
  const half = (degrees * Math.PI) / 360;
  return { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) };
}

/** The direction the part faces, seen from above. */
export function yawOf(q: Quat): number {
  const forward = rotate(q, vec(1, 0, 0));
  return (Math.atan2(forward.y, forward.x) * 180) / Math.PI;
}

/** The nearest whole number of steps. */
// Halfway goes up, also when rounding left it a hair short. Else the wheel skips a turn on a foundation turned by 45°.
export const closest = (value: number, step: number): number => Math.round(value / step + 1e-6) * step + 0;

export const toWorld = (t: Transform, p: Vec3): Vec3 =>
  add(t.translation, rotate(t.rotation, mul(p, t.scale3d)));

/** A box with any rotation. */
export interface OrientedBox {
  center: Vec3;
  axes: readonly [Vec3, Vec3, Vec3];
  half: readonly [number, number, number];
}

export function orientedBox(min: Vec3, max: Vec3, t: Transform): OrientedBox {
  const size = mul(sub(max, min), t.scale3d);
  return {
    center: toWorld(t, scale(add(min, max), 0.5)),
    axes: [
      rotate(t.rotation, vec(1, 0, 0)),
      rotate(t.rotation, vec(0, 1, 0)),
      rotate(t.rotation, vec(0, 0, 1)),
    ],
    half: [Math.abs(size.x) / 2, Math.abs(size.y) / 2, Math.abs(size.z) / 2],
  };
}

export const radiusAlong = (box: OrientedBox, axis: Vec3): number =>
  box.half[0] * Math.abs(dot(box.axes[0], axis)) +
  box.half[1] * Math.abs(dot(box.axes[1], axis)) +
  box.half[2] * Math.abs(dot(box.axes[2], axis));

/** World-aligned limits of a rotated box. */
export function limits(box: OrientedBox): { min: Vec3; max: Vec3 } {
  const reach = vec(
    radiusAlong(box, vec(1, 0, 0)),
    radiusAlong(box, vec(0, 1, 0)),
    radiusAlong(box, vec(0, 0, 1)),
  );
  return { min: sub(box.center, reach), max: add(box.center, reach) };
}

/** Separating-axis test. Boxes that overlap by `tolerance` or less only touch. */
export function boxesOverlap(a: OrientedBox, b: OrientedBox, tolerance: number): boolean {
  const between = sub(b.center, a.center);
  const axes = [...a.axes, ...b.axes];
  for (const u of a.axes) for (const v of b.axes) axes.push(cross(u, v));
  return axes.every((axis) => {
    const size = length(axis);
    if (size < 1e-6) return true;
    const unit = scale(axis, 1 / size);
    return radiusAlong(a, unit) + radiusAlong(b, unit) - Math.abs(dot(between, unit)) > tolerance;
  });
}

/** A point on the cubic Hermite curve that Unreal's spline component draws between two points. */
export function splinePosition(a: SplinePoint, b: SplinePoint, t: number): Vec3 {
  const [t2, t3] = [t * t, t * t * t];
  return add(
    add(scale(a.location, 2 * t3 - 3 * t2 + 1), scale(b.location, 3 * t2 - 2 * t3)),
    add(scale(a.leaveTangent, t3 - 2 * t2 + t), scale(b.arriveTangent, t3 - t2)),
  );
}

export interface SplineMeasure {
  length: number;
  /** Steepest slope anywhere on the curve, in degrees. */
  steepest: number;
  /** Steepest straight-line slope between two neighbouring points, in degrees. */
  incline: number;
  /** Tightest bend radius. Infinity for a straight line. */
  minRadius: number;
  /** Tightest bend radius seen from above. */
  minFlatRadius: number;
}

const slope = (v: Vec3): number =>
  length(v) < 1e-6 ? 0 : (Math.atan2(Math.abs(v.z), Math.hypot(v.x, v.y)) * 180) / Math.PI;

function bendRadius(velocity: Vec3, acceleration: Vec3): number {
  const turn = length(cross(velocity, acceleration));
  const speed = length(velocity);
  // Rounding noise on a straight line gives a tiny turn, so call very wide bends straight.
  return turn * 1e7 < speed ** 3 ? Infinity : speed ** 3 / turn;
}

/** How fast a piece of a curve goes at `t` from 0 to 1, and how that changes. */
function motionAt(a: SplinePoint, b: SplinePoint, chord: Vec3, t: number): { v: Vec3; acc: Vec3 } {
  const blend = (p: number, m0: number, m1: number): Vec3 =>
    add(scale(chord, p), add(scale(a.leaveTangent, m0), scale(b.arriveTangent, m1)));
  return { v: blend(6 * t - 6 * t * t, 3 * t * t - 4 * t + 1, 3 * t * t - 2 * t), acc: blend(6 - 12 * t, 6 * t - 4, 6 * t - 2) };
}

const SAMPLES = 64;

/** The same as `measureSpline(points).minRadius < radius`, and quick to answer when it is. */
export const bendsTighterThan = (points: readonly SplinePoint[], radius: number): boolean =>
  points.slice(1).some((b, i) => {
    const a = points[i]!;
    const chord = sub(b.location, a.location);
    // Long bends are tightest at an end or in the middle, so those come first.
    const isTight = (s: number) => {
      const { v, acc } = motionAt(a, b, chord, (s + 0.5) / SAMPLES);
      return bendRadius(v, acc) < radius;
    };
    if (isTight(0) || isTight(SAMPLES / 2) || isTight(SAMPLES - 1)) return true;
    for (let s = 1; s < SAMPLES - 1; s++) if (isTight(s)) return true;
    return false;
  });

/** Measures the cubic Hermite curve that Unreal's spline component draws through the points. */
export function measureSpline(points: readonly SplinePoint[], samples = SAMPLES): SplineMeasure {
  const result = { length: 0, steepest: 0, incline: 0, minRadius: Infinity, minFlatRadius: Infinity };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const chord = sub(b.location, a.location);
    result.incline = Math.max(result.incline, slope(chord));
    for (let s = 0; s < samples; s++) {
      const { v, acc } = motionAt(a, b, chord, (s + 0.5) / samples);
      result.length += length(v) / samples;
      result.steepest = Math.max(result.steepest, slope(v));
      result.minRadius = Math.min(result.minRadius, bendRadius(v, acc));
      result.minFlatRadius = Math.min(
        result.minFlatRadius,
        bendRadius({ ...v, z: 0 }, { ...acc, z: 0 }),
      );
    }
  }
  return result;
}
