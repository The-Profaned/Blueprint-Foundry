import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { changeRecipe, clockOf, isMachine, mirrorParts, recipeOf, recipesFor, repeatParts, setClock } from '../augment';
import { createBlueprint } from '../blueprint/create';
import { withUpdatedHeader } from '../blueprint/costs';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import { newPart, newPartTypes } from '../blueprint/parts';
import { swatchPath } from '../blueprint/swatches';
import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { duplicateParts, moveParts, removeParts, addPart, withOwn, type PartTemplate } from '../editor/operations';
import { elevatorParts } from '../editor/elevators';
import { NO_ROTATION, toLocal, toWorld, translationOnly, yaw, ZERO } from '../editor/math';
import { paintPart } from '../editor/paint';
import { PartLibrary } from '../editor/library';
import { settingOf } from '../editor/setting';
import { settle } from '../editor/settle';
import { onSlope, toPlacedParts } from '../rules';
import { checkFiles } from './check';

// What was learned from saved worlds: that new parts have it, that edits keep it, and that the checker sees when it is wrong.

const library = new PartLibrary();
library.learnSamples();
const empty = createBlueprint('Worlds', 3);
const template = (name: string) => library.all(empty).find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!;
const add = (blueprint: Blueprint, part: string | PartTemplate, x = 0, y = 0, turn = 0, z = 0) => {
  const at = { translation: { x, y, z }, rotation: yaw(turn), scale3d: { x: 1, y: 1, z: 1 } };
  const { blueprint: after, ids } = addPart(blueprint, typeof part === 'string' ? template(part) : part, at);
  return { blueprint: settle(blueprint, after), id: ids[0]! };
};
const loadSample = (name: string) => {
  const [sbp, sbpcfg] = ['sbp', 'sbpcfg'].map((ending) => readFileSync(join(import.meta.dirname, '../blueprint/fixtures', `${name}.${ending}`))) as [Buffer, Buffer];
  return { name, sbp, sbpcfg };
};
const problems = (blueprint: Blueprint) => checkFiles(blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint))));
const get = (blueprint: Blueprint, id: string): any => blueprint.objects.find(({ instanceName }) => instanceName === id);
const names = (list: any): string[] => (list?.values ?? []).map(({ pathName }: { pathName: string }) => pathName.split('.').pop());
/** What the checker says after this change to one object. */
const broken = (blueprint: Blueprint, id: string, change: (properties: any) => void): string => {
  const copy = structuredClone(blueprint);
  change(get(copy, id).properties);
  return problems(copy).join('\n');
};

