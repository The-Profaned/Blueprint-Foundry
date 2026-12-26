import { stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { BlueprintFolder, isPlainName } from '../../desktop/blueprints';
import type { Note } from '../../src/augment';
import { blueprintIO, getParts } from '../../src/blueprint/io';
import type { DesignerMark } from '../../src/blueprint/designers';
import { getIcon } from '../../src/blueprint/icons';
import { getSettings, nameProblem, withSettings, type Color } from '../../src/blueprint/settings';
import type { Blueprint } from '../../src/blueprint/types';
import type { ItemAmount } from '../../src/catalog';
import { insertBlueprint, isPart } from '../../src/editor/operations';
import { GROUPS, KitMaker, describe, type Kit, type KitOptions, type Piece } from '../../src/railkit/kit';
import { designerSize } from '../../src/rules';
import { fileKey } from './deleting';
import type { Calls, Change, Host, Shapes } from './host';
import { readKept, writeKept } from './kept';
import { list } from './look';
import { forGame, whyNotSaved } from './saving';
import { costOf } from './screens';

// A set of railway pieces made from the open blueprint, which has one straight piece of railway in it.

export type KitRequest =
  /** What the kit from the open straight has. The answer to it says which pieces there are. */
  | { do: 'kit'; mark?: DesignerMark; slope?: number; turns?: number[] }
  /** How one piece looks. */
  | { do: 'kitPiece'; id: string }
  /** Writes pieces into the folder of a world, all of them or those with these ids. */
  | { do: 'saveKit'; folder: string; name: string; ids?: string[]; replace?: boolean };

export type KitReply =
  | ({ is: 'kit'; groups: readonly string[]; notes: Note[]; pieces: KitEntry[] } & Omit<Kit, 'notes' | 'pieces'>)
  | ({ is: 'kitPiece'; id: string; name: string; room: number[] } & Change)
  /** `exists` are files that the kit didn't write, or that were changed since. Nothing is written then. */
  | { is: 'kitSaved'; paths: string[]; exists: string[] };

type KitEntry = Omit<Piece, 'blueprint' | 'length'> & { parts: number; cost: ItemAmount[]; icon?: string; color?: Color };

/** When the two files of each blueprint that a kit wrote were last changed, by path. */
type Written = Record<string, string>;
const isWritten = (value: unknown): value is Written =>
  typeof value === 'object' && value !== null && Object.values(value).every((times) => typeof times === 'string');
const changedAt = async (path: string): Promise<number | undefined> => (await stat(path).catch(() => undefined))?.mtimeMs;
/** Undefined when neither file is there. The player may have changed only the settings, such as the icon. */
async function timesOf(path: string): Promise<{ sbp: number | undefined; both: string } | undefined> {
  const [sbp, sbpcfg] = [await changedAt(path), await changedAt(`${path}cfg`)];
  return sbp === undefined && sbpcfg === undefined ? undefined : { sbp, both: `${sbp} ${sbpcfg}` };
}

export function railkit(host: Host, backups: string): Calls<KitReply> {
  const file = join(dirname(backups), 'kits.json');
  let options: KitOptions = {};
  let made: { from: Blueprint; maker: KitMaker } | undefined;

  /** The kit of the straight as it is now, with what the last `kit` asked for. */
  const maker = (): KitMaker => {
    const from = host.blueprint;
    if (made?.from !== from) made = { from, maker: new KitMaker({ ...from, name: host.name }, host.library.all(from), options) };
    return made.maker;
  };
  host.watch((isOpened) => {
    made = undefined;
    if (isOpened) options = {};
  });

  const written = (): Written => {
    const found = readKept(file);
    return isWritten(found) ? found : {};
  };

  return {
    kit: ({ mark, slope, turns }: Extract<KitRequest, { do: 'kit' }>) => {
      const before = options;
      options = { ...(mark && { mark }), ...(slope !== undefined && { slope }), ...(turns && { turns }) };
      made = undefined;
      try {
        maker();
      } catch (error) {
        // The one that worked last is still there.
        options = before;
        throw error;
      }
      const { pieces, notes, ...kit } = maker().all();
      return {
        is: 'kit', ...kit, groups: GROUPS,
        notes: notes.map((message) => ({ severity: 'warning', message, partIds: [] })),
        pieces: pieces.map(({ blueprint, length: _, ...piece }) => {
          const parts = blueprint ? getParts(blueprint) : [];
          const look = blueprint && getSettings(blueprint);
          return { ...piece, parts: parts.length, cost: costOf(parts), ...(look && { icon: getIcon(look.iconId)?.texture, color: look.color }) };
        }),
      };
    },
    kitPiece: ({ id }: Extract<KitRequest, { do: 'kitPiece' }>) => {
      const { blueprint, name, message } = maker().piece(id);
      if (!blueprint) throw new Error(message);
      // Under names that no part of the open blueprint has, as Unreal keeps the shapes of lines by them.
      const { blueprint: within } = insertBlueprint(host.blueprint, blueprint);
      const own = { ...within, objects: within.objects.slice(host.blueprint.objects.length) };
      const shapes: Shapes = {};
      const added = own.objects.filter(isPart).map((part) => host.placed(part, shapes, own));
      return { is: 'kitPiece', id, name, room: list(designerSize(blueprint.header.designerDimension!)), added, removed: [], shapes };
    },
    saveKit: async ({ folder, name: wanted, ids, replace = false }: Extract<KitRequest, { do: 'saveKit' }>) => {
      const kit = maker();
      const name = wanted.trim();
      if (!name) throw new Error('Enter a name for the pieces.');
      const files = (ids ?? kit.ids).flatMap((id) => {
        const piece = kit.piece(id);
        const full = `${name} ${piece.name}`;
        if (!isPlainName(full) || nameProblem(full)) throw new Error(`"${name}" can't be the name of files.`);
        if (!piece.blueprint) return [];
        const made = { ...forGame(withSettings(piece.blueprint, { name: full, description: describe(piece, name) })), name: full };
        // Reading it back first keeps a broken file from ever reaching the game.
        if (blueprintIO.read(made).objects.length !== piece.blueprint.objects.length) throw new Error('Some parts went missing, so nothing was saved.');
        return [{ files: made, path: join(folder, `${full}.sbp`) }];
      });
      if (files.length === 0) throw new Error('There are no pieces to save.');

      const known = written();
      const times = new Map<string, NonNullable<Awaited<ReturnType<typeof timesOf>>>>();
      for (const { path } of files) {
        const found = await timesOf(path);
        if (found) times.set(path, found);
      }
      const isOwn = (path: string) => times.get(path)?.both === known[fileKey(path)];
      const exists = files.map(({ path }) => path).filter((path) => times.has(path) && !isOwn(path));
      if (exists.length > 0 && !replace) return { is: 'kitSaved', paths: [], exists };

      const target = new BlueprintFolder(dirname(folder), backups);
      const paths: string[] = [];
      const left: string[] = [];
      try {
        for (const { files: made, path } of files) {
          const before = times.get(path);
          // Another program can change either file while the ones before it are written.
          if ((await timesOf(path))?.both !== before?.both) {
            left.push(path);
            continue;
          }
          const saved = await target
            .save(basename(folder), made, !before ? 'never' : before.sbp === undefined ? 'always' : { modified: before.sbp })
            .catch((error) => {
              console.error(error);
              throw new Error(paths.length ? `${paths.length} of ${files.length} pieces were saved, and then it stopped. ${whyNotSaved(error)}` : whyNotSaved(error));
            });
          if (saved === 'tooLong') throw new Error('Windows allows no path that long.');
          // Another program was quicker.
          if (saved === 'exists') left.push(path);
          else {
            known[fileKey(path)] = (await timesOf(path))!.both;
            paths.push(path);
          }
        }
      } finally {
        if (paths.length > 0) writeKept(file, known);
      }
      return { is: 'kitSaved', paths, exists: left };
    },
  };
}
