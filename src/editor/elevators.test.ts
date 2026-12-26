import { expect, it } from 'vitest';
import { createBlueprint } from '../blueprint/create';
import { blueprintIO } from '../blueprint/io';
import { newPart } from '../blueprint/parts';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { rules, toPlacedParts, type RulesContext } from '../rules';
import { catalog } from '../catalog';
import { elevatorOf, elevatorParts, setElevator, settleStops, withStops } from './elevators';
import { History } from './history';
import { translationOnly, yaw } from './math';
import { addPart, duplicateParts, isPart, makeTemplate, moveParts, removeParts, withOwn } from './operations';
import { settingOf } from './setting';

const type = (name: string) => `/Game/FactoryGame/Buildable/Factory/Elevator/Build_${name}.Build_${name}_C`;
const [elevator, stop] = [newPart(type('Elevator'))!, newPart(type('ElevatorFloorStop'))!];
const at = (x: number, y: number, z: number, turn = 0) => ({ translation: { x, y, z }, rotation: yaw(turn), scale3d: { x: 1, y: 1, z: 1 } });
const empty = {
  objects: [],
  header: { saveVersion: elevator.saveVersion, objectVersionData: { packageFileVersion: { ue5Version: elevator.ue5Version } }, recipeReferences: [], itemCosts: [] },
} as unknown as Blueprint;

function build(rise: number, turn = 0) {
  let blueprint = empty;
  const ids: string[] = [];
  const made = settingOf(elevator.typePath)!.save(elevator, rise);
  for (const [template, place] of elevatorParts(made, stop, at(0, 0, 100, 90), rise, turn)) {
    const added = addPart(blueprint, template, place);
    blueprint = added.blueprint;
    ids.push(...added.ids);
  }
  return { ids, blueprint: withStops(blueprint, ids[0]!, ids.slice(1)) };
}
const partsOf = (blueprint: Blueprint) => blueprint.objects.filter(isPart);
const shaft = (blueprint: Blueprint) => partsOf(blueprint).find(({ typePath }) => typePath === elevator.typePath) as SaveEntity;
const names = (blueprint: Blueprint) => shaft(blueprint).properties.mFloorStopInfos.values.map(({ properties }: any) => properties.FloorName.value);
const context = (blueprint: Blueprint) => ({ catalog, parts: toPlacedParts(blueprint), designerSize: { x: 4800, y: 4800, z: 4800 } }) as unknown as RulesContext;

it('builds an elevator with a stop at both ends, as the game saves it', () => {
  const { blueprint } = build(2800);
  // The real one with stops at 0 and 28 m is 32 m high.
  expect(shaft(blueprint).properties.mHeight.value).toBe(3200);
  expect(names(blueprint)).toEqual(['0m', '28m']);
  expect(partsOf(blueprint).map(({ transform }) => transform.translation.z)).toEqual([100, 100, 2900]);
  expect(rules.check(toPlacedParts(blueprint), context(empty))).toEqual([]);
});

it('writes the list as older saves have it, with the size of what is in it', () => {
  const { blueprint, ids } = build(1800);
  const old = structuredClone(blueprint);
  (shaft(old).properties.mCustomizationData as any).propertyTagType.children[0].children = [];
  delete (shaft(old).properties as any).mFloorStopInfos;
  const listed = withStops(old, ids[0]!, ids.slice(1));
  const start = createBlueprint('Old', 3);
  const before = { ...start, header: { ...start.header, saveVersion: 52 } };
  const saved = blueprintIO.read(blueprintIO.write({ ...before, objects: listed.objects }));
  const list = shaft(saved).properties.mFloorStopInfos as any;
  const texts = ids.slice(1).join('').length + 'Persistent_Level'.length * 2 + '0m18m'.length;
  expect(list.structTag).toMatchObject({ propertyName: 'mFloorStopInfos', subtype: 'ElevatorFloorStopInfo', binarySize: 2 * 235 + texts });
});

it('goes down as well, and turns the second stop', () => {
  const { blueprint } = build(-1000, 180);
  const [shaftAt, first, second] = partsOf(blueprint).map(({ transform }) => transform);
  expect([shaftAt, first, second].map((one) => one!.translation.z)).toEqual([-900, 100, -900]);
  expect(shaftAt!.rotation).toEqual(first!.rotation);
  expect(Math.abs(second!.rotation.z)).toBeCloseTo(Math.SQRT1_2, 6);
  expect(second!.rotation).not.toEqual(first!.rotation);
  expect(names(blueprint)).toEqual(['0m', '10m']);
});