it.each<[string, string, (properties: any) => void, RegExp]>([
  ['StorageContainerMk1', 'StorageInventory', (p) => p.mInventoryStacks.values.pop(), /23 of 24 slots/],
  ['GeneratorCoal', 'FuelInventory', (p) => { p.mArbitrarySlotSizes.values[1] = 0; }, /its slots hold 0,0/],
  ['TrainDockingStation', 'inventory', (p) => { delete p.mAllowedItemDescriptors; }, /0 of 48 slots/],
  ['ConveyorAttachmentSplitterSmart', 'StorageInventory', (p) => { delete p.mInventoryStacks; }, /0 of 9 slots/],
  ['ConveyorAttachmentSplitterProgrammable', '', (p) => { delete p.mSavedDirections; }, /directions/],
  ['ConveyorAttachmentMergerPriority', '', (p) => { delete p.mInputPriorities; }, /0 priorities/],
  ['RadarTower', 'InventoryPotential', (p) => { delete p.mArbitrarySlotSizes; }, /sizes for power shards/],
  ['Valve', '', (p) => { delete p.mInventoryPotential; }, /should name nothing/],
  ['PowerTower', 'PowerConnection', (p) => { delete p.mHiddenConnections; }, /doesn't name PowerTowerConnection/],
  ['OilRefinery', 'InputInventory', (p) => { for (const list of ['mInventoryStacks', 'mArbitrarySlotSizes', 'mAllowedItemDescriptors']) p[list].values.pop(); }, /1 slots for 2 inputs/],
  ['TrainStation', '', (p) => { p.mRailroadTrack.value.pathName = ''; }, /names nothing/],
])('sees what is wrong with a new %s (%s)', (name, component, change, problem) => {
  const { blueprint, id } = add(empty, name);
  expect(problems(blueprint)).toEqual([]);
  expect(broken(blueprint, component ? `${id}.${component}` : id, change)).toMatch(problem);
});

it('lets signals name the tracks that meet at their place', () => {
  // The tracks of platforms, which are as good as any: B goes on from A at x = 800.
  let made = add(empty, 'TrainStation');
  made = add(made.blueprint, 'TrainDockingStation', 1600);
  const signal = add(made.blueprint, 'RailroadBlockSignal', 800);
  const control = add(signal.blueprint, 'RailroadSwitchControl', 800, 0, 180);
  const end = (x: number) => {
    const track = getParts(control.blueprint).find((part) => part.typePath.includes('TrackIntegrated') && Math.abs(part.transform.translation.x - x) < 1)!;
    return track.instanceName;
  };
  const { mGuardedConnections, mObservedConnections } = get(control.blueprint, signal.id).properties;
  // The station's track starts at 800 and goes back. The platform's starts at 2400 and ends at 800.
  expect(mGuardedConnections.values.map((ref: any) => ref.pathName)).toEqual([`${end(800)}.TrackConnection0`]);
  expect(mObservedConnections.values.map((ref: any) => ref.pathName)).toEqual([`${end(2400)}.TrackConnection1`]);
  // No track parts there, so there is nothing to control. tracks.test.ts has the ones that stay.
  expect(get(control.blueprint, control.id)).toBeUndefined();
  expect(problems(control.blueprint)).toEqual([]);
  expect(broken(control.blueprint, signal.id, (p) => { p.mObservedConnections.values = []; })).toMatch(/mObservedConnections/);

  const platform = made.id;
  const left = settle(control.blueprint, removeParts(control.blueprint, new Set([platform])));
  expect(get(left, signal.id).properties.mObservedConnections.values).toEqual([]);
  expect(problems(left)).toEqual([]);
  const turned = settle(left, moveParts(left, new Set([signal.id]), { pivot: { x: 800, y: 0, z: 0 }, rotation: yaw(180), translation: ZERO }).blueprint);
  expect(get(turned, signal.id).properties.mGuardedConnections.values).toEqual([]);
  expect(names(get(turned, signal.id).properties.mObservedConnections)).toEqual(['TrackConnection0']);
  expect(problems(turned)).toEqual([]);
});

/** An elevator whose upper stop is 12 m up. */
const withHeight = (part: PartTemplate): PartTemplate => settingOf(part.typePath)!.save(part, 1200);

it('joins the power of an elevator and its stops', () => {
  const parts = elevatorParts(withHeight(template('Elevator')), template('ElevatorFloorStop'), { translation: ZERO, rotation: NO_ROTATION, scale3d: { x: 1, y: 1, z: 1 } }, 1200, 0);
  let built = empty;
  const ids: string[] = [];
  for (const [part, at] of parts) {
    const added = addPart(built, part, at);
    built = added.blueprint;
    ids.push(added.ids[0]!);
  }
  built = settle(empty, built);
  expect(problems(built)).toEqual([]);
  const own = `${ids[0]}.PowerConnection `;
  expect(get(built, own).properties.mHiddenConnections.values).toHaveLength(2);
  expect(names(get(built, `${ids[1]}.PowerInput`).properties.mHiddenConnections)).toEqual(['PowerConnection ']);
  expect(broken(built, own, (p) => p.mHiddenConnections.values.pop())).toMatch(/those of its stops/);

  const copied = settle(built, duplicateParts(built, withOwn(built, new Set([ids[0]!])), translationOnly({ x: 0, y: 1600, z: 0 })).blueprint);
  expect(problems(copied)).toEqual([]);
  const shorter = settle(built, removeParts(built, new Set([ids[2]!])));
  expect(get(shorter, own).properties.mHiddenConnections.values).toHaveLength(1);
  expect(problems(shorter)).toEqual([]);
});

it('leaves what a splitter or sign was set to out of new ones', () => {
  const own = new PartLibrary();
  const rule = { type: 'ArrayProperty', name: 'mSortRules', propertyTagType: { name: 'ArrayProperty', children: [] }, values: [] };
  const { blueprint, id } = add(empty, 'ConveyorAttachmentSplitterSmart');
  const set = structuredClone(blueprint);
  get(set, id).properties.mSortRules = rule;
  own.learn(set);
  expect(own.all(set).find(({ typePath }) => typePath.endsWith('SplitterSmart_C'))!.part.properties).not.toHaveProperty('mSortRules');

  const sign = add(empty, 'StandaloneWidgetSign_Square');
  const fresh = Object.keys(get(sign.blueprint, sign.id).properties);
  const shown = structuredClone(sign.blueprint);
  get(shown, sign.id).properties.mEmissive = { type: 'FloatProperty', name: 'mEmissive', propertyTagType: { name: 'FloatProperty', children: [] }, value: 3 };
  own.learn(shown);
  expect(Object.keys(own.all(shown).find(({ typePath }) => typePath.endsWith('WidgetSign_Square_C'))!.part.properties)).toEqual(fresh);
});

it('keeps settings that are on through every change', () => {
  // The parser reads all of them as off. The real value is in the flags.
  const on = { type: 'BoolProperty', name: 'mIsProductionPaused', propertyTagType: { name: 'BoolProperty', children: [] }, flags: 16, value: true };
  const name = newPartTypes().find((path) => path.endsWith('SmelterMk1_C'))!;
  const start = add(empty, newPart(name) as PartTemplate);
  get(start.blueprint, start.id).properties.mIsProductionPaused = on;
  const read = (blueprint: Blueprint) => blueprintIO.read(blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint))));
  const saved = read(start.blueprint);
  const ids = new Set([start.id]);
  const move = translationOnly({ x: 1600, y: 0, z: 0 });
  const results: [Blueprint, number][] = [
    [saved, 1],
    [moveParts(saved, ids, move).blueprint, 1],
    [duplicateParts(saved, ids, move).blueprint, 2],
    [mirrorParts(saved, { ids, axis: 'x', at: 3000, copy: true }).blueprint, 2],
    [repeatParts(saved, { ids, step: { x: 1600, y: 0, z: 0 }, count: 2 }).blueprint, 2],
  ];
  for (const [blueprint, count] of results) {
    const paused = getParts(read(settle(saved, blueprint))).map((part: any) => part.properties.mIsProductionPaused);
    expect(paused).toHaveLength(count);
    for (const property of paused) expect(property).toMatchObject({ value: true, flags: 16 });
  }
});

