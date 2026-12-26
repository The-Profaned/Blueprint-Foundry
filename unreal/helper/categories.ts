import { randomUUID } from 'node:crypto';
import { getIcon } from '../../src/blueprint/icons';
import { readKept, writeKept } from './kept';
import type { GameCategory } from './worldSave';

// The game keeps the categories of blueprints in the save, and not with the blueprints. These are the designer's
// own, in a file of their own. What is sorted in the game comes here too, and never the other way round.

export interface Subcategory {
  id: string;
  name: string;
  /** The names of its blueprints. One that isn't there any more stays listed, and is passed over. */
  blueprints: string[];
}
export interface Category {
  id: string;
  name: string;
  iconId?: number;
  subcategories: Subcategory[];
}

/** One change. Without `add`, `remove` or `blueprint` it is about the name and the icon of `id`. */
export interface Sorting {
  /** The name of the world's folder. */
  world: string;
  /** A category or a subcategory. */
  id?: string;
  /** Adds a subcategory to the category `id`, or a category without one. */
  add?: boolean;
  /** Only takes away what has no blueprints. */
  remove?: boolean;
  /** Goes to `id`, or out of all categories without one. */
  blueprint?: string;
  name?: string;
  iconId?: number;
}

const LONGEST = 40;
/** Windows and the game take names that differ only in capitals for the same. */
export const isSame = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const tidy = (name: unknown): string => (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '');

/** The entries of a list with an id and a name that no other in it has. */
function named(value: unknown): { id: string; name: string; its: Record<string, unknown> }[] {
  const seen = new Set<string>();
  return (Array.isArray(value) ? value : []).flatMap((its) => {
    const { id, name: given } = (its ?? {}) as Record<string, unknown>;
    const name = tidy(given).slice(0, LONGEST);
    if (typeof id !== 'string' || !id || !name || seen.has(id) || seen.has(name.toLowerCase())) return [];
    seen.add(id).add(name.toLowerCase());
    return [{ id, name, its }];
  });
}

const known = (value: unknown): Category[] =>
  named(value).map(({ id, name, its: { iconId, subcategories } }) => ({
    id,
    name,
    ...(typeof iconId === 'number' && getIcon(iconId) && { iconId }),
    subcategories: named(subcategories).map((sub) => ({
      id: sub.id,
      name: sub.name,
      blueprints: (Array.isArray(sub.its.blueprints) ? sub.its.blueprints : []).filter((each) => typeof each === 'string'),
    })),
  }));

/** By the name of the world's folder, in small letters. */
export function readCategories(file: string): Map<string, Category[]> {
  try {
    return new Map(Object.entries(readKept(file) ?? {}).map(([world, its]) => [world, known(its)]));
  } catch (error) {
    console.error(error);
    throw new Error("The categories couldn't be read, so nothing was changed. Try again.");
  }
}

export function writeCategories(file: string, all: ReadonlyMap<string, Category[]>): void {
  try {
    writeKept(file, Object.fromEntries(all));
  } catch (error) {
    console.error(error);
    throw new Error("The categories couldn't be saved, so nothing was changed. Try again.");
  }
}

function add<T extends { name: string }>(to: T[], name: string, rest: Omit<T, 'id' | 'name'>): T & { id: string } {
  let free = name;
  for (let i = 2; to.some((each) => isSame(each.name, free)); ++i) free = `${name} ${i}`;
  const made = { id: randomUUID(), name: free, ...rest } as unknown as T & { id: string };
  to.push(made);
  return made;
}

