import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import { changeTier } from '../augment/tiers';
import type { Blueprint, SaveComponent, SaveEntity, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { rules, toPlacedParts, type RulesContext } from '../rules';
import { freeConnectors, isConnected, type Connector } from './connectors';
import { drawKind, LineDrawer, type DrawAim, type DrawKind } from './drawing';
import { PartLibrary } from './library';
import { addPart, removeParts, allWirePoints } from './operations';

const folder = new URL('../blueprint/fixtures/', import.meta.url);
const load = (name: string) => {
  const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
  return blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });
};
const library = new PartLibrary();
for (const file of readdirSync(folder)) if (file.endsWith('.sbp')) library.learn(load(file.slice(0, -4)));

const template = (type: string) => library.all().find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;
const drawer = (type: string) => LineDrawer.for(template(type), library.all())!;
const context = (blueprint: Blueprint): RulesContext => ({
  parts: toPlacedParts(blueprint), catalog, designerSize: { x: 3200, y: 3200, z: 3200 },
});
const problems = (blueprint: Blueprint) => rules.check(context(blueprint).parts, context(blueprint));
const reload = (blueprint: Blueprint) => blueprintIO.read(blueprintIO.write(blueprint));
const ray = { origin: { x: 0, y: 0, z: 1000 }, direction: { x: 0, y: 0, z: -1 } };
const at = (x: number, y: number, z = 0): DrawAim => ({ point: { x, y, z }, ray, heightOver: () => z });
/** Clicks a floor, then the height of the pole there. */
const pole = (x: number, y: number, height = 0, z = 0): DrawAim[] => [at(x, y, z), { ray, heightOver: () => z + height }];
const on = (connector: Connector): DrawAim => ({ connector, ray, heightOver: () => connector.position.z });
const count = (blueprint: Blueprint, type: string) =>
  getParts(blueprint).filter(({ typePath }) => typePath.endsWith(`.Build_${type}_C`)).length;

const empty = (() => {
  const blueprint = load('2Belt Platform');
  return removeParts(blueprint, new Set(getParts(blueprint).map(({ instanceName }) => instanceName)));
})();
const place = (blueprint: Blueprint, type: string, translation: Vec3) =>
  addPart(blueprint, template(type), {
    translation, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 },
  }).blueprint;

/** Clicks each aim in turn and returns the final blueprint. */
function draw(line: LineDrawer, blueprint: Blueprint, ...aims: DrawAim[]): Blueprint {
  for (const aim of aims) {
    const result = line.click(blueprint, aim, context(blueprint));
    expect(result.message).toBeUndefined();
    blueprint = result.blueprint ?? blueprint;
  }
  return blueprint;
}

