import { DEFAULT_COLOR, DEFAULT_ICON_ID, getSettings, type BlueprintSettings, type Color } from '../blueprint/settings';
import type { Blueprint } from '../blueprint/types';
import type { Piece } from './kit';

// How the pieces of a kit look in the game's build menu, so that each kind is easy to find there. The icon says what a piece does, and
// the color which kind it is. The game keeps the categories of blueprints in the world, so the files can't have one.

const ICONS = {
  train: 356, up: 334, down: 329, left: 344, right: 345, 'up left': 333, 'up right': 335, 'down left': 330, 'down right': 331,
  splitter: 45, merger: 46, tee: 401, cross: 341,
} as const;
type Icon = keyof typeof ICONS;
const JUNCTIONS: Record<string, Icon> = { 't-junction': 'tee', crossing: 'cross' };

const color = (r: number, g: number, b: number): Color => ({ r, g, b, a: 1 });
const COLORS: Record<Piece['group'], Color> = {
  Straights: color(0.12, 0.14, 0.18),
  Turns: color(0.01, 0.12, 0.6),
  Hills: color(0.01, 0.25, 0.04),
  'Sloped turns': color(0, 0.25, 0.3),
  'Turning hill starts and ends': color(0.25, 0.4, 0),
  Splits: color(0.22, 0.02, 0.5),
  Mergers: color(0.45, 0.02, 0.25),
  Junctions: color(0.5, 0.01, 0.01),
};
/** The T junction has one of its own, beside the crossing. */
const T_JUNCTION = color(0.5, 0.3, 0);

export function lookOf({ id, group }: Pick<Piece, 'id' | 'group'>, road = false): Pick<BlueprintSettings, 'iconId' | 'color'> {
  const [rise] = /(?<=-)(up|down)\b/.exec(id) ?? [];
  const [side] = /(?<=-)(left|right)\b/.exec(id) ?? [];
  const arrow = ([rise, side].filter(Boolean).join(' ') || (road ? 'up' : 'train')) as Icon;
  const icon = JUNCTIONS[id] ?? (group === 'Splits' ? 'splitter' : group === 'Mergers' ? 'merger' : arrow);
  return { iconId: ICONS[icon], color: { ...(id.startsWith('t-') ? T_JUNCTION : COLORS[group]) } };
}

/** Whether nobody chose an icon or a color for a blueprint yet. */
export function isPlainLook(blueprint: Blueprint): boolean {
  const { iconId, color: own } = getSettings(blueprint);
  return iconId === DEFAULT_ICON_ID && (['r', 'g', 'b', 'a'] as const).every((channel) => own[channel] === DEFAULT_COLOR[channel]);
}
