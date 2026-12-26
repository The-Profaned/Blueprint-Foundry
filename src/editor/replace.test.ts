import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import type { Blueprint, SaveComponent, SaveEntity } from '../blueprint/types';
import { withUpdatedHeader } from '../blueprint/costs';
import { catalog } from '../catalog';
import { checkFiles } from '../filecheck/check';
import { PartLibrary } from './library';
import { placeOf, replacementFor, replacePart } from './replace';
import { settle } from './settle';
import { optionsOf, setOptions, setSplitter, splitterOf } from '../augment';
import { createBlueprint } from '../blueprint/create';
import { newPart } from '../blueprint/parts';
import { NO_ROTATION } from './math';
import { addPart, type PartTemplate } from './operations';

const folder = new URL('../blueprint/fixtures/', import.meta.url);
const load = (name: string) => {
  const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
  return blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });
};
const samples = readdirSync(folder).filter((file) => file.endsWith('.sbp')).map((file) => load(file.slice(0, -4)));
const library = new PartLibrary();
samples.forEach((sample) => library.learn(sample));
const templateOf = (typePath: string) => library.all().find((template) => template.typePath === typePath)!;
const typeOf = (name: string) => library.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;

const write = (blueprint: Blueprint) => blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint)));

/** The first placed part of this class, in whichever sample has it. */
function placed(name: RegExp): { blueprint: Blueprint; part: SaveEntity } {
  for (const blueprint of samples) {
    const part = getParts(blueprint).find(({ typePath }) => name.test(typePath));
    if (part) return { blueprint, part };
  }
  throw new Error(`${name} is in no sample`);
}
const componentsOf = (blueprint: Blueprint, id: string) =>
  blueprint.objects.filter((object): object is SaveComponent => object.type !== 'SaveEntity' && object.parentEntityName === id);
const jointsOf = (blueprint: Blueprint, id: string) =>
  componentsOf(blueprint, id).flatMap(({ properties: { mConnectedComponent: one, mWires: wires }, instanceName }) =>
    [one?.value, ...(wires?.values ?? [])].flatMap((ref: any) => (ref?.pathName ? [`${instanceName.slice(id.length)} ${ref.pathName}`] : [])));

function swap(blueprint: Blueprint, part: SaveEntity, name: string, isCtrlHeld: boolean, isTurned = false) {
  const typePath = replacementFor(blueprint, typeOf(name), part, isCtrlHeld);
  if (!typePath) return undefined;
  const next = settle(blueprint, replacePart(blueprint, part, templateOf(typePath), isTurned));
  const files = write(next);
  expect(checkFiles(files)).toEqual(checkFiles(write(blueprint)));
  const known = new Set(blueprint.objects.map(({ instanceName }) => instanceName));
  const made = getParts(blueprintIO.read(files)).filter((one) => one.typePath === typePath && !known.has(one.instanceName));
  expect(made).toHaveLength(1);
  expect(getParts(next)).toHaveLength(getParts(blueprint).length);
  expect(next.objects.some(({ instanceName }) => instanceName === part.instanceName)).toBe(false);
  return { next, made: made[0]! };
}

it('puts a power pole of another mark in the place of one, with its power lines', () => {
  const { blueprint, part } = placed(/Build_PowerPoleMk1_C$/);
  const { next, made } = swap(blueprint, part, 'PowerPoleMk3', false)!;
  expect(jointsOf(next, made.instanceName)).toEqual(jointsOf(blueprint, part.instanceName));
  expect(made.transform).toEqual(part.transform);
  expect(replacementFor(blueprint, typeOf('PowerPoleMk1'), part, false)).toBeUndefined();
  expect(replacementFor(blueprint, typeOf('PowerPoleWall'), part, true)).toBeUndefined();
});

it('changes a splitter or merger with Ctrl, and keeps its belts', () => {
  const { blueprint, part } = placed(/Build_ConveyorAttachmentSplitter_C$/);
  expect(replacementFor(blueprint, typeOf('ConveyorAttachmentSplitterSmart'), part, false)).toBeUndefined();
  const { next, made } = swap(blueprint, part, 'ConveyorAttachmentSplitterSmart', true)!;
  const joints = jointsOf(blueprint, part.instanceName);
  expect(joints.length).toBeGreaterThan(0);
  expect(jointsOf(next, made.instanceName).sort()).toEqual(joints.sort());
  // The belts name it back.
  for (const joint of joints) {
    const [own, belt] = joint.split(/ (?=Persistent)/) as [string, string];
    const end = next.objects.find(({ instanceName }) => instanceName === belt)!;
    expect(end.properties.mConnectedComponent.value.pathName).toBe(made.instanceName + own);
  }
});

