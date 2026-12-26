import {
  clockOf, copySettings, isMachine, isPanel, lightsBehind, needsPanel, optionsOf, OUTPUTS, pasteSettings, powerOf, readSign, recipeOf, recipesFor, setClock, setOptions, setSign, setSplitter, splitterOf,
  type ClockState, type CopiedSettings, type EditResult, type PartOptions, type PowerState, type SignChange,
} from '../../src/augment';
import { items, type ItemAmount, type Recipe } from '../../src/catalog';
import { getParts } from '../../src/blueprint/io';
import { layoutsOf, type Sign, type SignLayout } from '../../src/blueprint/signs';
import { elevatorOf, setElevator, SONGS, type ElevatorState, type Floor } from '../../src/editor/elevators';
import { partName } from '../../src/editor/names';
import { switchOf, turnSwitch, type SwitchState } from '../../src/editor/tracks';
import { fuelsOf, type Fuel } from './facts';
import type { Calls, Changed, Host } from './host';
import { readingsOf, type Readings } from './readings';
import recipeGroups from './recipeGroups.json';

// The settings of single parts, which the game opens with E. The recipe itself is set by the `recipe` call in design.ts.

export interface Flow {
  item: string;
  name: string;
  /** For each cycle. Cubic metres for a liquid or gas. */
  amount: number;
  /** At the machine's clock speed, and with its Somersloops. */
  perMinute: number;
}

export interface MachineRecipe {
  path: string;
  name: string;
  /** Where the game lists it, such as "Standard Parts". */
  group: string;
  /** For one cycle, at the machine's clock speed. */
  seconds: number;
  ingredients: Flow[];
  products: Flow[];
}

export type MachineRequest =
  /** What one part is set to, and what it could be set to. */
  | { do: 'machine'; id: string }
  /** Clock speed in percent. The power shards it needs come along. */
  | { do: 'clock'; ids: string[]; percent?: number; sloops?: number }
  | ({ do: 'sign'; ids: string[] } & SignChange)
  /** Remembers what this part is set to, for `paste`. There is one memory for each kind of part, as in the game. */
  | { do: 'copy'; id: string }
  | { do: 'paste'; ids: string[] }
  | { do: 'splitter'; ids: string[]; output: number; items: string[] }
  /** The music of an elevator, and the name, icon and color of one of its floors. A floor without a name gets that of its height. */
  | { do: 'elevator'; id: string; song?: number; floor?: Partial<Floor> & Pick<Floor, 'id'> }
  | ({ do: 'options'; ids: string[] } & PartOptions)
  /** Sets a railway switch to its next track, as E on its control does in the game. */
  | { do: 'turnSwitch'; id: string };

export interface Machine {
  id: string;
  type: string;
  name: string;
  /** Class path, or null when none is set. */
  recipe: string | null;
  /** Empty for parts that don't make things from recipes, such as generators. */
  recipes: MachineRecipe[];
  /** What a generator burns, at its clock speed. Empty for other parts. */
  fuels: Fuel[];
  /** Null for parts without a clock speed. */
  clock: ClockState | null;
  /** In MW, at the machine's clock speed. */
  power: PowerState;
  /** Null for other parts. */
  sign: (Sign & { layouts: SignLayout[] }) | null;
  /** What a smart or programmable splitter lets through, from left to right. Null for other parts. */
  splitter: { outputs: { output: number; side: string; items: string[] }[]; isProgrammable: boolean } | null;
  /** For an elevator and its stops: the floors from bottom to top, and the music. Null for other parts. */
  elevator: (ElevatorState & { songs: { id: number; name: string }[] }) | null;
  /** What a priority merger, valve, power switch, station, light, light panel, door, portal or machine is set to. A panel also has how many lights it sets. Null for other parts, and for lights that only a panel sets. */
  options: (PartOptions & { lights?: number }) | null;
  /** For a switch control: which of its tracks trains take, from left to right and from 0, and how many there are. Null for other parts. */
  railSwitch: SwitchState | null;
  /** Numbers that the game shows about it, such as what a buffer holds. Null for other parts. */
  readings: Readings | null;
  /** Whether its settings can be copied, and whether those of another of its kind were. */
  canCopy: boolean;
  canPaste: boolean;
}

export type MachineReply = ({ is: 'machine' } & Machine) | { is: 'copied'; message: string };

const nameOf = new Map(items.map(({ path, name }) => [path, name]));
/** In the game's order. */
const placeOf = new Map(recipeGroups.flatMap(({ name, recipes }) => recipes.map((path) => [path, name] as const)).map(([path, group], at) => [path, { group, at }]));
const orderOf = ({ path }: { path: string }) => placeOf.get(path)?.at ?? placeOf.size;

function ratesOf(recipe: Recipe, clock: ClockState | undefined): MachineRecipe {
  const seconds = recipe.duration / ((clock?.percent ?? 100) / 100);
  // A full set of Somersloops doubles what comes out, not what goes in.
  const boost = clock?.maxSloops ? 1 + clock.sloops / clock.maxSloops : 1;
  const flows = (amounts: ItemAmount[], times: number): Flow[] =>
    amounts.map(({ itemPath, amount }) => ({
      item: itemPath,
      name: nameOf.get(itemPath) ?? itemPath,
      amount: amount * times,
      perMinute: (amount * times * 60) / seconds,
    }));
  return {
    path: recipe.path, name: recipe.name, group: placeOf.get(recipe.path)?.group ?? 'Other', seconds,
    ingredients: flows(recipe.ingredients, 1), products: flows(recipe.products, boost),
  };
}

