import type { Vec3 } from '../blueprint/types';
import { isSlopedRailing } from '../catalog/railings';
import type { ClearanceBox, PartCatalog } from '../catalog/types';
import { sharesBeam } from './attach';
import { boxesOverlap, distance, dot, limits, multiply, orientedBox, toWorld, type OrientedBox } from './geometry';
import { TOUCH_TOLERANCE } from './limits';
import { familyOf, isBelt, isHypertube, isPipe, isSwitchControl, isTrack, type Family } from './families';
import { ATTACHMENT_STACK, stackHeight } from './joins';
import { lineSpot, nearestOn } from './onLine';
import { pathClearance } from './pathClearance';
import { clearanceOf, connectionsOf } from './placement';
import { isBroken } from './sound';
import type { PlacedPart, PlacementIssue, RulesContext } from './types';

export interface PlacedClearance {
  source: ClearanceBox;
  box: OrientedBox;
}

export function clearanceBoxes(part: PlacedPart, catalog: PartCatalog): PlacedClearance[] {
  const known = clearanceOf(part.typePath, catalog);
  // The game's data has an empty list for elevators, belts, pipes, hypertubes and lifts.
  const boxes = known?.length ? known : pathClearance(part);
  return boxes.map((box) => {
    // Beams have one box, along Z before it is turned, for a beam of the default length.
    const source = part.length ? { ...box, max: { ...box.max, z: part.length } } : box;
    // Parts are never scaled in the game, so the two scales can be multiplied directly.
    const placed = {
      translation: toWorld(part.transform, source.translation),
      rotation: multiply(part.transform.rotation, source.rotation),
      scale3d: source.scale,
    };
    return { source, box: orientedBox(source.min, source.max, placed) };
  });
}

type Overlap = 'none' | 'soft' | 'block';

/** The game's EClearanceOverlapResult for two boxes that overlap. */
export function overlapResult(a: ClearanceBox, b: ClearanceBox): Overlap {
  if (a.type === 'blockEverything' || b.type === 'blockEverything') return 'block';
  if (a.type === 'default' && b.type === 'default') return 'block';
  const bothSoft = a.type === 'soft' && b.type === 'soft';
  const ignores = (c: ClearanceBox) => c.softOverlap?.includes('IgnoreBothSoft') ?? false;
  return bothSoft && (ignores(a) || ignores(b)) ? 'none' : 'soft';
}

const areLinked = (a: PlacedPart, b: PlacedPart): boolean =>
  [a, b].some((part, i) => {
    const other = i === 0 ? b : a;
    return part.links?.some((link) => link.to.partId === other.id) ?? false;
  });

const isSamePlace = (a: PlacedPart, b: PlacedPart): boolean => {
  const [p, q] = [a.transform, b.transform];
  return (
    distance(p.translation, q.translation) < TOUCH_TOLERANCE &&
    Math.abs(dot(p.rotation, q.rotation) + p.rotation.w * q.rotation.w) > 0.99999
  );
};

/** Splines, lifts, wires and beams can share a position and still be different. */
const hasOwnShape = (part: PlacedPart): boolean =>
  Boolean(part.spline ?? part.liftTop ?? part.wire ?? part.length);

const LINES = { belt: isBelt, pipe: isPipe, hyper: isHypertube };
/** How far off a line may be from what holds it, in cm. */
const HELD = 5;
/** How wide lines are is taken from how they are drawn, so a touch of this many cm says nothing. */
const LINE_SLACK = 5;

/** Whether a line runs through the hole of a wall, or lies on a support or on the one that this is stacked on. */
function holds(holder: PlacedPart, line: PlacedPart, catalog: PartCatalog): boolean {
  if (!line.spline) return false;
  const stack = familyOf(holder.typePath) === 'stackable' ? stackHeight(holder.typePath) : undefined;
  return connectionsOf(holder.typePath, catalog)
    .filter(({ snapOnly, kind }) => snapOnly && LINES[kind as keyof typeof LINES]?.(line.typePath))
    .flatMap(({ position }) => (stack ? [position, { ...position, z: position.z - stack }] : [position]))
    .some((position) => {
      const at = toWorld(holder.transform, position);
      return distance(nearestOn(line, at).position, at) < HELD;
    });
}

