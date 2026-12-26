import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO } from '../blueprint/io';
import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { distance, rotate, toWorld, yaw } from '../editor/math';
import { isPart, isWire, removeParts, wirePoints } from '../editor/operations';
import { designerSize, rules, toPlacedParts } from '../rules';
import { newPart, newPartTypes } from '../blueprint/parts';
import { joinTouching, solidParts } from './connections';
import feetPlaces from './data/feet.json';
import { connectionsOf } from './gameData';
import { changeRecipe, changeTier, mirrorForm, mirrorParts, recipeOf, recipesFor, repeatParts, suggestStep, TIER_FAMILIES } from './index';

const FIXTURES = new URL('../blueprint/fixtures/', import.meta.url);
const names = readdirSync(FIXTURES)
  .filter((file) => file.endsWith('.sbp'))
  .map((file) => file.slice(0, -4));
const load = (name: string): Blueprint => {
  const bytes = (extension: string) => new Uint8Array(readFileSync(new URL(`${encodeURIComponent(name)}.${extension}`, FIXTURES)));
  return blueprintIO.read({ name, sbp: bytes('sbp'), sbpcfg: bytes('sbpcfg') });
};
const samples = names.map((name) => [name, load(name)] as const);
const sample = (start: string) => samples.find(([name]) => name.startsWith(start))![1];

/** Feet without a partner on the other side, by the heights that the test gives them. */
const UNEVEN: Record<string, number[]> = { Build_GeneratorBiomass_Automated_C: [-30], Build_FrackingSmasher_C: [-30] };

const joints = (blueprint: Blueprint): string[] =>
  blueprint.objects
    .flatMap(({ instanceName, properties }) => {
      const other = properties.mConnectedComponent?.value?.pathName;
      return other ? [`${instanceName} > ${other}`] : [];
    })
    .sort();

/** Takes every belt and pipe joint apart, to see whether the geometry alone puts them back. */
function unjoined(blueprint: Blueprint): Blueprint {
  const objects = structuredClone(blueprint.objects);
  for (const { properties } of objects)
    if (properties.mConnectedComponent) properties.mConnectedComponent.value = { levelName: '', pathName: '' };
  return { ...blueprint, objects };
}
const everything = (blueprint: Blueprint) => new Set(solidParts(blueprint).map(({ instanceName }) => instanceName));

/** The invariants of every edit: names are unique, references resolve, and the file reads back. */
function expectSound(blueprint: Blueprint): void {
  const known = new Set(blueprint.objects.map(({ instanceName }) => instanceName));
  expect(known.size).toBe(blueprint.objects.length);
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return;
    if ('pathName' in value && typeof value.pathName === 'string' && value.pathName.startsWith('Persistent_Level:'))
      expect(known).toContain(value.pathName);
    Object.values(value).forEach(visit);
  };
  for (const object of blueprint.objects) {
    if (isPart(object)) object.components.forEach(visit);
    else expect(known).toContain(object.parentEntityName);
    visit(object.properties);
    visit(object.specialProperties);
  }
  const { objects } = blueprintIO.read(blueprintIO.write(blueprint));
  expect(objects.map(({ instanceName }) => instanceName)).toEqual([...blueprint.objects.map(({ instanceName }) => instanceName)]);
}

function errors(blueprint: Blueprint): string[] {
  const parts = toPlacedParts(blueprint);
  const { designerDimension } = blueprint.header as unknown as { designerDimension: Vec3 };
  return rules
    .check(parts, { parts: [], catalog, designerSize: designerSize(designerDimension) })
    .filter(({ severity }) => severity === 'error')
    .map(({ message }) => message);
}

/** How far the worst power line end is from the connection it belongs to. */
function worstWireGap(blueprint: Blueprint): number {
  const parts = new Map(solidParts(blueprint).map((part) => [part.instanceName, part]));
  let worst = 0;
  for (const wire of blueprint.objects) {
    const special = wire.specialProperties;
    if (!isPart(wire) || special.type !== 'PowerLineSpecialProperties') continue;
    [special.source, special.target].forEach(({ pathName }, i) => {
      const dot = pathName.lastIndexOf('.');
      const part = parts.get(pathName.slice(0, dot))!;
      const point = connectionsOf(part.typePath).find(({ name }) => name === pathName.slice(dot + 1))!;
      worst = Math.max(worst, distance(toWorld(part.transform, point.position), wirePoints(wire)![i]!));
    });
  }
  return worst;
}

