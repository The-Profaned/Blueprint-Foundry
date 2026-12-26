import data from './icons.json';

export type IconType = 'Building' | 'Part' | 'Equipment' | 'Monochrome' | 'Material' | 'Custom' | 'MapStamp';

/** An icon from the game's library. Blueprints store only its ID. */
export interface BlueprintIcon {
  id: number;
  name: string;
  type: IconType;
  /** The game's own path to the picture. */
  texture: string;
  /** The game's picker leaves it out, though a blueprint can still have it. */
  hidden: boolean;
}

/** Every icon by ID. tools/icons.py writes the list. */
const icons = new Map(
  (data as unknown as [number, string, IconType, string, 1?][]).map(([id, name, type, texture, hidden]) => [
    id,
    { id, name, type, texture, hidden: hidden === 1 } satisfies BlueprintIcon,
  ]),
);

export const getIcon = (id: number): BlueprintIcon | undefined => icons.get(id);

/** Icons to choose from whose name has all the words of `search`, in the game's order. */
export function findIcons(search = '', type?: IconType): BlueprintIcon[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return [...icons.values()].filter(
    (icon) =>
      !icon.hidden && (!type || icon.type === type) && words.every((word) => icon.name.toLowerCase().includes(word)),
  );
}
