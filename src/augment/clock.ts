import buildables from '../blueprint/buildables.json';
import type { Blueprint, SaveComponent, SaveEntity } from '../blueprint/types';
import { catalog } from '../catalog';
import { isPart } from '../editor/operations';
import { recipeOf } from './recipes';
import { Notes, type EditResult } from './result';

export interface ClockState {
  percent: number;
  /** Power shards and Somersloops in the machine. The player needs them to build the blueprint. */
  shards: number;
  sloops: number;
  maxSloops: number;
  /** False if the file has no place to put shards for this machine. */
  canOverclock: boolean;
  canBoost: boolean;
  maxPercent: number;
}

/** Power in MW at the current clock speed. */
export interface PowerState {
  use?: number;
  production?: number;
  /** The range, for machines whose use changes during a cycle. */
  min?: number;
  max?: number;
}

/** The parser's property types are a wide union, so the values built here are untyped. */
type Properties = Record<string, any>;

const known = buildables as unknown as Record<
  string,
  { native: string; boostSlotSize?: number; noBoost?: boolean } | undefined
>;

const SHARD = '/Game/FactoryGame/Resource/Environment/Crystal/Desc_CrystalShard.Desc_CrystalShard_C';
const SLOOP = '/Game/FactoryGame/Prototype/WAT/Desc_WAT1.Desc_WAT1_C';

// From the game's class data: mMinPotential, and the shard's mExtraPotential.
const MIN_PERCENT = 1;
const PERCENT_PER_SHARD = 50;
const SHARD_SLOTS = 3;
const MAX_PERCENT = 100 + SHARD_SLOTS * PERCENT_PER_SHARD;
/** The game's mProductionBoostPowerConsumptionExponent, the same for every machine. */
const BOOST_EXPONENT = 2;

/** The classes with mCanChangePotential. Only manufacturers have mCanChangeProductionBoost too. */
const HAS_CLOCK =
  /^FGBuildable(Manufacturer(VariablePower)?|Generator(Fuel|Nuclear)|ResourceExtractor|WaterPump|Fracking(Activator|Extractor)|DroneStation|PowerBooster)$/;

/** The game's order for the settings it saves around the clock speed. It leaves out those at their default. */
const ORDER = [
  'mPendingPotential',
  'mPendingProductionBoost',
  'mIsProductionPaused',
  'mInventoryPotential',
  'mCurrentPotential',
  'mCurrentProductionBoost',
  'mLastProductivityMeasurementProduceDuration',
  'mLastProductivityMeasurementDuration',
  'mCurrentProductivityMeasurementProduceDuration',
  'mCurrentProductivityMeasurementDuration',
  'mProductivityMonitorEnabled',
  'mIsProducing',
  'BuiltBy',
];

const inventoryName = (id: string) => `${id}.InventoryPotential`;
const nameOf = (typePath: string) => catalog.get(typePath)?.name ?? 'This machine';
/** The game's slider keeps four decimals: 190.4762% is saved as 1.9047620296478271. */
const rounded = (percent: number) => Math.round(percent * 10_000) / 10_000;
const shardsFor = (percent: number) => Math.max(0, Math.ceil((percent - 100) / PERCENT_PER_SHARD));

function countOf(inventory: SaveComponent | undefined, itemPath: string): number {
  const stacks: Properties[] = (inventory?.properties as Properties | undefined)?.mInventoryStacks?.values ?? [];
  return stacks
    .filter(({ properties }) => properties.Item.value.itemReference.pathName === itemPath)
    .reduce((sum, { properties }) => sum + properties.NumItems.value, 0);
}

function readClock(part: SaveEntity, inventory: SaveComponent | undefined): ClockState | undefined {
  const { native = '', boostSlotSize = 1, noBoost } = known[part.typePath] ?? {};
  if (!HAS_CLOCK.test(native)) return undefined;
  const canOverclock = inventory !== undefined;
  const canBoost = canOverclock && native.startsWith('FGBuildableManufacturer') && !noBoost;
  return {
    percent: rounded(((part.properties as Properties).mPendingPotential?.value ?? 1) * 100),
    shards: countOf(inventory, SHARD),
    sloops: countOf(inventory, SLOOP),
    maxSloops: canBoost ? boostSlotSize : 0,
    canOverclock,
    canBoost,
    maxPercent: canOverclock ? MAX_PERCENT : 100,
  };
}

