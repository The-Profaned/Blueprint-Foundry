import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO } from '../blueprint/io';
import { newPart } from '../blueprint/parts';
import type { Blueprint } from '../blueprint/types';
import { isPart } from '../editor/operations';
import { clockOf, powerOf, setClock } from './clock';

const FIXTURES = new URL('../blueprint/fixtures/', import.meta.url);
const load = (name: string): Blueprint => {
  const bytes = (extension: string) => new Uint8Array(readFileSync(new URL(`${encodeURIComponent(name)}.${extension}`, FIXTURES)));
  return blueprintIO.read({ name, sbp: bytes('sbp'), sbpcfg: bytes('sbpcfg') });
};
const smelters = load('Smelter row');
const fuel = load('Refinery pair');
const tubes = load('Hypertube row');

const find = (blueprint: Blueprint, id: string) => blueprint.objects.find(({ instanceName }) => instanceName === id)!;
const properties = (blueprint: Blueprint, id: string) => find(blueprint, id).properties as Record<string, any>;
const potential = (blueprint: Blueprint, id: string) => properties(blueprint, `${id}.InventoryPotential`);
const idsOf = (blueprint: Blueprint, type: string) =>
  blueprint.objects.filter((object) => isPart(object) && object.typePath.includes(type)).map(({ instanceName }) => instanceName);
/** Includes the order, which toEqual ignores. */
const text = (value: unknown) => JSON.stringify(value);

/** The sample smelter whose third shard slot was never used. The other three keep the item's name in it. */
const smelter = idsOf(smelters, 'Smelter').find(
  (id) => potential(smelters, id).mInventoryStacks.values[2].properties.Item.value.itemReference.pathName === '',
)!;

/** A blueprint with one new part, at 100%. */
function single(name: string): { blueprint: Blueprint; id: string } {
  const { part, components } = newPart(name)!;
  return { blueprint: { ...smelters, objects: [part, ...components] }, id: part.instanceName };
}
const factory = (path: string) => `/Game/FactoryGame/Buildable/Factory/${path}`;
const SMELTER = factory('SmelterMk1/Build_SmelterMk1.Build_SmelterMk1_C');
const CONVERTER = factory('Converter/Build_Converter.Build_Converter_C');
const ASSEMBLER = factory('AssemblerMk1/Build_AssemblerMk1.Build_AssemblerMk1_C');
const PACKAGER = factory('Packager/Build_Packager.Build_Packager_C');
const MINER = factory('MinerMK1/Build_MinerMk1.Build_MinerMk1_C');
const COAL = factory('GeneratorCoal/Build_GeneratorCoal.Build_GeneratorCoal_C');

const roundTrip = (blueprint: Blueprint) => blueprintIO.read(blueprintIO.write(blueprint));

describe('clockOf', () => {
  it('reads what the game saved', () => {
    expect(clockOf(smelters, smelter)).toEqual({
      percent: 200, shards: 2, sloops: 0, maxSloops: 1, canOverclock: true, canBoost: true, maxPercent: 250,
    });
    for (const id of idsOf(fuel, 'OilRefinery'))
      expect(clockOf(fuel, id)).toMatchObject({ percent: 190.4762, shards: 2, sloops: 0, maxSloops: 2 });
  });

  it('is undefined for parts without a clock speed', () => {
    expect(clockOf(tubes, idsOf(tubes, 'PipeHyperStart')[0]!)).toBeUndefined();
    expect(clockOf(smelters, 'nothing')).toBeUndefined();
  });

  it('knows which machines take shards and Somersloops', () => {
    const limits = (name: string) => {
      const { blueprint, id } = single(name);
      const { maxPercent, maxSloops } = clockOf(blueprint, id)!;
      return [maxPercent, maxSloops];
    };
    expect(limits(ASSEMBLER)).toEqual([250, 2]);
    expect(limits(PACKAGER)).toEqual([250, 0]);
    expect(limits(MINER)).toEqual([250, 0]);
    expect(limits(COAL)).toEqual([250, 0]);
  });
});

