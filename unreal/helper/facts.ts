import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findGame } from '../../desktop/game';
import { catalog, items, type PartDef } from '../../src/catalog';
import data from '../../src/catalog/data/facts.json';
import { familyOf, isBeam, isBelt, isFoundation, isHypertube, isLift, isPipe, isTrack } from '../../src/rules/families';
import { limits, orientedBox } from '../../src/rules/geometry';
import { BEAM_MAX_LENGTH, BELT_MAX_LENGTH, HYPERTUBE_MAX_LENGTH, LIFT_MAX_HEIGHT, PIPE_MAX_LENGTH, RAIL_MAX_LENGTH } from '../../src/rules/limits';

// What the build menu says about a part. The numbers are the catalog's. The words about it are the game's own,
// so they are read from the person's own copy and never kept here.

/** One line in the menu, such as "Speed" and "60 a minute". */
export interface Fact {
  name: string;
  value: string;
}

/** What a generator burns, at its clock speed. Fluids are in cubic metres. */
export interface Fuel {
  item: string;
  name: string;
  perMinute: number;
  /** Cubic metres of water a minute that it needs besides. */
  water?: number;
  /** What is left of the fuel. */
  waste?: { item: string; name: string; perMinute: number };
}

interface Numbers {
  slots?: number;
  capacity?: number;
  headLift?: number;
  mostHeadLift?: number;
  stores?: number;
  charge?: number;
  makes?: number;
  boost?: number;
  fuels?: { item: string; perMinute: number; water?: number; waste?: { item: string; perMinute: number } }[];
}

const numbers = data as Record<string, Numbers>;
export const factsAbout = (typePath: string): Numbers => numbers[typePath] ?? {};
const nameOf = new Map(items.map(({ path, name }) => [path, name]));

export const fuelsOf = (typePath: string, percent = 100): Fuel[] =>
  (numbers[typePath]?.fuels ?? []).map(({ item, perMinute, water, waste }) => {
    const speed = percent / 100;
    return {
      item, name: nameOf.get(item) ?? item, perMinute: perMinute * speed,
      ...(water && { water: water * speed }),
      ...(waste && { waste: { item: waste.item, name: nameOf.get(waste.item) ?? waste.item, perMinute: waste.perMinute * speed } }),
    };
  });

export const write = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
const metres = (cm: number) => write(Math.round(cm / 10) / 10);

/** How long it can be drawn, in cm. */
function longest({ typePath, maxLength }: PartDef): number | undefined {
  if (isBelt(typePath)) return BELT_MAX_LENGTH;
  if (isLift(typePath)) return LIFT_MAX_HEIGHT;
  if (isPipe(typePath)) return PIPE_MAX_LENGTH;
  if (isHypertube(typePath)) return HYPERTUBE_MAX_LENGTH;
  if (isTrack(typePath)) return RAIL_MAX_LENGTH;
  return isBeam(typePath) ? BEAM_MAX_LENGTH : maxLength;
}

/** How much room it takes, as wide, deep and high. Parts that are drawn or come in several heights have none. */
function sizeOf({ typePath, shape, size, variations, clearance = [], simple }: PartDef): string | undefined {
  if (!('bounds' in shape) || variations?.length || isLift(typePath) || ['ladder', 'elevator'].includes(familyOf(typePath) ?? '')) return undefined;
  // What it keeps free of other parts matters more than how far its model reaches.
  const boxes = clearance
    .filter(({ type }) => type !== 'soft')
    .map(({ min, max, translation, rotation, scale }) => limits(orientedBox(min, max, { translation, rotation, scale3d: scale })));
  const { min, max } = simple || !boxes.length ? shape.bounds : boxes.reduce((all, box) => ({
    min: { x: Math.min(all.min.x, box.min.x), y: Math.min(all.min.y, box.min.y), z: Math.min(all.min.z, box.min.z) },
    max: { x: Math.max(all.max.x, box.max.x), y: Math.max(all.max.y, box.max.y), z: Math.max(all.max.z, box.max.z) },
  }));
  const [x, y] = [max.x - min.x, max.y - min.y];
  // Machines have their front along Y. Walls, signs and the like are named by their long side.
  const sides = [...(simple || !boxes.length ? [Math.max(x, y), Math.min(x, y)] : [x, y]), max.z - min.z];
  if (size?.height && isFoundation(typePath)) sides[2] = size.height;
  return sides.every((side) => side >= 1) ? `${sides.map(metres).join(' × ')} m` : undefined;
}

export function factsOf(typePath: string): Fact[] {
  const def = catalog.get(typePath);
  if (!def) return [];
  const { power, speed, flowLimit, connections = [] } = def;
  const own = numbers[typePath] ?? {};
  const range = power?.variable;
  const wires = def.nativeClass === 'FGBuildablePowerPole'
    ? connections.reduce((sum, { kind, hidden, maxWires = 0 }) => sum + (kind === 'power' && !hidden ? maxWires : 0), 0) : 0;
  const length = longest(def);
  const list: [string, string | false | undefined | 0][] = [
    ['Power use', power?.use ? `${write(power.use)} MW` : range && `${write(range.min)} to ${write(range.max)} MW`],
    ['Power made', (power?.production ?? own.makes) !== undefined && `${write((power?.production ?? own.makes)!)} MW`],
    ['Adds to the grid', own.boost && `${write(own.boost * 100)}%`],
    // The game counts half items.
    ['Speed', (isBelt(typePath) || isLift(typePath)) && speed && `${write(speed / 2)} items a minute`],
    ['Flow', flowLimit && `${write(flowLimit * 60)} m³ a minute`],
    ['Head lift', own.headLift && `${write(own.headLift)} m`],
    ['Slots', own.slots && write(own.slots)],
    ['Holds', own.capacity && `${write(own.capacity)} m³`],
    ['Stores', own.stores && `${write(own.stores)} MWh`],
    ['Charges with', own.charge && `${write(own.charge)} MW`],
    ['Power lines', wires && write(wires)],
    [isLift(typePath) ? 'Highest' : 'Longest', length && `${metres(length)} m`],
    ['Size', sizeOf(def)],
  ];
  return list.flatMap(([name, value]) => (value ? [{ name, value }] : []));
}

let described: Promise<Map<string, string>> | undefined;

/** The game's own words for each class name, in lower case. Empty when the game isn't there. */
export function descriptions(game: () => Promise<string | undefined> = findGame): Promise<Map<string, string>> {
  return (described ??= readDescriptions(game));
}

export async function readDescriptions(game: () => Promise<string | undefined>): Promise<Map<string, string>> {
  try {
    const folder = await game();
    if (!folder) return new Map();
    const raw = await readFile(join(folder, 'CommunityResources', 'Docs', 'en-US.json'));
    const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le', 2) : raw.toString('utf8');
    const groups = JSON.parse(text) as { Classes: { ClassName: string; mDescription?: string }[] }[];
    // Its texts have spaces that don't break, and line ends of Windows.
    const clean = (words: string) => words.replace(/\r\n?/g, '\n').replace(/[^\S\n]/g, ' ').trim();
    return new Map(groups.flatMap(({ Classes }) => Classes)
      .flatMap(({ ClassName, mDescription }) => (/^Build_/i.test(ClassName) && mDescription ? [[ClassName.toLowerCase(), clean(mDescription)]] : [])));
  } catch (error) {
    // The menu is still useful without them.
    console.error(error);
    return new Map();
  }
}

export const classOf = (typePath: string): string => typePath.slice(typePath.lastIndexOf('.') + 1).toLowerCase();