/** Adds a new property in its usual place among the others. */
export function inOrder(properties: Properties, property: { name: string }): Properties {
  const entries = Object.entries(properties);
  const next = entries.findIndex(([key]) => ORDER.indexOf(key) > ORDER.indexOf(property.name));
  entries.splice(next < 0 ? entries.length : next, 0, [property.name, property]);
  return Object.fromEntries(entries);
}

/** Sets a number in its usual place among the properties, or leaves it out at the default of 1. */
function withFloat(properties: Properties, name: string, value: number): Properties {
  if (value !== 1 && name in properties) return { ...properties, [name]: { ...properties[name], value } };
  const { [name]: _, ...others } = properties;
  const property = { type: 'FloatProperty', name, propertyTagType: { name: 'FloatProperty', children: [] }, value };
  return value === 1 ? others : inOrder(others, property);
}

const reference = (pathName: string) => ({ levelName: '', pathName });
const tag = (name: string, ...children: object[]) => ({ name, children });
const structTag = (name: string) => tag('StructProperty', tag(name, tag('/Script/FactoryGame')));

const stack = (itemPath: string, amount: number) => ({
  type: 'InventoryStack',
  properties: {
    Item: {
      type: 'StructProperty',
      name: 'Item',
      propertyTagType: structTag('InventoryItem'),
      flags: 8,
      value: { itemReference: reference(amount > 0 ? itemPath : ''), itemState: { hasValidStruct: false } },
    },
    NumItems: { type: 'IntProperty', name: 'NumItems', propertyTagType: tag('IntProperty'), value: amount },
  },
});

/** One slot per shard, then one for all Somersloops if the machine takes them. */
function slots(shards: number, sloops: number, maxSloops: number): Properties {
  const boost = maxSloops > 0;
  const stacks = Array.from({ length: SHARD_SLOTS }, (_, i) => stack(SHARD, i < shards ? 1 : 0));
  const array = (name: string, of: object, values: unknown[]) => ({
    type: 'ArrayProperty',
    name,
    propertyTagType: tag('ArrayProperty', of),
    values,
  });
  const all = [...stacks, ...(boost ? [stack(SLOOP, sloops)] : [])];
  return {
    mInventoryStacks: array('mInventoryStacks', structTag('InventoryStack'), all),
    mArbitrarySlotSizes: array('mArbitrarySlotSizes', tag('IntProperty'), [1, 1, 1, ...(boost ? [maxSloops] : [])]),
    // The game leaves this list out of machines that take no Somersloops.
    ...(boost && { mAllowedItemDescriptors: array('mAllowedItemDescriptors', tag('ObjectProperty'), all.map(() => reference(''))) }),
  };
}

function find(blueprint: Blueprint, id: string) {
  const part = blueprint.objects.find((object): object is SaveEntity => isPart(object) && object.instanceName === id);
  const inventory = blueprint.objects.find(
    (object): object is SaveComponent => !isPart(object) && object.instanceName === inventoryName(id),
  );
  return { part, inventory };
}

/** A machine's clock speed, or undefined for parts without one. */
export function clockOf(blueprint: Blueprint, id: string): ClockState | undefined {
  const { part, inventory } = find(blueprint, id);
  return part && readClock(part, inventory);
}

/**
 * Sets the clock speed and the number of Somersloops of these machines, with the shards that the
 * speed needs. Values out of range become the nearest one that the machine can take.
 */
