import { getParts } from '../blueprint/io';
import type { Sign } from '../blueprint/signs';
import type { Blueprint } from '../blueprint/types';
import { clockOf, setClock } from './clock';
import { optionsOf, setOptions, type PartOptions } from './options';
import { changeRecipe, isMachine, recipeOf } from './recipes';
import type { EditResult } from './result';
import { readSign, setSign } from './signs';
import { setSplitter, splitterOf } from './splitters';

// Copying what a part is set to onto another part.

export interface CopiedSettings {
  /** Only parts of the same kind can take them. */
  kind: string;
  recipe?: string;
  clock?: { percent?: number; sloops?: number };
  sign?: Sign;
  /** What a splitter lets through, by output. */
  outputs?: string[][];
  options?: PartOptions;
}

/** What the part is set to. Undefined for parts whose settings the game doesn't copy either, such as valves and power switches. */
export function copySettings(blueprint: Blueprint, id: string): CopiedSettings | undefined {
  const part = getParts(blueprint).find(({ instanceName }) => instanceName === id);
  if (!part) return undefined;
  // The game goes by class. Lights and light panels take each other's, and those on a lift are the same as on the floor.
  const kind = part.typePath.replace(/^.*\.Build_(\w+?)(Lift)?_C$/, '$1');
  const options = optionsOf(part);
  if (options?.intensity !== undefined) return { kind: 'Light', options };
  if (options?.priorities) return { kind, options };
  // Standby isn't copied along with a machine's recipe and speed.
  if (options && options.isPaused === undefined) return undefined;
  const sign = readSign(part);
  if (sign) return { kind, sign };
  const splitter = splitterOf(part);
  if (splitter) return { kind, outputs: splitter.outputs };
  const { canOverclock = false, canBoost = false, percent, sloops } = clockOf(blueprint, id) ?? {};
  if (!isMachine(part.typePath) && !canOverclock && !canBoost) return undefined;
  return { kind, recipe: recipeOf(part)?.path, clock: { ...(canOverclock && { percent }), ...(canBoost && { sloops }) } };
}

/** Sets parts of the same kind to this. Leaves others alone. */
export function pasteSettings(blueprint: Blueprint, ids: ReadonlySet<string>, copied: CopiedSettings): EditResult {
  const same = new Set([...ids].filter((id) => copySettings(blueprint, id)?.kind === copied.kind));
  const { recipe, clock, sign, outputs, options } = copied;
  const steps: ((now: Blueprint) => EditResult)[] = [
    ...(recipe ? [(now: Blueprint) => changeRecipe(now, same, recipe)] : []),
    ...(clock ? [(now: Blueprint) => setClock(now, same, clock)] : []),
    ...(sign ? [(now: Blueprint) => setSign(now, same, sign)] : []),
    ...(outputs ?? []).map((items, output) => (now: Blueprint) => setSplitter(now, same, output, items)),
    ...(options ? [(now: Blueprint) => setOptions(now, same, options)] : []),
  ];
  return steps.reduce<EditResult>((result, step) => {
    const next = step(result.blueprint);
    return { blueprint: next.blueprint, ids: [...new Set([...result.ids, ...next.ids])], notes: [...result.notes, ...next.notes] };
  }, { blueprint, ids: [], notes: [] });
}
