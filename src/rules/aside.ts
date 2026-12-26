import type { Transform, Vec3 } from '../blueprint/types';
import { blocks, clearanceBoxes, overlapResult } from './clearance';
import { familyOf } from './families';
import { add, boxesOverlap, dot, radiusAlong, scale, sub, vec } from './geometry';
import { guide, isDrawn, type Guide } from './guides';
import { TOUCH_TOLERANCE } from './limits';
import { placementOf } from './placement';
import type { PlacedPart, RulesContext } from './types';

/** Those whose mUseBuildClearanceOverlapSnapp is off, or that aren't free to move over the floor. */
const STAYS = new Set([
  'FGConveyorPoleHologram', 'FGSignPoleHologram', 'FGCeilingLightHologram', 'FGPipeHyperAttachmentHologram',
  'FGPipelineJunctionHologram', 'FGPipelinePumpHologram', 'FGSplineBuildableSnapHologram', 'FGWallAttachmentHologram',
  'FGPassthroughHologram', 'FGPassthroughPipeHyperHologram', 'FGRailroadSwitchControlHologram', 'FGGeoThermalGeneratorHologram',
]);
const movesAside = (typePath: string): boolean =>
  [undefined, 'stackable'].includes(familyOf(typePath)) && !isDrawn(typePath) && !STAYS.has(placementOf(typePath)?.hologram ?? '');

/** More than this many parts in the way of each other means that there is no room. */
const MOST = 8;

/** The way out of the space of one part, through the side of its box that is nearest to the middle of the part in hand. */
function wayOut(part: PlacedPart, other: PlacedPart, { catalog }: RulesContext): Vec3 | undefined {
  for (const own of clearanceBoxes(part, catalog))
    for (const { source, box } of clearanceBoxes(other, catalog)) {
      if (overlapResult(own.source, source) !== 'block' || !boxesOverlap(own.box, box, TOUCH_TOLERANCE)) continue;
      const from = sub(own.box.center, box.center);
      const ways = box.axes
        .filter((axis) => Math.abs(axis.z) < 0.1)
        .map((axis) => {
          const at = dot(from, axis);
          const way = scale(axis, at < 0 ? -1 : 1);
          return { way, by: radiusAlong(own.box, axis) + radiusAlong(box, axis) - Math.abs(at), inside: radiusAlong(box, axis) - Math.abs(at) };
        });
      const [nearest] = ways.sort((a, b) => a.inside - b.inside);
      if (nearest) return scale({ ...nearest.way, z: 0 }, nearest.by);
    }
  return undefined;
}

function moveOut(part: PlacedPart, context: RulesContext): Transform | undefined {
  let { transform } = part;
  for (let i = 0; i <= MOST; i++) {
    const now = { ...part, transform };
    const inWay = context.parts.find((other) => blocks(now, other, context.catalog));
    if (!inWay) return transform;
    const way = wayOut(now, inWay, context);
    if (!way) return undefined;
    transform = { ...transform, translation: add(transform.translation, way) };
  }
  return undefined;
}

/**
 * Puts a part that stands in another one's space right beside it (the game's HandleClearanceSnapping). Undefined
 * if it is in nobody's way, or if there is no room. `lines` also lines it up with what is around it there.
 */
export function aside(
  part: PlacedPart, context: RulesContext, lines: boolean,
): { transform: Transform; guides: Guide[] } | undefined {
  if (!movesAside(part.typePath)) return undefined;
  const { hit } = context;
  const host = hit?.partId === undefined ? undefined : context.parts.find(({ id }) => id === hit.partId);
  // Pointing at a machine itself is pointing at the floor that it stands on.
  const isOnMachine = host && familyOf(host.typePath) === undefined && !isDrawn(host.typePath);
  const { translation } = part.transform;
  const start = isOnMachine ? { ...part, transform: { ...part.transform, translation: { ...translation, z: host.transform.translation.z } } } : part;
  if (!context.parts.some((other) => blocks(start, other, context.catalog))) return undefined;
  const out = moveOut(start, context);
  if (!out) return undefined;
  if (!lines) return { transform: out, guides: [] };
  const lined = guide({ ...part, transform: out }, out.translation, { ...context, hit: { point: out.translation } });
  const transform = lined && moveOut({ ...part, transform: lined.transform }, context);
  if (!lined || !transform) return { transform: out, guides: [] };
  // Moving out can break a line again.
  const moved = sub(transform.translation, lined.transform.translation);
  const guides = lined.guides
    .map((line) => ({ ...line, from: add(line.from, moved) }))
    .filter(({ from, to }) => {
      const way = sub(to, from);
      const across = vec(-way.y, way.x, 0);
      return Math.abs(dot(moved, across)) <= Math.hypot(way.x, way.y);
    });
  return { transform, guides };
}
