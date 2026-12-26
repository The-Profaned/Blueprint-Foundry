import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { inflateSync } from 'node:zlib';
import {
  FPropertyTag, FSaveObjectVersionData, HierarchyVersion, PropertiesList, SatisfactorySaveHeader, SaveCustomVersion, SaveReader,
} from '@etothepii/satisfactory-file-parser';
import '../../src/blueprint/lengths';
import { isSame } from './categories';

// The game keeps the categories of blueprints in the saves of a world. These are only ever read.

export interface GameCategory {
  name: string;
  iconId?: number;
  /** Holds what was never sorted. */
  isUndefined: boolean;
  subcategories: { name: string; blueprints: string[] }[];
}
interface SaveFile {
  file: string;
  /** When it was last written, in milliseconds. */
  modified: number;
}
export interface WorldSave {
  file: string;
  /** When the game made it, in milliseconds. */
  at: number;
}

/** Enough for everything ahead of the packed part, also with a long list of mods. */
const HEADER = 1 << 16;
/** The game packs 128 KB at a time. */
const LARGEST_PIECE = 1 << 24;
const headers = new Map<string, { modified: number; world?: string; at: number }>();

const bufferOf = ({ buffer, byteOffset, byteLength }: Uint8Array): ArrayBuffer => buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer;

async function headerOf({ file, modified }: SaveFile) {
  const known = headers.get(file);
  if (known?.modified === modified) return known;
  const handle = await open(file);
  let start: Buffer;
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEADER), 0, HEADER, 0);
    start = buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
  let found: { modified: number; world?: string; at: number } = { modified, at: 0 };
  try {
    const { sessionName, saveDateTime } = SatisfactorySaveHeader.Parse(new SaveReader(bufferOf(start)));
    found = { modified, world: sessionName, at: Number(saveDateTime) };
  } catch {
    // Older than what can be read, damaged, or no save at all.
  }
  headers.set(file, found);
  return found;
}

