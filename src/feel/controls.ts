/** What a key or button asks for. The keys are the game's defaults on keyboard and mouse. */
export type Action =
  | { type: 'openMenu'; tab: 'build' | 'customize' }
  | { type: 'dismantle' }
  | { type: 'cancel' }
  | { type: 'primary' }
  | { type: 'sample' }
  | { type: 'rotate'; steps: number }
  | { type: 'nextBuildMode'; steps?: 1 | -1 }
  | { type: 'quickSwitch'; steps?: 1 | -1 }
  | { type: 'toggleLock' }
  | { type: 'nudge'; right: number; forward: number; up: number }
  | { type: 'toggleFilter' }
  | { type: 'hotbarUse'; slot: number }
  | { type: 'hotbarAssign'; slot: number }
  | { type: 'hotbarCycle'; steps: 1 | -1 };

export interface KeyPress {
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
}

/** Distances in cm. */
export const NUDGE = 100;
export const FINE_NUDGE = 50;

const NUDGES: Record<string, [right: number, forward: number, up: number]> = {
  ArrowUp: [0, 1, 0],
  ArrowDown: [0, -1, 0],
  ArrowRight: [1, 0, 0],
  ArrowLeft: [-1, 0, 0],
  PageUp: [0, 0, 1],
  PageDown: [0, 0, -1],
};

export function keyAction({ code, ctrlKey, altKey }: KeyPress): Action | undefined {
  const nudge = NUDGES[code];
  if (nudge) {
    const step = ctrlKey ? FINE_NUDGE : NUDGE;
    const [right, forward, up] = nudge;
    return { type: 'nudge', right: right * step, forward: forward * step, up: up * step };
  }
  const digit = /^Digit(\d)$/.exec(code)?.[1];
  if (digit !== undefined) {
    // The row reads 1 to 9, then 0.
    const slot = (Number(digit) + 9) % 10;
    return { type: altKey ? 'hotbarAssign' : 'hotbarUse', slot };
  }
  switch (code) {
    case 'KeyQ':
      return { type: 'openMenu', tab: 'build' };
    case 'KeyX':
      return { type: 'openMenu', tab: 'customize' };
    case 'KeyF':
      return { type: 'dismantle' };
    case 'KeyE':
      return { type: 'quickSwitch' };
    case 'KeyR':
      return { type: 'nextBuildMode' };
    case 'KeyH':
      return { type: 'toggleLock' };
    case 'KeyG':
      return { type: 'toggleFilter' };
    case 'Escape':
      return { type: 'cancel' };
    default:
      return undefined;
  }
}

export function buttonAction(button: number): Action | undefined {
  return ([{ type: 'primary' }, { type: 'sample' }, { type: 'cancel' }] as const)[button];
}

export function wheelAction(deltaY: number, altKey: boolean): Action | undefined {
  if (deltaY === 0) return undefined;
  // Scrolling up turns the part to the right.
  const steps = deltaY < 0 ? 1 : -1;
  return altKey ? { type: 'hotbarCycle', steps } : { type: 'rotate', steps };
}
