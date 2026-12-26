import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { marksFor, rules, toPlacedParts, type PlacedPart, type RulesContext } from '../rules';
import { yawQuat } from '../rules/geometry';
import { addSpline } from './connect';
import { PartLibrary } from './library';
import { placePart } from './onLine';
import { removeParts } from './operations';

const file = (type: string) => new Uint8Array(readFileSync(new URL(`../blueprint/fixtures/2Belt Platform.${type}`, import.meta.url)));
const full = blueprintIO.read({ name: '2Belt Platform', sbp: file('sbp'), sbpcfg: file('sbpcfg') });
const empty = removeParts(full, new Set(getParts(full).map(({ instanceName }) => instanceName)));
const library = new PartLibrary();
library.learn(full);
library.learnSamples();
const template = (type: string) => library.all(empty).find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const context = (blueprint: Blueprint): RulesContext => ({ parts: toPlacedParts(blueprint), catalog, designerSize: v(4800, 4800, 4800) });
const held = (type: string, at: Vec3, yaw = 0): PlacedPart => ({
  id: 'held', typePath: template(type).typePath, transform: { translation: at, rotation: yawQuat(yaw), scale3d: v(1, 1, 1) },
});
const count = (marks: ReturnType<typeof marksFor>['marks']) => {
  const found: Record<string, number> = {};
  for (const { mesh, color } of marks) found[`${mesh} ${color}`] = (found[`${mesh} ${color}`] ?? 0) + 1;
  return found;
};

/** A pipe straight up, 45 m high. */
const pipe = (() => {
  const way = v(0, 0, 4500);
  const point = (location: Vec3) => ({ location, arriveTangent: way, leaveTangent: way });
  return addSpline(empty, template('Pipeline'), [point(v(0, 0, 100)), point(v(0, 0, 4600))], [undefined, undefined]);
})();
const snapped = (blueprint: Blueprint, type: string, z: number) => {
  const around = context(blueprint);
  const line = around.parts.find(({ transform, spline }) => spline && z > transform.translation.z && z < transform.translation.z + spline.at(-1)!.location.z)!;
  const part = held(type, v(0, 60, z));
  return { ...part, transform: rules.snap(part, { ...around, hit: { point: v(0, 60, z), partId: line.id } }) };
};

describe('the marks at connections', () => {
  it('are plates with arrows behind them on a machine, and only arrows on a splitter', () => {
    const { marks } = marksFor([held('ConstructorMk1', v(0, 0, 0))], context(empty));
    expect(count(marks)).toEqual({ 'Frame input': 1, 'Arrows input': 1, 'Frame output': 1, 'Arrows output': 1, 'Power power': 1 });
    expect(count(marksFor([held('ConveyorAttachmentSplitter', v(0, 0, 0))], context(empty)).marks)).toEqual({ 'Arrows input': 1, 'Arrows output': 3 });
  });

  it('are not on belts, lifts and pipes themselves', () => {
    for (const type of ['ConveyorBeltMk1', 'ConveyorLiftMk1', 'Pipeline', 'PipelineMK2'])
      expect([type, marksFor([held(type, v(0, 0, 0))], context(empty)).marks]).toEqual([type, []]);
  });

  it('point out of outputs and into inputs', () => {
    const { marks } = marksFor([held('ConveyorAttachmentSplitter', v(0, 0, 0))], context(empty));
    for (const { color, at } of marks) {
      const { x, y, z, w } = at.rotation;
      const forward = v(1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 0);
      expect(Math.sign(forward.x * at.translation.x + forward.y * at.translation.y)).toBe(color === 'output' ? 1 : -1);
    }
  });

  it('are only arrows on a building nearby', () => {
    const { blueprint } = placePart(empty, template('ConstructorMk1'), held('ConstructorMk1', v(700, 0, 0)).transform);
    const { marks } = marksFor([held('PowerPoleMk1', v(0, 0, 0))], context(blueprint));
    expect(count(marks)).toEqual({ 'Power power': 1, 'Arrows input': 1, 'Arrows output': 1 });
  });
});

describe('the lift of a pump', () => {
  const rings = (marks: ReturnType<typeof marksFor>) => marks.marks.filter(({ mesh }) => mesh === 'Lift').map(({ at }) => Math.round(at.translation.z / 10) * 10);

  it('ends 20 m or 50 m above it, where the pipe gets that far', () => {
    const first = snapped(pipe.blueprint, 'PipelinePump', 1000);
    const found = marksFor([first], context(pipe.blueprint));
    expect(rings(found)).toEqual([Math.round(first.transform.translation.z / 10) * 10 + 2000]);
    expect(found.paths).toHaveLength(1);
    expect(marksFor([snapped(pipe.blueprint, 'PipelinePumpMk2', 1000)], context(pipe.blueprint))).toMatchObject({ paths: [] });
    expect(rings(marksFor([snapped(pipe.blueprint, 'Valve', 1000)], context(pipe.blueprint)))).toEqual([]);
  });

  it('is where the next pump snaps to', () => {
    const first = snapped(pipe.blueprint, 'PipelinePump', 1000);
    const { blueprint } = placePart(pipe.blueprint, template('PipelinePump'), first.transform);
    const end = first.transform.translation.z + 2000;
    expect(snapped(blueprint, 'PipelinePump', end - 70).transform.translation.z).toBeCloseTo(end, -1);
    expect(snapped(blueprint, 'PipelinePump', end - 300).transform.translation.z).toBeLessThan(end - 200);
    // The ring of the first pump stays while the next one is held elsewhere on the pipe.
    expect(rings(marksFor([snapped(blueprint, 'PipelinePump', end - 300)], context(blueprint)))).toContain(Math.round(end / 10) * 10);
  });
});
