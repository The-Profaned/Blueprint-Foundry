import type { Transform, Vec3 } from '../blueprint/types';
import type { ConnectionPoint } from '../catalog/types';
import { clearanceBoxes } from './clearance';
import { familyOf, isBelt, isFoundation, isHypertube, isLift, isPipe, isTrack, isWire } from './families';
import { add, boxesOverlap, distance, dot, multiply, orientedBox, rotate, scale, sub, toWorld, vec, yawQuat } from './geometry';
import { solidOf } from './joins';
import { isLiftAttachment, liftSpot } from './onLift';
import { placementOf } from './placement';
import type { PlacedPart, RulesContext } from './types';

/** A line that shows what the part in hand lines up with. */
export interface Guide {
  from: Vec3;
  to: Vec3;
  /** Which connection of the part in hand it leaves from, or `center` for the middle of both parts. */
  kind: 'center' | 'input' | 'output' | 'any';
}

/** The game's mGuidelineConnectionAngleThreshold, in degrees. */
const MAX_ANGLE = 15;
/** Assumed: only parts that stand at about the same height, in cm. A splitter is 100 cm up, and the floor is never hit to the last digit. */
const SAME_LEVEL = 101;
/** Assumed: a machine this near goes before foundations and walls, in cm. */
const NEAR = 2000;

/** How far aside something may be to line up, from the game's mGuidelineSnappingDistanceThresholdCurve. */
export const reachOf = (away: number): number => 200 + 200 * Math.min(1, Math.max(0, (away - 500) / 1500));

/** What is drawn from end to end. Guidelines go through it (ShouldBlockGuidelinePathForHologram). */
export const isDrawn = (typePath: string): boolean => [isBelt, isPipe, isHypertube, isTrack, isWire, isLift].some((is) => is(typePath));

/** Machines, storage, splitters and poles. Not what is drawn from end to end, nor what is built in tiles. */
const isFree = (typePath: string): boolean =>
  [undefined, 'stackable', 'beltAttachment'].includes(familyOf(typePath)) && !isDrawn(typePath);

/** Whether nothing solid stands between two connections (the game's IsClearPathForGuidelines). */
function isClear(from: Vec3, to: Vec3, except: string, context: RulesContext): boolean {
  const way = sub(to, from);
  const line = orientedBox(vec(0, -1, -1), vec(Math.hypot(way.x, way.y), 1, 1), {
    translation: from, rotation: yawQuat((Math.atan2(way.y, way.x) * 180) / Math.PI), scale3d: vec(1, 1, 1),
  });
  return !context.parts.some((part) => {
    if (part.id === except || isDrawn(part.typePath)) return false;
    // Foundations and walls only have boxes that may overlap, so their shape counts.
    const tile = ['foundation', 'wall'].includes(familyOf(part.typePath) ?? '') ? solidOf(part.typePath) : undefined;
    if (tile) return boxesOverlap(line, orientedBox(tile.min, tile.max, part.transform), 0);
    return clearanceBoxes(part, context.catalog).some(({ source, box }) => source.type !== 'soft' && boxesOverlap(line, box, 0));
  });
}

interface End extends Pick<ConnectionPoint, 'name' | 'kind' | 'direction'> {
  at: Vec3;
  out: Vec3;
}

function endsOf(part: PlacedPart, context: RulesContext): End[] {
  const points = context.catalog.get(part.typePath)?.connections ?? placementOf(part.typePath)?.connections ?? [];
  return points
    .filter(({ kind, moving, snapOnly, hidden }) => kind !== 'power' && !moving && !snapOnly && !hidden)
    .map(({ name, kind, direction, position, rotation }) => ({
      name, kind, direction,
      at: toWorld(part.transform, position),
      out: rotate(multiply(part.transform.rotation, rotation), vec(1, 0, 0)),
    }));
}

/** The end of a belt, pipe or wire that isn't on anything yet. It can take any direction. */
export interface LooseEnd extends Pick<ConnectionPoint, 'kind' | 'direction'> {
  /** From the origin of the pole that holds it, in the blueprint's space. */
  offset: Vec3;
  /** Where the line starts, and which way it leaves if it starts at a part. */
  start?: { at: Vec3; out?: Vec3; partId?: string } | undefined;
}

