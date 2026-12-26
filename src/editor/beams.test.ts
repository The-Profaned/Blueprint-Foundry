import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { rules, toPlacedParts, type RulesContext } from '../rules';
import { isBeam } from '../rules/families';
import { BeamDrawer } from './beams';
import type { DrawAim } from './drawing';
import { PartLibrary } from './library';
import { rotate, subtract, toWorld } from './math';
import { removeParts } from './operations';

const folder = new URL('../blueprint/fixtures/', import.meta.url);
const load = (name: string) => {
  const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
  return blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });
};
const sample = load('Beam frame');
const library = new PartLibrary();
library.learn(sample);
const template = library.all().find(({ typePath }) => typePath.endsWith('.Build_Beam_C'))!;
const empty = removeParts(sample, new Set(getParts(sample).map(({ instanceName }) => instanceName)));
const context = (blueprint: Blueprint): RulesContext => ({
  parts: toPlacedParts(blueprint), catalog, designerSize: { x: 4000, y: 4000, z: 4000 },
});

const eye: Vec3 = { x: 1500, y: -1500, z: 700 };
/** Looking from the eye at a point, which may be on a surface. */
function look(target: Vec3, hit: Partial<DrawAim> = {}): DrawAim {
  const { x, y, z } = subtract(target, eye);
  const size = Math.hypot(x, y, z);
  return { ray: { origin: eye, direction: { x: x / size, y: y / size, z: z / size } }, heightOver: () => 0, ...hit };
}
const onFloor = (x: number, y: number) => look({ x, y, z: 0 }, { point: { x, y, z: 0 } });

function build(mode: string, end: DrawAim, turns = 0, blueprint = empty): { blueprint: Blueprint; beam: SaveEntity } {
  const drawer = new BeamDrawer(template);
  while (drawer.mode !== mode) drawer.nextMode();
  expect(drawer.click(blueprint, onFloor(0, 0), context(blueprint))).toEqual({});
  drawer.rotate(turns);
  const { blueprint: built, message } = drawer.click(blueprint, end, context(blueprint));
  expect(message).toBeUndefined();
  expect(drawer.isStarted).toBe(false);
  const known = new Set(blueprint.objects.map(({ instanceName }) => instanceName));
  const saved = blueprintIO.read(blueprintIO.write(built!));
  return { blueprint: saved, beam: getParts(saved).find(({ instanceName }) => !known.has(instanceName))! };
}
const endOf = (beam: SaveEntity) => toWorld(beam.transform, { x: beam.properties.mLength.value, y: 0, z: 0 });
function expectEnd(beam: SaveEntity, { x, y, z }: Vec3): void {
  const end = endOf(beam);
  expect(end.x).toBeCloseTo(x, 1);
  expect(end.y).toBeCloseTo(y, 1);
  expect(end.z).toBeCloseTo(z, 1);
}

