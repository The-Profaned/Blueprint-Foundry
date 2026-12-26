import type { Blueprint } from './types';

/** A linear color, each channel from 0 to 1. */
export interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * The settings a blueprint's files hold. The game also has a category, a subcategory and a
 * menu position for each blueprint, but it keeps those in the save game, not in these files.
 */
export interface BlueprintSettings {
  /** Also the file name. */
  name: string;
  description: string;
  /** Number in the game's icon library. */
  iconId: number;
  color: Color;
}

export const DEFAULT_ICON_ID = 512;
export const DEFAULT_COLOR: Color = { r: 0, g: 0, b: 0, a: 1 };

export function getSettings({ name, config }: Blueprint): BlueprintSettings {
  return { name, description: config.description, iconId: config.iconID, color: { ...config.color } };
}

/** Changes the given settings and leaves the rest. Check a new name with `nameProblem` first. */
export function withSettings(blueprint: Blueprint, changes: Partial<BlueprintSettings>): Blueprint {
  const { name, description, iconId, color } = { ...getSettings(blueprint), ...changes };
  return {
    ...blueprint,
    name,
    config: { ...blueprint.config, description, iconID: iconId, color: { ...color } },
  };
}

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/** Why Windows couldn't store a blueprint under this name, or undefined if it can. */
export function nameProblem(name: string): string | undefined {
  if (name.trim() === '') return 'Enter a name.';
  const bad = /[<>:"/\\|?*\u0000-\u001f]/.exec(name);
  if (bad) return bad[0] < ' ' ? "A name can't contain line breaks or tabs." : `A name can't contain ${bad[0]}`;
  if (/[. ]$/.test(name)) return "A name can't end with a dot or a space.";
  if (RESERVED.test(name)) return 'Windows reserves that name. Choose another.';
  // Windows allows 255 characters, including the ".sbpcfg" at the end.
  if (name.length > 248) return 'That name is too long.';
  return undefined;
}
