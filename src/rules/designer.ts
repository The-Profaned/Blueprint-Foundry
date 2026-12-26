import type { Vec3 } from '../blueprint/types';
import { isForbiddenInDesigner, isWire, mayCrossEdge } from './families';
import { limits, orientedBox, toWorld, type OrientedBox } from './geometry';
import { clearanceBoxes } from './clearance';
import { outline } from './pathClearance';
import { clearanceOf } from './placement';
import { DESIGNER_TOLERANCE, TILE } from './limits';
import type { PlacedPart, PlacementIssue, RulesContext } from './types';

/** Designer size in cm from a blueprint header's designerDimension. */
export const designerSize = (tiles: Vec3): Vec3 => ({
  x: tiles.x * TILE,
  y: tiles.y * TILE,
  z: tiles.z * TILE,
});

/** Blueprint coordinates start at the middle of the designer's floor. */
function isInside(min: Vec3, max: Vec3, size: Vec3): boolean {
  const t = DESIGNER_TOLERANCE;
  return (
    min.x >= -size.x / 2 - t &&
    max.x <= size.x / 2 + t &&
    min.y >= -size.y / 2 - t &&
    max.y <= size.y / 2 + t &&
    min.z >= -t &&
    max.z <= size.z + t
  );
}

export function checkDesigner(part: PlacedPart, context: RulesContext): PlacementIssue[] {
  if (isForbiddenInDesigner(part.typePath)) {
    return [
      {
        partId: part.id,
        severity: 'error',
        message: "This building can't be placed in a Blueprint Designer.",
      },
    ];
  }
  if (isWire(part.typePath)) return [];

  const size = context.designerSize;
  const outside: PlacementIssue = {
    partId: part.id,
    severity: 'error',
    // No designer is that large, so this is the open area for trying blueprints out.
    message: size.x >= 100 * TILE ? 'This is outside the open area, or under its ground.' : 'This is outside the Blueprint Designer.',
  };

  const points = [part.transform.translation];
  for (const point of part.spline ?? []) points.push(toWorld(part.transform, point.location));
  if (part.length !== undefined) points.push(toWorld(part.transform, { x: part.length, y: 0, z: 0 }));
  if (part.height) points.push(toWorld(part.transform, { x: 0, y: 0, z: part.height }));
  if (part.liftTop) points.push(toWorld(part.transform, part.liftTop.translation));
  if (points.some((p) => !isInside(p, p, size))) return [outside];
  const bulge = outline(part).map((point) => toWorld(part.transform, point));
  if (bulge.some((p) => !isInside(p, p, size))) {
    // Belts may cross the edge, but nothing tells how far.
    if (!mayCrossEdge(part.typePath)) return [outside];
    return [{ ...outside, severity: 'warning', message: 'This bends out of the Blueprint Designer.' }];
  }
  // How wide pipes, hypertubes and lifts are comes from how they are drawn, which is too little to refuse them for.
  if (mayCrossEdge(part.typePath) || part.spline || part.liftTop) return [];

  const crosses = (box: OrientedBox): boolean => {
    const { min, max } = limits(box);
    return !isInside(min, max, size);
  };
  const known = clearanceOf(part.typePath, context.catalog);
  if (known) {
    const boxes = clearanceBoxes(part, context.catalog);
    return boxes.some(({ box }) => crosses(box)) ? [outside] : [];
  }

  const def = context.catalog.get(part.typePath);
  // The drawn size can differ from the game's own box, so this is only a warning.
  if (def && 'bounds' in def.shape) {
    const { min, max } = def.shape.bounds;
    if (crosses(orientedBox(min, max, part.transform))) {
      return [
        {
          partId: part.id,
          severity: 'warning',
          message: 'This may stick out of the Blueprint Designer.',
        },
      ];
    }
  }
  return [];
}
