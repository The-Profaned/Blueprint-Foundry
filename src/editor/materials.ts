import { optionsOf, setOptions } from '../augment/options';
import type { Blueprint, SaveEntity, Transform } from '../blueprint/types';
import sets from './materialSets.json';
import { addPart, isPart, removeParts, type PartTemplate } from './operations';
import { withPaintOf } from './paint';

// The game has a separate part for every material, so changing the material of a foundation
// means putting the matching part in its place. tools/catalog/looks.mjs takes which match from the game's files.

type MaterialSet = Record<string, string | undefined>;

const setOf = new Map<string, MaterialSet>();
const madeOf = new Map<string, string>();
for (const set of sets as MaterialSet[])
  for (const [material, typePath] of Object.entries(set))
    if (typePath) {
      setOf.set(typePath, set);
      madeOf.set(typePath, material);
    }

/** By the game's names, such as Concrete Wall, and in the order of its menus. */
export const MATERIALS: readonly string[] = [...new Set((sets as MaterialSet[]).flatMap(Object.keys))];

/** What a part is made of. Undefined if the game has it in one material only. */
export const materialOfPart = (typePath: string): string | undefined => madeOf.get(typePath);

/** Concrete for Concrete Wall, where it is clear which kind of part is meant. */
export const shortMaterial = (material: string): string => material.replace(/ \w+$/, '');

const PREFIX = 'material:';
/** How a material is named where a swatch could stand too, such as in the hotbar. */
export const materialId = (material: string): string => PREFIX + material;
export const materialOf = (id: string): string | undefined =>
  id.startsWith(PREFIX) ? id.slice(PREFIX.length) : undefined;

/** The same shape in another material. Undefined if there is none, or if the part has it already. */
export function inMaterial(typePath: string, material: string): string | undefined {
  const match = setOf.get(typePath)?.[material];
  return match === typePath ? undefined : match;
}

export const hasMaterial = (typePath: string, material: string): boolean => materialOfPart(typePath) === material;

/** The part that takes the place of another keeps its paint. */
export const painted = (old: SaveEntity, template: PartTemplate): PartTemplate => ({ ...template, part: withPaintOf(old, template.part) });

/** Puts the matching part in the old one's place, with the old paint. `at` turns it around there. */
export function changeMaterial(blueprint: Blueprint, id: string, template: PartTemplate, at?: Transform): Blueprint {
  const old = blueprint.objects.find((object): object is SaveEntity => object.instanceName === id && isPart(object));
  if (!old) return blueprint;
  const added = addPart(removeParts(blueprint, new Set([id])), painted(old, template), at ?? old.transform);
  // A door that is always open or closed stays so. What isn't a door has no such setting.
  return setOptions(added.blueprint, new Set(added.ids), optionsOf(old) ?? {}).blueprint;
}