/** The saves of all worlds, without opening them. They are in the folders beside the one with the blueprints: one for each player. */
export async function savesBeside(blueprints: string): Promise<SaveFile[]> {
  const saves = dirname(blueprints);
  const folders = (await readdir(saves, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory());
  const files = (await Promise.all(folders.map(async ({ name }) => (await readdir(join(saves, name)).catch(() => [])).map((file) => join(saves, name, file))))).flat();
  const found = await Promise.all(files.filter((file) => /\.sav$/i.test(file)).map(async (file) => ({ file, modified: (await stat(file).catch(() => undefined))?.mtimeMs })));
  return found.flatMap(({ file, modified }) => (modified === undefined ? [] : [{ file, modified }]));
}

/** The newest save of a world, from any player. Opens the ones that it doesn't know yet, so ask gameMayRun first. */
export async function newestSave(blueprints: string, world: string): Promise<WorldSave | undefined> {
  const found = await Promise.all((await savesBeside(blueprints)).map(async (save) => ({ ...save, ...(await headerOf(save).catch(() => undefined)) })));
  return found
    .flatMap(({ file, world: its, at = 0 }) => (its !== undefined && isSame(its, world) ? [{ file, at }] : []))
    .sort((a, b) => b.at - a.at)[0];
}

const run = promisify(execFile);
const QUIETLY = { maxBuffer: 1 << 26, timeout: 60_000, windowsHide: true };

/**
 * Whether the game or its server runs, or nobody can tell. Then no save may be opened: Windows refuses some ways of
 * writing a file that is open here, and the game must always be able to save.
 */
export async function gameMayRun(closing?: AbortSignal): Promise<boolean> {
  // Every shop has a name of its own that starts with this. The checks look for another program.
  const game = new RegExp(`^"${process.env.DESIGNER_GAME_PROGRAM ?? 'Factory(Game|Server)'}`, 'im');
  try {
    const { stdout } = await run(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tasklist.exe'), ['/fo', 'csv', '/nh'], { ...QUIETLY, signal: closing });
    // Without this program in it, it isn't a list of all programs.
    return game.test(stdout) || !stdout.includes(`,"${process.pid}",`);
  } catch {
    return true;
  }
}

/** What the helper is started with to read one save, in place of the models folder. */
export const READ_ONE = '--categories-of';

/**
 * The categories in a save, in the order of the game's menu. A second helper reads them, with little memory, so that no
 * save can stop the designer, however large or damaged it is. A thread wouldn't do: when it has no memory left, that
 * ends the whole program.
 */
export async function gameCategories(file: string, closing?: AbortSignal): Promise<GameCategory[]> {
  // Only the built helper can be started. The tests of the source read it right here.
  if (!import.meta.url.endsWith('.mjs')) return readCategoriesOf(file);
  const { stdout } = await run(process.execPath, ['--max-old-space-size=256', fileURLToPath(import.meta.url), READ_ONE, file], { ...QUIETLY, signal: closing });
  return JSON.parse(stdout) as GameCategory[];
}

/** The packed pieces after the header. Throws when one of them isn't whole. */
function piecesOf(packed: Buffer): { bytes: Buffer; size: number }[] {
  const pieces: { bytes: Buffer; size: number }[] = [];
  for (let at = 0; at < packed.length; ) {
    // Newer saves name the way it is packed, in one more byte.
    const sizes = at + (packed.readUInt32LE(at + 4) === 0 ? 16 : 17);
    const [from, length, size] = [sizes + 32, Number(packed.readBigInt64LE(sizes)), Number(packed.readBigInt64LE(sizes + 8))];
    if (length < 1 || from + length > packed.length || size < 1 || size > LARGEST_PIECE) throw new Error('The save is damaged, or only half written.');
    pieces.push({ bytes: packed.subarray(from, from + length), size });
    at = from + length;
  }
  return pieces;
}

/** What gameCategories gives, read right here. Unpacks no more than it needs, because all of it can take a GB. */
export function readCategoriesOf(file: string): GameCategory[] {
  // In one go, as nobody can write over it while it is open.
  const bytes = readFileSync(file);
  const header = new SaveReader(bufferOf(bytes.subarray(0, HEADER)));
  const { saveVersion } = SatisfactorySaveHeader.Parse(header);
  const pieces = piecesOf(bytes.subarray(header.getBufferPosition()));
  const all = pieces.reduce((sum, { size }) => sum + size, 0);
  const next = (): Buffer => {
    const { bytes, size } = pieces.shift()!;
    return inflateSync(bytes, { maxOutputLength: size });
  };

  let body = pieces.length > 0 ? next() : Buffer.alloc(8);
  // The game may still be writing it.
  const said = saveVersion >= SaveCustomVersion.UnrealEngine5 ? Number(body.readBigInt64LE()) + 8 : body.readInt32LE() + 4;
  if (said !== all) throw new Error(`The save has ${all} bytes, but says that it has ${said}.`);
  if (saveVersion >= SaveCustomVersion.SerializeDataPackageVersionAndCustomVersions) {
    const start = new SaveReader(bufferOf(body));
    start.jumpTo(8);
    header.context.packageFileVersionUE5 = HierarchyVersion.CreateOnHeader(FSaveObjectVersionData.read(start).packageFileVersion.ue5Version);
  }

  // Going through the whole save takes much longer. A name comes after its length, and two pieces may share it.
  const NAME = Buffer.from('mBlueprintCategoryRecords\0');
  let at: number;
  while ((at = body.indexOf(NAME, 4)) < 0) {
    if (pieces.length === 0) throw new Error('The save has no categories.');
    body = Buffer.concat([body.subarray(-(NAME.length + 3)), next()]);
  }
  body = body.subarray(at - 4);
  const readerOf = (length: number): SaveReader => {
    while (body.length < length && pieces.length > 0) body = Buffer.concat([body, next()]);
    const reader = new SaveReader(bufferOf(body));
    reader.context = { ...header.context, throwErrors: true };
    return reader;
  };
  const tag = readerOf(4096);
  const { binarySize } = FPropertyTag.read(tag);
  // The parser gives no types for what is in a property.
  const { values = [] } = PropertiesList.ParseSingleProperty(readerOf(tag.getBufferPosition() + binarySize)) as any;
  const inOrder = (records: any[] = []) =>
    records.map(({ properties }) => properties).sort((a, b) => (a.MenuPriority?.value ?? 0) - (b.MenuPriority?.value ?? 0));
  return inOrder(values).map(({ CategoryName, IconID, IsUndefined, SubCategoryRecords }) => ({
    name: CategoryName?.value ?? '',
    ...(IconID?.value > 0 && { iconId: IconID.value }),
    // Since save version 53, only the flags have it.
    isUndefined: Boolean(IsUndefined?.value || IsUndefined?.flags & 16),
    subcategories: inOrder(SubCategoryRecords?.values).map(({ SubCategoryName, BlueprintNames }) => ({
      name: SubCategoryName?.value ?? '',
      blueprints: BlueprintNames?.values ?? [],
    })),
  }));
}
