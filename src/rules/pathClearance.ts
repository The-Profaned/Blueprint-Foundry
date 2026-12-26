import type { Vec3 } from '../blueprint/types';
import type { ClearanceBox } from '../catalog/types';
import { familyOf, isBelt, isHypertube, isLift, isPipe } from './families';
import { add, cross, distance, dot, length, measureSpline, scale, splinePosition, sub, vec } from './geometry';
import { ELEVATOR_HALF_WIDTH } from './limits';
import type { PlacedPart } from './types';

/**
 * Belts, pipes, hypertubes and lifts get their clearance from code in the game, not from its data,
 * so these sizes come from how wide the parts are drawn. The game lets all of them clip.
 */
const HALF_SIZE = {
  belt: { width: 80, low: -20, high: 60 },
  pipe: { width: 50, low: -50, high: 50 },
  hypertube: { width: 80, low: -80, high: 80 },
};
const LIFT_HALF_WIDTH = 100;
/** Bends are covered by straight boxes of about this length. */
const PIECE = 200;

const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };

/** Rotation that turns +X towards `forward` and keeps the box as upright as it can be. */
export function facing(forward: Vec3): ClearanceBox['rotation'] {
  const flat = Math.hypot(forward.x, forward.y);
  const yaw = flat > 1e-6 ? Math.atan2(forward.y, forward.x) / 2 : 0;
  const pitch = Math.atan2(forward.z, flat) / 2;
  const [sy, cy, sp, cp] = [Math.sin(yaw), Math.cos(yaw), Math.sin(pitch), Math.cos(pitch)];
  return { x: sp * sy, y: -sp * cy, z: cp * sy, w: cp * cy };
}

const soft = (min: Vec3, max: Vec3, translation: Vec3, rotation = UPRIGHT): ClearanceBox => ({
  type: 'soft',
  min,
  max,
  translation,
  rotation,
  scale: vec(1, 1, 1),
  excludeForSnapping: false,
});

/** Points along the curve: only the ends for straight pieces, closer together in bends. */
export function outline(part: PlacedPart): Vec3[] {
  const points = part.spline ?? [];
  return points.slice(1).reduce<Vec3[]>(
    (line, b, i) => {
      const a = points[i]!;
      const chord = sub(b.location, a.location);
      const straight = [a.leaveTangent, b.arriveTangent].every(
        (tangent) => length(cross(tangent, chord)) <= 0.01 * length(tangent) * length(chord) && dot(tangent, chord) >= 0,
      );
      const pieces = straight ? 1 : Math.min(200, Math.max(2, Math.ceil(measureSpline([a, b], 8).length / PIECE)));
      for (let k = 1; k <= pieces; k++) line.push(splinePosition(a, b, k / pieces));
      return line;
    },
    points[0] ? [points[0].location] : [],
  );
}

/** The space a belt, pipe, hypertube, lift or elevator takes up. */
export function pathClearance(part: PlacedPart): ClearanceBox[] {
  if (part.liftTop && isLift(part.typePath)) {
    const z = part.liftTop.translation.z;
    const half = LIFT_HALF_WIDTH;
    return [soft(vec(-half, -half, Math.min(0, z)), vec(half, half, Math.max(0, z)), vec(0, 0, 0))];
  }
  // shortcut: whether the game lets elevators clip isn't known, so they only warn until someone tries it.
  if (part.height && familyOf(part.typePath) === 'elevator') {
    const half = ELEVATOR_HALF_WIDTH;
    return [soft(vec(-half, -half, 0), vec(half, half, part.height), vec(0, 0, 0))];
  }
  const kind = isBelt(part.typePath)
    ? 'belt'
    : isPipe(part.typePath)
      ? 'pipe'
      : isHypertube(part.typePath)
        ? 'hypertube'
        : undefined;
  if (!kind || !part.spline) return [];
  const { width, low, high } = HALF_SIZE[kind];
  const line = outline(part);
  return line.slice(1).flatMap((to, i) => {
    const from = line[i]!;
    const half = distance(from, to) / 2;
    if (half < 1) return [];
    const middle = scale(add(from, to), 0.5);
    return [soft(vec(-half, -width, low), vec(half, width, high), middle, facing(sub(to, from)))];
  });
}
