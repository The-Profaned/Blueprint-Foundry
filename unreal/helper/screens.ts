import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { BlueprintConfigReader } from '@etothepii/satisfactory-file-parser';
import { BlueprintFolder } from '../../desktop/blueprints';
import { RULES } from '../../src/augment';
import { blueprintCost } from '../../src/blueprint/costs';
import { createBlueprint } from '../../src/blueprint/create';
import { DESIGNERS, designerOf, withDesigner, type DesignerMark } from '../../src/blueprint/designers';
import { findIcons, getIcon } from '../../src/blueprint/icons';
import { getParts } from '../../src/blueprint/io';
import { getSettings, withSettings, type Color } from '../../src/blueprint/settings';
import type { Blueprint, SaveEntity } from '../../src/blueprint/types';
import { catalog, categories, items, type ItemAmount } from '../../src/catalog';
import { materialId, materialOfPart, MATERIALS } from '../../src/editor/materials';
import { partName } from '../../src/editor/names';
import { swatchName } from '../../src/editor/paint';
import { rules } from '../../src/rules';
import { fileKey } from './deleting';
import { follow, isSame, knownFollowed, readCategories, sort, writeCategories, type Category, type Sorting } from './categories';
import { classOf, descriptions, factsOf, type Fact } from './facts';
import type { Calls, Host, Opened } from './host';
import { readKept, writeKept } from './kept';
import { gameCategories, gameMayRun, newestSave, savesBeside } from './worldSave';

// What the menus, the hotbar and the blueprint screens ask for. Pictures are named by the game's
// own path to them, and Unreal finds the file.

export interface MenuGroup {
  name: string;
  /** The materials to choose from. Only parts in the chosen one are shown, as in the game. */
  materials: string[];
  /** Class paths, in the game's order. */
  parts: string[];
}

export interface Catalog {
  categories: { name: string; groups: MenuGroup[] }[];
  /** By class path. `perLength` is the length in cm that the cost pays for. */
  parts: Record<string, {
    name: string;
    fullName: string;
    /** The game's own words about it, or '' when the game isn't on this computer. */
    about: string;
    /** In the order to show. */
    facts: Fact[];
    material?: string;
    cost: ItemAmount[];
    perLength?: number;
  }>;
  /** `isSolid` is for what belts carry. */
  items: Record<string, { name: string; icon?: string; isSolid: boolean }>;
  /** What an output of a smart splitter can have in place of an item. */
  rules: { path: string; name: string; about: string }[];
  icons: { id: number; name: string; type: string; icon: string }[];
  designers: { mark: number; name: string; size: number }[];
  /** What the customizer offers besides swatches, by the id that a hotbar slot holds. */
  materials: { id: string; name: string }[];
}

export interface BlueprintInfo {
  name: string;
  path: string;
  /** In the person's own way of writing dates. */
  date: string;
  /** The same as a number, to sort by. */
  modified: number;
  description: string;
  icon?: string;
  color?: Color;
  /** The id of the subcategory it is in. Missing when it isn't in any. */
  subcategory?: string;
}

export interface WorldInfo {
  name: string;
  /** In the order to show. */
  categories: { id: string; name: string; iconId?: number; icon?: string; subcategories: { id: string; name: string }[] }[];
  /** By name. */
  blueprints: BlueprintInfo[];
}

export interface About {
  name: string;
  description: string;
  iconId: number;
  icon?: string;
  color: Color;
  mark: number;
  /** In cm. */
  room: number[];
  parts: number;
  cost: ItemAmount[];
  /** How many kinds of part have a cost that isn't known, and is left out. */
  unknown: number;
  problems: { id: string; name: string; text: string; severity: 'error' | 'warning' }[];
  isChanged: boolean;
  /** What a part can be painted with: swatches and metal finishes. */
  swatches: { id: string; name: string }[];
}

export type ScreenRequest =
  | { do: 'catalog' }
  | { do: 'worlds' }
  | ({ do: 'sort' } & Sorting)
  /** For a saved blueprint in hand: which others are sorted into the same place? */
  | { do: 'beside'; path: string }
  | { do: 'new'; mark: number }
  | { do: 'about' }
  | { do: 'settings'; name?: string; description?: string; iconId?: number; color?: Color; mark?: number };

