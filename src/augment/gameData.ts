import { catalog, items, recipes, type ConnectionPoint, type Item, type ItemAmount, type Recipe } from '../catalog';
import { distance } from '../editor/math';

export type { Item, ItemAmount, Recipe };

const found = new Map<string, readonly ConnectionPoint[]>();

/**
 * Where belts, pipes and power lines attach to a part. Empty for belts, pipes, tracks and lifts,
 * because their ends depend on how each was drawn.
 */
export function connectionsOf(typePath: string): readonly ConnectionPoint[] {
  let points = found.get(typePath);
  if (!points) {
    // Holes in walls only guide a belt while it is drawn. Nothing attaches to them.
    points = (catalog.get(typePath)?.connections ?? []).filter(({ name }) => !name.startsWith('SnapOnly'));
    const [first, second] = points;
    // The game's files put both ends of a drawn part on the same spot.
    if (first && second && points.length === 2 && first.kind === second.kind && distance(first.position, second.position) < 1) points = [];
    found.set(typePath, points);
  }
  return points;
}

const recipeByPath = new Map(recipes.map((recipe) => [recipe.path, recipe]));
const itemByPath = new Map(items.map((item) => [item.path, item]));

export const recipeAt = (path: string): Recipe | undefined => recipeByPath.get(path);
export const itemAt = (path: string): Item | undefined => itemByPath.get(path);
export const recipesFor = (machinePath: string): Recipe[] =>
  recipes.filter(({ producedIn }) => producedIn.includes(machinePath));