describe('building beams', () => {
  const kinds = library.all().filter(({ typePath }) => isBeam(typePath));
  it('knows every kind of beam', () => expect(kinds.length).toBeGreaterThanOrEqual(8));
  it.each(kinds.map((kind) => [kind.typePath.split('.').at(-1)!, kind] as const))('builds a %s', (_, kind) => {
    const drawer = new BeamDrawer(kind);
    expect(drawer.preview(empty, onFloor(0, 0), context(empty)).part).toBeDefined();
    drawer.click(empty, onFloor(0, 0), context(empty));
    const { blueprint } = drawer.click(empty, look({ x: 0, y: 0, z: 700 }), context(empty));
    const [beam] = getParts(blueprintIO.read(blueprintIO.write(blueprint!)));
    expect(beam!.properties.mLength.value).toBe(700);
  });

  it('starts upright from the floor', () => {
    const { part } = new BeamDrawer(template).preview(empty, onFloor(120, 0), context(empty));
    expect(part!.transform.translation).toMatchObject({ x: 100, y: 0, z: 0 });
    expect(rotate(part!.transform.rotation, { x: 1, y: 0, z: 0 }).z).toBeCloseTo(1);
  });

  it.each<[string, Vec3, Vec3]>([
    ['Default', { x: 20, y: 0, z: 1230 }, { x: 0, y: 0, z: 1200 }],
    ['Default', { x: 610, y: 10, z: 0 }, { x: 600, y: 0, z: 0 }],
    ['Default', { x: 0, y: -780, z: 0 }, { x: 0, y: -800, z: 0 }],
  ])('goes straight along the axes in %s mode', (mode, aim, end) => {
    expectEnd(build(mode, look(aim)).beam, end);
  });

  it('also goes halfway between the axes in Diagonal mode', () => {
    const side = 500 * Math.SQRT1_2;
    expectEnd(build('Diagonal', look({ x: side, y: 0, z: side })).beam, { x: side, y: 0, z: side });
  });

  it('goes straight to what is pointed at in Freeform mode', () => {
    const post = build('Default', look({ x: 0, y: 0, z: 1200 }));
    const drawer = new BeamDrawer(template);
    drawer.nextMode();
    drawer.nextMode();
    drawer.click(post.blueprint, onFloor(700, 0), context(post.blueprint));
    const side = { x: 40, y: 0, z: 810 };
    const { blueprint } = drawer.click(
      post.blueprint, look(side, { point: side, partId: post.beam.instanceName }), context(post.blueprint),
    );
    const brace = getParts(blueprint!).find(({ transform }) => transform.translation.x === 700)!;
    expectEnd(brace, { x: 0, y: 0, z: 800 });
    expect(rules.check(toPlacedParts(blueprint!), context(blueprint!)).filter(({ severity }) => severity === 'error')).toEqual([]);
  });

  it.each([{ x: 700, y: 300, z: 0 }, { x: 700, y: 300, z: 400 }, { x: -500, y: 200, z: 0 }])(
    'keeps a slanted beam level sideways, to %o',
    (end) => {
      const { beam } = build('Freeform', look(end, { point: end }));
      expectEnd(beam, end);
      expect(rotate(beam.transform.rotation, { x: 0, y: 1, z: 0 }).z).toBeCloseTo(0);
      expect(rotate(beam.transform.rotation, { x: 0, y: 0, z: 1 }).z).toBeGreaterThan(0);
    },
  );

  it('prefers a level beam when looking straight down', () => {
    const above = { ray: { origin: { x: 500, y: 500, z: 90_000 }, direction: { x: 0, y: 0, z: -1 } }, heightOver: () => 0 };
    const side = 700 * Math.SQRT1_2;
    expectEnd(build('Diagonal', above).beam, { x: side, y: side, z: 0 });
  });

  it('goes up when someone right in front of it points up, and away when they point at the floor behind', () => {
    const from = { x: 5, y: -1100, z: 900 };
    const seen = (target: Vec3, hit: Partial<DrawAim> = {}) => {
      const to = subtract(target, from);
      const size = Math.hypot(to.x, to.y, to.z);
      return { ray: { origin: from, direction: { x: to.x / size, y: to.y / size, z: to.z / size } }, heightOver: () => 0, ...hit };
    };
    expectEnd(build('Default', seen({ x: 0, y: 0, z: 600 })).beam, { x: 0, y: 0, z: 600 });
    const outside = { x: -5, y: 2200, z: 0 };
    expectEnd(build('Default', seen({ x: 0, y: 0, z: 600 }, { point: outside })).beam, { x: 0, y: 0, z: 600 });
    const behind = { x: 0, y: 1000, z: 0 };
    expectEnd(build('Default', seen(behind, { point: behind })).beam, behind);
  });

  it.each(['Default', 'Diagonal'])('stays short in %s mode while still looking at the start', (mode) => {
    expectEnd(build(mode, onFloor(10, 10)).beam, { x: 0, y: 0, z: 100 });
  });

  it('rolls around its own length with the wheel, and is never longer than 40 m', () => {
    const plain = build('Default', look({ x: 0, y: 0, z: 700 })).beam;
    const rolled = build('Default', look({ x: 0, y: 0, z: 700 }), 2).beam;
    expectEnd(rolled, endOf(plain));
    const up = [plain, rolled].map(({ transform }) => rotate(transform.rotation, { x: 0, y: 0, z: 1 }));
    expect(up[0]!.x * up[1]!.x + up[0]!.y * up[1]!.y + up[0]!.z * up[1]!.z).toBeCloseTo(Math.cos(Math.PI / 6));
    const drawer = new BeamDrawer(template);
    drawer.click(empty, onFloor(0, 0), context(empty));
    const { part } = drawer.preview(empty, look({ x: 0, y: 0, z: 9000 }), context(empty));
    expect(part!.properties.mLength.value).toBe(4000);
  });
});
