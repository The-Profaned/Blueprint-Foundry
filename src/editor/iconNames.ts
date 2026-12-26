import { findIcons, getIcon, type BlueprintIcon } from '../blueprint/icons';

/** Icons to choose from by a name of their own. Some of the game's icons share one. */
const byName = new Map<string, BlueprintIcon>();
for (const icon of findIcons()) {
  const choices = [icon.name, `${icon.name}, ${icon.type}`, `${icon.name}, ${icon.id}`];
  byName.set(choices.find((name) => !byName.has(name))!, icon);
}
const names = new Map([...byName].map(([name, { id }]) => [id, name]));

export const iconNames = (): string[] => [...byName.keys()];

export const iconName = (id: number): string => names.get(id) ?? getIcon(id)?.name ?? `Icon ${id}`;

/** The icon with this name, or the first one that has all its words. */
export const iconNamed = (text: string): BlueprintIcon | undefined =>
  byName.get(text.trim()) ?? (text.trim() ? findIcons(text)[0] : undefined);