/** What connections of placed parts are joined to something, as `<part> <connection>`. */
const takenIn = ({ parts }: RulesContext): Set<string> =>
  new Set(parts.flatMap(({ id, links = [] }) => links.flatMap((link) => [`${id} ${link.own}`, `${link.to.partId} ${link.to.connection}`])));

/** Where the middle of a foundation or wall is on the floor. Undefined for other parts. */
function middleOf({ typePath, transform: { translation } }: PlacedPart): Vec3 | undefined {
  const family = familyOf(typePath);
  const solid = family === 'foundation' || family === 'wall' ? solidOf(typePath) : undefined;
  return solid && { ...translation, z: translation.z + (family === 'wall' ? solid.min.z : solid.max.z) };
}

/**
 * Lines a part up with others while Left Ctrl is held: a connection with one that faces it, or else middle with
 * middle. A machine nearby goes before foundations and walls. `pointed` is where it would be without the grid, and `transform` where the grid puts it. A direction
 * with nothing to line up with keeps the grid. Undefined for parts that aren't free to move over the floor. A splitter
 * or merger on a lift is moved up or down.
 */
export function guide(
  { typePath, transform }: PlacedPart, pointed: Vec3, context: RulesContext,
): { transform: Transform; guides: Guide[] } | undefined {
  const host = context.hit?.partId === undefined ? undefined : context.parts.find(({ id }) => id === context.hit!.partId);
  if (host && isLift(host.typePath) && isLiftAttachment(typePath)) return guideOnLift({ id: '', typePath, transform }, context);
  return isFree(typePath) ? lineUp({ id: '', typePath, transform }, pointed, context, host) : undefined;
}

/** The same for the loose end of a line, with the pole that holds it. A lift that starts on the floor has none. */
export const guideEnd = (part: PlacedPart, pointed: Vec3, end: LooseEnd, context: RulesContext): ReturnType<typeof guide> =>
  lineUp(part, pointed, context, context.parts.find(({ id }) => id === context.hit?.partId), end);

/** Evens out the height of a splitter or merger on a lift with a free connection nearby (SnapLocationToVerticalLiftGuideline). */
function guideOnLift(part: PlacedPart, context: RulesContext): ReturnType<typeof guide> {
  const spot = liftSpot(part, context.parts);
  if (spot?.kind !== 'lift') return undefined;
  const { translation } = part.transform;
  const sides = endsOf(part, context).filter(({ out }) => Math.abs(out.z) < 0.1);
  const taken = takenIn(context);
  let best: { by: number; away: number; made: NonNullable<ReturnType<typeof guide>> } | undefined;
  for (const other of context.parts) {
    const { x, y } = other.transform.translation;
    const aside = Math.hypot(x - translation.x, y - translation.y);
    if (!isFree(other.typePath) || aside < 1 || aside > NEAR) continue;
    for (const end of endsOf(other, context)) {
      if (taken.has(`${other.id} ${end.name}`)) continue;
      for (const mine of sides) {
        if (mine.kind !== end.kind) continue;
        const [by, away] = [end.at.z - mine.at.z, Math.hypot(end.at.x - mine.at.x, end.at.y - mine.at.y)];
        if (Math.abs(by) > reachOf(away)) continue;
        if (best && (Math.abs(best.by) - Math.abs(by) || best.away - away) <= 0) continue;
        const transform = { ...part.transform, translation: add(translation, vec(0, 0, by)) };
        const moved = liftSpot({ ...part, transform }, context.parts);
        if (moved?.kind !== 'lift' || moved.problem) continue;
        best = { by, away, made: { transform, guides: [{ from: add(mine.at, vec(0, 0, by)), to: end.at, kind: mine.direction }] } };
      }
    }
  }
  return best?.made;
}

