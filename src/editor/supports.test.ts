import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { rules, toPlacedParts, type RulesContext } from '../rules';
import { freeConnectors } from './connectors';
import { LineDrawer, type DrawAim } from './drawing';
import { PartLibrary } from './library';
import { distance, rotate, yaw, yawOf } from './math';
import { addPart, removeParts } from './operations';
import { surfaceAt } from './supports';

const folder = new URL('../blueprint/fixtures/', import.meta.url);
const load = (name: string) => {
  const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
  return blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });
};
const library = new PartLibrary();
for (const file of readdirSync(folder)) if (file.endsWith('.sbp')) library.learn(load(file.slice(0, -4)));
const all = library.all();

const template = (type: string) => all.find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;
const drawer = (type: string) => LineDrawer.for(template(type), all)!;
const context = (blueprint: Blueprint): RulesContext => ({
  parts: toPlacedParts(blueprint), catalog, designerSize: { x: 3200, y: 3200, z: 3200 },
});
const errors = (blueprint: Blueprint) =>
  rules.check(context(blueprint).parts, context(blueprint)).filter(({ severity }) => severity === 'error');
const reload = (blueprint: Blueprint) => blueprintIO.read(blueprintIO.write(blueprint));
const ray = { origin: { x: 0, y: 0, z: 1000 }, direction: { x: 0, y: 0, z: -1 } };
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const at = (point: Vec3, partId?: string): DrawAim => ({ point, partId, ray, heightOver: () => point.z });
const high = (z: number): DrawAim => ({ ray, heightOver: () => z });
const typed = (blueprint: Blueprint, type: string) =>
  getParts(blueprint).filter(({ typePath }) => typePath.endsWith(`.Build_${type}_C`));

const empty = (() => {
  const blueprint = load('2Belt Platform');
  return removeParts(blueprint, new Set(getParts(blueprint).map(({ instanceName }) => instanceName)));
})();
/** An empty designer with one part in it. */
function withPart(type: string, translation: Vec3, turn = 0): { blueprint: Blueprint; id: string } {
  const { blueprint, ids } = addPart(empty, template(type), {
    translation, rotation: yaw(turn), scale3d: { x: 1, y: 1, z: 1 },
  });
  return { blueprint, id: ids[0]! };
}

function draw(line: LineDrawer, blueprint: Blueprint, ...aims: DrawAim[]): Blueprint {
  for (const aim of aims) {
    const result = line.click(blueprint, aim, context(blueprint));
    expect(result.message).toBeUndefined();
    blueprint = result.blueprint ?? blueprint;
  }
  return blueprint;
}

/** Both ends of a line in the world. */
function endsOf(line: SaveEntity): [Vec3, Vec3] {
  const points: Vec3[] = line.properties.mSplineData.values.map(({ properties }: any) => properties.Location.value);
  const world = (point: Vec3) => {
    const { x, y, z } = rotate(line.transform.rotation, point);
    const { translation } = line.transform;
    return v(x + translation.x, y + translation.y, z + translation.z);
  };
  return [world(points[0]!), world(points.at(-1)!)];
}
const near = (point: Vec3, wanted: Vec3) => expect(distance(point, wanted)).toBeLessThan(0.1);

