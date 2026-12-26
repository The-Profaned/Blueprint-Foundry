import type { SaveEntity } from '../blueprint/types';
import { catalog } from '../catalog';
import type { PartTemplate } from './operations';
import { closest } from '../rules/geometry';
import { ELEVATOR_FLOOR, ELEVATOR_MAX_HEIGHT, ELEVATOR_STOPS_APART, LADDER_SEGMENT } from '../rules/limits';
import { heightWith } from './elevators';
import { heightsOf, atHeight } from './supports';

// Some parts take two clicks in the game. The first puts them down, and the second sets their height or angle.

export type Setting = {
  /** Looking up and down sets a height, and the wheel an angle. */
  by: 'looking' | 'wheel';
  /** What it can be, in cm or degrees, from low to high. */
  values: readonly number[];
  /** Steps that Ctrl makes finer, in degrees. */
  fine?: number;
  /** What it is until then. */
  start: number;
  /** With Ctrl held, looking up and down tilts what holds the pipe instead. */
  tilts?: boolean;
  /** The wheel turns the upper end. */
  turnsEnd?: boolean;
  save: (template: PartTemplate, value: number) => PartTemplate;
  /** How high the part is, where that isn't the value itself. */
  heightAt?: (value: number) => number;
};

const steps = (from: number, to: number, step: number) => Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);
const nameOf = (typePath: string) => typePath.slice(typePath.lastIndexOf('.') + 1);

/** The game leaves a setting out while it is the part's own `usual` one. */
const saving = (type: 'IntProperty' | 'FloatProperty', name: string, { from = (value: number) => value, usual }: { from?: (value: number) => number; usual?: number } = {}) =>
  (template: PartTemplate, value: number): PartTemplate => {
    const saved = { type, name, propertyTagType: { name: type, children: [] }, value: from(value) };
    const { [name]: _, ...rest } = template.part.properties;
    return { ...template, part: { ...template.part, properties: { ...(value !== usual && { [name]: saved }), ...rest } } as SaveEntity };
  };

/** mMaxSegmentCount in the ladder's own files. */
const LADDER_MOST = 10;
/** The wiki has 30 to 90 degrees for floodlights and 0 to 90 for jump pads, 5 at a time. */
const floodlight = (start: number): Setting =>
  ({ by: 'wheel', values: steps(30, 90, 5), start, save: saving('IntProperty', 'mFixtureAngle', { usual: start }) });

/** Going down, the piece of the first click stays where it is, and the others hang below it. */
const ladderHeight = (value: number): number => (value < 0 ? LADDER_SEGMENT - value : value);
const CLIMBS = steps(LADDER_SEGMENT, LADDER_MOST * LADDER_SEGMENT, LADDER_SEGMENT);

const RISES = steps(ELEVATOR_STOPS_APART, ELEVATOR_MAX_HEIGHT - ELEVATOR_FLOOR, 100);

const SETTINGS: Record<string, Setting> = {
  Build_Ladder_C: {
    by: 'looking',
    // How far its other end is above the foot of its first piece, or below.
    values: [...CLIMBS.slice(0, -1).map((climb) => -climb).reverse(), ...CLIMBS],
    start: LADDER_SEGMENT,
    heightAt: ladderHeight,
    save: saving('IntProperty', 'mNumSegments', { from: (value) => ladderHeight(value) / LADDER_SEGMENT }),
  },
  // How far its second stop is above the first, or below.
  Build_Elevator_C: {
    by: 'looking',
    values: [...RISES.map((rise) => -rise).reverse(), ...RISES],
    start: ELEVATOR_STOPS_APART,
    turnsEnd: true,
    save: saving('FloatProperty', 'mHeight', { from: heightWith }),
  },
  // They start at the mFixtureAngle in their files.
  Build_FloodlightPole_C: floodlight(50),
  Build_FloodlightWall_C: floodlight(30),
  // shortcut: fine steps of 1 degree are a guess, until someone looks in the game. The start is the hologram's own.
  Build_JumpPadAdjustable_C: { by: 'wheel', values: steps(0, 90, 1), fine: 1, start: 45, save: saving('FloatProperty', 'mLaunchAngle') },
};

/** What the second click sets on this part. Undefined for parts that are built in one. */
export function settingOf(typePath: string): Setting | undefined {
  const own = SETTINGS[nameOf(typePath)];
  if (own) return own;
  if (!/_(ConveyorPole|PipelineSupport|PipeHyperSupport|SignPole_\w+)_C$/.test(typePath) || !catalog.get(typePath)) return undefined;
  const values = heightsOf(typePath);
  const tilts = /Support_C$/.test(typePath);
  return { by: 'looking', values, start: values[0]!, tilts, save: (template, value) => atHeight(template, values, values.indexOf(value)) };
}

/** The one nearest to where the player looks, or the lower one halfway. */
export const nearestTo = ({ values }: Setting, wanted: number): number =>
  values.reduce((best, value) => (Math.abs(value - wanted) < Math.abs(best - wanted) ? value : best));

/** A pipe support that holds its pipe at an angle, in degrees. */
export const tilted = saving('FloatProperty', 'mVerticalAngle');

const STEP = 5;
/** The value after so many clicks of the wheel. */
export function turned({ values, fine }: Setting, value: number, clicks: number, isFine = false): number {
  const step = isFine && fine ? fine : STEP;
  const next = isFine ? value + clicks * step : closest(value, STEP) + clicks * step;
  return Math.min(values.at(-1)!, Math.max(values[0]!, next));
}
