import type { Vec3 } from '../blueprint/types';
import { rotate, yawQuat } from '../rules/geometry';
import type { Action } from './controls';
import { lastMode, modeGroup } from './line';
import { idOf, quickGroup } from './quickSwitch';

/** What the build gun takes in hand. */
export type HandItem = { kind: 'part'; typePath: string } | { kind: 'swatch'; id: string };
/** What a hotbar slot holds. A saved blueprint, by its file, is taken in hand by whoever places those. */
export type HotbarItem = HandItem | { kind: 'blueprint'; id: string };

export type Mode =
  | { kind: 'look' }
  /** The menu keeps the filter for the customizer. */
  | { kind: 'menu'; tab: 'build' | 'customize'; onlyType?: string }
  | {
      kind: 'build';
      typePath: string;
      /** Turns of the wheel. The part's rotation step decides the angle. */
      turns: number;
      buildMode: number;
      /** Set while the hologram is locked in place: how far it was nudged, in cm. */
      lock?: Vec3;
    }
  /** `sweep` is what held Ctrl does to the parts that the pointer comes across. */
  /** In the mode for whole blueprints, `marked` and `onlyType` are about those and not about parts: see `Aim`. */
  | { kind: 'dismantle'; marked: ReadonlySet<string>; onlyType?: string; sweep?: 'mark' | 'unmark'; whole?: true }
  | { kind: 'customize'; swatch: string; onlyType?: string };

export interface Session {
  mode: Mode;
  hotbars: readonly (readonly (HotbarItem | undefined)[])[];
  hotbar: number;
  /** The build mode last used for each `modeGroup` of parts. */
  buildModes: Readonly<Record<string, number>>;
  /** Dismantling was last used on whole blueprints, and starts that way again. */
  whole?: boolean;
}

/** What the pointer is on when an action arrives. */
export interface Aim {
  /** While whole blueprints are dismantled, the placed one that the part belongs to, with its name as the type. */
  part?: { id: string; typePath: string };
  /** The menu entry under the pointer, for saving to the hotbar instead of what is in hand. */
  menuItem?: HotbarItem;
  /** The way the camera faces, as a yaw in degrees. Nudges follow it. */
  heading?: number;
  /** The yaw of the hologram that is locked. */
  facing?: number;
  buildModes?: number;
  /** Whether a part can be put in hand. Quick switching passes over the others. */
  isAvailable?: (typePath: string) => boolean;
}

/** What the editor has to do to the blueprint. The ids to dismantle are those of `Aim`. */
export type Effect =
  | { type: 'place' }
  | { type: 'dismantle'; ids: string[] }
  | { type: 'paint'; id: string; swatch: string };

export interface Step {
  session: Session;
  effect?: Effect;
}

export const HOTBARS = 10;
export const SLOTS = 10;
export const MAX_MARKED = 50;
/** The build modes of dismantling, in the order of R: single parts, or blueprints that were placed. */
export const DISMANTLE_MODES = ['Default', 'Blueprint'] as const;

export const newSession = (): Session => ({
  mode: { kind: 'look' },
  hotbars: Array.from({ length: HOTBARS }, () => Array<HotbarItem | undefined>(SLOTS).fill(undefined)),
  hotbar: 0,
  buildModes: {},
});

const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };

/** What the customizer keeps to. The name of a blueprint means nothing there. */
const filterOf = (mode: Mode) => ('onlyType' in mode && mode.onlyType && !('whole' in mode) ? { onlyType: mode.onlyType } : {});

const hold = ({ buildModes, mode }: Session, item: HandItem): Mode =>
  item.kind === 'part'
    ? { kind: 'build', typePath: item.typePath, turns: 0, buildMode: lastMode(buildModes, item.typePath) }
    : { kind: 'customize', swatch: item.id, ...filterOf(mode) };

/** Takes an entry chosen in the menu. */
export const choose = (session: Session, item: HandItem): Session => ({ ...session, mode: hold(session, item) });

/** Turns a nudge relative to the camera into one along the nearest side of the part (GetNudgeSpaceTransform). */
function alongAxes(right: number, forward: number, up: number, heading: number, facing: number): Vec3 {
  // Only how far the part is from square matters, and leaving out the quarters keeps whole numbers whole.
  const askew = facing - Math.round(facing / 90) * 90;
  const quarter = ((Math.round((heading - askew) / 90) % 4) + 4) % 4;
  const [cos, sin] = ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[quarter]!;
  // At heading 0 the camera faces +X, with +Y on its right.
  const by = { x: forward * cos - right * sin, y: forward * sin + right * cos, z: up };
  return Math.abs(askew) < 0.01 ? by : rotate(yawQuat(askew), by);
}

/** What is in hand. */
export function current(mode: Mode): HandItem | undefined {
  if (mode.kind === 'build') return { kind: 'part', typePath: mode.typePath };
  if (mode.kind === 'customize') return { kind: 'swatch', id: mode.swatch };
  return undefined;
}

/** Whether the filter lets this part be dismantled or painted. */
export const isAllowed = (mode: { onlyType?: string }, part: { typePath: string }) =>
  !mode.onlyType || mode.onlyType === part.typePath;

/**
 * While Ctrl is held, every part that the pointer comes across is marked for dismantling. Pressed on a marked
 * part, it takes marks away instead. Gives the same mode back when nothing changes.
 */
export function sweepOver(mode: Extract<Mode, { kind: 'dismantle' }>, isHeld: boolean, part?: Aim['part']): typeof mode {
  const { sweep: before, ...still } = mode;
  if (!isHeld) return before ? still : mode;
  const sweep = before ?? (part && mode.marked.has(part.id) ? 'unmark' : 'mark');
  const marked = new Set(mode.marked);
  if (part && sweep === 'unmark') marked.delete(part.id);
  else if (part && marked.size < MAX_MARKED && isAllowed(mode, part)) marked.add(part.id);
  return sweep === before && marked.size === mode.marked.size ? mode : { ...mode, sweep, marked };
}