describe('poles under loose ends', () => {
  it.each([
    ['ConveyorBeltMk1', 'ConveyorPole', [undefined, 100], [500, 500]],
    ['Pipeline', 'PipelineSupport', [175, 175], [375, 375]],
    ['PipeHyper', 'PipeHyperSupport', [175, 175], [375, 375]],
  ])('holds a %s at the heights pointed at', (type, support, [saved, low], [tall, top]) => {
    const line = drawer(type);
    const drawn = reload(draw(line, empty, at(v(-800, 0, 0)), high(0), at(v(0, 0, 0)), high(410)));
    const poles = typed(drawn, support);
    expect(poles.map(({ properties }) => properties.mHeight?.value)).toEqual([saved, tall]);
    expect(poles.map(({ properties }) => properties.mSelectedPoleVersion?.value)).toEqual([undefined, 2]);
    const [from, to] = endsOf(typed(drawn, type)[0]!);
    near(from, v(-800, 0, low!));
    near(to, v(0, 0, top!));
    expect(errors(drawn)).toEqual([]);
  });

  it('shows the pole while its height is chosen, and goes back one step at a time', () => {
    const line = drawer('ConveyorBeltMk1');
    const show = (aim: DrawAim) => line.preview(empty, aim, context(empty));
    draw(line, empty, at(v(-800, 0, 0)));
    expect(line.hint).toMatch(/height/);
    expect(show(high(690)).part?.properties.mHeight?.value).toBe(700);
    draw(line, empty, high(300), at(v(0, 0, 0)));
    const { part, also } = show(high(300));
    expect(part?.typePath).toBe(line.template.typePath);
    expect(also?.map(({ properties }) => properties.mHeight?.value)).toEqual([300, 300]);
    expect(show(high(301)).also).toBe(also);

    expect(line.back()).toBe(true);
    expect(line.hint).toMatch(/end/);
    expect(line.back()).toBe(true);
    expect(line.isStarted).toBe(false);
    expect(line.back()).toBe(false);
  });

  it('uses a pole that already stands there, at its own height', () => {
    const drawn = draw(drawer('ConveyorBeltMk1'), empty, at(v(-800, 0, 0)), high(0), at(v(0, 0, 0)), high(300));
    const [, tall] = typed(drawn, 'ConveyorPole');
    // Its belt is gone, so that there is no open end to click instead.
    const poles = removeParts(drawn, new Set(typed(drawn, 'ConveyorBeltMk1').map(({ instanceName }) => instanceName)));
    const again = draw(drawer('ConveyorBeltMk1'), poles, at(v(0, 40, 200), tall!.instanceName), at(v(800, 0, 0)), high(0));
    expect(typed(again, 'ConveyorPole')).toHaveLength(3);
    near(endsOf(typed(again, 'ConveyorBeltMk1')[0]!)[0], v(0, 0, 300));
  });
});