it('makes a merger of a splitter only when nothing leaves at the sides', () => {
  const all = samples.flatMap((blueprint) => getParts(blueprint).filter(({ typePath }) => /Attachment(Splitter|Merger)_C$/.test(typePath)).map((part) => ({ blueprint, part })));
  const counts = { yes: 0, no: 0 };
  for (const { blueprint, part } of all) {
    const other = part.typePath.includes('Splitter') ? 'ConveyorAttachmentMerger' : 'ConveyorAttachmentSplitter';
    const usesSides = jointsOf(blueprint, part.instanceName).some((joint) => /^\.(In|Out)put[23]/i.test(joint));
    const can = replacementFor(blueprint, typeOf(other), part, true) !== undefined;
    expect(can).toBe(!usesSides);
    counts[can ? 'yes' : 'no']++;
  }
  expect(counts.no).toBeGreaterThan(0);
});

it('puts a window, door or other wall of the same size in a wall with Ctrl, also turned around', () => {
  const template = templateOf(typeOf('Wall_8x4_01'));
  const [blueprint] = samples as [Blueprint];
  const wall = { ...template.part, instanceName: 'Persistent_Level:PersistentLevel.Build_Wall_8x4_01_C_77', transform: { ...template.part.transform, translation: { x: 0, y: 0, z: 1000 } } } as SaveEntity;
  const walled = { ...blueprint, objects: [...blueprint.objects, wall] };
  for (const name of ['Wall_Window_8x4_01', 'Wall_Concrete_8x4', 'Wall_Door_8x4_01'])
    for (const isTurned of [false, true]) {
      expect(swap(walled, wall, name, true, isTurned)!.made.transform.rotation.z).toBeCloseTo(placeOf(wall, isTurned).rotation.z);
      expect(replacementFor(walled, typeOf(name), wall, false)).toBeUndefined();
    }
  expect(replacementFor(walled, typeOf('Wall_Concrete_8x1'), wall, true)).toBeUndefined();
  expect(replacementFor(walled, typeOf('Wall_Orange_Tris_8x4'), wall, true)).toBeUndefined();
});

/** One new part by itself, and it after another one took its place. */
const alone = (name: string) => {
  const typePath = catalog.all().find((part) => part.typePath.endsWith(`.Build_${name}_C`))!.typePath;
  const template = newPart(typePath) as PartTemplate;
  return { template, ...addPart(createBlueprint('one', 3), template, { translation: { x: 0, y: 0, z: 100 }, rotation: NO_ROTATION, scale3d: { x: 1, y: 1, z: 1 } }) };
};
const into = (blueprint: Blueprint, name: string) => {
  const [part] = getParts(blueprint);
  const result = settle(blueprint, replacePart(blueprint, part!, alone(name).template));
  expect(checkFiles(write(result))).toEqual([]);
  expect(getParts(result)).toHaveLength(1);
  return { blueprint: result, part: getParts(result)[0]! };
};

it('keeps the name of a power switch, and whether it is on', () => {
  const { blueprint, ids } = alone('PowerSwitch');
  const priority = into(setOptions(blueprint, new Set(ids), { isOn: true, tag: 'Oil' }).blueprint, 'PriorityPowerSwitch');
  expect(optionsOf(priority.part)).toEqual({ isOn: true, tag: 'Oil', group: 0 });
  // A plain one has no group.
  const grouped = setOptions(priority.blueprint, new Set([priority.part.instanceName]), { group: 4 }).blueprint;
  expect(optionsOf(into(grouped, 'PowerSwitch').part)).toEqual({ isOn: true, tag: 'Oil' });
});

it('keeps the rules of a splitter, as far as the new one can have them', () => {
  const rule = (name: string) => `/Game/FactoryGame/Resource/FilteringRules/Desc_${name}.Desc_${name}_C`;
  const [any, none, overflow] = ['Wildcard', 'None', 'Overflow'].map(rule) as [string, string, string];
  const { blueprint, ids } = alone('ConveyorAttachmentSplitterSmart');
  const smart = setSplitter(blueprint, new Set(ids), 2, [overflow]).blueprint;
  const programmable = into(smart, 'ConveyorAttachmentSplitterProgrammable');
  expect(splitterOf(programmable.part)!.outputs).toEqual([[any], [none], [overflow]]);
  const more = setSplitter(programmable.blueprint, new Set([programmable.part.instanceName]), 1, [overflow, any]).blueprint;
  expect(splitterOf(into(more, 'ConveyorAttachmentSplitterSmart').part)!.outputs).toEqual([[any], [overflow], [overflow]]);
  expect(splitterOf(into(more, 'ConveyorAttachmentSplitter').part)).toBeUndefined();
});

it('keeps a door open or closed, and leaves that off what is no door', () => {
  const { blueprint, ids } = alone('Wall_Door_8x4_01');
  for (const door of [1, 2]) {
    const set = setOptions(blueprint, new Set(ids), { door }).blueprint;
    expect(optionsOf(into(set, 'Wall_Concrete_CDoor_8x4').part)).toEqual({ door });
    for (const name of ['Wall_8x4_01', 'Wall_Window_8x4_01', 'Wall_Gate_8x4_01', 'Wall_Concrete_8x4']) {
      const { properties } = into(set, name).part;
      expect(Object.keys(properties).filter((key) => key.startsWith('mDoor'))).toEqual([]);
    }
  }
});