it('keeps the list of stops when one is added or taken away, and takes them all down with it', () => {
  const { blueprint, ids } = build(2800);
  const parts = toPlacedParts(blueprint);
  const aim = (z: number) => rules.snap(
    { id: '', typePath: stop.typePath, transform: at(400, 0, z) }, { ...context(blueprint), hit: { point: { x: 400, y: 0, z }, partId: parts[0]!.id } });
  // There has to be room for a floor between two stops.
  expect(aim(300).translation.z).toBe(600);
  expect(aim(1500).translation.z).toBe(1500);
  const added = addPart(blueprint, stop, aim(1500));
  const joined = settleStops(blueprint, added.blueprint);
  expect(names(joined)).toEqual(['0m', '14m', '28m']);
  expect(names(removeParts(joined, new Set([ids[1]!])))).toEqual(['14m', '28m']);
  expect(partsOf(removeParts(joined, new Set([ids[0]!])))).toEqual([]);
  const copy = duplicateParts(joined, new Set([ids[0]!, ids[2]!]), { rotation: yaw(0), pivot: { x: 0, y: 0, z: 0 }, translation: { x: 1600, y: 0, z: 0 } } as never);
  const second = partsOf(copy.blueprint).filter(({ typePath }) => typePath === elevator.typePath)[1]!;
  expect(second.properties.mFloorStopInfos.values.map(({ properties }: any) => properties.FloorStop.value.pathName)).toEqual([copy.ids[1]]);
  expect(makeTemplate(joined, ids[0]!, true).part.properties.mFloorStopInfos).toBeUndefined();
});

const stopsOf = (blueprint: Blueprint) =>
  partsOf(blueprint).filter(({ typePath }) => typePath === elevator.typePath).map(({ properties }) =>
    properties.mFloorStopInfos.values.map(({ properties: info }: any) => [info.FloorStop.value.pathName, info.FloorName.value]));
const shift = (x: number, z: number) => ({ rotation: yaw(0), pivot: { x: 0, y: 0, z: 0 }, translation: { x, y: 0, z } });

it('follows stops that are moved or copied along the shaft, off it and onto another', () => {
  const { blueprint, ids: [shaftId, low, high] } = build(2800) as { blueprint: Blueprint; ids: [string, string, string] };
  const lifted = settleStops(blueprint, moveParts(blueprint, new Set([low]), shift(0, 1000)).blueprint);
  expect(stopsOf(lifted)).toEqual([[[low, '10m'], [high, '28m']]]);
  const copied = duplicateParts(blueprint, new Set([low]), shift(0, 1400));
  expect(stopsOf(settleStops(blueprint, copied.blueprint))).toEqual([[[low, '0m'], [copied.ids[0], '14m'], [high, '28m']]]);
  expect(stopsOf(settleStops(blueprint, moveParts(blueprint, new Set([low]), shift(1600, 0)).blueprint))).toEqual([[[high, '28m']]]);

  const second = duplicateParts(blueprint, withOwn(blueprint, new Set([shaftId])), shift(1600, 0));
  const two = settleStops(blueprint, second.blueprint);
  expect(stopsOf(two)).toEqual([[[low, '0m'], [high, '28m']], [[second.ids[1], '0m'], [second.ids[2], '28m']]]);
  const across = settleStops(two, moveParts(two, new Set([low]), shift(1600, 1000)).blueprint);
  expect(stopsOf(across)).toEqual([[[high, '28m']], [[second.ids[1], '0m'], [low, '10m'], [second.ids[2], '28m']]]);
});

it("keeps a floor's own name, and leaves elevators alone that an edit doesn't touch", () => {
  const { blueprint, ids: [, low, high] } = build(2800) as { blueprint: Blueprint; ids: [string, string, string] };
  const named = structuredClone(blueprint);
  shaft(named).properties.mFloorStopInfos.values[0].properties.FloorName.value = 'Lobby';
  const lifted = settleStops(named, moveParts(named, new Set([low]), shift(0, 1000)).blueprint);
  expect(stopsOf(lifted)).toEqual([[[low, 'Lobby'], [high, '28m']]]);
  const other = addPart(named, stop, at(1600, 0, 0)).blueprint;
  expect(shaft(settleStops(named, other))).toBe(shaft(named));
});