describe('supports on walls and ceilings', () => {
  it.each([
    ['ConveyorBeltMk1', 'ConveyorPoleWall', 200],
    ['Pipeline', 'PipelineSupportWall', 175],
    ['PipeHyper', 'HyperTubeWallSupport', 175],
  ])('holds a %s along a wall with a %s', (type, support, height) => {
    const { blueprint, id } = withPart('Wall_8x4_01', v(0, 0, 0));
    const drawn = reload(draw(drawer(type), blueprint, at(v(10, -300, 200), id), at(v(10, 300, 200), id)));
    const mounts = typed(drawn, support);
    expect(mounts).toHaveLength(2);
    // It stands out of the side that was pointed at.
    for (const { transform } of mounts) near(rotate(transform.rotation, v(1, 0, 0)), v(1, 0, 0));
    const ends = endsOf(typed(drawn, type)[0]!);
    near(ends[0], v(200, -300, height));
    near(ends[1], v(200, 300, height));
    expect(errors(drawn)).toEqual([]);
  });

  it.each([
    ['ConveyorBeltMk1', 'ConveyorCeilingAttachment', v(0, 0, 1)],
    ['Pipeline', 'PipelineSupportWall', v(1, 0, 0)],
    ['PipeHyper', 'HyperTubeWallSupport', v(1, 0, 0)],
  ])('hangs a %s from a ceiling with a %s', (type, support, out) => {
    const { blueprint, id } = withPart('Foundation_8x4_01', v(0, 0, 1000));
    const drawn = reload(draw(drawer(type), blueprint, at(v(-300, 0, 800), id), at(v(300, 0, 800), id)));
    const mounts = typed(drawn, support);
    expect(mounts).toHaveLength(2);
    for (const { transform } of mounts) near(rotate(transform.rotation, out), v(0, 0, -1));
    const ends = endsOf(typed(drawn, type)[0]!);
    expect(ends[0].x).toBeCloseTo(-300, 0);
    expect(ends[1].x).toBeCloseTo(300, 0);
    for (const { z } of ends) expect(z).toBeLessThan(700);
    expect(errors(drawn)).toEqual([]);
  });

  // Pipe supports hang like that in saved worlds, and mDisableAttachmentSnapOn only names the slopes.
  it.each([
    ['ConveyorBeltMk1', 'ConveyorCeilingAttachment', 'Ramp_8x2_01'],
    ['Pipeline', 'PipelineSupportWall', 'Ramp_8x2_01'],
    ['ConveyorBeltMk1', 'ConveyorCeilingAttachment', 'Ramp_UpCorner_Metal_8x2'],
  ])('hangs a %s with a %s from the level underside of a %s', (type, support, ramp) => {
    const { blueprint, id } = withPart(ramp, v(0, 0, 900));
    const aims = (normal?: Vec3) => [-300, 300].map((x) => ({ ...at(v(x, 0, 800), id), normal }));
    for (const normal of [undefined, v(0, 0, -1)]) {
      const drawn = draw(drawer(type), blueprint, ...aims(normal));
      expect(typed(drawn, support)).toHaveLength(2);
      for (const { z } of endsOf(typed(drawn, type)[0]!)) expect(z).toBeLessThan(800);
      expect(errors(drawn)).toEqual([]);
    }
  });

  it('stands a pole on the slope of a ramp, also at its low edge, and none under the slope of an upside down one', () => {
    const up = withPart('Ramp_8x2_01', v(0, 0, 100));
    const slope = { ...at(v(398, 0, 0.5), up.id), normal: v(0.24, 0, 0.97) };
    expect(typed(draw(drawer('ConveyorBeltMk1'), up.blueprint, slope, high(0), at(v(1200, 0, 0)), high(0)), 'ConveyorPole')).toHaveLength(2);
    const down = withPart('RampInverted_8x2_01', v(0, 0, 900));
    const under = { ...at(v(0, 0, 900), down.id), normal: v(0.24, 0, -0.97) };
    expect(drawer('ConveyorBeltMk1').click(down.blueprint, under, context(down.blueprint)).message).toBeDefined();
  });

  it('puts nothing under the curve of a quarter pipe, only under its level part', () => {
    const { blueprint, id } = withPart('DownQuarterPipe_Concrete_8x4', v(0, 0, 900));
    const below = (point: Vec3, normal: Vec3) => surfaceAt(point, id, context(blueprint), normal);
    expect(below(v(100, 0, 850), v(0.5, 0, -0.86))).toBeUndefined();
    expect(below(v(300, 0, 705), v(0, 0, -1))).toEqual(v(0, 0, -1));
  });

  it('runs a belt through a hole in a wall, and puts a mount beside it', () => {
    const { blueprint, id } = withPart('Wall_Conveyor_8x4_02', v(0, 0, 0));
    const through = reload(draw(drawer('ConveyorBeltMk1'), blueprint, at(v(25, 230, 130), id), at(v(800, 200, 0)), high(0)));
    expect(typed(through, 'ConveyorPoleWall')).toEqual([]);
    near(endsOf(typed(through, 'ConveyorBeltMk1')[0]!)[0], v(0, 200, 100));
    expect(errors(through)).toEqual([]);
    const beside = draw(drawer('ConveyorBeltMk1'), blueprint, at(v(25, -300, 300), id), at(v(25, 300, 300), id));
    expect(typed(beside, 'ConveyorPoleWall')).toHaveLength(2);
  });

  it('stands poles on top of foundations, and mounts supports on their sides', () => {
    const { blueprint, id } = withPart('Foundation_8x4_01', v(0, 0, 200));
    const drawn = draw(drawer('ConveyorBeltMk1'), blueprint, at(v(-300, 0, 400), id), high(400), at(v(300, 0, 400), id), high(400));
    expect(typed(drawn, 'ConveyorPole').map(({ transform }) => transform.translation.z)).toEqual([400, 400]);
    const side = draw(drawer('ConveyorBeltMk1'), blueprint, at(v(-300, 400, 200), id), at(v(300, 400, 200), id));
    expect(typed(side, 'ConveyorPoleWall')).toHaveLength(2);
  });
});