describe('setClock', () => {
  it('goes to 100% and back to exactly what the game saved', () => {
    const before = text(smelters);
    const slow = setClock(smelters, new Set([smelter]), { percent: 100 });
    expect(slow.ids).toEqual([smelter]);
    expect(slow.notes).toEqual([]);
    const { mPendingPotential, mCurrentPotential, ...rest } = properties(smelters, smelter);
    expect([mPendingPotential.value, mCurrentPotential.value]).toEqual([2, 2]);
    expect(text(properties(slow.blueprint, smelter))).toBe(text(rest));

    const fast = setClock(slow.blueprint, new Set([smelter]), { percent: 200 }).blueprint;
    expect(text(fast.objects)).toBe(text(smelters.objects));
    expect(text(smelters)).toBe(before);
  });

  it('gives a new smelter the shards and clock speed of the saved one', () => {
    const { blueprint, id } = single(SMELTER);
    const fast = setClock(blueprint, new Set([id]), { percent: 200 }).blueprint;
    expect(text(potential(fast, id))).toBe(text(potential(smelters, smelter)));
    const saved = properties(smelters, smelter);
    const own = properties(fast, id);
    expect(own.mPendingPotential).toEqual(saved.mPendingPotential);
    expect(own.mCurrentPotential).toEqual(saved.mCurrentPotential);
    const slow = setClock(fast, new Set([id]), { percent: 100 }).blueprint;
    expect(text(slow.objects)).toBe(text(blueprint.objects));
  });

  it('writes the same 32-bit number as the game', () => {
    const [id] = idsOf(fuel, 'OilRefinery') as [string];
    const slow = setClock(fuel, new Set([id]), { percent: 50 }).blueprint;
    for (const percent of [190.4762, 40 / 0.21]) {
      const back = setClock(slow, new Set([id]), { percent }).blueprint;
      expect(properties(back, id)).toEqual(properties(fuel, id));
    }
  });

  it('puts in one shard for every 50% above 100%', () => {
    const shards = [1, 99.5, 100, 100.0001, 150, 150.1, 200, 250].map((percent) => {
      const { blueprint } = setClock(smelters, new Set([smelter]), { percent });
      expect(clockOf(blueprint, smelter)!.percent).toBe(percent);
      return clockOf(blueprint, smelter)!.shards;
    });
    expect(shards).toEqual([0, 0, 0, 1, 1, 2, 2, 3]);
  });

  it('returns the same blueprint when nothing changes', () => {
    const all = new Set(idsOf(smelters, 'Smelter'));
    expect(setClock(smelters, all, { percent: 200, sloops: 0 })).toEqual({ blueprint: smelters, ids: [], notes: [] });
    expect(setClock(smelters, all, { percent: 200 }).blueprint).toBe(smelters);
    expect(setClock(smelters, all, {}).blueprint).toBe(smelters);
  });

  it('adds Somersloops without touching the clock speed', () => {
    const { blueprint, id } = single(ASSEMBLER);
    const fast = setClock(blueprint, new Set([id]), { percent: 150 }).blueprint;
    const { blueprint: boosted, notes } = setClock(fast, new Set([id]), { sloops: 1 });
    expect(notes).toEqual([]);
    expect(clockOf(boosted, id)).toMatchObject({ percent: 150, shards: 1, sloops: 1 });
    const own = properties(boosted, id);
    expect(own.mPendingProductionBoost.value).toBe(1.5);
    expect(own.mCurrentProductionBoost.value).toBe(1.5);
    expect(potential(boosted, id).mArbitrarySlotSizes.values).toEqual([1, 1, 1, 2]);
    const read = roundTrip(boosted);
    expect(properties(read, id)).toEqual(own);
    expect(potential(read, id)).toEqual(potential(boosted, id));
    expect(text(setClock(boosted, new Set([id]), { percent: 100, sloops: 0 }).blueprint.objects)).toBe(text(blueprint.objects));
  });

  it("keeps the settings in the order of the game's class", () => {
    const names = Object.keys(properties(setClock(smelters, new Set([smelter]), { sloops: 1 }).blueprint, smelter));
    const at = names.indexOf('mPendingPotential');
    expect(names.slice(at, at + 5)).toEqual([
      'mPendingPotential', 'mPendingProductionBoost', 'mInventoryPotential', 'mCurrentPotential', 'mCurrentProductionBoost',
    ]);
  });

  it('gives a miner three shard slots and no other', () => {
    const { blueprint, id } = single(MINER);
    const fast = setClock(blueprint, new Set([id]), { percent: 250 }).blueprint;
    expect(clockOf(roundTrip(fast), id)).toMatchObject({ percent: 250, shards: 3 });
    expect(potential(fast, id).mArbitrarySlotSizes.values).toEqual([1, 1, 1]);
  });

  it('lists allowed items only for machines that take Somersloops, as the game does', () => {
    for (const [type, isListed] of [[MINER, false], [PACKAGER, false], [SMELTER, true]] as const) {
      const { blueprint, id } = single(type);
      expect('mAllowedItemDescriptors' in potential(setClock(blueprint, new Set([id]), { percent: 200 }).blueprint, id)).toBe(isListed);
    }
  });

  it('says what a part cannot take', () => {
    const tube = idsOf(tubes, 'PipeHyperStart')[0]!;
    const none = setClock(tubes, new Set([tube]), { percent: 200 });
    expect(none.blueprint).toBe(tubes);
    expect(none.notes).toMatchObject([{ severity: 'blocked', partIds: [tube] }]);

    const tooMuch = setClock(smelters, new Set([smelter]), { percent: 300, sloops: 5 });
    expect(clockOf(tooMuch.blueprint, smelter)).toMatchObject({ percent: 250, shards: 3, sloops: 1 });
    expect(tooMuch.notes.map(({ severity }) => severity)).toEqual(['warning', 'warning']);

    const { blueprint, id } = single(PACKAGER);
    const packager = setClock(blueprint, new Set([id]), { sloops: 1 });
    expect(packager.blueprint).toBe(blueprint);
    expect(packager.notes).toMatchObject([{ severity: 'blocked', message: 'Packager takes no Somersloops.' }]);
    expect(() => setClock(smelters, new Set([smelter]), { percent: NaN })).toThrow();
  });

  it('only underclocks a machine whose file has no place for shards', () => {
    const { blueprint, id } = single(SMELTER);
    const bare = { ...blueprint, objects: blueprint.objects.filter((object) => !object.instanceName.endsWith('InventoryPotential')) };
    expect(clockOf(bare, id)).toMatchObject({ canOverclock: false, canBoost: false, maxPercent: 100 });
    expect(setClock(bare, new Set([id]), { percent: 200 })).toMatchObject({ ids: [], notes: [{ severity: 'warning' }] });
    expect(clockOf(setClock(bare, new Set([id]), { percent: 50 }).blueprint, id)!.percent).toBe(50);
  });

  it('survives writing and reading the whole file', () => {
    const { blueprint } = setClock(smelters, new Set(idsOf(smelters, 'Smelter')), { percent: 133.3333, sloops: 1 });
    expect(roundTrip(blueprint).objects).toEqual(blueprint.objects);
  });
});

describe('powerOf', () => {
  it('follows the clock speed and Somersloops', () => {
    expect(powerOf(smelters, smelter).use).toBeCloseTo(4 * 2 ** 1.321929, 6);
    const boosted = setClock(smelters, new Set([smelter]), { percent: 100, sloops: 1 }).blueprint;
    expect(powerOf(boosted, smelter)).toEqual({ use: 16 });
  });

  it('covers generators, machines with a range, and parts without power', () => {
    const coal = single(COAL);
    expect(powerOf(setClock(coal.blueprint, new Set([coal.id]), { percent: 200 }).blueprint, coal.id)).toEqual({ production: 150 });
    const converter = single(CONVERTER);
    expect(powerOf(converter.blueprint, converter.id)).toEqual({ min: 100, max: 400 });
    expect(powerOf(smelters, 'nothing')).toEqual({});
  });
});
