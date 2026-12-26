import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { blueprintIO, getParts } from '../../src/blueprint/io';
import type { Blueprint } from '../../src/blueprint/types';
import { waysThrough } from './ride';

const folder = new URL('../../src/blueprint/fixtures/', import.meta.url);
const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
const load = (name: string) => blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });

/** Saved parts with only what the ride reads. Each pair of connections is joined both ways. */
function build(parts: [name: string, type: string, x: number][], pairs: [string, string][]): Blueprint {
  const point = (x: number) => ({ properties: { Location: { value: { x, y: 0, z: 0 } }, ArriveTangent: { value: { x: 500, y: 0, z: 0 } }, LeaveTangent: { value: { x: 500, y: 0, z: 0 } } } });
  const entities = parts.map(([instanceName, type, x]) => ({
    type: 'SaveEntity', instanceName, typePath: `/Game/${type}.${type}`, components: [],
    transform: { translation: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } },
    properties: type === 'Build_PipeHyper_C' ? { mSplineData: { values: [point(0), point(1000)] } } : {},
  }));
  const components = pairs.flatMap(([a, b]) => [[a, b], [b, a]]).map(([instanceName, pathName]) => ({
    type: 'SaveComponent', instanceName, typePath: '/Script/FactoryGame.FGPipeConnectionComponentHyper', properties: { mConnectedComponent: { value: { pathName } } },
  }));
  return { objects: [...entities, ...components] } as unknown as Blueprint;
}
const tube = 'Build_PipeHyper_C';

it('leads from tube to tube, and out at an end that joins nothing', () => {
  const { ways, entrances } = waysThrough(build(
    [['In', 'Build_PipeHyperStart_C', 0], ['A', tube, 0], ['B', tube, 1000]],
    // Unreal ignores case in names.
    [['In.PipeHyperStartConnection', 'a.pipehyperconnection0'], ['A.PipeHyperConnection1', 'B.PipeHyperConnection1']],
  ));
  expect(entrances).toEqual({ In: [0, 0] });
  expect(ways[0]!.points.slice(0, 3)).toEqual([0, 0, 0]);
  expect(ways[0]!.points.slice(-3)[0]).toBeCloseTo(1000);
  // The entrance is the way out at the near end.
  expect(ways.map(({ on }) => on)).toEqual([[[], [[1, 1]]], [[], [[0, 1]]]]);
});

it.each([
  // The way to the left first.
  ['Build_HyperTubeJunction_C', [[[3, 0], [4, 0]], [[5, 0], [3, 1]], [[4, 1], [5, 1]]]],
  // Straight on first, and only one way back.
  ['Build_HypertubeTJunction_C', [[[3, 0], [4, 0]], [[3, 1]], [[4, 1]]]],
])('offers the ways through %s', (type, wanted) => {
  const { ways } = waysThrough(build(
    [['A', tube, 0], ['B', tube, 0], ['C', tube, 0], ['J', type, 0]],
    [['A.PipeHyperConnection1', 'J.Connection0'], ['B.PipeHyperConnection1', 'J.Connection1'], ['C.PipeHyperConnection1', 'J.Connection2']],
  ));
  expect(ways.slice(0, 3).map(({ on }) => on[1])).toEqual(wanted);
  // Each way ends in the tubes that it joins.
  expect(ways[3]!.on).toEqual([[[0, 1]], [[1, 1]]]);
  expect(ways[4]!.on).toEqual([[[0, 1]], [[2, 1]]]);
});

it('goes through the tubes of a sample without a jump between two ways', () => {
  const blueprint = load('Hypertube row');
  const { ways, entrances } = waysThrough(blueprint);
  expect(Object.keys(entrances)).toHaveLength(getParts(blueprint).filter(({ typePath }) => typePath.endsWith('Build_PipeHyperStart_C')).length);
  const at = (way: number, end: 0 | 1) => (end ? ways[way]!.points.slice(-3) : ways[way]!.points.slice(0, 3));
  ways.forEach(({ on }, way) => on.forEach((next, end) => {
    for (const [other, start] of next) {
      const [a, b] = [at(way, end as 0 | 1), at(other, start)];
      // The game's own ways through a branch stop up to 23 cm short of the tubes.
      expect(Math.hypot(...a.map((value, i) => value - b[i]!))).toBeLessThan(25);
    }
  }));
});
