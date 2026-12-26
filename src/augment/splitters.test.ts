import { expect, it } from 'vitest';
import { createBlueprint } from '../blueprint/create';
import { newPart } from '../blueprint/parts';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { mirrorParts } from './mirror';
import { RULES, setSplitter, splitterOf } from './splitters';

const path = (name: string) => `/Game/FactoryGame/Buildable/Factory/CA_Splitter${name}/Build_ConveyorAttachmentSplitter${name}.Build_ConveyorAttachmentSplitter${name}_C`;
const build = (...typePaths: string[]): Blueprint => ({
  ...createBlueprint('Splitters', 1),
  objects: typePaths.map((typePath, i) => ({ ...newPart(typePath)!.part, instanceName: `part${i}` })),
});
const outputs = (blueprint: Blueprint, at = 0) => splitterOf(blueprint.objects[at] as SaveEntity)!.outputs;
const saved = (blueprint: Blueprint) =>
  (blueprint.objects[0] as unknown as { properties: Record<string, any> }).properties.mSortRules?.values
    .map(({ properties: p }: any) => [p.ItemClass.value.pathName.split('.').pop(), p.OutputIndex.value]);

const [ANY, NONE, UNDEFINED, OVERFLOW] = RULES.map(({ path }) => path) as [string, string, string, string];
const PLATE = '/Game/FactoryGame/Resource/Parts/IronPlate/Desc_IronPlate.Desc_IronPlate_C';
const ROD = '/Game/FactoryGame/Resource/Parts/IronRod/Desc_IronRod.Desc_IronRod_C';
const WATER = '/Game/FactoryGame/Resource/RawResources/Water/Desc_Water.Desc_Water_C';
const only = new Set(['part0']);

it('sets one output of a smart splitter, which always has one rule for each', () => {
  const old = build(path('Smart'), path('Smart'));
  expect(outputs(old)).toEqual([[ANY], [NONE], [NONE]]);
  const { blueprint, ids } = setSplitter(old, only, 2, [PLATE, ROD]);
  expect(ids).toEqual(['part0']);
  expect(blueprint.objects[1]).toBe(old.objects[1]);
  expect(saved(blueprint)).toEqual([['Desc_Wildcard_C', 0], ['Desc_IronPlate_C', 2], ['Desc_None_C', 1]]);
  expect(Object.keys(blueprint.objects[0]!.properties)[0]).toBe('mSortRules');
  const emptied = setSplitter(blueprint, only, 0, []).blueprint;
  expect(outputs(emptied)).toEqual([[NONE], [NONE], [PLATE]]);
  // The game leaves out the rules of a new splitter.
  const back = setSplitter(blueprint, only, 2, [NONE]).blueprint;
  expect(saved(back)).toBeUndefined();
  expect(back.objects[0]).toEqual(old.objects[0]);
});

it('sets several for an output of a programmable splitter, up to what the game has room for', () => {
  const old = build(path('Programmable'));
  expect(outputs(old)).toEqual([[ANY], [], []]);
  let { blueprint } = setSplitter(old, only, 1, [OVERFLOW, PLATE, PLATE]);
  ({ blueprint } = setSplitter(blueprint, only, 0, [ROD, UNDEFINED]));
  expect(saved(blueprint)).toEqual([['Desc_IronRod_C', 0], ['Desc_AnyUndefined_C', 0], ['Desc_Overflow_C', 1], ['Desc_IronPlate_C', 1]]);
  expect(outputs(setSplitter(blueprint, only, 0, []).blueprint)).toEqual([[], [OVERFLOW, PLATE], []]);
});

it('leaves out fluids and what nobody knows, and other parts and outputs alone', () => {
  const old = build(path('Programmable'), '/Game/FactoryGame/Buildable/Building/Wall/Build_Wall_8x4_01.Build_Wall_8x4_01_C');
  expect(setSplitter(old, new Set(['part0', 'part1']), 0, [ANY, WATER, 'x']).blueprint).toBe(old);
  expect(setSplitter(old, only, 3, [PLATE]).blueprint).toBe(old);
  expect(splitterOf(old.objects[1] as SaveEntity)).toBeUndefined();
});

it.each(['Smart', 'Programmable', 'LiftSmart', 'LiftProgrammable'])('keeps what leaves on each side when a %s splitter is mirrored', (kind) => {
  const name = kind.replace(/(Lift)(.*)/, '$2$1');
  const type = `/Game/FactoryGame/Buildable/Factory/CA_Splitter${kind}/Build_ConveyorAttachmentSplitter${name}.Build_ConveyorAttachmentSplitter${name}_C`;
  let { blueprint } = setSplitter(build(type), only, 1, [PLATE]);
  ({ blueprint } = setSplitter(blueprint, only, 2, [ROD]));
  for (const axis of ['x', 'y'] as const) {
    const { blueprint: mirrored, notes } = mirrorParts(blueprint, { axis, at: 0 });
    expect(notes).toEqual([]);
    expect(outputs(mirrored)).toEqual([[ANY], [ROD], [PLATE]]);
    // The game always lists the outputs of a smart one as 0, 2, 1.
    if (kind.includes('Smart')) expect(saved(mirrored).map((rule: unknown[]) => rule[1])).toEqual([0, 2, 1]);
  }
});
