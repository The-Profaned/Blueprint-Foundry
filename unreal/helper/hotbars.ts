import type { SwatchGroup } from '../../src/blueprint/parts';
import { SWATCHES } from '../../src/blueprint/swatches';
import { catalog } from '../../src/catalog';
import { MATERIALS, materialId, materialOf, shortMaterial } from '../../src/editor/materials';
import { FIRST_SWATCHES } from '../../src/editor/paint';
import { newSession, type HotbarItem, type Session } from '../../src/feel';

// The hotbar rows and the swatches for new parts stay between runs. The game keeps them in the save; here
// each has a file of its own.

/** Materials used to have one name for foundations, walls and roofs together. Foundations come first here. */
function currentId(id: string): string {
  const name = materialOf(id);
  if (!name || MATERIALS.includes(name)) return id;
  const short = name === 'Standard' ? 'FICSIT' : name;
  const now = MATERIALS.find((material) => shortMaterial(material).toLowerCase() === short.toLowerCase());
  return now ? materialId(now) : id;
}

function known(value: unknown): HotbarItem | undefined {
  const { kind, typePath, id } = (value ?? {}) as Record<string, unknown>;
  if (kind === 'part' && typeof typePath === 'string' && catalog.get(typePath)) return { kind, typePath };
  if (typeof id !== 'string') return undefined;
  // Its file may only be away for now, so that is no reason to forget it.
  if (kind === 'blueprint') return { kind, id };
  if (kind !== 'swatch') return undefined;
  const now = currentId(id);
  const material = materialOf(now);
  // A material that is gone leaves its slot empty.
  return material === undefined || MATERIALS.includes(material) ? { kind, id: now } : undefined;
}

/** What the first row starts with in a new game (mDefaultRecipeShortcuts of BP_PlayerState). */
const FIRST_ROW: HotbarItem[] = ['PowerPoleMk1', 'PowerLine', 'ConveyorBeltMk1', 'ConveyorPole'].map((name) => (
  { kind: 'part', typePath: `/Game/FactoryGame/Buildable/Factory/${name}/Build_${name}.Build_${name}_C` }));

export function knownHotbars(saved: unknown): Session['hotbars'] {
  return newSession().hotbars.map((row, i) => row.map((_, slot) => (
    Array.isArray(saved) ? known((saved[i] as unknown[] | undefined)?.[slot]) : i === 0 ? FIRST_ROW[slot] : undefined)));
}

/** The swatch that the player chose for new parts, by group. A group without one has the game's own. */
export type NewSwatches = Partial<Record<SwatchGroup, string>>;

export const isSwatchChoice = (group: string, swatch: unknown): boolean => group in FIRST_SWATCHES && SWATCHES.some(({ id }) => id === swatch);

export const knownSwatches = (saved: unknown): NewSwatches =>
  Object.fromEntries(Object.entries(saved ?? {}).filter(([group, swatch]) => isSwatchChoice(group, swatch)));