describe('drawing lines', () => {
  it.each<[string, DrawKind | undefined]>([
    ['ConveyorBeltMk4', 'belt'], ['ConveyorLiftMk4', 'lift'], ['PowerLine', 'power'], ['SmelterMk1', undefined],
  ])('knows how %s is built', (type, kind) => expect(drawKind(template(type))).toBe(kind));

  it('offers every mark of belts and lifts', () => {
    for (const mark of [1, 2, 3, 4, 5, 6])
      for (const family of ['ConveyorBelt', 'ConveyorLift']) expect(template(`${family}Mk${mark}`)).toBeDefined();
  });

  it('carries a belt on from its loose end, on poles', () => {
    const line = drawer('ConveyorBeltMk1');
    const drawn = draw(line, empty, ...pole(-1200, 0), ...pole(-200, 0), ...pole(700, 900));
    expect(count(drawn, 'ConveyorBeltMk1')).toBe(2);
    expect(count(drawn, 'ConveyorPole')).toBe(3);
    // Only the two outer ends are open.
    expect(freeConnectors(drawn, 'belt')).toHaveLength(2);
    expect(problems(reload(drawn)).filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(line.isStarted).toBe(true);
  });

  it.each([
    ['ConveyorBeltMk1', 'ConveyorPole', 'belt'],
    ['Pipeline', 'PipelineSupport', 'pipe'],
    ['PipeHyper', 'PipeHyperSupport', 'hyper'],
  ] as const)('joins a %s to the one that ends on the %s pointed at', (type, support, kind) => {
    const first = draw(drawer(type), empty, ...pole(-800, 0), ...pole(0, 0));
    const held = getParts(first).find(({ typePath, transform }) => typePath.endsWith(`.Build_${support}_C`) && transform.translation.x === 0)!;
    const onPole = { ...at(0, 0, 50), partId: held.instanceName };
    for (const aims of [[onPole, ...pole(800, 0)], [...pole(800, 0), onPole], [at(0, 0), ...pole(800, 0)]]) {
      const both = draw(drawer(type), first, ...aims);
      expect(count(both, support)).toBe(3);
      expect(freeConnectors(both, kind)).toHaveLength(2);
    }
  });

  it('refuses a belt between the starts of two others, on the pole pointed at too', () => {
    const first = draw(drawer('ConveyorBeltMk1'), empty, ...pole(-800, 0), ...pole(0, 0));
    const second = draw(drawer('ConveyorBeltMk1'), first, ...pole(800, 800), ...pole(1600, 800));
    const starts = freeConnectors(second, 'belt').filter(({ flow }) => flow === 'input');
    const line = drawer('ConveyorBeltMk1');
    line.click(second, on(starts[0]!), context(second));
    const { x, y } = starts[1]!.position;
    expect(line.click(second, at(x, y), context(second)).message).toBe("These two connectors don't fit together.");
  });

  it.each([
    ['Pipeline', 'PipelineSupport'],
    ['PipeHyper', 'PipeHyperSupport'],
  ])('puts the loose ends of a %s on a %s of the right height', (type, support) => {
    const drawn = reload(draw(drawer(type), empty, ...pole(-800, 0), ...pole(0, 0)));
    const supports = getParts(drawn).filter(({ typePath }) => typePath.endsWith(`.Build_${support}_C`));
    expect(supports.map(({ properties, transform }) => [properties.mHeight.value, transform.translation.z])).toEqual([
      [175, 0], [175, 0],
    ]);
    expect(problems(drawn).filter(({ severity }) => severity === 'error')).toEqual([]);
  });

  it.each([['Foundation_8x4_01', 400], ['Foundation_8x1_01', 100]])('cuts a floor hole right through %s', (floor, thickness) => {
    const blueprint = place(empty, floor, { x: 0, y: 0, z: 200 });
    const { typePath } = template('FoundationPassthrough_Pipe');
    const [{ instanceName: partId }] = getParts(blueprint) as [SaveEntity];
    const point = { x: 90, y: 0, z: 200 + thickness / 2 };
    const wanted = { translation: point, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } };
    const spot = rules.snap({ id: '', typePath, transform: wanted }, { ...context(blueprint), hit: { point, partId } });
    const saved = reload(addPart(blueprint, template('FoundationPassthrough_Pipe'), spot).blueprint);
    const hole = getParts(saved).find((part) => part.typePath === typePath)!;
    expect(hole.transform.translation).toMatchObject({ x: 100, y: 0, z: 200 });
    expect(hole.properties.mSnappedBuildingThickness.value).toBe(thickness);
  });

  it('offers no connector on a hypertube floor hole, whose real places are not known', () => {
    const blueprint = place(empty, 'FoundationPassthrough_Hypertube', { x: 0, y: 0, z: 200 });
    expect(freeConnectors(blueprint, 'hyper')).toEqual([]);
  });

  it('runs a belt drawn from an input towards that input', () => {
    const blueprint = place(empty, 'ConveyorAttachmentMerger', { x: 0, y: 0, z: 100 });
    const input = freeConnectors(blueprint, 'belt').find(({ flow }) => flow === 'input')!;
    const far = { x: input.position.x + input.facing.x * 600, y: input.position.y + input.facing.y * 600 };
    const drawn = draw(drawer('ConveyorBeltMk2'), blueprint, on(input), ...pole(far.x, far.y));
    const belt = getParts(drawn).find(({ typePath }) => typePath.includes('ConveyorBelt'))!;
    const end = drawn.objects.find(({ instanceName }) => instanceName === `${belt.instanceName}.ConveyorAny1`) as SaveComponent;
    expect(isConnected(end)).toBe(true);
    expect(problems(reload(drawn)).filter(({ severity }) => severity === 'error')).toEqual([]);
  });

  it('raises a lift from the floor or a connector, to the height pointed at', () => {
    const loose = draw(drawer('ConveyorLiftMk3'), empty, at(0, 0), { ray, heightOver: () => 940 });
    const lift = getParts(loose).find(({ typePath }) => typePath.includes('ConveyorLift')) as SaveEntity;
    expect(lift.properties.mTopTransform.value.properties.Translation.value.z).toBe(800);

    const blueprint = place(empty, 'ConveyorAttachmentSplitter', { x: 0, y: 0, z: 100 });
    const output = freeConnectors(blueprint, 'belt').find(({ flow }) => flow === 'output')!;
    const joined = draw(drawer('ConveyorLiftMk3'), blueprint, on(output), { ray, heightOver: () => 700 });
    expect(freeConnectors(joined, 'belt').some(({ id }) => id === output.id)).toBe(false);
    expect(problems(reload(joined)).filter(({ severity }) => severity === 'error')).toEqual([]);
  });

  it.each(['PowerLine', 'XmassLightsLine'])('hangs a %s between two poles', (type) => {
    let blueprint = place(empty, 'PowerPoleMk1', { x: 0, y: 0, z: 0 });
    blueprint = place(blueprint, 'PowerPoleMk1', { x: 800, y: 0, z: 0 });
    const line = drawer(type);
    const [a, b] = freeConnectors(blueprint, 'power');
    expect(count(reload(draw(line, blueprint, on(a!), on(b!))), type)).toBe(1);
  });

  it('takes power from machine to machine, with two lines at each', () => {
    let blueprint = [0, 1200, 2400, 3600].reduce((all, x) => place(all, 'PipelinePump', { x, y: 0, z: 0 }), empty);
    const free = (x: number) => freeConnectors(blueprint, 'power').find(({ position }) => Math.abs(position.x - x) < 600);
    const line = drawer('PowerLine');
    for (const x of [0, 1200]) blueprint = draw(line, blueprint, on(free(x)!), on(free(x + 1200)!));
    expect([0, 1200, 2400].map((x) => Boolean(free(x)))).toEqual([true, false, true]);
    expect(problems(reload(blueprint)).filter(({ message }) => /power line/i.test(message))).toEqual([]);
    // Another mark takes both lines over.
    const middle = getParts(blueprint).find(({ transform }) => transform.translation.x === 1200)!.instanceName;
    const { blueprint: upgraded, notes } = changeTier(blueprint, new Set([middle]), 'pump', 2);
    expect(notes).toEqual([]);
    expect([count(upgraded, 'PipelinePumpMk2'), count(upgraded, 'PowerLine')]).toEqual([1, 2]);
    expect(problems(upgraded).filter(({ message }) => /power line/i.test(message))).toEqual([]);
  });

  it('refuses a belt that is too long and says why', () => {
    const line = drawer('ConveyorBeltMk1');
    const wide = { ...context(empty), designerSize: { x: 20000, y: 20000, z: 20000 } };
    for (const aim of [...pole(-4000, 0), at(4000, 0)]) line.click(empty, aim, wide);
    const result = line.click(empty, at(4000, 0), wide);
    expect(result.blueprint).toBeUndefined();
    expect(result.message).toMatch(/long|56/);
  });

  it('starts over when undo takes the start away', () => {
    const line = drawer('ConveyorBeltMk1');
    draw(line, empty, ...pole(-1200, 0), ...pole(-200, 0));
    expect(line.isStarted).toBe(true);
    line.targets(empty);
    expect(line.isStarted).toBe(false);
  });
});

