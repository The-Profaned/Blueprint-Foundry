import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { catalog, items } from '../catalog';
import type { PartCatalog, PartDef } from '../catalog/types';
import { History } from '../editor/history';
import { removeParts } from '../editor/operations';
import { blueprintCost, costMultiplier, partLength, withUpdatedHeader } from './costs';
import { createBlueprint } from './create';
import { DESIGNERS, designerOf, withDesigner } from './designers';
import { findIcons, getIcon } from './icons';
import { blueprintIO, getParts } from './io';
import { DEFAULT_ICON_ID, getSettings, nameProblem, withSettings } from './settings';
import type { Blueprint } from './types';

const fixtures = new URL('./fixtures/', import.meta.url);
const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), fixtures)));
const load = (name: string) => blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });
const names = readdirSync(fixtures).filter((file) => file.endsWith('.sbp')).map((file) => file.slice(0, -4));
const reload = (blueprint: Blueprint) => blueprintIO.read(blueprintIO.write(blueprint));

const catalogOf = (cost: (typePath: string) => Partial<PartDef> | undefined): PartCatalog => ({
  get: (typePath) => {
    const found = cost(typePath);
    return found && { typePath, name: '', category: '', shape: { kind: 'wire' }, ...found };
  },
  all: () => [],
});
const CONCRETE = '/Game/Concrete.Concrete_C';

describe('new blueprints', () => {
  it.each(DESIGNERS)('creates an empty blueprint for the $name', ({ mark, foundations }) => {
    const blueprint = reload(createBlueprint('Fresh', mark));
    expect(blueprint.name).toBe('Fresh');
    expect(blueprint.objects).toEqual([]);
    expect(blueprint.header.designerDimension).toEqual({ x: foundations, y: foundations, z: foundations });
    expect(designerOf(blueprint)?.mark).toBe(mark);
  });

  it('writes the same bytes as the game for the same parts', () => {
    const original = load('2Belt Platform');
    const fresh = createBlueprint(original.name, 1);
    fresh.objects = original.objects;
    fresh.header.recipeReferences = original.header.recipeReferences;
    const written = blueprintIO.write(fresh);
    expect(Buffer.from(written.sbp).equals(bytes('2Belt Platform.sbp'))).toBe(true);
    expect(Buffer.from(written.sbpcfg).equals(bytes('2Belt Platform.sbpcfg'))).toBe(true);
  });

  it('does not share data between blueprints', () => {
    const first = createBlueprint('a', 1);
    first.header.objectVersionData!.packageFileVersion.ue5Version = 1;
    expect(createBlueprint('b', 1).header.objectVersionData!.packageFileVersion.ue5Version).not.toBe(1);
  });

  it('changes the designer', () => {
    expect(designerOf(reload(withDesigner(load('2Belt Platform'), 3)))?.mark).toBe(3);
  });
});

describe('reading', () => {
  it('knows which settings are on', () => {
    const lifts = getParts(load('Refinery pair')).filter(({ typePath }) => typePath.includes('ConveyorLift'));
    expect(lifts.map(({ properties }) => properties.mIsBeltUsingInputRotation?.value)).toEqual([undefined, undefined, true, true]);
  });
});

describe('settings', () => {
  it('survive saving, with non-English text', () => {
    const changes = {
      name: 'Rail 10° ➡',
      description: 'Zwei Bänder\n二本のベルト',
      iconId: 300,
      color: { r: 0.25, g: 0.5, b: 0.75, a: 1 },
    };
    const original = load('2Belt Platform');
    expect(getSettings(reload(withSettings(original, changes)))).toEqual(changes);
    expect(getSettings(original).name).toBe('2Belt Platform');
  });

  it('accepts the names of real blueprints and rejects ones Windows refuses', () => {
    for (const name of [...names, 'Double rail 10° ➡ (Long)', '2x240 Steel Pipe (alt)']) expect(nameProblem(name)).toBeUndefined();
    for (const name of ['', '  ', 'a/b', 'a:b', 'what?', 'end.', 'end ', 'con', 'LPT1.x', 'a\nb', 'x'.repeat(249)])
      expect(nameProblem(name), JSON.stringify(name)).toBeDefined();
  });
});

describe('icons', () => {
  it('has the default icon and can search', () => {
    expect(getIcon(DEFAULT_ICON_ID)?.name).toBe('Rounded Concave Foundation 1m');
    expect(getIcon(-1)).toBeUndefined();
    expect(findIcons('mk.1 PIPELINE').map(({ name }) => name)).toContain('Pipeline Mk.1');
    expect(findIcons('', 'Part').every(({ type, hidden }) => type === 'Part' && !hidden)).toBe(true);
    expect(findIcons().length).toBeGreaterThan(800);
  });
});