/** Parts that the game itself snaps into each other, so the overlap says nothing. */
function fitsTogether(a: PlacedPart, b: PlacedPart, catalog: PartCatalog): boolean {
  const families = [familyOf(a.typePath), familyOf(b.typePath)];
  const has = (family: Family) => families.includes(family);
  if (sharesBeam(a, b)) return true;
  // The game leaves out the line that a splitter or pump is put on.
  if (lineSpot(a, [b]) ?? lineSpot(b, [a])) return true;
  if (holds(a, b, catalog) || holds(b, a, catalog)) return true;
  if (has('bufferStop') || has('signal')) return isTrack(a.typePath) || isTrack(b.typePath);
  if (has('wallMount')) return has('wall') || has('foundation');
  // A lift or pipe goes through the floor that its hole is in.
  if (has('foundation') && [a, b].some(({ holeEnds }) => holeEnds)) return true;
  if (families.every((family) => family === 'wall' || family === 'cornerWall')) return true;
  // Their boxes don't slope, so on a ramp they always reach into its box.
  if (has('foundation') && [a, b].some(({ typePath }) => isSlopedRailing(typePath))) return true;
  const [p, q] = [a.transform.translation, b.transform.translation];
  return (
    families.every((family) => family === 'beltAttachment') &&
    Math.hypot(p.x - q.x, p.y - q.y) < TOUCH_TOLERANCE &&
    Math.abs(Math.abs(p.z - q.z) - ATTACHMENT_STACK) < TOUCH_TOLERANCE
  );
}

interface Entry {
  part: PlacedPart;
  boxes: PlacedClearance[];
  /** The space that all boxes together span. */
  min: Vec3;
  max: Vec3;
}

/** Placed parts don't change, and looking the same ones up again is most of the work while pointing. */
const entries = new WeakMap<PlacedPart, { catalog: PartCatalog; entry: Entry | undefined }>();

/** The same for all parts of a design, which several lines are often tried in. */
const lists = new WeakMap<readonly PlacedPart[], { catalog: PartCatalog; count: number; entries: Entry[] }>();

/** Undefined for a broken part. */
function entryOf(part: PlacedPart, catalog: PartCatalog): Entry | undefined {
  const known = entries.get(part);
  if (known?.catalog === catalog) return known.entry;
  const entry = isBroken(part) ? undefined : makeEntry(part, catalog);
  entries.set(part, { catalog, entry });
  return entry;
}

function makeEntry(part: PlacedPart, catalog: PartCatalog): Entry {
  const boxes = clearanceBoxes(part, catalog);
  const at = part.transform.translation;
  const entry: Entry = { part, boxes, min: { ...at }, max: { ...at } };
  for (const { box } of boxes) {
    const { min, max } = limits(box);
    for (const axis of ['x', 'y', 'z'] as const) {
      entry.min[axis] = Math.min(entry.min[axis], min[axis]);
      entry.max[axis] = Math.max(entry.max[axis], max[axis]);
    }
  }
  return entry;
}

const near = (a: Entry, b: Entry): boolean =>
  a.min.x <= b.max.x + 1 && b.min.x <= a.max.x + 1 &&
  a.min.y <= b.max.y + 1 && b.min.y <= a.max.y + 1 &&
  a.min.z <= b.max.z + 1 && b.min.z <= a.max.z + 1;

const lowest = (a: Vec3, b: Vec3): Vec3 => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) });
const highest = (a: Vec3, b: Vec3): Vec3 => ({ x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) });

const CELL = 800;