describe('every line type the samples contain', () => {
  const types = library.all().filter((known) => ['pipe', 'hyper', 'rail'].includes(drawKind(known)!));
  it.each(types.map((known) => [known.typePath.split('.').at(-1)!, known] as const))('%s', (_, known) => {
    // Tracks lie on the ground without a pole.
    const clicks = [-1500, 0, 1400].flatMap((x) => (drawKind(known) === 'rail' ? [at(x, 0)] : pole(x, 0)));
    const drawn = draw(LineDrawer.for(known, library.all())!, empty, ...clicks);
    expect(getParts(reload(drawn)).filter(({ typePath }) => typePath === known.typePath)).toHaveLength(2);
    expect(problems(drawn).filter(({ severity }) => severity === 'error')).toEqual([]);
  });
});

describe('new parts from the samples', () => {
  it('come without shards, paint or a length of their own', () => {
    const shards = template('SmelterMk1').components.flatMap(({ properties }) => properties.mInventoryStacks?.values ?? []);
    expect(shards.length).toBeGreaterThan(0);
    for (const stack of shards) expect(stack.properties.NumItems.value).toBe(0);
    const swatch = (type: string) => template(type).part.properties.mCustomizationData.value.properties;
    expect(swatch('Foundation_ConcretePolished_8x1').SwatchDesc.value.pathName).toMatch(/SwatchDesc_/);
    expect(swatch('Foundation_ConcretePolished_8x1').PaintFinishDesc).toBeUndefined();
    expect(template('Beam_H').part.properties.mLength.value).toBe(400);
  });
});

