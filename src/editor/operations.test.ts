import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { distance, toLocal, translationOnly, yaw, ZERO, type RigidMove } from './math';
import {
  addPart, duplicateParts, isWire, makeTemplate, moveParts, recipesOf, removeParts, wirePoints,
} from './operations';

const folder = new URL('../blueprint/fixtures/', import.meta.url);
const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
const load = (name: string) => blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });
const names = readdirSync(folder).filter((file) => file.endsWith('.sbp')).map((file) => file.slice(0, -4));

const SMELTERS = 'Smelter row';
const ofType = (blueprint: Blueprint, type: string) =>
  getParts(blueprint).filter((part) => part.typePath.endsWith(`${type}_C`));
const ids = (parts: SaveEntity[]) => new Set(parts.map((part) => part.instanceName));

/** Every reference into the level must lead to an object that exists. */
function expectSound(blueprint: Blueprint) {
  const objects = new Set(blueprint.objects.map((object) => object.instanceName));
  expect(objects.size).toBe(blueprint.objects.length);
  const visit = (value: unknown): void => {
    if (value === null || typeof value !== 'object') return;
    if ('pathName' in value && typeof value.pathName === 'string') {
      if (/^Persistent_Level:.*_\d+/.test(value.pathName)) expect(objects).toContain(value.pathName);
      return;
    }
    Object.values(value).forEach(visit);
  };
  blueprint.objects.forEach(visit);
  const recipes = blueprint.header.recipeReferences.map(({ pathName }) => pathName);
  expect(new Set(recipes)).toEqual(new Set(getParts(blueprint).flatMap(recipesOf)));
  // It must also survive being written for the game and read again.
  const again = blueprintIO.read(blueprintIO.write(blueprint));
  expect(again.objects.map((object) => object.instanceName)).toEqual([...objects]);
}

describe.each(names)('%s', (name) => {
  it('is sound as it is', () => expectSound(load(name)));

  it('stays sound when each kind of part is deleted, copied or moved', () => {
    const blueprint = load(name);
    const before = structuredClone(blueprint);
    const kinds = new Map(getParts(blueprint).map((part) => [part.typePath, part.instanceName]));
    for (const id of kinds.values()) {
      const one = new Set([id]);
      expectSound(removeParts(blueprint, one));
      expectSound(duplicateParts(blueprint, one, translationOnly({ x: 100, y: 0, z: 0 })).blueprint);
      expectSound(moveParts(blueprint, one, translationOnly({ x: 0, y: 0, z: 100 })).blueprint);
    }
    expect(blueprint).toEqual(before);
  });
});

describe('moving', () => {
  it('keeps every joint and wire when the whole blueprint turns', () => {
    const blueprint = load(SMELTERS);
    const turn: RigidMove = { pivot: ZERO, rotation: yaw(90), translation: ZERO };
    const { blueprint: turned, detached } = moveParts(blueprint, ids(getParts(blueprint)), turn);
    expect(detached).toBe(0);
    const [before, after] = [blueprint, turned].map((b) => ofType(b, 'SmelterMk1')[0]!.transform.translation);
    expect(after!.x).toBeCloseTo(-before!.y, 3);
    expect(after!.y).toBeCloseTo(before!.x, 3);
    const components = (b: Blueprint) => b.objects.filter((object) => object.type === 'SaveComponent');
    expect(components(turned)).toEqual(components(blueprint));
  });

  it('drags the ends of power lines along with a machine and detaches its belts', () => {
    const blueprint = load(SMELTERS);
    const smelter = ofType(blueprint, 'SmelterMk1')[1]!;
    const move: RigidMove = { pivot: smelter.transform.translation, rotation: yaw(90), translation: { x: 300, y: 50, z: 100 } };
    const { blueprint: moved, detached } = moveParts(blueprint, new Set([smelter.instanceName]), move);
    expect(detached).toBe(2);
    const wires = getParts(moved).filter(isWire);
    expect(wires).toHaveLength(2);
    for (const wire of wires) {
      const { source, target } = wire.specialProperties as unknown as Record<'source' | 'target', { pathName: string }>;
      wirePoints(wire)!.forEach((point, i) => {
        const owner = getParts(moved).find((part) => [source, target][i]!.pathName.startsWith(`${part.instanceName}.`))!;
        // A smelter's power connector is always at the same place on the smelter.
        expect(distance(toLocal(owner.transform, point), { x: 220, y: -310, z: 480 })).toBeLessThan(1);
      });
    }
  });
});

it('deletes the power lines of a deleted machine and drops recipes no longer used', () => {
  const blueprint = load(SMELTERS);
  const after = removeParts(blueprint, ids(ofType(blueprint, 'SmelterMk1')));
  expect(ofType(after, 'PowerLine')).toHaveLength(0);
  expect(after.header.recipeReferences.some(({ pathName }) => /Smelter|PowerLine/.test(pathName))).toBe(false);
});

it('copies the wires and belts inside a group', () => {
  const blueprint = load(SMELTERS);
  const { blueprint: after } = duplicateParts(blueprint, ids(getParts(blueprint)), translationOnly({ x: 0, y: 0, z: 800 }));
  expect(after.objects).toHaveLength(blueprint.objects.length * 2);
  expectSound(after);
});

it('adds a part taken from another blueprint', () => {
  const source = load(SMELTERS);
  const smelter = ofType(source, 'SmelterMk1')[0]!;
  const template = makeTemplate(source, smelter.instanceName);
  const place = { ...smelter.transform, translation: { x: 0, y: 0, z: 600 } };
  const { blueprint, ids: added } = addPart(load('2Belt Platform'), template, place);
  expectSound(blueprint);
  const part = getParts(blueprint).find((candidate) => candidate.instanceName === added[0])!;
  expect(part.transform).toEqual(place);
  expect(part.properties.mCurrentRecipe).toBeUndefined();
  expect(blueprint.header.recipeReferences.at(-1)!.pathName).toContain('Recipe_SmelterBasicMk1');
});

it('keeps the recipe of a part that is picked with its settings', () => {
  const source = load(SMELTERS);
  const smelter = ofType(source, 'SmelterMk1').find((part) => part.properties.mCurrentRecipe)!;
  const { part } = makeTemplate(source, smelter.instanceName, true);
  expect(part.properties.mCurrentRecipe).toEqual(smelter.properties.mCurrentRecipe);
  expect(Object.keys(part.properties).filter((name) => name.includes('Productivity'))).toEqual([]);
});