function lineUp(
  { typePath, transform }: PlacedPart, pointed: Vec3, context: RulesContext, host: PlacedPart | undefined, loose?: LooseEnd,
): ReturnType<typeof guide> {
  // The grid moves a part less than a metre aside. Farther means that it has joined another part.
  const aside = Math.hypot(transform.translation.x - pointed.x, transform.translation.y - pointed.y);
  if ((host && !isFoundation(host.typePath)) || aside > 100) return undefined;

  const free: Transform = { ...transform, translation: { ...pointed, z: transform.translation.z } };
  const own = loose ? [] : endsOf({ id: '', typePath, transform: free }, context);
  const taken = takenIn(context);
  const axes = [vec(1, 0, 0), vec(0, 1, 0)].map((axis) => rotate(transform.rotation, axis));
  const best = axes.map((): { shift: number; rank: number; line: Guide } | undefined => undefined);
  /** Lower ranks win: connections, near machines, foundations and walls, far machines. Then the least to move. */
  const offer = (i: number, from: Vec3, to: Vec3, kind: Guide['kind'], order: number, of = '') => {
    const shift = dot(sub(to, from), axes[i]!);
    const away = Math.abs(dot(sub(to, from), axes[1 - i]!));
    // Of several in one line, the nearest.
    const rank = order * 1000 + Math.abs(shift) + away / 1000;
    if (Math.abs(shift) > reachOf(away) || rank >= (best[i]?.rank ?? Infinity)) return;
    if (kind === 'center' || isClear(add(from, scale(axes[i]!, shift)), to, of, context)) best[i] = { shift, rank, line: { from, to, kind } };
  };

  /** Straight ahead of a connection, so that the line needs no bend. */
  const offerAhead = ({ kind, direction, offset }: LooseEnd, at: Vec3, out: Vec3, of?: string) => {
    const mine = add(free.translation, offset);
    const across = Math.abs(dot(out, axes[0]!)) > Math.abs(dot(out, axes[1]!)) ? 1 : 0;
    const isAhead = dot(sub(mine, at), out) > 0 && Math.abs(dot(out, axes[1 - across]!)) >= Math.cos((MAX_ANGLE * Math.PI) / 180);
    if (isAhead) offer(across, mine, at, kind === 'power' ? 'any' : direction, 0, of);
  };
  if (loose?.start) {
    const { at, out, partId } = loose.start;
    if (out) offerAhead(loose, at, out, partId);
    else axes.forEach((_, i) => offer(i, add(free.translation, loose.offset), at, 'center', 1));
  }

  for (const other of context.parts) {
    const tile = middleOf(other);
    const spot = tile ?? other.transform.translation;
    if (!(tile || isFree(other.typePath)) || Math.abs(spot.z - free.translation.z) > SAME_LEVEL) continue;
    const order = tile ? 2 : distance(spot, free.translation) <= NEAR ? 1 : 3;
    axes.forEach((_, i) => offer(i, free.translation, spot, 'center', order));
    if (tile || (own.length === 0 && !loose)) continue;
    for (const end of endsOf(other, context)) {
      if (taken.has(`${other.id} ${end.name}`)) continue;
      const goes = loose?.kind === end.kind && (loose.direction === 'any' || end.direction === 'any' || loose.direction !== end.direction);
      if (goes) offerAhead(loose!, end.at, end.out, other.id);
      for (const mine of own) {
        const fits = mine.kind === end.kind && (mine.direction === 'any' || end.direction === 'any' || mine.direction !== end.direction);
        const faces = dot(mine.out, end.out) <= -Math.cos((MAX_ANGLE * Math.PI) / 180) && dot(sub(end.at, mine.at), mine.out) > 0;
        if (!fits || !faces) continue;
        // It lines up sideways, across the way that it faces.
        const across = Math.abs(dot(mine.out, axes[0]!)) > Math.abs(dot(mine.out, axes[1]!)) ? 1 : 0;
        offer(across, mine.at, end.at, mine.direction, 0, other.id);
      }
    }
  }

  // Along each direction the part goes to its guide, or stays on the grid.
  const step = sub(transform.translation, free.translation);
  const shift = axes.reduce((sum, axis, i) => add(sum, scale(axis, best[i]?.shift ?? dot(step, axis))), vec(0, 0, 0));
  return {
    transform: { ...transform, translation: add(free.translation, shift) },
    guides: best
      .flatMap((found) => (found ? [{ ...found.line, from: add(found.line.from, shift) }] : []))
      // In the very middle of a foundation there is no line to draw.
      .filter(({ from, to }) => Math.hypot(to.x - from.x, to.y - from.y) > 1),
  };
}
