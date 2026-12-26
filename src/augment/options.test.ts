import { expect, it } from 'vitest';
import { createBlueprint } from '../blueprint/create';
import { blueprintIO, getParts } from '../blueprint/io';
import { newPart } from '../blueprint/parts';
import { addWire } from '../editor/connect';
import { PartLibrary } from '../editor/library';
import { yaw } from '../editor/math';
import { addPart, type PartTemplate } from '../editor/operations';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { clockOf, setClock } from './clock';
import { mirrorParts } from './mirror';
import { optionsOf, setOptions, type PartOptions } from './options';

const path = (name: string) => `/Game/FactoryGame/Buildable/Factory/${name}.${name.split('/').pop()}_C`;
const MERGER = path('CA_MergerPriority/Build_ConveyorAttachmentMergerPriority');
const VALVE = path('PipeValve/Build_Valve');
const SWITCH = path('PowerSwitch/Build_PowerSwitch');
const PRIORITY_SWITCH = path('PriorityPowerSwitch/Build_PriorityPowerSwitch');
const TRAIN = path('Train/Station/Build_TrainDockingStation');
const TRUCK = path('TruckStation/Build_TruckStation');
const LAMP = path('StreetLight/Build_StreetLight');
const FLOODLIGHT = path('Floodlight/Build_FloodlightPole');
const PANEL = path('LightsControlPanel/Build_LightsControlPanel');
const SMELTER = path('SmelterMk1/Build_SmelterMk1');
const SINK = path('ResourceSink/Build_ResourceSink');
const DOOR = '/Game/FactoryGame/Buildable/Building/Wall/Build_Wall_Door_8x4_01.Build_Wall_Door_8x4_01_C';
const PORTAL = path('Portal/Build_Portal');
const WALL = '/Game/FactoryGame/Buildable/Building/Wall/Build_Wall_8x4_01.Build_Wall_8x4_01_C';

const build = (typePath: string): Blueprint => {
  const { part, components } = newPart(typePath)!;
  return { ...createBlueprint('Options', 1), objects: [part, ...components] };
};
const partIn = (blueprint: Blueprint) => blueprint.objects[0] as SaveEntity;
const set = (blueprint: Blueprint, change: PartOptions) => setOptions(blueprint, new Set([partIn(blueprint).instanceName]), change).blueprint;
const names = (blueprint: Blueprint) => Object.keys(partIn(blueprint).properties);

it.each([MERGER, path('CA_MergerLiftPriority/Build_ConveyorAttachmentMergerPriorityLift')])('keeps the priority of each side when a merger is mirrored: %s', (type) => {
  const merger = set(build(type), { priorities: [0, 1, 2] });
  for (const axis of ['x', 'y'] as const) {
    const { blueprint, notes } = mirrorParts(merger, { axis, at: 0 });
    expect(notes).toEqual([]);
    expect(optionsOf(partIn(blueprint))).toEqual({ priorities: [0, 2, 1] });
  }
});

it.each<[string, string, PartOptions, PartOptions, string[]]>([
  ['priority merger', MERGER, { priorities: [0, 0, 0] }, { priorities: [2, 0, 1] }, ['mInputPriorities', 'mCurrentInputIndices']],
  ['valve', VALVE, { flow: 600 }, { flow: 410 }, ['mUserFlowLimit']],
  ['power switch', SWITCH, { isOn: false, tag: '' }, { isOn: true, tag: 'Nörth' }, ['mIsSwitchOn', 'mHasBuildingTag', 'mBuildingTag', 'mLastEditedBy']],
  ['priority power switch', PRIORITY_SWITCH, { isOn: false, tag: '', group: 0 }, { isOn: true, tag: '', group: 8 }, ['mPriority', 'mIsSwitchOn']],
  ['truck station', TRUCK, { isLoading: true, replacesFuel: true }, { isLoading: false, replacesFuel: false }, ['mIsInLoadMode', 'mForceVehicleFuelType']],
  ['truck station that only loads', TRUCK, { isLoading: true, replacesFuel: true }, { isLoading: true, replacesFuel: false }, ['mForceVehicleFuelType']],
  ['street light', LAMP, { isOn: true, color: 0, intensity: 100, isNightOnly: false }, { isOn: false, color: 6, intensity: 45, isNightOnly: true }, ['mIsEnabled', 'mLightControlData']],
  ['light panel', PANEL, { isOn: true, color: 0, intensity: 100, isNightOnly: false }, { isOn: false, color: 3, intensity: 10, isNightOnly: false }, ['mLightControlData', 'mIsEnabled']],
  ['closed door', DOOR, { door: 0 }, { door: 1 }, ['mDoorConfiguration']],
  ['open door', DOOR, { door: 0 }, { door: 2 }, ['mDoorState', 'mDoorConfiguration']],
  ['portal', PORTAL, { name: '' }, { name: 'Nörth' }, ['mPortalName', 'mLastEditedBy']],
  ['machine', SMELTER, { isPaused: false }, { isPaused: true }, []],
  ['AWESOME Sink', SINK, { isPaused: false }, { isPaused: true }, []],
  ['freight platform', TRAIN, { isLoading: true }, { isLoading: false }, ['mInventory', 'mIsInLoadMode']],
])('sets a %s, saves it and sets it back', (_, typePath, start, change, first) => {
  const old = build(typePath);
  expect(optionsOf(partIn(old))).toEqual(start);
  const now = set(old, change);
  expect(names(now).slice(0, first.length)).toEqual(first);
  expect(optionsOf(partIn(blueprintIO.read(blueprintIO.write(now))))).toEqual(change);
  const back = set(now, start);
  // These two keep a number, as in the game.
  if (typePath !== MERGER && typePath !== VALVE) expect(partIn(back)).toEqual(partIn(old));
  expect(optionsOf(partIn(back))).toEqual(start);
});