describe('connection data', () => {
  it.each(samples)('puts the joints of "%s" back from positions alone', (_, blueprint) => {
    expect(joints(joinTouching(unjoined(blueprint), everything(blueprint)))).toEqual(joints(blueprint));
  });
  it.each(samples)('has the power connections of "%s" where its lines end', (_, blueprint) => {
    expect(worstWireGap(blueprint)).toBeLessThan(1);
  });
});

describe('changeTier', () => {
  it.each(samples)('changes "%s" to every tier and back', (_, blueprint) => {
    for (const { id, tiers } of TIER_FAMILIES) {
      const paths = new Set(tiers.map(({ typePath }) => typePath));
      for (const { mark, typePath, recipePath } of tiers) {
        const { blueprint: changed, notes } = changeTier(blueprint, undefined, id, mark);
        const left = solidParts(changed).filter((part) => paths.has(part.typePath) && part.typePath !== typePath);
        expect(left.length).toBe(notes.flatMap(({ partIds }) => partIds).length);
        if (changed === blueprint) continue;
        expectSound(changed);
        expect(errors(changed)).toEqual([]);
        expect(joints(changed).length).toBe(joints(blueprint).length);
        expect(worstWireGap(changed)).toBeLessThan(1);
        expect(changed.header.recipeReferences.map(({ pathName }) => pathName)).toContain(recipePath);
      }
    }
  });

  it('only touches the chosen parts', () => {
    const blueprint = sample('2-3');
    const belt = solidParts(blueprint).find(({ typePath }) => typePath.includes('ConveyorBeltMk4'))!;
    const { blueprint: changed, ids } = changeTier(blueprint, new Set([belt.instanceName]), 'belt', 6);
    expect(ids).toHaveLength(1);
    // The belt and its two ends are new, and what they join points at them.
    const same = new Set(blueprint.objects);
    expect(changed.objects.filter((object) => !same.has(object)).length).toBeLessThan(6);
    expect(solidParts(changed).filter(({ typePath }) => typePath.includes('ConveyorBeltMk6'))).toHaveLength(1);
    expect(solidParts(changed).filter(({ typePath }) => typePath.includes('ConveyorBeltMk4'))).toHaveLength(5);
  });
});

describe('changeRecipe', () => {
  const smelters = sample('Smelter');
  const iron = recipeOf(solidParts(smelters).find(({ typePath }) => typePath.includes('Smelter'))!)!;

  it('sets another recipe, and setting the old one gives back what the game saved', () => {
    const smelter = '/Game/FactoryGame/Buildable/Factory/SmelterMk1/Build_SmelterMk1.Build_SmelterMk1_C';
    const copper = recipesFor(smelter).find(({ name }) => name === 'Copper Ingot')!;
    const { blueprint: changed, ids, notes } = changeRecipe(smelters, undefined, copper.path);
    expect(ids).toHaveLength(3);
    expect(notes).toEqual([]);
    expectSound(changed);
    const slots = changed.objects.filter(({ instanceName }) => /Smelter.*(In|Out)putInventory$/.test(instanceName));
    expect(slots).toHaveLength(6);
    expect(JSON.stringify(slots)).not.toContain('Iron');
    expect(changeRecipe(changed, undefined, iron.path).blueprint).toEqual(smelters);
  });

  it('gives back the refinery slots the game saved, fluid room included', () => {
    const fuel = sample('Refinery');
    const refinery = solidParts(fuel).find(({ typePath }) => typePath.includes('OilRefinery'))!;
    const old = recipeOf(refinery)!;
    const plastic = recipesFor(refinery.typePath).find(({ name }) => name === 'Plastic')!;
    const { blueprint: changed, notes } = changeRecipe(fuel, undefined, plastic.path);
    expectSound(changed);
    expect(notes.map(({ message }) => message)).toEqual([
      'Plastic takes in no solid items, so the attached belt has nothing to do.',
      'Plastic puts out 1 fluid, but 0 pipes are attached for that.',
    ]);
    const back = changeRecipe(changed, undefined, old.path).blueprint;
    const slots = ({ objects }: Blueprint) => objects.filter(({ instanceName }) => /(In|Out)putInventory$/.test(instanceName));
    expect(slots(back)).toEqual(slots(fuel));
  });
});