it('can save older files after a change that adds a list', () => {
  // Before version 53, a list says again what is in it, and a byte names its kind. Without that the file could no longer be saved.
  const { blueprint, id } = add(empty, newPart(newPartTypes().find((path) => path.endsWith('SmelterMk1_C'))!) as PartTemplate);
  const old = blueprintIO.read(blueprintIO.write({ ...blueprint, header: { ...blueprint.header, saveVersion: 52 } }));
  const fast = paintPart(setClock(old, new Set([id]), { percent: 150, sloops: 1 }).blueprint, id, swatchPath('Slot5'));
  const again = blueprintIO.read(blueprintIO.write(fast));
  expect(clockOf(again, id)).toMatchObject({ percent: 150, shards: 1, sloops: 1 });
  expect(get(again, id).properties.mColorSlot.value.value).toBe(5);
  const { mInventoryStacks } = get(again, `${id}.InventoryPotential`).properties;
  expect(mInventoryStacks.structTag).toMatchObject({ subtype: 'InventoryStack', propertyName: 'mInventoryStacks' });
  expect(mInventoryStacks.structTag.binarySize).toBeGreaterThan(400);
});

it('empties the pipes of a machine with a new recipe the way the game saves them', () => {
  const sample = blueprintIO.read(loadSample('Refinery pair'));
  const refinery = getParts(sample).find(({ typePath }) => typePath.includes('OilRefinery'))!;
  const filled = (blueprint: Blueprint) => blueprint.objects.filter(({ properties }) => properties.mFluidBox).length;
  const recipe = recipesFor(refinery.typePath).find(({ path }) => path !== recipeOf(refinery)!.path)!;
  const changed = changeRecipe(sample, new Set([refinery.instanceName]), recipe.path).blueprint;
  expect(filled(changed)).toBeLessThan(filled(sample));
  expect(problems(settle(sample, changed))).toEqual([]);
});

