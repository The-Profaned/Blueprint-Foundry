// Parts, items and recipes read from the game's own files. tools/catalog/README.md says how.
import categoryData from './data/categories.json';
import itemData from './data/items.json';
import partData from './data/parts.json';
import recipeData from './data/recipes.json';
import version from './data/version.json';
import { isSlopedRailing, levelRailing } from './railings';
import type { Item, MenuCategory, PartCatalog, PartDef, Recipe } from './types';

export * from './railings';
export * from './types';
export * from './wires';

/** The game version the data comes from. */
export const { gameVersion } = version;

// The files are generated to match these types; their inferred types are too loose to check.
const allParts = partData as unknown as PartDef[];
export const items = itemData as unknown as readonly Item[];
export const recipes = recipeData as unknown as readonly Recipe[];
export const categories: readonly MenuCategory[] = categoryData;

// The game ignores case in paths, and its own files write a few in more than one way.
const byPath = new Map(allParts.map((part) => [part.typePath.toLowerCase(), part]));
// Sloped railings are built, and so paid for and drawn out in a row, as the level one.
for (const part of allParts.filter(({ typePath }) => isSlopedRailing(typePath))) {
  const { recipePath, cost, hologram } = byPath.get(levelRailing(part.typePath).toLowerCase())!;
  byPath.set(part.typePath.toLowerCase(), { ...part, recipePath, cost, hologram });
}
/** Only worlds from before these were replaced still offer them (Schematic_SaveCompatibility). */
const REPLACED = /\.Build_(Stairs_(Left|Right)_01|Wall_Conveyor_8x4_04(_Steel)?)_C$/;
const inMenu = allParts.filter((part) => part.menu && !REPLACED.test(part.typePath));

export const catalog: PartCatalog = {
  get: (typePath) => byPath.get(typePath.toLowerCase()),
  all: () => inMenu,
};