export type ScreenReply =
  | ({ is: 'catalog' } & Catalog)
  /** `added` is the id of the category or subcategory that `sort` has added. */
  | { is: 'worlds'; folder: string; worlds: WorldInfo[]; added?: string; reading?: true; gameRuns?: true }
  /** By name, with the one in hand among them. `next` is the path of the next one that fits in this designer, if there is any. */
  | { is: 'beside'; path: string; blueprints: BlueprintInfo[]; next?: string }
  | ({ is: 'about' } & About);

const isMark = (mark: number): mark is DesignerMark => DESIGNERS.some((designer) => designer.mark === mark);

/** The parts' cost, for example of what is in hand or of what would be taken away. */
export const costOf = (parts: readonly SaveEntity[]): ItemAmount[] =>
  blueprintCost({ objects: parts } as unknown as Blueprint, catalog).items;

export function menuCatalog(types: readonly string[], about: ReadonlyMap<string, string> = new Map()): Catalog {
  const category = new Map(categories.map((entry) => [entry.path, entry]));
  // The game's own files have a category that it never shows to players.
  const defs = types
    .flatMap((type) => catalog.get(type) ?? [])
    .filter(({ menu }) => menu && category.get(menu.category)?.name !== 'Cheats');
  const byPriority = <T extends { priority: number }>(a: T, b: T) => a.priority - b.priority;
  const inOrder = (paths: (string | undefined)[]) =>
    [...new Set(paths)].flatMap((path) => (path && category.get(path)) || []).sort(byPriority);

  return {
    // The game's data doesn't say which of the first two comes first. The one for the event is needed less.
    categories: inOrder(defs.map(({ menu }) => menu!.category).sort((a, b) => Number(a.includes('FICSMAS')) - Number(b.includes('FICSMAS')))).map(({ path, name }) => {
      const mine = defs.filter(({ menu }) => menu!.category === path);
      return {
        name,
        groups: inOrder(mine.map(({ menu }) => menu!.subCategory)).map((group) => {
          const parts = mine
            .filter(({ menu }) => menu!.subCategory === group.path)
            .sort((a, b) => byPriority(a.menu!, b.menu!))
            .map(({ typePath }) => typePath);
          return { name: group.name, parts, materials: [...new Set(parts.flatMap((type) => materialOfPart(type) ?? []))] };
        }),
      };
    }),
    parts: Object.fromEntries(
      defs.map(({ typePath, name, cost, costLength }) => {
        const material = materialOfPart(typePath);
        return [
          typePath,
          {
            // The game's texts have spaces that don't break.
            name: name.replace(/\s/g, ' '),
            fullName: partName(typePath),
            about: about.get(classOf(typePath)) ?? '',
            facts: factsOf(typePath),
            ...(material && { material }),
            cost: cost ?? [],
            ...(costLength && { perLength: costLength }),
          },
        ];
      }),
    ),
    items: Object.fromEntries(items.map(({ path, name, icon, form }) => [path, { name, ...(icon && { icon }), isSolid: (form ?? 'solid') === 'solid' }])),
    rules: [...RULES],
    icons: findIcons().map(({ id, name, type, texture }) => ({ id, name, type, icon: texture })),
    designers: DESIGNERS.map(({ mark, name, foundations }) => ({ mark, name, size: foundations * 8 })),
    materials: MATERIALS.map((name) => ({ id: materialId(name), name })),
  };
}

/** What the game shows of a blueprint, from its .sbpcfg file. */
export function lookOf(settings: Uint8Array): Pick<BlueprintInfo, 'description' | 'icon' | 'color'> {
  // Every version of the file starts with these. What follows depends on the save version in the .sbp file.
  const reader = new BlueprintConfigReader(new Uint8Array(settings).buffer);
  reader.readInt32();
  const description = reader.readString();
  const icon = getIcon(reader.readInt32())?.texture;
  const [r, g, b, a] = [reader.readFloat32(), reader.readFloat32(), reader.readFloat32(), reader.readFloat32()];
  return { description, icon, color: { r, g, b, a } };
}

