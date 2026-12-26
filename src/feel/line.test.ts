import { describe, expect, it } from 'vitest';
import { catalog } from '../catalog';
import { joins } from '../rules/joins';
import { BUILD_MODES, buildModesFor, lastMode, lineOf, modeGroup, stepAlong, zoopAxes, type Ray } from './line';

const part = (name: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!;
const foundation = part('Foundation_8x1_01');
const at = (x: number, y: number, z: number, turn = 0) => ({
  translation: { x, y, z },
  rotation: { x: 0, y: 0, z: Math.sin(turn / 2), w: Math.cos(turn / 2) },
  scale3d: { x: 1, y: 1, z: 1 },
});

const from = (x: number, y: number, z: number, to: [number, number, number]): Ray => {
  const [dx, dy, dz] = [to[0] - x, to[1] - y, to[2] - z];
  const length = Math.hypot(dx, dy, dz);
  return { origin: { x, y, z }, direction: { x: dx / length, y: dy / length, z: dz / length } };
};
const REACH = 10_000;
const [ZOOP, VERTICAL] = [1, 2];
/** Where the parts of a line from the origin stand, as whole centimetres. */
const zoop = (name: string, ray: Ray, mode = ZOOP) =>
  lineOf(part(name), at(0, 0, 0), ray, REACH, mode).map(({ translation: { x, y, z } }) => [x, y, z].map((v) => Math.round(v) + 0));

describe('zoop', () => {
  it('fills the way to the pointer with touching parts', () => {
    const line = lineOf(foundation, at(100, 0, 50), from(0, -2000, 1500, [-1600, 300, 50]), REACH, ZOOP);
    expect(line.map((t) => t.translation.x)).toEqual([100, -700, -1500]);
  });

  it('adds nothing while the pointer is on the first part', () => {
    for (const spot of [[0, 0, 50], [390, 390, 50], [-399, 0, 50]] as [number, number, number][])
      expect(lineOf(foundation, at(0, 0, 50), from(900, -2000, 1500, spot), REACH, ZOOP)).toHaveLength(1);
  });

  it('stays flat and stops at ten, also when pointing at the sky', () => {
    const line = zoop('Foundation_8x1_01', from(-1000, 0, 200, [0, 0, 400]));
    expect(line).toHaveLength(10);
    expect(line.every(([, , z]) => z === 0)).toBe(true);
  });

  it("follows the part's own axes when it is turned", () => {
    const line = lineOf(foundation, at(0, 0, 0, Math.PI / 4), from(0, 0, 2000, [800, 800, 0]), REACH, ZOOP);
    expect(line).toHaveLength(2);
    expect(line[1]!.translation.x).toBeCloseTo(565.7, 1);
    expect(line[1]!.translation.y).toBeCloseTo(565.7, 1);
  });

  it('climbs with a ramp', () => {
    // Ramps go up towards the back.
    expect(zoop('Ramp_8x4_01', from(-1600, -3000, 2500, [-1600, 0, 800]))).toEqual([[0, 0, 0], [-800, 0, 400], [-1600, 0, 800]]);
    expect(zoop('Ramp_8x4_01', from(0, -3000, 2500, [0, 800, 0]))).toEqual([[0, 0, 0], [0, 800, 0]]);
  });

  it('keeps to the directions that a part allows', () => {
    const [along, across] = [from(0, -3000, 2500, [2000, 0, 0]), from(0, -3000, 2500, [0, 2000, 0])];
    expect(zoop('WalkwayStraight', along)).toHaveLength(6);
    expect(zoop('WalkwayStraight', across)).toHaveLength(1);
    expect(zoop('Railing_01', along)).toHaveLength(1);
    expect(zoop('Railing_01', across)).toHaveLength(6);
  });

  it('goes sideways or up from a wall', () => {
    expect(zoop('Wall_8x4_01', from(-3000, 0, 500, [0, 1600, 300]))).toEqual([[0, 0, 0], [0, 800, 0], [0, 1600, 0]]);
    expect(zoop('Wall_8x4_01', from(-3000, 0, 200, [0, 0, 1000]))).toEqual([[0, 0, 0], [0, 0, 400], [0, 0, 800]]);
  });
});

it('goes along the face of a sign, by its size without the frame', () => {
  expect(zoop('StandaloneWidgetSign_Medium', from(0, 2000, 50, [-290, 0, 20]))).toEqual([[0, 0, 0], [-200, 0, 0]]);
  expect(zoop('StandaloneWidgetSign_Huge', from(0, 3000, 50, [0, 0, 1100]))).toEqual([[0, 0, 0], [0, 0, 800]]);
  for (const { typePath, hologram } of catalog.all().filter(({ typePath }) => typePath.includes('.Build_StandaloneWidgetSign_'))) {
    expect(buildModesFor(catalog.get(typePath))).toBe(2);
    expect([hologram, stepAlong(typePath, 'x').x % 50, stepAlong(typePath, 'z').z % 50]).toEqual([hologram, 0, 0]);
  }
});

it('stacks in Vertical, and stops at ten', () => {
  const up = lineOf(foundation, at(0, 0, 50), from(-1000, 0, 200, [0, 0, 400]), REACH, VERTICAL);
  expect(up.map((t) => t.translation.z)).toEqual([50, 150, 250, 350]);
  expect(lineOf(foundation, at(0, 0, 50), from(-1000, 0, 200, [0, 0, 9000]), REACH, VERTICAL)).toHaveLength(10);
  // Looking away from the first part must not build behind the camera.
  expect(lineOf(foundation, at(0, 0, 50), from(-1000, 0, 200, [-2000, 0, 900]), REACH, VERTICAL)).toHaveLength(1);
});

it.each([
  ['Foundation_8x4_01', 3], ['QuarterPipe', 2], ['Wall_8x4_01', 2], ['Ramp_8x4_01', 2], ['Roof_A_01', 2], ['PillarMiddle', 2],
  ['Railing_01', 2], ['Barrier_Low_01', 2], ['CatwalkStraight', 2], ['ConveyorPoleStackable', 2], ['StackableShelf', 2],
  ['CatwalkCorner', 1], ['PillarBase', 1], ['Ramp_UpCorner_Concrete_8x1', 1], ['SmelterMk1', 1], ['ConveyorPole', 1],
])('gives %s the first %i build modes', (name, count) => {
  expect(buildModesFor(part(name))).toBe(count);
  expect(BUILD_MODES.length).toBe(3);
});

it('puts the parts of a line where they would snap to each other', () => {
  let compared = 0;
  for (const def of catalog.all()) {
    const { typePath } = def;
    // Nothing snaps to the front of these.
    if (/Inverted/.test(typePath)) continue;
    const snapped = joins(typePath, typePath, 0).filter(({ turn }) => turn === 0).map((join) => join.at);
    for (const axis of zoopAxes(def)) {
      const step = stepAlong(typePath, axis);
      const beside = snapped.find((spot) => spot[axis] > 0 && (['x', 'y'] as const).every((other) => other === axis || !spot[other] || (axis === 'z' && other === 'x')));
      if (!beside) continue;
      expect({ typePath, ...step }).toEqual({ typePath, ...beside });
      compared++;
    }
  }
  expect(compared).toBeGreaterThan(200);
});

it('shares the last build mode within the architecture and within pipes', () => {
  const [floor, wall, barrier, belt, pipe, tube] = ['Foundation_8x1_01', 'Wall_8x4_01', 'Barrier_Low_01', 'ConveyorBeltMk1', 'Pipeline', 'PipeHyper'].map((name) =>
    catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath) as [string, string, string, string, string, string];
  expect([floor, wall, barrier, belt, pipe, tube].map(modeGroup)).toEqual(['architecture', 'architecture', barrier, belt, 'pipe', 'pipe']);
  expect(lastMode({ architecture: 1 }, wall)).toBe(1);
  // Only foundations have the third one.
  expect([lastMode({ architecture: 2 }, floor), lastMode({ architecture: 2 }, wall), lastMode({ architecture: 2 }, barrier)]).toEqual([2, 0, 0]);
});