it('keeps to the limits, and leaves alone what a part does not have', () => {
  const merger = build(MERGER);
  expect(optionsOf(partIn(set(merger, { priorities: [9, -1, 1.2] })))).toEqual({ priorities: [2, 0, 1] });
  expect(set(merger, { flow: 5, isOn: true })).toBe(merger);
  expect(optionsOf(partIn(set(build(VALVE), { flow: -3 })))).toEqual({ flow: 0 });
  expect(optionsOf(partIn(set(build(SWITCH), { tag: 'x'.repeat(30), group: 4 })))).toEqual({ isOn: false, tag: 'x'.repeat(20) });
  expect(optionsOf(partIn(build(WALL)))).toBeUndefined();
});

it('starts the turns at a merger again, with one for each priority in use', () => {
  const merger = build(MERGER);
  const running = { ...merger, objects: [{ ...partIn(merger), properties: { mCurrentInputIndices: {}, mCurrentInputPriorityGroupIndex: {}, mSavedDirections: {} } }, ...merger.objects.slice(1)] } as unknown as Blueprint;
  const now = set(running, { priorities: [1, 0, 0] });
  expect(names(now)).toEqual(['mInputPriorities', 'mCurrentInputIndices', 'mSavedDirections']);
  expect(partIn(now).properties.mCurrentInputIndices).toMatchObject({ values: [0, 0] });
});

it('keeps standby apart from the clock speed', () => {
  const smelter = set(build(SMELTER), { isPaused: true });
  const ids = new Set([partIn(smelter).instanceName]);
  const fast = setClock(smelter, ids, { percent: 200 }).blueprint;
  // As in a world that the game saved.
  const order = ['mPendingPotential', 'mIsProductionPaused', 'mInventoryPotential', 'mCurrentPotential'];
  expect(names(fast).filter((name) => order.includes(name))).toEqual(order);
  expect(optionsOf(partIn(fast))).toEqual({ isPaused: true });
  expect(clockOf(set(fast, { isPaused: false }), [...ids][0]!)).toMatchObject({ percent: 200 });
});

it('sets the lights behind a light panel along with it', () => {
  const ids: string[] = [];
  let blueprint = createBlueprint('Lights', 1);
  const POLE = path('PowerPoleMk1/Build_PowerPoleMk1');
  const OUTLET = path('PowerPoleWallDouble/Build_PowerPoleWallDouble');
  // In front of the first panel is a lamp, and behind it a pole with two lights and another panel, which has a lamp of its own.
  // The pole also leads through a wall, to a lamp behind it.
  for (const typePath of [LAMP, PANEL, POLE, LAMP, FLOODLIGHT, PANEL, LAMP, OUTLET, LAMP]) {
    const added = addPart(blueprint, newPart(typePath) as PartTemplate, { translation: { x: ids.length * 400, y: 0, z: 0 }, rotation: yaw(0), scale3d: { x: 1, y: 1, z: 1 } });
    blueprint = added.blueprint;
    ids.push(added.ids[0]!);
  }
  const end = (at: number, connection = 'PowerConnection') => ({ id: `${ids[at]}.${connection}`, position: { x: at * 400, y: 0, z: 0 } });
  const lamp = 'FGPowerConnection';
  const library = new PartLibrary();
  library.learnSamples();
  const wire = library.all().find(({ typePath }) => typePath.endsWith('Build_PowerLine_C'))!;
  for (const [from, to] of [
    [end(0, lamp), end(1, 'UpstreamConnection')], [end(1, 'DownstreamConnection'), end(2)], [end(2), end(3, lamp)], [end(2), end(4)],
    [end(4), end(5, 'UpstreamConnection')], [end(5, 'DownstreamConnection'), end(6, lamp)],
    [end(2), end(7, 'PowerConnection1')], [end(7, 'PowerConnection2'), end(8, lamp)],
  ] as const) blueprint = addWire(blueprint, wire, from, to).blueprint;

  const isSet = { isOn: true, color: 4, intensity: 50, isNightOnly: true };
  const set = setOptions(blueprint, new Set([ids[1]!]), { color: 4, intensity: 50, isNightOnly: true });
  expect(set.ids.sort()).toEqual([1, 3, 4, 8].map((at) => ids[at]!).sort());
  const states = getParts(set.blueprint).flatMap((part) => optionsOf(part) ?? []);
  expect(states.map(({ color }) => color)).toEqual([0, 4, 4, 4, 0, 0, 4]);
  expect(states[2]).toEqual(isSet);
  // A lamp can be set by itself again, and the panel then sets all it has, not only what is new.
  const alone = setOptions(set.blueprint, new Set([ids[3]!]), { color: 1, isOn: false }).blueprint;
  const again = setOptions(alone, new Set([ids[1]!]), { intensity: 60 });
  expect(optionsOf(getParts(again.blueprint).find(({ instanceName }) => instanceName === ids[3])!)).toEqual({ ...isSet, intensity: 60 });
});