describe('power lines on surfaces', () => {
  it('puts up a pole at the end, and carries on from the last', () => {
    const line = drawer('PowerLine');
    const { blueprint, id } = withPart('PowerPoleMk2', v(-800, 0, 0), 90);
    const drawn = reload(draw(line, blueprint, at(v(-800, 0, 300), id), at(v(0, 0, 0)), at(v(800, 50, 0))));
    // They are made and turned like the first.
    const poles = typed(drawn, 'PowerPoleMk2').map(({ transform }) => transform);
    expect(poles.map(({ translation }) => translation)).toEqual([v(-800, 0, 0), v(0, 0, 0), v(800, 50, 0)]);
    for (const { rotation } of poles) expect(yawOf(rotation)).toBeCloseTo(90);
    expect(typed(drawn, 'PowerLine')).toHaveLength(2);
    const wires = freeConnectors(drawn, 'power').map(({ partId }) => partId);
    expect(new Set(wires).size).toBe(3);
    expect(errors(drawn)).toEqual([]);
    expect(line.isStarted).toBe(true);
  });

  it('puts an outlet on a wall, and wires the pole that is pointed at', () => {
    const { blueprint, id } = withPart('Wall_8x4_01', v(0, 0, 0));
    const { blueprint: poled, ids: [from] } = addPart(blueprint, template('PowerPoleMk1'), { translation: v(800, 0, 0), rotation: yaw(0), scale3d: { x: 1, y: 1, z: 1 } });
    const first = draw(drawer('PowerLine'), poled, at(v(800, 0, 300), from), at(v(10, 0, 200), id));
    expect(typed(first, 'PowerPoleWall')).toHaveLength(1);
    const [pole] = typed(first, 'PowerPoleMk1');
    const drawn = reload(draw(drawer('PowerLine'), first, at(v(800, 0, 300), pole!.instanceName), at(v(800, 800, 0))));
    expect(typed(drawn, 'PowerPoleMk1')).toHaveLength(2);
    expect(typed(drawn, 'PowerLine')).toHaveLength(2);
    expect(errors(drawn)).toEqual([]);
  });

  it('makes an outlet as double and as good as the one the line comes from', () => {
    const { blueprint, id } = withPart('Wall_8x4_01', v(0, 0, 0));
    const { blueprint: fitted, ids: [from] } = addPart(blueprint, template('PowerPoleWallDouble_Mk2'), { translation: v(0, -200, 200), rotation: yaw(0), scale3d: { x: 1, y: 1, z: 1 } });
    expect(typed(draw(drawer('PowerLine'), fitted, at(v(60, -200, 200), from), at(v(10, 200, 200), id)), 'PowerPoleWallDouble_Mk2')).toHaveLength(2);
    expect(typed(draw(drawer('PowerLine'), fitted, at(v(60, -200, 200), from), at(v(800, 0, 0))), 'PowerPoleMk2')).toHaveLength(1);
  });

  it('starts at a connector only, and puts up no pole where the line is refused', () => {
    const line = drawer('PowerLine');
    expect(line.click(empty, at(v(-800, 0, 0)), context(empty))).toMatchObject({ message: expect.any(String) });
    const { blueprint, id } = withPart('PowerPoleMk1', v(-800, 0, 0));
    draw(line, blueprint, at(v(-800, 0, 300), id));
    expect(line.click(blueprint, at(v(20000, 0, 0)), context(blueprint))).toMatchObject({ message: expect.any(String) });
  });
});
