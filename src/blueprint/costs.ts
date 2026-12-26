import type { ItemAmount, PartCatalog } from '../catalog/types';
import { isTrack } from '../rules/families';
import type { Blueprint, SaveEntity, Vec3 } from './types';

/** The parser's property types are a wide union, so only the fields used here are described. */
interface LengthProperties {
  mLength?: { value: number };
  mCachedLength?: { value: number };
  /** Pieces of a ladder. */
  mNumSegments?: { value: number };
  mHeight?: { value: number };
  mTopTransform?: { value: { properties: { Translation?: { value: Vec3 } } } };
  mSplineData?: { values: { properties: Record<string, { value: Vec3 } | undefined> }[] };
  mBuiltWithRecipe?: { value: { pathName: string } };
  mBuiltWithPipelineRecipe?: { value: { pathName: string } };
}

const propertiesOf = (part: SaveEntity) => part.properties as unknown as LengthProperties;
const ZERO: Vec3 = { x: 0, y: 0, z: 0 };
const STEPS = 32;

/** Length of one piece of an Unreal spline, which is a cubic Hermite curve. */
function curveLength(from: Vec3, leave: Vec3, to: Vec3, arrive: Vec3): number {
  const speed = (t: number): number => {
    const along = (axis: keyof Vec3) =>
      (6 * t * t - 6 * t) * (from[axis] - to[axis]) +
      (3 * t * t - 4 * t + 1) * leave[axis] +
      (3 * t * t - 2 * t) * arrive[axis];
    return Math.hypot(along('x'), along('y'), along('z'));
  };
  // Simpson's rule.
  let sum = speed(0) + speed(1);
  for (let i = 1; i < STEPS; i++) sum += speed(i / STEPS) * (i % 2 ? 4 : 2);
  return sum / (3 * STEPS);
}

/** Length in cm of a belt, lift, pipe, rail, beam or power line. Undefined for other parts. */
export function partLength(part: SaveEntity): number | undefined {
  const { mSplineData, mTopTransform, mCachedLength, mLength } = propertiesOf(part);
  if (mSplineData) {
    const points = mSplineData.values.map(({ properties }) => ({
      location: properties['Location']?.value ?? ZERO,
      arrive: properties['ArriveTangent']?.value ?? ZERO,
      leave: properties['LeaveTangent']?.value ?? ZERO,
    }));
    return points.slice(1).reduce((length, to, i) => {
      const from = points[i]!;
      return length + curveLength(from.location, from.leave, to.location, to.arrive);
    }, 0);
  }
  if (mTopTransform) return Math.abs(mTopTransform.value.properties.Translation?.value.z ?? 0);
  return mCachedLength?.value ?? mLength?.value;
}

/** How many times a part's cost is charged. A started stretch counts in full. */
export function costMultiplier(length: number | undefined, costLength: number | undefined): number {
  if (length === undefined || !costLength) return 1;
  // Saved lengths carry rounding noise, such as 1000.004 for 10 m.
  return Math.max(1, Math.ceil((length - 0.5) / costLength));
}

/** The first 18 m of a track cost as much as each 12 m after that (satisfactory.wiki.gg/wiki/Railway). */
const trackCost = (length: number): number => Math.max(1, Math.ceil((length - 0.5) / 1200 - 0.5));

export interface BlueprintCost {
  items: ItemAmount[];
  /** Types whose cost the catalog doesn't know. Their parts are left out of `items`. */
  unknown: string[];
}

/** What it costs to build the blueprint's parts. */
export function blueprintCost(blueprint: Blueprint, catalog: PartCatalog): BlueprintCost {
  const items = new Map<string, number>();
  const unknown = new Set<string>();
  for (const object of blueprint.objects) {
    if (object.type !== 'SaveEntity') continue;
    const part = object as SaveEntity;
    const def = catalog.get(part.typePath);
    if (!def?.cost) {
      unknown.add(part.typePath);
      continue;
    }
    const { mNumSegments, mHeight } = propertiesOf(part);
    // Ladders are charged by the piece.
    // shortcut: a metre at a time is a guess for elevators, until someone reads the cost of one in the game.
    const pieces = mNumSegments?.value ?? (/\.Build_Elevator_C$/.test(part.typePath) && mHeight ? mHeight.value / 100 : undefined);
    const length = def.costLength ? partLength(part) : undefined;
    const times = pieces ?? (isTrack(part.typePath) ? trackCost(length!) : costMultiplier(length, def.costLength));
    for (const { itemPath, amount } of def.cost)
      items.set(itemPath, (items.get(itemPath) ?? 0) + amount * times);
  }
  return {
    items: [...items].map(([itemPath, amount]) => ({ itemPath, amount })),
    unknown: [...unknown],
  };
}

/** The recipes a part was built with. Hypertube junctions also name the tube's recipe. */
export function recipesOf(part: SaveEntity): string[] {
  const { mBuiltWithRecipe, mBuiltWithPipelineRecipe } = propertiesOf(part);
  return [mBuiltWithRecipe, mBuiltWithPipelineRecipe]
    .map((recipe) => recipe?.value.pathName)
    .filter((path): path is string => Boolean(path));
}

const reference = (pathName: string) => ({ levelName: '', pathName });

/**
 * Makes the header's recipe list match the parts. Call it before saving an edited blueprint.
 * The game asks for these recipes to be unlocked before it lets the player build.
 */
export function withUpdatedHeader(blueprint: Blueprint): Blueprint {
  const used = new Set(
    blueprint.objects.flatMap((object) => (object.type === 'SaveEntity' ? recipesOf(object as SaveEntity) : [])),
  );
  const kept = blueprint.header.recipeReferences.filter(({ pathName }) => used.has(pathName));
  for (const { pathName } of kept) used.delete(pathName);
  return {
    ...blueprint,
    header: {
      ...blueprint.header,
      recipeReferences: [...kept, ...[...used].map(reference)],
    },
  };
}