describe('parts no sample contains', () => {
  it('can all be placed, saved and read back', () => {
    const types = library.all(empty);
    expect(types.length).toBeGreaterThan(500);
    let blueprint = empty;
    const whole = types.filter((known) => !drawKind(known));
    for (const known of whole)
      blueprint = addPart(blueprint, known, {
        translation: { x: 0, y: 0, z: 100 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 },
      }).blueprint;
    expect(getParts(reload(blueprint))).toHaveLength(whole.length);
  });

  it('joins a belt and a lift to a constructor', () => {
    const blueprint = place(empty, 'ConstructorMk1', { x: 0, y: 0, z: 0 });
    const connectors = freeConnectors(blueprint, 'belt');
    const input = connectors.find(({ flow }) => flow === 'input')!;
    const output = connectors.find(({ flow }) => flow === 'output')!;
    let drawn = draw(drawer('ConveyorLiftMk1'), blueprint, on(input), { ray, heightOver: () => 900 });
    const far = { x: output.position.x + output.facing.x * 700, y: output.position.y + output.facing.y * 700 };
    drawn = draw(drawer('ConveyorBeltMk6'), drawn, on(output), ...pole(far.x, far.y));
    const open = freeConnectors(drawn, 'belt').map(({ id }) => id);
    expect(open).not.toContain(input.id);
    expect(open).not.toContain(output.id);
    expect(problems(reload(drawn)).filter(({ severity }) => severity === 'error')).toEqual([]);
  });
});

const PIPE_MODES = ['Auto', 'Auto 2D', 'Noodle', 'Horizontal to Vertical', 'Curve'];
it.each([
  ['ConveyorBeltMk1', ['Default', 'Straight', 'Curve']],
  ['PipelineMK2', [...PIPE_MODES, 'Straight']],
  ['PipeHyper', PIPE_MODES],
  ['ConveyorLiftMk1', ['Default', 'Reversed']],
  ['RailroadTrack', []],
  ['PowerLine', []],
])('lists the build modes of %s and steps through them', (type, modes) => {
  const line = drawer(type);
  expect(line.modes).toEqual(modes);
  for (const mode of modes) {
    expect(line.mode).toBe(mode);
    line.nextMode();
  }
  expect(line.mode).toBe(modes[0]);
});

const inMode = (type: string, mode: string) => {
  const line = drawer(type);
  while (line.mode !== mode) line.nextMode();
  return line;
};