export function setClock(
  blueprint: Blueprint,
  ids: ReadonlySet<string>,
  change: { percent?: number; sloops?: number },
): EditResult {
  for (const value of [change.percent, change.sloops])
    if (value !== undefined && !Number.isFinite(value)) throw new Error(`Not a number: ${value}`);
  const notes = new Notes();
  const inventories = new Map(
    blueprint.objects
      .filter((object): object is SaveComponent => !isPart(object))
      .map((object) => [object.instanceName, object]),
  );
  const replaced = new Map<string, Properties>();
  const changed: string[] = [];

  for (const part of blueprint.objects) {
    const id = part.instanceName;
    if (!isPart(part) || !ids.has(id)) continue;
    const inventory = inventories.get(inventoryName(id));
    const clock = readClock(part, inventory);
    if (!clock) {
      notes.add('blocked', 'Parts without a clock speed stay as they are.', id);
      continue;
    }
    const { maxPercent, maxSloops } = clock;
    let { percent, shards, sloops } = clock;
    if (change.percent !== undefined) {
      percent = rounded(Math.min(maxPercent, Math.max(MIN_PERCENT, change.percent)));
      shards = shardsFor(percent);
      if (percent !== rounded(change.percent))
        notes.add('warning', `${nameOf(part.typePath)} runs at ${MIN_PERCENT}% to ${maxPercent}%, so it is set to ${percent}%.`, id);
    }
    if (change.sloops !== undefined) {
      const wanted = Math.max(0, Math.floor(change.sloops));
      sloops = Math.min(maxSloops, wanted);
      if (maxSloops === 0 && wanted > 0)
        notes.add(change.percent === undefined ? 'blocked' : 'warning', `${nameOf(part.typePath)} takes no Somersloops.`, id);
      else if (sloops < wanted)
        notes.add('warning', `${nameOf(part.typePath)} takes at most ${maxSloops} Somersloop${maxSloops === 1 ? '' : 's'}.`, id);
    }

    let properties: Properties = part.properties;
    const set = (names: readonly string[], value: number) => {
      for (const name of names)
        if ((properties[name]?.value ?? 1) !== value) properties = withFloat(properties, name, value);
    };
    // The game stores 32-bit numbers, and takes over the pending value after a production cycle.
    if (change.percent !== undefined) set(['mPendingPotential', 'mCurrentPotential'], Math.fround(percent / 100));
    // A full slot doubles production. Compared with machines that game version 1.2 saved.
    if (change.sloops !== undefined && maxSloops > 0)
      set(['mPendingProductionBoost', 'mCurrentProductionBoost'], Math.fround(1 + sloops / maxSloops));

    const refill = inventory && (shards !== clock.shards || sloops !== clock.sloops);
    if (properties === part.properties && !refill) continue;
    changed.push(id);
    replaced.set(id, properties);
    if (refill) replaced.set(inventory.instanceName, { ...inventory.properties, ...slots(shards, sloops, maxSloops) });
  }

  if (changed.length === 0) return { blueprint, ids: [], notes: notes.list() };
  const objects = blueprint.objects.map((object) => {
    const properties = replaced.get(object.instanceName);
    return properties ? ({ ...object, properties } as typeof object) : object;
  });
  return { blueprint: { ...blueprint, objects }, ids: changed, notes: notes.list() };
}

/** What a part uses or makes while it runs. Empty if it has nothing to do with power, or the amount isn't known. */
export function powerOf(blueprint: Blueprint, id: string): PowerState {
  const { part, inventory } = find(blueprint, id);
  return part ? powerWith(part, inventory) : {};
}

/** The same for many parts, which goes through the blueprint only once. */
export function powerOfEach(blueprint: Blueprint, parts: readonly SaveEntity[]): PowerState[] {
  const inventories = new Map(blueprint.objects.flatMap((object) => (!isPart(object) && object.instanceName.endsWith(inventoryName('')) ? [[object.instanceName, object]] : [])));
  return parts.map((part) => powerWith(part, inventories.get(inventoryName(part.instanceName))));
}

function powerWith(part: SaveEntity, inventory: SaveComponent | undefined): PowerState {
  const power = catalog.get(part.typePath)?.power;
  if (!power) return {};
  const clock = readClock(part, inventory);
  const speed = (clock?.percent ?? 100) / 100;
  const boost = 1 + (clock?.maxSloops ? clock.sloops / clock.maxSloops : 0);
  const factor = speed ** (power.exponent ?? 1) * boost ** BOOST_EXPONENT;
  const range = power.variable && (recipeOf(part)?.power ?? power.variable);
  return {
    ...(power.use !== undefined && { use: power.use * factor }),
    // The game's data has an exponent for use only, so production follows the clock speed directly.
    ...(power.production !== undefined && { production: power.production * speed }),
    ...(range && { min: range.min * factor, max: range.max * factor }),
  };
}