it('saves sloped railings with the recipe of the level one, also mirrored', () => {
  let made = empty;
  const names = [1, 2, 4].flatMap((rise) => [`FenceRamp_8x${rise}_L`, `FenceRamp_8x${rise}_R`, `SM_RailingRamp_8x${rise}_01`]);
  names.forEach((name, i) => (made = add(made, name, (i % 3) * 600, Math.floor(i / 3) * 1000 - 1000).blueprint));
  const { blueprint: mirrored } = mirrorParts(made, { axis: 'x', at: 0 });
  const kinds = (blueprint: Blueprint) => getParts(blueprint).map(({ typePath, properties }) => `${typePath.split('.').pop()} ${properties.mBuiltWithRecipe.value.pathName.split('.').pop()}`).sort();
  expect(kinds(made)).toContain('Build_FenceRamp_8x2_L_C Recipe_Fence_01_C');
  expect(kinds(made)).toContain('Build_SM_RailingRamp_8x4_01_C Recipe_Railing_01_C');
  // Every kind is there in both versions, so its mirror image has the same ones.
  expect(kinds(mirrored)).toEqual(kinds(made));
  for (const blueprint of [made, mirrored]) expect(checkFiles(blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint))))).toEqual([]);
});

it.each(['Fence_01', 'Railing_01'])('mirrors a ramp together with its sloped %s', (railing) => {
  const { typePath: level } = template(railing);
  for (const axis of ['x', 'y'] as const)
    for (const side of [-1, 1])
      for (const turn of [90, 270]) {
        const ramp = add(empty, 'Ramp_8x2_01', 400, 800, 0, 100);
        const at = { translation: { x: 400, y: 800 + side * 400, z: 0 }, rotation: yaw(turn), scale3d: { x: 1, y: 1, z: 1 } };
        const sloped = onSlope({ typePath: level, transform: at }, toPlacedParts(ramp.blueprint))!;
        const { blueprint } = addPart(ramp.blueprint, library.all(empty).find(({ typePath }) => typePath === sloped.typePath)!, sloped.transform);
        const { blueprint: mirrored } = mirrorParts(blueprint, { axis, at: 0 });
        /** Where the high end is in the ramp's own space, and whether the thick side is outside. */
        const seen = (source: Blueprint) => {
          const [host, own] = ['Ramp_', 'Ramp_8x2_'].map((name, i) => getParts(source).find(({ typePath }) => typePath.includes('/Fence/') === Boolean(i) && typePath.includes(name))!) as [SaveEntity, SaveEntity];
          const front = /_R_C$/.test(own.typePath) ? -1 : 1;
          const [high, thick] = [{ x: 0, y: 400, z: 200 }, { x: front * 10, y: 0, z: 0 }].map((point) => toLocal(host.transform, toWorld(own.transform, point))) as [Vec3, Vec3];
          return { high: [high.x, Math.abs(high.y), high.z].map((value) => Math.round(value)), isOutside: Math.abs(thick.y) > 400 };
        };
        expect(seen(blueprint).high).toEqual([-400, 400, 100]);
        // A modern railing is the same on both sides.
        expect(seen(mirrored)).toEqual(railing === 'Fence_01' ? seen(blueprint) : { ...seen(blueprint), isOutside: expect.any(Boolean) });
      }
});

it('keeps a slot for every input of a machine, whatever the recipe takes', () => {
  for (const made of library.all(empty).filter(({ typePath }) => isMachine(typePath))) {
    const { typePath } = made;
    const { blueprint, id } = add(empty, made);
    const slots = (now: Blueprint) => get(now, `${id}.InputInventory`).properties.mInventoryStacks.values.length;
    for (const { path } of recipesFor(typePath)) {
      const changed = changeRecipe(blueprint, undefined, path).blueprint;
      expect(slots(changed)).toBe(slots(blueprint));
      expect(problems(changed)).toEqual([]);
    }
  }
});

it('gives new pipes no network number, which the game hands out itself', () => {
  for (const { components } of library.all(empty)) for (const { properties } of components) expect(properties).not.toHaveProperty('mPipeNetworkID');
});