describe('build modes', () => {
  it.each(['ConveyorBeltMk1', 'PipelineMK2', 'PipeHyper'].flatMap((type) => drawer(type).modes.map((mode) => [type, mode] as const)))(
    'draws a %s in %s mode without breaking a rule, and stays in that mode',
    (type, mode) => {
      const line = inMode(type, mode);
      const drawn = reload(draw(line, empty, ...pole(-1200, -400), ...pole(-200, 400), ...pole(800, 1200)));
      expect(count(drawn, type)).toBe(2);
      expect(problems(drawn).filter(({ severity }) => severity === 'error')).toEqual([]);
      expect(line.mode).toBe(mode);
    },
  );

  const topOf = (blueprint: Blueprint) => {
    const lift = getParts(blueprint).find(({ typePath }) => typePath.includes('ConveyorLift')) as SaveEntity;
    return [lift.transform.translation.z, lift.properties.mTopTransform.value.properties.Translation.value.z];
  };
  it('runs a Reversed lift down to where it was started', () => {
    const up = { ray, heightOver: () => 900 };
    expect(topOf(draw(inMode('ConveyorLiftMk1', 'Default'), empty, at(0, 0), up))).toEqual([100, 800]);
    expect(topOf(draw(inMode('ConveyorLiftMk1', 'Reversed'), empty, at(0, 0), up))).toEqual([900, -800]);
  });

  it('shows a lift as high as it will be built, also after a small move of the pointer', () => {
    const line = drawer('ConveyorLiftMk1');
    line.click(empty, at(0, 0, 29), context(empty));
    // Both heights round to 4 m, but from the lift's foot at 1.29 m they are 2 m and 3 m.
    const topAt = (height: number) =>
      line.preview(empty, { ray, heightOver: () => height }, context(empty)).part?.properties.mTopTransform.value.properties.Translation.value.z;
    expect([360, 385].map(topAt)).toEqual([200, 300]);
  });

  it('shows a lift as low as it goes before the first click, turned as it will stand', () => {
    const line = drawer('ConveyorLiftMk1');
    line.rotate(1);
    const before = line.preview(empty, at(0, 0), context(empty)).part!;
    expect(topOf({ ...empty, objects: [before] })).toEqual([100, 200]);
    expect(line.isStarted).toBe(false);
    line.click(empty, at(0, 0), context(empty));
    // Neither the place nor the turn changes with the click, and the pointer may stay where it is.
    const after = line.preview(empty, { ray, heightOver: () => 0 }, context(empty)).part!;
    expect(after.transform).toEqual(before.transform);
    const down = line.preview(empty, { ray, heightOver: () => -100 }, context(empty)).part!;
    expect(topOf({ ...empty, objects: [down] })).toEqual([100, -200]);
    expect(topOf({ ...empty, objects: [after] })).toEqual([100, 200]);

    const blueprint = place(empty, 'ConveyorAttachmentSplitter', { x: 0, y: 0, z: 100 });
    const output = freeConnectors(blueprint, 'belt').find(({ flow }) => flow === 'output')!;
    const { part, issues } = drawer('ConveyorLiftMk1').preview(blueprint, on(output), context(blueprint));
    expect(topOf({ ...empty, objects: [part!] })).toEqual([100, 200]);
    expect(issues.filter(({ severity }) => severity === 'error')).toEqual([]);
  });

  it('lets a connector decide the way of a Reversed lift', () => {
    const blueprint = place(empty, 'ConveyorAttachmentSplitter', { x: 0, y: 0, z: 100 });
    const output = freeConnectors(blueprint, 'belt').find(({ flow }) => flow === 'output')!;
    const drawn = draw(inMode('ConveyorLiftMk1', 'Reversed'), blueprint, on(output), { ray, heightOver: () => 700 });
    expect(problems(reload(drawn)).filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(topOf(drawn)).toEqual([100, 600]);
  });

  it('shows both wires between two power towers before they are built', () => {
    const towers = [0, 5000].reduce((blueprint, x) => place(blueprint, 'PowerTower', { x, y: 0, z: 0 }), empty);
    const [a, b] = freeConnectors(towers, 'power').filter(({ id }) => id.endsWith('.PowerTowerConnection'));
    const line = drawer('PowerLine');
    line.click(towers, on(a!), context(towers));
    const shown = allWirePoints(line.preview(towers, on(b!), context(towers)).part!);
    const { blueprint } = line.click(towers, on(b!), { ...context(towers), designerSize: { x: 20000, y: 20000, z: 20000 } });
    expect(shown).toHaveLength(2);
    expect(shown).toEqual(allWirePoints(getParts(blueprint!).at(-1)!));
  });

  it('keeps a track straight while Ctrl is held', () => {
    const drawn = draw(drawer('RailroadTrack'), empty, at(-1500, 0), at(0, 0), { ...at(1400, 300), fine: true });
    const ends = freeConnectors(drawn, 'rail').map(({ position }) => position.y);
    expect(ends.map(Math.round).map(Math.abs)).toEqual([0, 0]);
  });
});
