import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO } from '../blueprint/io';
import { catalog, categories, items, recipes } from '.';

const FIXTURES = new URL('../blueprint/fixtures/', import.meta.url);
const F = '/Game/FactoryGame/Buildable/Factory/';
const part = (path: string) => {
  const found = catalog.get(path);
  if (!found) throw new Error(`${path} is not in the catalog`);
  return found;
};

describe('against parts saved by the game', () => {
  const names = readdirSync(FIXTURES).filter((f) => f.endsWith('.sbp')).map((f) => f.slice(0, -4));
  it.each(names)('%s: knows each part and exactly the components the game saves with it', (name) => {
    const read = (ext: string) => new Uint8Array(readFileSync(new URL(`${name}.${ext}`, FIXTURES)));
    const { objects } = blueprintIO.read({ name, sbp: read('sbp'), sbpcfg: read('sbpcfg') });
    const saved = new Map<string, string[]>();
    for (const o of objects) {
      if (o.type !== 'SaveComponent') continue;
      const dot = o.instanceName.lastIndexOf('.');
      const owner = o.instanceName.slice(0, dot);
      const entry = `${o.instanceName.slice(dot + 1).toLowerCase()} ${o.typePath}`;
      saved.set(owner, [...(saved.get(owner) ?? []), entry]);
    }
    for (const o of objects) {
      if (o.type !== 'SaveEntity') continue;
      const def = part(o.typePath);
      const known = (def.components ?? []).map((c) => `${c.name.toLowerCase()} ${c.typePath}`);
      expect(known.sort(), def.name).toEqual((saved.get(o.instanceName) ?? []).sort());
      expect(def.simple ?? false, def.name).toBe(!saved.has(o.instanceName));
    }
  });
});

describe('data', () => {
  it('points only at items and categories it has', () => {
    const itemPaths = new Set(items.map((i) => i.path));
    const categoryPaths = new Set(categories.map((c) => c.path));
    for (const { cost = [], menu } of catalog.all()) {
      for (const { itemPath } of cost) expect(itemPaths).toContain(itemPath);
      expect(categoryPaths).toContain(menu?.category);
      if (menu?.subCategory) expect(categoryPaths).toContain(menu.subCategory);
    }
    for (const recipe of recipes) {
      for (const { itemPath } of [...recipe.ingredients, ...recipe.products]) expect(itemPaths).toContain(itemPath);
      for (const machine of recipe.producedIn) part(machine);
    }
  });

  it('takes inherited connections from the parent part', () => {
    const pole = part(`${F}PowerPoleMk2/Build_PowerPoleMk2.Build_PowerPoleMk2_C`);
    expect(pole.connections).toMatchObject([{ name: 'PowerConnection', maxWires: 7, position: { z: 760 } }]);
  });

  it('keeps parts that the build menu leaves out, but not in the menu list', () => {
    const lift = part(`${F}CA_SplitterLift/Build_ConveyorAttachmentSplitterLift.Build_ConveyorAttachmentSplitterLift_C`);
    expect(lift.connections?.map((c) => c.name).sort()).toEqual(['BottomConnection', 'Output1', 'Output2', 'TopConnection']);
    expect(catalog.all()).not.toContain(lift);
  });
});