/** Sweeping with Ctrl, which takes its marks back when Ctrl was only held for something else, such as undo. */
export class Sweep {
  /** The blueprint when Ctrl went down, and what was marked then, until that was put back. */
  private before: { blueprint: unknown; marked?: ReadonlySet<string> | undefined } | undefined;

  over(mode: Extract<Mode, { kind: 'dismantle' }>, isHeld: boolean, blueprint: unknown, part?: Aim['part']): typeof mode {
    if (!isHeld) this.before = undefined;
    else this.before ??= { blueprint, marked: mode.marked };
    if (!this.before || this.before.blueprint === blueprint) return sweepOver(mode, isHeld, part);
    const { marked = mode.marked } = this.before;
    this.before.marked = undefined;
    return marked === mode.marked ? mode : { ...mode, marked };
  }
}

export function act(session: Session, action: Action, aim: Aim = {}): Step {
  const { mode } = session;
  const to = (next: Mode): Step => ({ session: { ...session, mode: next } });
  const same: Step = { session };

  switch (action.type) {
    case 'openMenu':
      return mode.kind === 'menu' && mode.tab === action.tab
        ? to({ kind: 'look' })
        : to({ kind: 'menu', tab: action.tab, ...filterOf(mode) });

    case 'dismantle':
      return to(mode.kind === 'dismantle' ? { kind: 'look' } : { kind: 'dismantle', marked: new Set(), ...(session.whole && { whole: true }) });

    case 'cancel':
      if (mode.kind === 'build') return to({ kind: 'menu', tab: 'build' });
      if (mode.kind === 'customize') return to({ kind: 'menu', tab: 'customize', ...filterOf(mode) });
      return to({ kind: 'look' });

    case 'primary':
      if (mode.kind === 'build') {
        const { lock: _, ...unlocked } = mode;
        return { ...to(unlocked), effect: { type: 'place' } };
      }
      if (mode.kind === 'customize' && aim.part && isAllowed(mode, aim.part))
        return { session, effect: { type: 'paint', id: aim.part.id, swatch: mode.swatch } };
      if (mode.kind === 'dismantle') {
        const ids = mode.marked.size > 0 ? [...mode.marked] : aim.part && isAllowed(mode, aim.part) ? [aim.part.id] : [];
        if (ids.length === 0) return same;
        return { ...to({ ...mode, marked: new Set() }), effect: { type: 'dismantle', ids } };
      }
      return same;

    case 'sample':
      return aim.part && mode.kind !== 'menu' ? to(hold(session, { kind: 'part', typePath: aim.part.typePath })) : same;

    case 'rotate':
      return mode.kind === 'build' ? to({ ...mode, turns: mode.turns + action.steps }) : same;

    case 'nextBuildMode': {
      const count = Math.max(1, aim.buildModes ?? 1);
      if (mode.kind === 'dismantle' && count > 1) {
        const whole = !mode.whole;
        return { session: { ...session, whole, mode: { kind: 'dismantle', marked: new Set(), ...(whole && { whole }) } } };
      }
      if (mode.kind !== 'build') return same;
      const buildMode = (mode.buildMode + (action.steps ?? 1) + count) % count;
      const buildModes = { ...session.buildModes, [modeGroup(mode.typePath)]: buildMode };
      return { session: { ...session, buildModes, mode: { ...mode, buildMode } } };
    }

    case 'quickSwitch': {
      const item = current(mode);
      if (!item) return same;
      const group = quickGroup(item, aim.isAvailable ?? (() => true));
      const at = group.findIndex((other) => idOf(other) === idOf(item));
      const next = group[(at + (action.steps ?? 1) + group.length) % group.length];
      return next && group.length > 1 ? to(hold(session, next)) : same;
    }

    case 'toggleLock': {
      if (mode.kind !== 'build') return same;
      const { lock, ...unlocked } = mode;
      return to(lock ? unlocked : { ...mode, lock: ORIGIN });
    }

    case 'nudge': {
      if (mode.kind !== 'build' || !mode.lock) return same;
      const from = mode.lock;
      const by = alongAxes(action.right, action.forward, action.up, aim.heading ?? 0, aim.facing ?? 0);
      return to({ ...mode, lock: { x: from.x + by.x, y: from.y + by.y, z: from.z + by.z } });
    }

    case 'toggleFilter': {
      if (mode.kind !== 'dismantle' && mode.kind !== 'customize') return same;
      const { onlyType, ...unfiltered } = mode;
      if (onlyType) return to(unfiltered);
      return aim.part ? to({ ...mode, onlyType: aim.part.typePath }) : same;
    }

    case 'hotbarUse': {
      const item = session.hotbars[session.hotbar]?.[action.slot];
      return item && item.kind !== 'blueprint' ? to(hold(session, item)) : same;
    }

    case 'hotbarAssign': {
      const item = aim.menuItem ?? current(mode);
      if (!item) return same;
      // A row holds each part or swatch once, so it moves out of the slot it had.
      const hotbars = session.hotbars.map((bar, i) =>
        i === session.hotbar
          ? bar.map((old, slot) => (slot === action.slot ? item : old && idOf(old) === idOf(item) ? undefined : old))
          : bar,
      );
      return { session: { ...session, hotbars } };
    }

    case 'hotbarCycle':
      return { session: { ...session, hotbar: (session.hotbar + action.steps + HOTBARS) % HOTBARS } };
  }
}