export function machines(host: Host): Calls<MachineReply | Changed> {
  const copied = new Map<string, CopiedSettings>();
  const nameAt = (id: string) => {
    const part = getParts(host.blueprint).find(({ instanceName }) => instanceName === id);
    if (!part) throw new Error('That part is gone.');
    return partName(part.typePath);
  };
  return {
    machine: ({ id }: { id: string }) => {
      const part = getParts(host.blueprint).find(({ instanceName }) => instanceName === id);
      // The player can still be looking at a part of the blueprint that was open before.
      if (!part) return { is: 'machine', id, type: '', name: '', recipe: null, recipes: [], fuels: [], clock: null, power: {}, sign: null, splitter: null, options: null, elevator: null, railSwitch: null, readings: null, canCopy: false, canPaste: false };
      const { typePath } = part;
      const clock = clockOf(host.blueprint, id);
      const recipes = isMachine(typePath) ? recipesFor(typePath) : [];
      const sign = readSign(part);
      const splitter = splitterOf(part);
      const elevator = elevatorOf(host.blueprint, id);
      const kind = copySettings(host.blueprint, id)?.kind;
      return {
        is: 'machine', id, type: typePath, name: partName(typePath),
        recipe: recipeOf(part)?.path ?? null,
        recipes: recipes.map((recipe) => ratesOf(recipe, clock)).sort((a, b) => orderOf(a) - orderOf(b)),
        fuels: fuelsOf(typePath, clock?.percent),
        clock: clock ?? null,
        power: powerOf(host.blueprint, id),
        sign: sign ? { ...sign, layouts: layoutsOf(typePath)! } : null,
        splitter: splitter ? { ...splitter, outputs: OUTPUTS.map(({ output, side }) => ({ output, side, items: splitter.outputs[output]! })) } : null,
        elevator: elevator ? { ...elevator, songs: SONGS.map(([id, name]) => ({ id, name })) } : null,
        options: needsPanel(part) ? null : optionsOf(part) ? { ...optionsOf(part), ...(isPanel(part) && { lights: lightsBehind(host.blueprint, id).length }) } : null,
        railSwitch: switchOf(host.blueprint, id) ?? null,
        readings: readingsOf(host.blueprint, part) ?? null,
        canCopy: kind !== undefined, canPaste: kind !== undefined && copied.has(kind),
      };
    },
    clock: ({ ids, percent, sloops }: Extract<MachineRequest, { do: 'clock' }>) => {
      const change = { ...(percent !== undefined && { percent }), ...(sloops !== undefined && { sloops }) };
      const { blueprint, ids: changed, notes } = setClock(host.blueprint, new Set(ids), change);
      const count = `${changed.length} machine${changed.length === 1 ? '' : 's'}`;
      return host.commit(blueprint, { from: ids, selected: ids, notes, done: changed.length ? `Changed ${count}.` : '' });
    },
    copy: ({ id }: { id: string }) => {
      const settings = copySettings(host.blueprint, id);
      if (!settings) throw new Error('This part has no settings to copy.');
      copied.set(settings.kind, settings);
      return { is: 'copied', message: `Copied the settings of ${nameAt(id)}.` };
    },
    paste: ({ ids }: { ids: string[] }) => {
      const each = ids.map((id) => ({ id, settings: copied.get(copySettings(host.blueprint, id)?.kind ?? '') })).filter(({ settings }) => settings);
      if (!each.length) throw new Error(`Nothing was copied for ${nameAt(ids[0]!)} yet.`);
      const { blueprint, notes } = each.reduce<EditResult>((result, { id, settings }) => {
        const next = pasteSettings(result.blueprint, new Set([id]), settings!);
        return { ...next, notes: [...result.notes, ...next.notes] };
      }, { blueprint: host.blueprint, ids: [], notes: [] });
      return host.commit(blueprint, { from: ids, notes, message: `Pasted the settings to ${nameAt(ids[0]!)}.` });
    },
    splitter: ({ ids, output, items }: Extract<MachineRequest, { do: 'splitter' }>) => {
      const { blueprint, ids: changed } = setSplitter(host.blueprint, new Set(ids), output, items);
      return host.commit(blueprint, { from: ids, selected: ids, done: changed.length ? `Changed ${changed.length} splitter${changed.length === 1 ? '' : 's'}.` : '' });
    },
    elevator: ({ id, do: _, ...change }: Extract<MachineRequest, { do: 'elevator' }>) => {
      const blueprint = setElevator(host.blueprint, id, change);
      return host.commit(blueprint, { from: [id], selected: [id], done: blueprint === host.blueprint ? '' : 'Changed the elevator.' });
    },
    options: ({ ids, do: _, ...change }: Extract<MachineRequest, { do: 'options' }>) => {
      const { blueprint, ids: changed } = setOptions(host.blueprint, new Set(ids), change);
      return host.commit(blueprint, { from: ids, selected: ids, done: changed.length ? `Changed ${changed.length} part${changed.length === 1 ? '' : 's'}.` : '' });
    },
    turnSwitch: ({ id }: Extract<MachineRequest, { do: 'turnSwitch' }>) => {
      const blueprint = turnSwitch(host.blueprint, id);
      return host.commit(blueprint, { from: [id], done: blueprint === host.blueprint ? '' : 'Turned the switch.' });
    },
    sign: ({ ids, do: _, ...change }: Extract<MachineRequest, { do: 'sign' }>) => {
      const { blueprint, ids: changed } = setSign(host.blueprint, new Set(ids), change);
      return host.commit(blueprint, { from: ids, selected: ids, done: changed.length ? `Changed ${changed.length} sign${changed.length === 1 ? '' : 's'}.` : '' });
    },
  };
}
