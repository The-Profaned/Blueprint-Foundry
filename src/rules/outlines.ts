import type { Transform } from '../blueprint/types';
import type { PartCatalog } from '../catalog/types';
import { blocks, clearanceBoxes } from './clearance';
import { add, boxesOverlap, limits, orientedBox, rotate, vec, yawQuat } from './geometry';
import { isDrawn } from './guides';
import { placementOf } from './placement';
import { isBroken } from './sound';
import type { PlacedPart, RulesContext } from './types';

// The game draws a box around a hologram and around each building near it: the one box that all their clearance fits
// in, leaving out what `ExcludeForSnapping` says. It is white, and red where the two are in each other's way.

export interface Outline {
  /** Of a cube of 1 m around its own middle. */
  transform: Transform;
  blocks: boolean;
}

/**
 * How near a building has to be for its box to show, in cm.
 * shortcut: a guess, as the game works its detector's size out in code. Change it once it is measured in the game.
 */
const NEARBY = 400;

/** The game keeps these in one place instead of as buildings, and gives them no box. The worlds show which they are. */
const isLightweight = (typePath: string): boolean =>
  /Lightweight$|(Beam|Walkway|BarrierCorner|CornerWall|StackableShelf)$/.test(placementOf(typePath)?.native ?? '') || /Build_Large(Fan|Vent)_C$/.test(typePath);

/** Holograms with `mCreateClearanceSnapMeshVisualization` off, in the game's classes or in its files. */
const PLAIN_HOLOGRAM = /^FG(Foundation|Ramp|Wall|CornerWall|Fence|BarrierCorner|Walkway|Stair|StackableShelf|StackablePole|Beam|Blueprint|ConveyorAttachment|Pillar|Pipeline(Pump|Junction|Pole)|ConveyorPole|SignPole)Hologram$/;
const PLAIN_PART = /Build_(Beam_(Connector|Connector_Double|Support)|ConveyorCeilingAttachment|HyperTubeJunction|Large(Fan|Vent)|PowerPoleWall(Double)?(_Mk[23])?|Storage(Hazard|Medkit|Player))_C$/;
const hasOwnBox = (typePath: string): boolean =>
  !PLAIN_HOLOGRAM.test(placementOf(typePath)?.hologram ?? '') && !PLAIN_PART.test(typePath);

const UNMOVED: Transform = { translation: vec(0, 0, 0), rotation: yawQuat(0), scale3d: vec(1, 1, 1) };

type Box = ReturnType<typeof makeBox>;

/** Placed parts don't change, and there can be thousands to look through while pointing. */
const known = new WeakMap<PlacedPart, { catalog: PartCatalog; box: Box }>();

/** The box around a part, turned as the part is. */
function boxOf(part: PlacedPart, catalog: PartCatalog): Box {
  const last = known.get(part);
  if (last?.catalog === catalog) return last.box;
  // shortcut: the game works the clearance of lines out as they are drawn, so whether they get a box isn't known. They get none.
  const box = isDrawn(part.typePath) || isBroken(part) ? undefined : makeBox(part, catalog);
  known.set(part, { catalog, box });
  return box;
}

function makeBox(part: PlacedPart, catalog: PartCatalog) {
  const spans = clearanceBoxes({ ...part, transform: UNMOVED }, catalog).filter(({ source }) => !source.excludeForSnapping).map(({ box }) => limits(box));
  if (spans.length === 0) return undefined;
  const [min, max] = [vec(Infinity, Infinity, Infinity), vec(-Infinity, -Infinity, -Infinity)];
  for (const span of spans) {
    for (const axis of ['x', 'y', 'z'] as const) {
      min[axis] = Math.min(min[axis], span.min[axis]);
      max[axis] = Math.max(max[axis], span.max[axis]);
    }
  }
  const { translation, rotation } = part.transform;
  const middle = vec((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
  const transform: Transform = {
    translation: add(translation, rotate(rotation, middle)),
    rotation,
    scale3d: vec((max.x - min.x) / 100, (max.y - min.y) / 100, (max.z - min.z) / 100),
  };
  const solid = orientedBox(vec(-50, -50, -50), vec(50, 50, 50), transform);
  return { transform, solid, ...limits(solid) };
}

/** The buildings near what is about to be placed, but for those that the game keeps in one place. */
export function nearby(placing: readonly PlacedPart[], { parts, catalog }: RulesContext): PlacedPart[] {
  const own = new Set(placing.map(({ id }) => id));
  const reach = placing.filter((part) => !isBroken(part))
    .flatMap((part) => {
      const at = part.transform.translation;
      const spans = clearanceBoxes(part, catalog).map(({ box }) => limits(box));
      return spans.length > 0 ? spans : [{ min: at, max: at }];
    })
    .map((span) => {
      const [min, max] = [add(span.min, vec(-NEARBY, -NEARBY, -NEARBY)), add(span.max, vec(NEARBY, NEARBY, NEARBY))];
      return { min, max, solid: orientedBox(min, max, UNMOVED) };
    });
  return parts.filter((part) => {
    if (own.has(part.id)) return false;
    const box = boxOf(part, catalog);
    // Nearly all of them are far away, which their limits tell at once.
    const isNear = box !== undefined && reach.some(({ min, max, solid }) =>
      min.x < box.max.x && box.min.x < max.x && min.y < box.max.y && box.min.y < max.y && min.z < box.max.z && box.min.z < max.z
      && boxesOverlap(solid, box.solid, 0));
    return isNear && !isLightweight(part.typePath);
  });
}

/** The boxes to draw around what is about to be placed, and around the buildings near it. */
export function outlines(placing: readonly PlacedPart[], context: RulesContext): Outline[] {
  const { catalog } = context;
  const inTheWay = new Set<PlacedPart>();
  const near = nearby(placing, context).map((part): Outline => {
    const blocked = placing.filter((each) => blocks(each, part, catalog));
    for (const each of blocked) inTheWay.add(each);
    return { transform: boxOf(part, catalog)!.transform, blocks: blocked.length > 0 };
  });
  const held = placing.flatMap((part): Outline[] => {
    const box = hasOwnBox(part.typePath) ? boxOf(part, catalog) : undefined;
    return box ? [{ transform: box.transform, blocks: inTheWay.has(part) }] : [];
  });
  return [...held, ...near];
}