async function blueprintInfo(root: string, world: string, name: string, modified: number): Promise<BlueprintInfo> {
  const path = join(root, world, `${name}.sbp`);
  const info = { name, path, date: new Date(modified).toLocaleDateString(undefined, { dateStyle: 'medium' }), modified, description: '' };
  try {
    return { ...info, ...lookOf(await readFile(`${path}cfg`)) };
  } catch {
    // The list is still useful without the picture. Opening the blueprint says what is wrong.
    return info;
  }
}

/** Letter by letter as the game sorts them, so that z10 comes before z2. That capitals make no difference is a guess. */
function byName(a: { name: string }, b: { name: string }): number {
  const [one, other] = [a.name.toLowerCase(), b.name.toLowerCase()];
  return one < other ? -1 : one > other ? 1 : 0;
}

/** The designer that a saved blueprint needs, from the start of its file. */
async function markOf(path: string): Promise<number> {
  const file = await readFile(path);
  const [x, y, z] = [12, 16, 20].map((at) => file.readInt32LE(at)) as [number, number, number];
  return designerOf({ header: { designerDimension: { x, y, z } } } as Blueprint)?.mark ?? Infinity;
}

function categoryInfo({ id, name, iconId, subcategories }: Category): WorldInfo['categories'][number] {
  const icon = iconId === undefined ? undefined : getIcon(iconId)?.texture;
  return { id, name, ...(iconId !== undefined && { iconId }), ...(icon && { icon }), subcategories: subcategories.map((sub) => ({ id: sub.id, name: sub.name })) };
}