it('changes the name, icon and color of a floor, and the music, and saves them', () => {
  const { blueprint, ids: [id, low, high] } = build(2800) as { blueprint: Blueprint; ids: [string, string, string] };
  const white = [1, 1, 1, 1];
  const start = { id, song: 0, floors: [{ id: low, name: '0m', icon: -1, color: white }, { id: high, name: '28m', icon: -1, color: white }] };
  for (const part of [id, low, high]) expect(elevatorOf(blueprint, part)).toEqual(start);
  expect(elevatorOf(blueprint, 'other')).toBeUndefined();
  expect(setElevator(blueprint, low, { song: 0, floor: { id: low, name: '0m' } })).toBe(blueprint);

  for (const saveVersion of [52, 60]) {
    const base = createBlueprint('Floors', 3);
    const old = blueprintIO.read(blueprintIO.write({ ...base, header: { ...base.header, saveVersion }, objects: blueprint.objects }));
    const named = setElevator(old, low, { floor: { id: low, name: ' Löbby ' } });
    const set = setElevator(named, high, { song: 7, floor: { id: high, icon: 12, color: [0.5, 0, 2, 1] } });
    const odd = { floor: { id: high, color: [0.3, 0.1, 0.7, 1] } };
    const colored = setElevator(set, high, odd);
    expect(setElevator(colored, high, odd)).toBe(colored);
    const saved = blueprintIO.read(blueprintIO.write(set));
    const now = { id, song: 7, floors: [{ id: low, name: 'Löbby', icon: -1, color: white }, { id: high, name: '28m', icon: 12, color: [0.5, 0, 2, 1] }] };
    expect(elevatorOf(saved, id)).toEqual(now);
    expect(Object.keys(shaft(saved).properties).slice(0, 3)).toEqual(['mHeight', 'mFloorStopInfos', 'mSongID']);
    // Nobody edited the other floors, and moving a stop keeps what is set.
    const back = setElevator(setElevator(saved, id, { song: 0 }), id, { floor: { id: low, name: '' } });
    expect(elevatorOf(back, id)!.floors[0]!.name).toBe('0m');
    expect(shaft(back).properties).not.toHaveProperty('mSongID');
    const lifted = settleStops(saved, moveParts(saved, new Set([high]), shift(0, -400)).blueprint);
    expect(elevatorOf(lifted, id)).toEqual({ ...now, floors: [now.floors[0], { ...now.floors[1], name: '24m' }] });
  }
});

it('refuses to leave a stop without its elevator, and two at one height', () => {
  const { ids: [id, low, high], blueprint: built } = build(1200);
  const history = new History(built);
  const refuses = (edited: Blueprint, message: RegExp) => {
    expect(() => history.commit(edited)).toThrow(message);
    expect(history.blueprint).toBe(built);
  };
  const by = (y: number, z = 0) => translationOnly({ x: 0, y, z });
  const top = new Set([high!]);
  refuses(moveParts(built, top, by(800)).blueprint, /without its elevator/);
  refuses(duplicateParts(built, top, by(800)).blueprint, /without its elevator/);
  refuses(moveParts(built, new Set([id!]), by(800)).blueprint, /without its elevator/);
  refuses(duplicateParts(built, top, by(0)).blueprint, /already an elevator stop/);
  refuses(moveParts(built, top, by(0, -1200)).blueprint, /already an elevator stop/);

  history.commit(moveParts(built, top, by(0, -300)).blueprint);
  expect(names(history.blueprint)).toEqual(['0m', '9m']);
  history.commit(duplicateParts(history.blueprint, new Set([id!, low!, high!]), by(1600)).blueprint);
  history.commit(removeParts(history.blueprint, top));
  expect(partsOf(history.blueprint)).toHaveLength(5);
});

it('lets a file keep a stop that had no elevator, and lets it be put right', () => {
  const { ids: [id, , high], blueprint: built } = build(1200);
  const lost = moveParts(built, new Set([high!]), translationOnly({ x: 0, y: 800, z: 0 })).blueprint;
  const start = settleStops(built, lost);
  const history = new History(start);
  history.commit(moveParts(start, new Set([high!]), translationOnly({ x: 100, y: 0, z: 0 })).blueprint);
  history.commit(moveParts(history.blueprint, new Set([high!]), translationOnly({ x: -100, y: -800, z: 0 })).blueprint);
  expect(shaft(history.blueprint).instanceName).toBe(id);
  expect(names(history.blueprint)).toEqual(['0m', '12m']);
});
