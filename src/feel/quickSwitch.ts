import { swatchPath, SWATCHES } from '../blueprint/swatches';
import { catalog, type PartDef } from '../catalog';
import { materialId, materialOfPart, MATERIALS } from '../editor/materials';
import { className } from '../rules/families';
import type { HandItem, HotbarItem } from './session';
import table from './swapGroups.json';

// The game's quick switch, E. swapGroups.json has the parts by mQuickSwitchGroup, by class name without
// Build_ and _C. It was read from the Desc_* assets of game version 1.2.6. A part that isn't listed has none.

const groupOf = new Map(Object.entries(table).flatMap(([group, names]) => names.map((name) => [name, group] as const)));
const place = ({ typePath }: PartDef) => ({
  material: materialOfPart(typePath) ?? '',
  group: groupOf.get(className(typePath).replace(/^Build_|_C$/g, '')) ?? '',
});

const isPainted = ({ slot }: { slot?: number }) => slot !== undefined;
const ids = (swatches: readonly { id: string }[]) => swatches.map(({ id }) => id);
const DEFAULTS = ['Slot0', 'Slot16', 'Concrete', 'Slot17'].map(swatchPath);
/** The customizer has no swap groups for these, so each part of its menu is one group. */
const swatchGroups: readonly (readonly string[])[] = [
  DEFAULTS,
  ids(SWATCHES.filter((swatch) => isPainted(swatch) && !DEFAULTS.includes(swatch.id))),
  ids(SWATCHES.filter((swatch) => !isPainted(swatch))),
  ...['Foundation', 'Wall', 'Roof'].map((kind) => MATERIALS.filter((name) => name.endsWith(kind)).map(materialId)),
];

export interface QuickWheel {
  /** The first holds what comes before the rest in the build menu. */
  groups: HandItem[][];
  /** The material shown, and the ones that a step back or on would show. Missing when there is no other. */
  material?: string;
  previous?: string;
  next?: string;
}

/** Everything next to `item` in the menu, by swap group, in its own material or another one. */
export function quickWheel(item: HandItem, isAvailable: (typePath: string) => boolean, chosen?: string): QuickWheel {
  if (item.kind === 'swatch') {
    const group = swatchGroups.find((swatches) => swatches.includes(item.id)) ?? [];
    return { groups: group.length > 0 ? [group.map((id) => ({ kind: 'swatch', id }))] : [] };
  }
  const mine = catalog.get(item.typePath);
  if (!mine?.menu) return { groups: [] };
  const { category, subCategory } = mine.menu;
  const beside = catalog
    .all()
    .filter((part) => part.menu!.category === category && part.menu!.subCategory === subCategory)
    .filter((part) => part === mine || isAvailable(part.typePath))
    .sort((a, b) => a.menu!.priority - b.menu!.priority);

  // As in the game, a part without a material has all materials beside it.
  const own = place(mine).material;
  const material = own && (chosen ?? own);
  const groups = new Map<string, HandItem[]>();
  for (const part of beside) {
    const { material: its, group } = place(part);
    if (material && its !== material) continue;
    const entry = part === mine ? item : ({ kind: 'part', typePath: part.typePath } as const);
    groups.set(group, [...(groups.get(group) ?? []), entry]);
  }
  const materials = own ? MATERIALS.filter((name) => beside.some((part) => place(part).material === name)) : [];
  const at = materials.indexOf(material);
  return {
    groups: [...groups.values()],
    ...(material && { material }),
    ...(at >= 0 && materials.length > 1 && {
      previous: materials.at(at - 1)!,
      next: materials[(at + 1) % materials.length]!,
    }),
  };
}

/** What a tap steps through: the swap group that `item` is in. */
export const quickGroup = (item: HandItem, isAvailable: (typePath: string) => boolean): readonly HandItem[] =>
  quickWheel(item, isAvailable).groups.find((group) => group.some((other) => idOf(other) === idOf(item))) ?? [];

export const idOf = (item: HotbarItem): string => (item.kind === 'part' ? item.typePath : item.id);