describe('costs and recipes', () => {
  it.each(names)('prices every part of %s from the real catalog', (name) => {
    const { items: cost, unknown } = blueprintCost(load(name), catalog);
    expect(unknown).toEqual([]);
    expect(cost.length).toBeGreaterThan(0);
    for (const { itemPath, amount } of cost) {
      expect(Number.isInteger(amount) && amount > 0).toBe(true);
      expect(items.some(({ path }) => path === itemPath), itemPath).toBe(true);
    }
  });

  it('adds up a known blueprint', () => {
    const { items: cost } = blueprintCost(load('2Belt Platform'), catalog);
    const named = Object.fromEntries(cost.map(({ itemPath, amount }) => [items.find(({ path }) => path === itemPath)!.name, amount]));
    expect(named).toMatchInlineSnapshot(`
      {
        "Concrete": 7,
        "Iron Plate": 2,
        "Iron Rod": 2,
        "Steel Beam": 7,
      }
    `);
  });

  it.each(names)('lists the same recipes as %s', (name) => {
    const { header } = load(name);
    const emptied = load(name);
    emptied.header.recipeReferences = [];
    const listed = (blueprint: Blueprint) => blueprint.header.recipeReferences.map(({ pathName }) => pathName);
    expect(new Set(listed(withUpdatedHeader(emptied)))).toEqual(
      new Set(header.recipeReferences.map(({ pathName }) => pathName)),
    );
    expect(listed(withUpdatedHeader(load(name)))).toEqual(listed(load(name)));
  });

  it.each(names)('leaves an unedited %s the same byte for byte', (name) => {
    const written = blueprintIO.write(withUpdatedHeader(load(name)));
    expect(Buffer.from(written.sbp).equals(bytes(`${name}.sbp`))).toBe(true);
    expect(Buffer.from(written.sbpcfg).equals(bytes(`${name}.sbpcfg`))).toBe(true);
  });

  it('drops recipes that are no longer used', () => {
    const blueprint = load('2Belt Platform');
    blueprint.objects = blueprint.objects.filter(
      (object) => object.type === 'SaveEntity' && object.typePath.includes('FoundationGlass'),
    );
    const { header } = reload(withUpdatedHeader(blueprint));
    expect(header.recipeReferences.map(({ pathName }) => pathName)).toEqual([expect.stringContaining('FoundationGlass')]);
  });

  it('reports parts without a known cost instead of undercharging', () => {
    const catalog = catalogOf((path) => (path.includes('Pole') ? undefined : { cost: [{ itemPath: CONCRETE, amount: 1 }] }));
    const blueprint = load('2Belt Platform');
    expect(blueprintCost(blueprint, catalog)).toEqual({
      items: [{ itemPath: CONCRETE, amount: 2 }],
      unknown: [expect.stringContaining('Build_ConveyorPole_C')],
    });
  });

  it("keeps the game's cost list until the parts change, and again after undo", () => {
    const blueprint = load('2Belt Platform');
    const costs: typeof blueprint.header.itemCosts = [[{ levelName: '', pathName: CONCRETE }, 99]];
    blueprint.header.itemCosts = costs;
    const history = new History(blueprint);
    const saved = () => reload(withUpdatedHeader(history.blueprint)).header.itemCosts;
    expect(saved()).toEqual(costs);
    history.commit({ ...blueprint, config: { ...blueprint.config, description: 'Another text' } });
    expect(saved()).toEqual(costs);
    history.commit(removeParts(history.blueprint, new Set([getParts(blueprint)[0]!.instanceName])));
    expect(saved()).toEqual([]);
    history.undo();
    expect(saved()).toEqual(costs);
  });

  it('charges long parts by length, counting a started stretch in full', () => {
    expect([undefined, 0, 200, 200.004, 201, 1000.004].map((length) => costMultiplier(length, 200))).toEqual([1, 1, 1, 1, 2, 5]);
    expect(costMultiplier(5000, undefined)).toBe(1);
  });

  it('measures belts, lifts, wires, rails and beams', () => {
    const lengths = (name: string, type: string) =>
      getParts(load(name)).filter((part) => part.typePath.includes(type)).map((part) => partLength(part)!);
    expect(lengths('Refinery pair', 'PowerLine')[0]).toBeCloseTo(2279.512, 1);
    for (const length of lengths('Double rail', 'RailroadTrack')) expect(length).toBeCloseTo(4000, 0);
    expect(lengths('Double rail', 'Beam_H')).toContain(4000);
    for (const height of lengths('Refinery pair', 'ConveyorLift')) expect(height).toBeGreaterThanOrEqual(100);
    for (const length of lengths('Smelter row', 'ConveyorBelt')) expect(length).toBeGreaterThan(0);
  });
});
