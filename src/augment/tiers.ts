import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { mostWires } from '../catalog';
import {
  type GameObject, componentOwners, isPart, isWire, nameSource, refersTo, rewriteReferences, setWireEnds, wirePoints, withObjects,
} from '../editor/operations';
import { add, distance, rotate, subtract } from '../editor/math';
import { connectionsOf } from './gameData';
import { Notes, type EditResult } from './result';

export interface Tier {
  /** The number in the part's name: 4 for Mk.4. */
  mark: number;
  typePath: string;
  recipePath: string;
}

/** Parts the game lets you build over each other to upgrade or downgrade. */
export interface TierFamily {
  id: string;
  name: string;
  tiers: Tier[];
}

const FACTORY = '/Game/FactoryGame/Buildable/Factory/';
const RECIPES = '/Game/FactoryGame/Recipes/Buildings/';

const tier = (mark: number, folder: string, build: string, recipe = build, className = build): Tier => ({
  mark,
  typePath: `${FACTORY}${folder}/Build_${build}.Build_${className}_C`,
  recipePath: `${RECIPES}Recipe_${recipe}.Recipe_${recipe}_C`,
});
const marks = (count: number, make: (mark: number) => Tier): Tier[] =>
  Array.from({ length: count }, (_, i) => make(i + 1));
/** Mk.1 has no number in these names. */
const suffix = (mark: number, separator: string) => (mark === 1 ? '' : `${separator}Mk${mark}`);

export const TIER_FAMILIES: readonly TierFamily[] = [
  { id: 'belt', name: 'Conveyor Belts', tiers: marks(6, (n) => tier(n, `ConveyorBeltMk${n}`, `ConveyorBeltMk${n}`)) },
  { id: 'lift', name: 'Conveyor Lifts', tiers: marks(6, (n) => tier(n, `ConveyorLiftMk${n}`, `ConveyorLiftMk${n}`)) },
  {
    id: 'pipe',
    name: 'Pipelines',
    tiers: [tier(1, 'Pipeline', 'Pipeline'), tier(2, 'PipelineMk2', 'PipelineMK2')],
  },
  {
    id: 'clean-pipe',
    name: 'Clean Pipelines',
    tiers: [tier(1, 'Pipeline', 'Pipeline_NoIndicator'), tier(2, 'PipelineMk2', 'PipelineMK2_NoIndicator')],
  },
  {
    id: 'pump',
    name: 'Pipeline Pumps',
    // The game really does write the Mk.2 pump with both "MK2" and "Mk2".
    tiers: [
      tier(1, 'PipePump', 'PipelinePump'),
      tier(2, 'PipePumpMk2', 'PipelinePumpMK2', 'PipelinePumpMK2', 'PipelinePumpMk2'),
    ],
  },
  { id: 'pole', name: 'Power Poles', tiers: marks(3, (n) => tier(n, `PowerPoleMk${n}`, `PowerPoleMk${n}`)) },
  {
    id: 'outlet',
    name: 'Wall Outlets',
    tiers: marks(3, (n) => tier(n, 'PowerPoleWall', `PowerPoleWall${suffix(n, '_')}`, `PowerPoleWall${suffix(n, '')}`)),
  },
  {
    id: 'double-outlet',
    name: 'Double Wall Outlets',
    tiers: marks(3, (n) =>
      tier(n, 'PowerPoleWallDouble', `PowerPoleWallDouble${suffix(n, '_')}`, `PowerPoleWallDouble${suffix(n, '')}`),
    ),
  },
];

const familyByPath = new Map(TIER_FAMILIES.flatMap((family) => family.tiers.map((t) => [t.typePath, family] as const)));

export const tierFamilyOf = (typePath: string): TierFamily | undefined => familyByPath.get(typePath);
export const markOf = (typePath: string): number | undefined =>
  tierFamilyOf(typePath)?.tiers.find((t) => t.typePath === typePath)?.mark;

const className = (typePath: string) => typePath.slice(typePath.lastIndexOf('.') + 1);

/** How many power lines end at each connection. */
function countWires(blueprint: Blueprint): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { specialProperties: wire } of blueprint.objects) {
    if (wire.type !== 'PowerLineSpecialProperties') continue;
    for (const { pathName } of [wire.source, wire.target]) counts.set(pathName, (counts.get(pathName) ?? 0) + 1);
  }
  return counts;
}

/** Why a part can't take another tier, or undefined if it can. */
function refusal(part: SaveEntity, next: Omit<Tier, 'mark'>, name: string, joined: ReadonlySet<string>, wires: ReadonlyMap<string, number>) {
  const before = connectionsOf(part.typePath);
  for (const point of connectionsOf(next.typePath)) {
    const id = `${part.instanceName}.${point.name}`;
    const most = mostWires(point);
    if (most !== undefined && (wires.get(id) ?? 0) > most) return `${name} takes at most ${most} power lines, and more are attached.`;
    const old = before.find(({ name }) => name === point.name);
    if (point.kind !== 'power' && joined.has(id) && old && distance(old.position, point.position) > 1)
      return `${name} has a different length, so the attached pipes would no longer meet it.`;
  }
  return undefined;
}