describe('mirrorParts', () => {
  it('never gives two connections of any part the same name', () => {
    for (const { typePath } of catalog.all()) {
      const form = mirrorForm(typePath);
      if ('swaps' in form) expect(new Set(form.swaps.values()).size).toBe(form.swaps.size);
    }
  });

  it.each(samples)('mirrors "%s", or says why not', (name, blueprint) => {
    for (const axis of ['x', 'y'] as const) {
      const { blueprint: mirrored, notes } = mirrorParts(blueprint, { axis, at: 0 });
      const cannot = name.startsWith('Refinery') || name.startsWith('Hyper');
      expect(notes.some(({ severity }) => severity === 'blocked')).toBe(cannot);
      if (cannot) {
        expect(mirrored).toBe(blueprint);
        continue;
      }
      expectSound(mirrored);
      expect(errors(mirrored)).toEqual([]);
      expect(joints(mirrored).length).toBe(joints(blueprint).length);
      expect(joints(joinTouching(unjoined(mirrored), everything(mirrored)))).toEqual(joints(mirrored));
      expect(worstWireGap(mirrored)).toBeLessThan(1);

      const twice = mirrorParts(mirrored, { axis, at: 0 }).blueprint;
      expect(joints(twice)).toEqual(joints(blueprint));
      solidParts(twice).forEach((part, i) => {
        const before = solidParts(blueprint)[i]!;
        expect(distance(part.transform.translation, before.transform.translation)).toBeLessThan(0.001);
        for (const tip of [{ x: 100, y: 0, z: 0 }, { x: 0, y: 100, z: 0 }])
          expect(distance(rotate(part.transform.rotation, tip), rotate(before.transform.rotation, tip))).toBeLessThan(0.001);
      });
    }
  });

  it('puts a ramp down facing the other way', () => {
    const frame = sample('Beam');
    const isRamp = ({ typePath }: { typePath: string }) => typePath.includes('Ramp_');
    const heading = (blueprint: Blueprint) =>
      solidParts(blueprint).filter(isRamp).map(({ transform }) => rotate(transform.rotation, { x: 1, y: 0, z: 0 }));
    const before = heading(frame);
    heading(mirrorParts(frame, { axis: 'y', at: 0 }).blueprint).forEach((after, i) => {
      expect(after.y).toBeCloseTo(-before[i]!.y, 4);
      expect(after.x).toBeCloseTo(before[i]!.x, 4);
      expect(after.z).toBeCloseTo(before[i]!.z, 4);
    });
  });

  it('leaves out what cannot be mirrored when asked to', () => {
    const fuel = sample('Refinery');
    const { blueprint: changed, notes } = mirrorParts(fuel, { axis: 'x', at: 0, skipBlocked: true });
    expect(notes[0]).toMatchObject({ severity: 'blocked' });
    expect(notes[0]!.partIds).toHaveLength(2);
    expectSound(changed);
    const refineries = (blueprint: Blueprint) => solidParts(blueprint).filter(({ typePath }) => typePath.includes('OilRefinery'));
    expect(refineries(changed).map(({ transform }) => transform)).toEqual(refineries(fuel).map(({ transform }) => transform));
  });

  it('adds a mirrored copy and keeps the original', () => {
    const balancer = sample('2-3');
    const { blueprint: changed, ids } = mirrorParts(balancer, { axis: 'x', at: 1200, copy: true });
    expectSound(changed);
    expect(ids).toHaveLength(solidParts(balancer).length);
    expect(changed.objects.slice(0, balancer.objects.length)).toEqual(balancer.objects);
    expect(joints(changed)).toHaveLength(joints(balancer).length * 2);
  });

  it.each(Object.keys(feetPlaces))('keeps the feet of %s on the ground under them', (name) => {
    const { part, components } = newPart(newPartTypes().find((path) => path.endsWith(`.${name}`))!)!;
    const legsIn = (blueprint: Blueprint) => blueprint.objects.find(({ typePath }) => typePath.endsWith('.FGFactoryLegsComponent'))!;
    const start: Blueprint = { ...sample('2-3'), objects: structuredClone([{ ...part, transform: { ...part.transform, rotation: yaw(90), translation: { x: 300, y: 500, z: 0 } } }, ...components]) };
    const offsets = (blueprint: Blueprint): { number: number; height: number }[] =>
      legsIn(blueprint).properties.mCachedFeetOffset.values.map(({ properties }: any) => ({ number: properties.FeetIndex.value.value, height: properties.OffsetZ.value }));
    legsIn(start).properties.mCachedFeetOffset.values.forEach(({ properties }: any, i: number) => (properties.OffsetZ.value = -10 * (i + 1)));
    const places = feetPlaces[name as keyof typeof feetPlaces] as Record<string, number[]>;
    const standing = (blueprint: Blueprint) =>
      offsets(blueprint).map(({ number, height }) => ({ height, at: toWorld((blueprint.objects[0] as SaveEntity).transform, { x: places[number]![0]!, y: places[number]![1]!, z: 0 }) }));
    for (const axis of ['x', 'y'] as const) {
      const mirrored = mirrorParts(start, { axis, at: 0 }).blueprint;
      const now = standing(mirrored);
      const lost = standing(start).filter(({ height, at }) => !now.some((foot) => foot.height === height && distance(foot.at, { ...at, [axis]: -at[axis] }) < 50));
      expect(lost.map(({ height }) => height)).toEqual(UNEVEN[name] ?? []);
      expect(offsets(mirrored).map(({ height }) => height).sort()).toEqual(offsets(start).map(({ height }) => height).sort());
      expect(offsets(mirrorParts(mirrored, { axis, at: 0 }).blueprint)).toEqual(offsets(start));
    }
  });

  it('keeps the front of a sign and of a ladder in front', () => {
    const balancer = sample('2-3');
    const sign = '/Game/FactoryGame/Buildable/Factory/SignDigital/Build_StandaloneWidgetSign_Large.Build_StandaloneWidgetSign_Large_C';
    const ladder = '/Game/FactoryGame/Buildable/Building/Ladder/Build_Ladder.Build_Ladder_C';
    const one = solidParts(balancer)[0]!;
    const front = (at: number, typePath = sign, way = { x: 0, y: 1, z: 0 }) => {
      const turned = { ...one, typePath, transform: { ...one.transform, rotation: yaw(at) } };
      const [after] = solidParts(mirrorParts({ ...balancer, objects: [turned] }, { axis: 'x', at: 0 }).blueprint);
      return rotate(after!.transform.rotation, way);
    };
    // Facing the mirror, it then faces the other way. Beside it, it faces the same way.
    expect(front(90).x).toBeCloseTo(1);
    expect(front(0).y).toBeCloseTo(1);
    // A ladder's front is its X axis.
    expect(front(0, ladder, { x: 1, y: 0, z: 0 }).x).toBeCloseTo(-1);
    expect(front(90, ladder, { x: 1, y: 0, z: 0 }).y).toBeCloseTo(1);
  });

  it('turns a corner so that its two edges trade places', () => {
    const corner = '/Game/FactoryGame/Buildable/Building/Ramp/Build_Ramp_Diagonal_8x4_01.Build_Ramp_Diagonal_8x4_01_C';
    const frame = sample('Beam');
    const ramp = solidParts(frame).find(({ typePath }) => typePath.includes('Ramp_'))!;
    const blueprint = {
      ...frame,
      objects: [{ ...ramp, typePath: corner, transform: { ...ramp.transform, rotation: { x: 0, y: 0, z: 0, w: 1 } } }],
    };
    const [turned] = solidParts(mirrorParts(blueprint, { axis: 'x', at: 0 }).blueprint);
    const { rotation } = turned!.transform;
    // Always a quarter turn, never a half one or none, and still upright.
    expect(Math.abs(rotate(rotation, { x: 1, y: 0, z: 0 }).y)).toBeCloseTo(1, 5);
    expect(rotate(rotation, { x: 0, y: 0, z: 1 }).z).toBeCloseTo(1, 5);
  });

  it('swaps left stairs for right stairs', () => {
    const stairs = (side: string) =>
      `/Game/FactoryGame/Buildable/Building/Stair/Build_Stairs_${side}_01.Build_Stairs_${side}_01_C`;
    const frame = sample('Beam');
    const template = solidParts(frame).find(({ typePath }) => typePath.includes('Ramp_'))!;
    const id = 'Persistent_Level:PersistentLevel.Build_Stairs_Left_01_C_2147000000';
    const blueprint = { ...frame, objects: [{ ...template, instanceName: id, typePath: stairs('Left') }] };
    const mirrored = mirrorParts(blueprint, { axis: 'y', at: 0 });
    const [part] = solidParts(mirrored.blueprint);
    expect(part!.typePath).toBe(stairs('Right'));
    expect(part!.properties.mBuiltWithRecipe.value.pathName).toContain('Recipe_Stairs_Right_01_C');
    expect(part!.instanceName).toContain('Build_Stairs_Right_01_C_');
    expect(mirrored.ids).toEqual([part!.instanceName]);
    expectSound(mirrored.blueprint);
    expect(solidParts(mirrorParts(mirrored.blueprint, { axis: 'y', at: 0 }).blueprint)[0]!.typePath).toBe(stairs('Left'));
  });

  it('knows left and right versions differ', () => {
    const refinery = '/Game/FactoryGame/Buildable/Factory/OilRefinery/Build_OilRefinery.Build_OilRefinery_C';
    expect(mirrorForm(refinery)).toHaveProperty('reason');
    expect(mirrorForm('/Game/Unknown.Unknown_C')).toHaveProperty('reason');
  });
});

