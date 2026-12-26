import { expect, it } from 'vitest';
import { OPTION_LIMITS, optionsOf, readSign, RULES, setOptions, setSign, setSplitter, splitterOf, type PartOptions } from '../augment';
import { withUpdatedHeader } from '../blueprint/costs';
import { createBlueprint } from '../blueprint/create';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { items } from '../catalog';
import { elevatorOf, elevatorParts, setElevator, settleElevatorPower, withStops } from '../editor/elevators';
import { PartLibrary } from '../editor/library';
import { yaw } from '../editor/math';
import { addPart } from '../editor/operations';
import { settlePlatforms } from '../editor/platforms';
import { settingOf } from '../editor/setting';
import { checkFiles } from './check';

// What the screens that open with E can set, judged as if the game had saved it.

const library = new PartLibrary();
library.learnSamples();

const empty = createBlueprint('Settings', 3);
const files = (blueprint: Blueprint) => blueprintIO.write(inGameOrder(withUpdatedHeader(settlePlatforms(empty, blueprint))));

/** One of each part that has this, in a row. */
function withEach(has: (part: SaveEntity) => unknown): { blueprint: Blueprint; ids: Set<string> } {
  const blueprint = library.all().filter(({ part }) => has(part)).reduce(
    (all, template, i) => addPart(all, template, { translation: { x: i * 1000, y: 0, z: 0 }, rotation: yaw(0), scale3d: { x: 1, y: 1, z: 1 } }).blueprint,
    empty,
  );
  return { blueprint, ids: new Set(getParts(blueprint).filter(has).map(({ instanceName }) => instanceName)) };
}

it.each<PartOptions>([
  { priorities: [2, 0, 1], flow: 0, isOn: true, tag: 'Ä name', group: 8, isLoading: false, replacesFuel: true, color: 6, intensity: 10, isNightOnly: true, isPaused: true, door: 2, name: 'Ä name' },
  { priorities: [1, 1, 0], flow: OPTION_LIMITS.flow - 0.1, isOn: false, tag: '', group: 1, isLoading: true, replacesFuel: true, color: 0, intensity: 45, isNightOnly: false, isPaused: false, door: 1, name: '' },
  { priorities: [0, 0, 0], flow: 33.3, isOn: true, tag: 'x', group: 0, isLoading: false, replacesFuel: false, color: 1, intensity: 100, isNightOnly: false, isPaused: true, door: 0, name: 'x' },
])('sets the options %j', (change) => {
  const { blueprint, ids } = withEach(optionsOf);
  expect(ids.size).toBeGreaterThan(5);
  const once = files(setOptions(blueprint, ids, change).blueprint);
  expect(checkFiles(once)).toEqual([]);
  // The same again on what was read, set to something else in between.
  const between = setOptions(blueprintIO.read(once), ids, { priorities: [0, 2, 2], flow: 5, isOn: !change.isOn, tag: 'other', group: 3, isLoading: !change.isLoading, replacesFuel: !change.replacesFuel, color: 3, intensity: 70, isNightOnly: !change.isNightOnly, isPaused: !change.isPaused, door: (change.door! + 1) % 3, name: 'other' }).blueprint;
  const twice = files(setOptions(between, ids, change).blueprint);
  expect(checkFiles(twice)).toEqual([]);
  for (const part of getParts(blueprintIO.read(twice)).filter(optionsOf)) expect(change).toMatchObject(optionsOf(part)!);
});

it('sets what splitters let through', () => {
  const { blueprint, ids } = withEach(splitterOf);
  expect(ids.size).toBe(4);
  const many = items.filter(({ form }) => (form ?? 'solid') === 'solid').slice(0, 70).map(({ path }) => path);
  let next = blueprint;
  for (const [output, wanted] of [[2, [RULES[3].path]], [1, many], [0, []]] as const) {
    next = setSplitter(next, ids, output, wanted).blueprint;
    expect(checkFiles(files(next))).toEqual([]);
  }
});

it('sets what signs show', () => {
  const { blueprint, ids } = withEach(readSign);
  expect(ids.size).toBeGreaterThan(8);
  const change = { texts: { Name: 'Ä "B"\nC' }, icons: { Icon: 1 }, foreground: [0, 8, 10, 1] as [number, number, number, number], glow: 0, gloss: 1 };
  expect(checkFiles(files(setSign(blueprint, ids, change).blueprint))).toEqual([]);
});

it('sets the floors and music of an elevator', () => {
  const template = (name: string) => library.all().find(({ typePath }) => typePath.endsWith(`.${name}_C`))!;
  const elevator = template('Build_Elevator');
  const parts = elevatorParts(settingOf(elevator.typePath)!.save(elevator, 1200), template('Build_ElevatorFloorStop'), { translation: { x: 0, y: 0, z: 0 }, rotation: yaw(0), scale3d: { x: 1, y: 1, z: 1 } }, 1200, 0);
  const built = parts.reduce((all, [part, place]) => addPart(all, part, place).blueprint, empty);
  const [id, low, high] = getParts(built).map(({ instanceName }) => instanceName) as [string, string, string];
  const old = blueprintIO.read(files(settleElevatorPower(empty, withStops(built, id, [low, high]))));
  const floor = { id: low, name: 'Ä "B"', icon: 195, color: [0.5, 0.25, 0, 1] };
  const saved = files(setElevator(old, id, { song: 11, floor }));
  expect(checkFiles(saved)).toEqual([]);
  expect(elevatorOf(blueprintIO.read(saved), id)).toMatchObject({ song: 11, floors: [floor, { id: high, name: '12m' }] });
});

it('sets all of it in older files too, and leaves it out of new parts', () => {
  const { blueprint, ids } = withEach((part) =>
    // The parser can't write the inventories of these two samples as an older version.
    !/Build_(SmelterMk1|OilRefinery)_C$/.test(part.typePath) && (optionsOf(part) ?? splitterOf(part) ?? readSign(part)));
  const old = blueprintIO.read(files({ ...blueprint, header: { ...blueprint.header, saveVersion: 52 } }));
  const change = { priorities: [2, 0, 1], flow: 42, isOn: true, tag: 'x', group: 8, isLoading: false, replacesFuel: true, color: 6, intensity: 10, isNightOnly: true, isPaused: true, door: 2, name: 'x' };
  const options = setOptions(old, ids, change).blueprint;
  const splitters = setSplitter(options, ids, 1, [RULES[3].path]).blueprint;
  const set = blueprintIO.read(files(setSign(splitters, ids, { texts: { Name: 'x' }, glow: 0 }).blueprint));
  const seen = getParts(set).map((part) => {
    if (optionsOf(part)) expect(change).toMatchObject(optionsOf(part)!);
    if (splitterOf(part)) expect(splitterOf(part)!.outputs[1]).toEqual([RULES[3].path]);
    if (readSign(part)) expect(readSign(part)).toMatchObject({ glow: 0 });
    return part.typePath;
  });
  expect(seen).toHaveLength(ids.size);

  const learned = (blueprint: Blueprint) => {
    const own = new PartLibrary();
    own.learn(blueprint);
    return Object.fromEntries(own.all(blueprint).filter(({ typePath }) => seen.includes(typePath)).map(({ typePath, part }) => [typePath, Object.keys(part.properties).sort()]));
  };
  expect(learned(set)).toEqual(learned(old));
});