/** Makes the change in `categories`, and gives the id of what it added. `present` are the world's blueprints. */
export function sort(categories: Category[], present: readonly string[], change: Sorting): string | undefined {
  const { id, blueprint } = change;
  const category = categories.find((each) => each.id === id || each.subcategories.some((sub) => sub.id === id));
  const subcategory = category?.subcategories.find((sub) => sub.id === id);
  if (id !== undefined && !category) throw new Error("That category isn't there any more.");

  if (change.add) {
    if (category) return add(category.subcategories, 'New subcategory', { blueprints: [] }).id;
    return add(categories, 'New category', { subcategories: [] }).id;
  }

  if (blueprint !== undefined) {
    const name = present.find((each) => isSame(each, blueprint));
    if (name === undefined) throw new Error(`"${blueprint}" isn't there any more.`);
    for (const sub of categories.flatMap(({ subcategories }) => subcategories)) sub.blueprints = sub.blueprints.filter((each) => !isSame(each, name));
    if (category) (subcategory ?? category.subcategories[0] ?? add(category.subcategories, 'New subcategory', { blueprints: [] })).blueprints.push(name);
    return undefined;
  }

  const target = subcategory ?? category;
  if (!category || !target) throw new Error('Choose a category first.');
  if (change.remove) {
    const inside = (subcategory ? [subcategory] : category.subcategories).flatMap(({ blueprints }) => blueprints);
    const count = present.filter((name) => inside.some((each) => isSame(each, name))).length;
    if (count > 0) throw new Error(`"${target.name}" still has ${count === 1 ? '1 blueprint. Drag it' : `${count} blueprints. Drag them`} out first, then remove it.`);
    if (subcategory) category.subcategories.splice(category.subcategories.indexOf(subcategory), 1);
    else categories.splice(categories.indexOf(category), 1);
    return undefined;
  }
  if (change.name !== undefined) {
    const name = tidy(change.name);
    if (!name) throw new Error('It needs a name.');
    if (name.length > LONGEST) throw new Error(`A name can have ${LONGEST} letters at most.`);
    const others: { name: string }[] = subcategory ? category.subcategories : categories;
    if (others.some((each) => each !== target && isSame(each.name, name))) throw new Error(`There is already one called "${name}".`);
    target.name = name;
  }
  if (change.iconId !== undefined && getIcon(change.iconId)) category.iconId = change.iconId;
  return undefined;
}

/** Where the game had each blueprint when its save was last read. */
export interface Followed {
  /** When that save was made. */
  at: number;
  /** The place of each blueprint, by its name in small letters. */
  blueprints: Record<string, string>;
  /** All places, also those without blueprints. */
  places: string[];
}

export const knownFollowed = (value: unknown): Followed => {
  const { at, blueprints, places } = (value ?? {}) as Partial<Followed>;
  return {
    at: typeof at === 'number' ? at : 0,
    blueprints: Object.fromEntries(Object.entries(blueprints ?? {}).filter(([, place]) => typeof place === 'string')),
    places: (Array.isArray(places) ? places : []).filter((each) => typeof each === 'string'),
  };
};

/**
 * Does here what was done in the game since the save before. What didn't change there stays as it is here, and so does
 * a blueprint that was sorted here before the game knew it.
 */
export function follow(categories: Category[], before: Followed, game: readonly GameCategory[], at: number): Followed {
  const after: Followed = { at, blueprints: {}, places: [] };
  const all = () => categories.flatMap(({ subcategories }) => subcategories);
  const short = (name: string) => tidy(name).slice(0, LONGEST);
  const find = (category: string, sub: string) => {
    const its = categories.find(({ name }) => isSame(name, category));
    return { its, sub: its?.subcategories.find(({ name }) => isSame(name, sub)) };
  };
  for (const { name, iconId, isUndefined, subcategories } of game) {
    const category = short(name);
    for (const { name: subName, blueprints } of subcategories) {
      const sub = short(subName);
      const place = isUndefined || !category || !sub ? '' : `${category}\n${sub}`;
      const make = (): Subcategory => {
        const its = find(category, sub).its ?? add(categories, category, { ...(iconId !== undefined && getIcon(iconId) && { iconId }), subcategories: [] });
        return find(category, sub).sub ?? add(its.subcategories, sub, { blueprints: [] });
      };
      if (place) {
        after.places.push(place);
        if (!before.places.includes(place)) make();
      }
      for (const blueprint of blueprints) {
        const key = blueprint.toLowerCase();
        const [was, isHere] = [before.blueprints[key], all().some((each) => each.blueprints.some((one) => isSame(one, blueprint)))];
        after.blueprints[key] = place;
        if (was === place || (was === undefined && isHere)) continue;
        for (const each of all()) each.blueprints = each.blueprints.filter((one) => !isSame(one, blueprint));
        if (place) make().blueprints.push(blueprint);
      }
    }
  }
  // A place that the game has no more goes here too, once nothing is in it.
  for (const place of before.places.filter((each) => !after.places.includes(each))) {
    const [category = '', name = ''] = place.split('\n');
    const { its, sub } = find(category, name);
    if (!its || !sub || sub.blueprints.length > 0) continue;
    its.subcategories.splice(its.subcategories.indexOf(sub), 1);
    if (its.subcategories.length === 0) categories.splice(categories.indexOf(its), 1);
  }
  return after;
}