/** Moves the ends of a power line, given how far each end moves. */
function shiftWire(wire: SaveEntity, shifts: [Vec3 | undefined, Vec3 | undefined]): void {
  const points = wirePoints(wire);
  if (!points) return;
  const ends = points.map((point, i) => (shifts[i] ? add(point, shifts[i]) : point)) as [Vec3, Vec3];
  setWireEnds(wire, ends);
}

/**
 * Gives every part of one family among `ids` (or in the whole blueprint) another tier.
 * Shape, colour, joints and power lines stay. Parts that can't change are left alone and noted.
 */
export function changeTier(
  blueprint: Blueprint,
  ids: ReadonlySet<string> | undefined,
  familyId: string,
  mark: number,
): EditResult {
  const family = TIER_FAMILIES.find(({ id }) => id === familyId);
  const next = family?.tiers.find((t) => t.mark === mark);
  if (!next) throw new Error(`There is no ${familyId} Mk.${mark}.`);

  const isOther = (part: GameObject) => part.typePath !== next.typePath && tierFamilyOf(part.typePath) === family;
  const old = blueprint.objects.filter((part) => isPart(part) && (!ids || ids.has(part.instanceName)) && isOther(part));
  return changeClass(blueprint, new Set(old.map(({ instanceName }) => instanceName)), next, `Mk.${mark}`);
}

/** Makes parts into others that are saved in the same way. `name` is what the notes call the new one. */
export function changeClass(blueprint: Blueprint, ids: ReadonlySet<string>, next: Omit<Tier, 'mark'>, name: string): EditResult {
  const notes = new Notes();
  const wires = countWires(blueprint);
  const joined = new Set(
    blueprint.objects
      .filter((object) => object.properties.mConnectedComponent?.value?.pathName)
      .map((object) => object.instanceName),
  );
  const newName = nameSource(blueprint);
  const names = new Map<string, string>();
  const shifts = new Map<string, Vec3>();
  for (const part of blueprint.objects) {
    if (!isPart(part) || !ids.has(part.instanceName)) continue;
    const reason = refusal(part, next, name, joined, wires);
    if (reason) {
      notes.add('blocked', reason, part.instanceName);
      continue;
    }
    names.set(part.instanceName, newName(part.instanceName.replace(className(part.typePath), className(next.typePath))));
    // A taller pole holds its wires higher.
    for (const point of connectionsOf(next.typePath)) {
      const old = connectionsOf(part.typePath).find(({ name }) => name === point.name);
      if (point.kind !== 'power' || !old || distance(old.position, point.position) < 0.01) continue;
      const shift = rotate(part.transform.rotation, subtract(point.position, old.position));
      shifts.set(`${part.instanceName}.${point.name}`, shift);
    }
  }
  if (names.size === 0) return { blueprint, ids: [], notes: notes.list() };

  const owners = componentOwners(blueprint);
  const rename = (name: string): string | undefined => {
    const owner = owners.get(name);
    const newOwner = owner && names.get(owner);
    return newOwner && newOwner + name.slice(owner.length);
  };
  // Every other part stays the same object, so that it isn't sent and drawn anew.
  const isNamed = (name: string) => rename(name) !== undefined;
  const isTouched = ({ instanceName, properties, specialProperties: special }: GameObject) =>
    isNamed(instanceName) || refersTo(properties, isNamed) || refersTo(special, isNamed);
  const objects = blueprint.objects.map((object) => {
    if (!isTouched(object)) return object;
    const copy = structuredClone(object);
    if (isPart(object) && isPart(copy)) {
      const special = object.specialProperties;
      if (isWire(object) && special.type === 'PowerLineSpecialProperties') {
        const ends = [shifts.get(special.source.pathName), shifts.get(special.target.pathName)] as const;
        if (ends[0] || ends[1]) shiftWire(copy, [...ends]);
      }
      if (names.has(object.instanceName)) {
        copy.typePath = next.typePath;
        if (copy.properties.mBuiltWithRecipe) copy.properties.mBuiltWithRecipe.value.pathName = next.recipePath;
      }
      rewriteReferences(copy.components, rename);
    } else if (!isPart(copy)) {
      copy.parentEntityName = names.get(copy.parentEntityName) ?? copy.parentEntityName;
    }
    copy.instanceName = rename(object.instanceName) ?? object.instanceName;
    rewriteReferences(copy.properties, rename);
    rewriteReferences(copy.specialProperties, rename);
    return copy;
  });
  return { blueprint: withObjects(blueprint, objects), ids: [...names.values()], notes: notes.list(), renamed: names };
}