describe('repeatParts', () => {
  /** The smelter, splitter, merger and belts of the units that stand at these places along x. */
  function units(...places: number[]) {
    const all = sample('Smelter');
    // The belts between two units start or end 1 m aside of the middle one, and belong to the other.
    const unitOf = ({ transform: { translation: { x } } }: SaveEntity) => (Math.abs(x) < 1 ? 0 : Math.sign(x) * 600);
    const at = (place: number) =>
      new Set(solidParts(all).filter((part) => unitOf(part) === place).map(({ instanceName }) => instanceName));
    const keep = new Set(places.flatMap((place) => [...at(place)]));
    const wires = all.objects.filter(isWire).map(({ instanceName }) => instanceName);
    const outside = solidParts(all).map(({ instanceName }) => instanceName).filter((id) => !keep.has(id));
    const blueprint = removeParts(all, new Set(places.length === 1 ? [...outside, ...wires] : outside));
    return { blueprint, at };
  }

  it('finds the step that joins one unit to the next', () => {
    const { blueprint, at } = units(600);
    expect(suggestStep(blueprint, at(600), 'x')).toBe(600);
  });

  it('never suggests a step at which the copies overlap', () => {
    const fuel = sample('Refinery');
    expect(suggestStep(fuel, everything(fuel), 'x')).toBeGreaterThanOrEqual(2000);
  });

  it('extends a row, joins the belts and carries the power line on', () => {
    const { blueprint, at } = units(0, 600);
    const wires = blueprint.objects.filter(isWire).length;
    expect(wires).toBe(1);
    const { blueprint: longer, added, notes, ids } = repeatParts(blueprint, { ids: at(600), step: { x: 600, y: 0, z: 0 }, count: 1 });
    expect(notes).toEqual([]);
    expect(added).toBe(1);
    expect(ids.length).toBeGreaterThan(0);
    expectSound(longer);
    expect(errors(longer)).toEqual([]);
    expect(longer.objects.filter(isWire)).toHaveLength(wires + 1);
    expect(worstWireGap(longer)).toBeLessThan(1);
    // Each copy adds the joints of its own unit and the two belts to its neighbour, listed from both ends.
    const perUnit = joints(blueprint).length - joints(units(600).blueprint).length;
    expect(joints(longer)).toHaveLength(joints(blueprint).length + perUnit);
  });

  it('extends the other way, from the first unit', () => {
    const { blueprint, at } = units(-600, 0);
    const { blueprint: longer, added, notes } = repeatParts(blueprint, { ids: at(-600), step: { x: -600, y: 0, z: 0 }, count: 1 });
    expect(notes).toEqual([]);
    expect(added).toBe(1);
    expectSound(longer);
    expect(longer.objects.filter(isWire)).toHaveLength(2);
    expect(worstWireGap(longer)).toBeLessThan(1);
  });

  it('stops at the edge of the designer and says how many fit', () => {
    const { blueprint, at } = units(600);
    const { added, notes, blueprint: longer } = repeatParts(blueprint, { ids: at(600), step: { x: 600, y: 0, z: 0 }, count: 9 });
    expect(added).toBe(1);
    expect(notes[0]!.message).toMatch(/^Only 1 of 9 copies fit/);
    expect(errors(longer)).toEqual([]);
  });

  it('changes nothing when not even one copy fits', () => {
    const balancer = sample('2-3');
    const { blueprint, added, notes } = repeatParts(balancer, { ids: everything(balancer), step: { x: 0, y: 0, z: 90000 }, count: 1 });
    expect(blueprint).toBe(balancer);
    expect(added).toBe(0);
    expect(notes[0]).toMatchObject({ severity: 'blocked' });
  });
});
