import type { Quat, Transform, Vec3 } from '../blueprint/types';

// Plain vector maths in the game's own coordinates.

export const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
export const NO_ROTATION: Quat = { x: 0, y: 0, z: 0, w: 1 };

export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const subtract = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const distance = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export const multiply = (a: Quat, b: Quat): Quat => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
export const inverse = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

export function rotate(q: Quat, v: Vec3): Vec3 {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + q.y * tz - q.z * ty,
    y: v.y + q.w * ty + q.z * tx - q.x * tz,
    z: v.z + q.w * tz + q.x * ty - q.y * tx,
  };
}

/** Rotation around the vertical axis. */
export function yaw(degrees: number): Quat {
  const half = (degrees * Math.PI) / 360;
  return { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) };
}

/** The heading in degrees, from -180 to 180. */
export function yawOf(q: Quat): number {
  let x = 1 - 2 * (q.y * q.y + q.z * q.z);
  let y = 2 * (q.w * q.z + q.x * q.y);
  // The front of an upright beam points straight up, but its side still tells which way it is turned.
  if (Math.hypot(x, y) < 0.001) {
    x = 1 - 2 * (q.x * q.x + q.z * q.z);
    y = 2 * (q.w * q.z - q.x * q.y);
  }
  const degrees = (Math.atan2(y, x) * 180) / Math.PI;
  // Turned right round can come out a hair away from -180, which should read as 180.
  return degrees < -179.9995 ? 180 : degrees;
}

/** Turns by `rotation` around `pivot`, then moves by `translation`. */
export interface RigidMove {
  pivot: Vec3;
  rotation: Quat;
  translation: Vec3;
}

export const translationOnly = (translation: Vec3): RigidMove => ({
  pivot: ZERO,
  rotation: NO_ROTATION,
  translation,
});

/** The move that takes a part from one placement to another. */
export const moveBetween = (from: Transform, to: Transform): RigidMove => ({
  pivot: from.translation,
  rotation: multiply(to.rotation, inverse(from.rotation)),
  translation: subtract(to.translation, from.translation),
});

const isTurn = (q: Quat) => Math.abs(q.x) + Math.abs(q.y) + Math.abs(q.z) > 1e-9;

export const isStill = (move: RigidMove): boolean =>
  !isTurn(move.rotation) && distance(move.translation, ZERO) < 1e-6;

export function movePoint(move: RigidMove, point: Vec3): Vec3 {
  // Skipping the maths for a plain shift keeps untouched digits exactly as the game wrote them.
  if (!isTurn(move.rotation)) return add(point, move.translation);
  return add(add(rotate(move.rotation, subtract(point, move.pivot)), move.pivot), move.translation);
}

export const moveTransform = (move: RigidMove, transform: Transform): Transform => ({
  translation: movePoint(move, transform.translation),
  rotation: isTurn(move.rotation) ? multiply(move.rotation, transform.rotation) : transform.rotation,
  scale3d: transform.scale3d,
});

export const toWorld = (transform: Transform, local: Vec3): Vec3 =>
  add(rotate(transform.rotation, local), transform.translation);
export const toLocal = (transform: Transform, world: Vec3): Vec3 =>
  rotate(inverse(transform.rotation), subtract(world, transform.translation));