/** Calls `visit` for each pair with a placed part in it whose spaces come near each other. */
function forNearPairs(placing: Entry[], standing: Entry[], visit: (a: Entry, b: Entry) => void): void {
  if (placing.length <= 8) {
    placing.forEach((a, i) => {
      for (let j = i + 1; j < placing.length; j++) if (near(a, placing[j]!)) visit(a, placing[j]!);
      for (const b of standing) if (near(a, b)) visit(a, b);
    });
    return;
  }
  // For many parts, sort them into a grid seen from above, with some height to it.
  const cells = new Map<string, number[]>();
  const around = placing.reduce((space, { min, max }) => ({ ...space, min: lowest(space.min, min), max: highest(space.max, max) }), placing[0]!);
  const all = [...placing, ...standing.filter((entry) => near(around, entry))];
  all.forEach((entry, i) => {
    const seen = new Set<number>();
    const [from, to] = [entry.min, entry.max].map((p) => [p.x, p.y, p.z].map((v) => Math.floor(v / CELL)));
    for (let x = from![0]!; x <= to![0]!; x++) {
      for (let y = from![1]!; y <= to![1]!; y++) {
        for (let z = from![2]!; z <= to![2]!; z++) {
          const key = `${x},${y},${z}`;
          const cell = cells.get(key);
          if (!cell) {
            cells.set(key, [i]);
            continue;
          }
          for (const j of cell) {
            // Earlier entries come first, and only they can be placed when this one isn't.
            if (j >= placing.length && i >= placing.length) break;
            if (seen.has(j)) continue;
            seen.add(j);
            if (near(all[j]!, entry)) visit(all[j]!, entry);
          }
          cell.push(i);
        }
      }
    }
  });
}

/** Whether two parts can't stand together. */
export function blocks(a: PlacedPart, b: PlacedPart, catalog: PartCatalog): boolean {
  const [p, q] = [entryOf(a, catalog), entryOf(b, catalog)];
  if (!p || !q || !near(p, q) || areLinked(a, b)) return false;
  return p.boxes.some((own) => q.boxes.some((other) => overlapResult(own.source, other.source) === 'block' && boxesOverlap(own.box, other.box, TOUCH_TOLERANCE)));
}

export function checkOverlaps(parts: readonly PlacedPart[], context: RulesContext): PlacementIssue[] {
  const { catalog } = context;
  const placing = new Set(parts.map((part) => part.id));
  const entriesOf = (list: readonly PlacedPart[]) =>
    list.map((part) => entryOf(part, catalog)).filter((entry) => entry !== undefined);
  const placed = entriesOf(parts);
  let known = lists.get(context.parts);
  if (known?.catalog !== catalog || known.count !== context.parts.length)
    lists.set(context.parts, (known = { catalog, count: context.parts.length, entries: entriesOf(context.parts) }));
  const standing = known.entries.filter(({ part }) => !placing.has(part.id));

  const issues: PlacementIssue[] = [];
  const nameOf = (part: PlacedPart): string => catalog.get(part.typePath)?.name ?? 'another part';
  forNearPairs(placed, standing, (a, b) => {
    const bothPlaced = placing.has(b.part.id);
    const report = (severity: PlacementIssue['severity'], text: (other: string) => string): void => {
      issues.push({ partId: a.part.id, severity, message: text(nameOf(b.part)) });
      if (bothPlaced) issues.push({ partId: b.part.id, severity, message: text(nameOf(a.part)) });
    };

    // They come with their switches, and two of those can be in one spot. The game has its own check for them too (`CheckClearance`).
    if (isSwitchControl(a.part.typePath) && isSwitchControl(b.part.typePath)) return;
    if (a.part.typePath === b.part.typePath && !hasOwnShape(a.part) && isSamePlace(a.part, b.part)) {
      report('error', () => 'An identical part is already here.');
      return;
    }
    if (areLinked(a.part, b.part)) return;

    let worst: Overlap = 'none';
    const slack = [a.part, b.part].some(({ spline, liftTop }) => spline ?? liftTop) ? LINE_SLACK : TOUCH_TOLERANCE;
    for (const p of a.boxes) {
      for (const q of b.boxes) {
        const result = overlapResult(p.source, q.source);
        // The game shows a soft overlap while a part is being placed, not between parts that already stand.
        if (result === 'none' || worst === 'block' || result === worst || (result === 'soft' && bothPlaced)) continue;
        if (boxesOverlap(p.box, q.box, slack)) worst = result;
      }
    }
    if (worst === 'block') report('error', (other) => `This overlaps ${other}.`);
    if (worst === 'soft' && !fitsTogether(a.part, b.part, catalog)) {
      report('warning', (other) => `This clips into ${other}. The game allows it.`);
    }
  });
  return issues;
}