/** Answers for the screens. `root` is the game's folder, with one folder for each world, and `sorted` the file with the categories. */
export function screens(host: Host, root: string, sorted: string, closing: AbortSignal): Calls<ScreenReply | Opened> {
  const folder = new BlueprintFolder(root, '');
  /** Beside the categories, so that a save is only read once. */
  const followedIn = join(dirname(sorted), 'game-categories.json');
  /** Takes over what was sorted in the game, if there is a save of this world since the last time. */
  const followGame = async (world: string): Promise<void> => {
    const key = world.toLowerCase();
    const known = () => (readKept(followedIn) ?? {}) as Record<string, unknown>;
    const save = await newestSave(root, world);
    if (!save || save.at <= knownFollowed(known()[key]).at) return;
    const game = await gameCategories(save.file, closing);
    // Without a pause, so that nothing is sorted by hand in between.
    const [all, followed] = [readCategories(sorted), known()];
    const mine = all.get(key) ?? [];
    followed[key] = follow(mine, knownFollowed(followed[key]), game, save.at);
    writeCategories(sorted, all.set(key, mine));
    writeKept(followedIn, followed);
  };
  /** The saves as they were when all of them had been read. One that can't be read is tried again once any has changed. */
  let done = '';
  let isFollowing = false;
  /** What gameMayRun said, and when. Not by the clock of Windows, which can be set back. */
  let [gameRuns, asked] = [false, -Infinity];
  /** Does the same for all worlds, one after another and without making anybody wait. */
  const followAll = async (worlds: string[]): Promise<{ reading?: true; gameRuns?: true }> => {
    const files = await savesBeside(root);
    const saves = JSON.stringify([worlds, files]);
    if (files.length === 0 || saves === done) return {};
    const isRecent = () => performance.now() - asked < 2000;
    if (!isFollowing && !(gameRuns && isRecent())) {
      isFollowing = true;
      void (async () => {
        for (const world of worlds) {
          if (closing.aborted) return;
          // The game takes longer than that from its start to its first save.
          if (!isRecent()) [gameRuns, asked] = [await gameMayRun(closing), performance.now()];
          if (gameRuns) return;
          await followGame(world).catch(console.error);
        }
        done = saves;
      })().finally(() => (isFollowing = false));
    }
    return { ...(isFollowing && { reading: true }), ...(gameRuns && { gameRuns: true }) };
  };
  const list = async (): Promise<Extract<ScreenReply, { is: 'worlds' }>> => {
    const worlds = await folder.list();
    const following = await followAll(worlds.map(({ name }) => name));
    let all = new Map<string, Category[]>();
    try {
      all = readCategories(sorted);
    } catch {
      // The list is still useful without them.
    }
    return {
      is: 'worlds',
      ...following,
      folder: root,
      worlds: await Promise.all(
        worlds.map(async ({ name, blueprints }) => {
          const categories = all.get(name.toLowerCase()) ?? [];
          const subcategories = categories.flatMap((category) => category.subcategories);
          return {
            name,
            categories: categories.map(categoryInfo),
            blueprints: await Promise.all(blueprints.sort(byName).map(async (entry) => {
              const subcategory = subcategories.find((sub) => sub.blueprints.some((each) => isSame(each, entry.name)))?.id;
              return { ...(await blueprintInfo(root, name, entry.name, entry.modified)), ...(subcategory && { subcategory }) };
            })),
          };
        }),
      ),
    };
  };
  return {
    catalog: async () => ({
      is: 'catalog', ...menuCatalog(host.library.all(host.isOpen ? host.blueprint : undefined).map(({ typePath }) => typePath), await descriptions()),
    }),
    worlds: list,
    sort: async (change: Sorting) => {
      const world = (await folder.list()).find(({ name }) => name === change.world);
      if (!world) throw new Error(`"${change.world}" isn't there any more.`);
      const all = readCategories(sorted);
      const mine = all.get(world.name.toLowerCase()) ?? [];
      const added = sort(mine, world.blueprints.map(({ name }) => name), change);
      writeCategories(sorted, all.set(world.name.toLowerCase(), mine));
      return { ...(await list()), ...(added && { added }) };
    },
    beside: async ({ path }: { path: string }) => {
      const key = fileKey(path);
      const isIt = (each: BlueprintInfo) => fileKey(each.path) === key;
      const all = (await list()).worlds.find(({ blueprints }) => blueprints.some(isIt))?.blueprints ?? [];
      const held = all.find(isIt);
      const blueprints = all.filter(({ subcategory }) => subcategory === held?.subcategory);
      const at = blueprints.findIndex(isIt);
      const room = designerOf(host.blueprint)?.mark ?? Infinity;
      let next: string | undefined;
      for (const each of [...blueprints.slice(at + 1), ...blueprints.slice(0, Math.max(at, 0))])
        // One that can't be read is no use in hand either.
        if ((await markOf(each.path).catch(() => Infinity)) <= room) {
          next = each.path;
          break;
        }
      return { is: 'beside', path, blueprints, ...(next && { next }) };
    },
    new: ({ mark }: { mark: number }) => {
      if (!isMark(mark)) throw new Error(`There is no designer Mk.${mark}.`);
      return host.start(createBlueprint('New blueprint', mark));
    },
    about: () => about(host),
    settings: ({ name, description, iconId, color, mark }: Extract<ScreenRequest, { do: 'settings' }>) => {
      const before = host.blueprint;
      const old = getSettings(before);
      let next = before;
      if (description !== undefined && description !== old.description) next = withSettings(next, { description });
      if (iconId !== undefined && iconId !== old.iconId) next = withSettings(next, { iconId });
      if (color && (['r', 'g', 'b', 'a'] as const).some((channel) => color[channel] !== old.color[channel]))
        next = withSettings(next, { color });
      if (mark !== undefined && isMark(mark) && mark !== designerOf(before)?.mark) next = withDesigner(next, mark);
      host.commit(next);
      if (name) host.rename(name);
      return about(host);
    },
  };
}

function about(host: Host): ScreenReply {
  const blueprint = host.blueprint;
  const context = host.context();
  const { description, iconId, color } = getSettings(blueprint);
  const { items: cost, unknown } = blueprintCost(blueprint, catalog);
  const parts = getParts(blueprint);
  const typeOf = new Map(parts.map((part) => [part.instanceName, part.typePath]));
  const { x, y, z } = context.designerSize;
  return {
    is: 'about',
    name: host.name,
    description,
    iconId,
    icon: getIcon(iconId)?.texture,
    color,
    mark: designerOf(blueprint)?.mark ?? 0,
    room: [x, y, z],
    parts: parts.length,
    cost,
    unknown: unknown.length,
    problems: rules.check(context.parts, context).map(({ partId, message, severity }) => ({
      id: partId, name: partName(typeOf.get(partId) ?? ''), text: message, severity,
    })),
    isChanged: host.isChanged,
    swatches: [...host.library.swatches]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .map((id) => ({ id, name: swatchName(id) })),
  };
}
