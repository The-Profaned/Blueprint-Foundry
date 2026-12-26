import { getParts } from '../../src/blueprint/io';
import type { Blueprint, SaveEntity } from '../../src/blueprint/types';
import { Curve } from '../../src/rules/curve';
import type { SplinePoint } from '../../src/rules/types';
import type { Calls, Host } from './host';
import { list } from './look';

// Where a hypertube takes the player. Unreal moves them, and only needs the ways and how they follow on each other.

/** One end of a way: the number of the way and which end, 0 or 1. */
type End = [way: number, end: 0 | 1];

export interface Way {
  /** x, y and z of places along its middle, from end 0 to end 1. */
  points: number[];
  /** For each end, the ends where the player can go on, the usual one first. None is the way out. */
  on: [End[], End[]];
}

export interface RideReply {
  is: 'ride';
  ways: Way[];
  /** Where the player gets in, by the id of the entrance. Those without a tube are missing. */
  entrances: Record<string, End>;
}

/** How far apart the places are, in cm. */
const EVERY = 50;

interface Junction {
  /** The ways through it: from and to which of its connections, and the points on them, each with its tangent. From the game's own spline components. */
  ways: [number, number, [number, number, number, number][]][];
  /** For each connection, those where the player can come out, the usual one first. */
  outs: number[][];
}
const JUNCTIONS: Record<string, Junction> = {
  // The usual way is the one to the left (satisfactory.wiki.gg/wiki/Hypertube_Junction).
  Build_HyperTubeJunction_C: {
    ways: [
      [0, 1, [[-206.96, -121.34, 158.7, 100.86], [-0.23, -29.99, 236.49, 5.37], [206.96, -121.34, 116.77, -68.43]]],
      [0, 2, [[-206.96, -121.34, 132.07, 92], [-30.93, -0.07, 108.93, 91.11], [0, 240, -1.79, 84.59]]],
      [1, 2, [[206.96, -121.34, -115.06, 58.89], [24.02, 12.78, -70.53, 114.22], [0, 240, -4.88, 153.17]]],
    ],
    outs: [[1, 2], [2, 0], [0, 1]],
  },
  // Straight on, unless the player says otherwise. There is no way between its two outer ends.
  Build_HypertubeTJunction_C: {
    ways: [
      [0, 1, [[230.91, 0, -461.02, 0], [-230.11, 0, -70, 0]]],
      [0, 2, [[227.73, 0, -184.1, 0], [5.76, 36.4, -167.76, 141.22], [-113.02, 195.8, -45, 77.94]]],
    ],
    outs: [[1, 2], [0], [0]],
  },
};

const classOf = ({ typePath }: SaveEntity) => typePath.slice(typePath.lastIndexOf('.') + 1);
/** Unreal ignores case in names, and saves differ in it. */
const key = (name: string) => name.toLowerCase();

function placesOn(part: SaveEntity, spline: SplinePoint[]): number[] {
  const curve = Curve.of({ id: part.instanceName, typePath: part.typePath, transform: part.transform, spline });
  const count = Math.max(1, Math.ceil(curve.length / EVERY));
  return Array.from({ length: count + 1 }, (_, i) => list(curve.position(curve.at((curve.length * i) / count)))).flat();
}

/** Every way through the hypertubes of a blueprint. */
export function waysThrough(blueprint: Blueprint): Pick<RideReply, 'ways' | 'entrances'> {
  const ways: Way[] = [];
  const enter = new Map<string, End[]>();
  /** The two connections of each way. */
  const ends: [string, string][] = [];
  const starts: string[] = [];
  const addWay = (part: SaveEntity, spline: SplinePoint[], names: [string, string]): number => {
    ends.push(names);
    return ways.push({ points: placesOn(part, spline), on: [[], []] }) - 1;
  };
  for (const part of getParts(blueprint)) {
    if (classOf(part) === 'Build_PipeHyperStart_C') starts.push(part.instanceName);
    const junction = JUNCTIONS[classOf(part)];
    if (junction) {
      const name = (connection: number) => key(`${part.instanceName}.Connection${connection}`);
      const first = ways.length;
      for (const [from, to, points] of junction.ways) {
        addWay(part, points.map(([x, y, tx, ty]) => {
          const tangent = { x: tx, y: ty, z: 0 };
          return { location: { x, y, z: 0 }, arriveTangent: tangent, leaveTangent: tangent };
        }), [name(from), name(to)]);
      }
      junction.outs.forEach((outs, from) => enter.set(name(from), outs.map((to): End => {
        const way = junction.ways.findIndex(([a, b]) => (a === from && b === to) || (a === to && b === from));
        return [first + way, junction.ways[way]![0] === from ? 0 : 1];
      })));
    } else if (classOf(part) === 'Build_PipeHyper_C') {
      const spline: SplinePoint[] = part.properties.mSplineData?.values.map(({ properties }: any) => ({
        location: properties.Location.value, arriveTangent: properties.ArriveTangent.value, leaveTangent: properties.LeaveTangent.value,
      })) ?? [];
      if (spline.length < 2) continue;
      const names: [string, string] = [key(`${part.instanceName}.PipeHyperConnection0`), key(`${part.instanceName}.PipeHyperConnection1`)];
      const way = addWay(part, spline, names);
      names.forEach((name, end) => enter.set(name, [[way, end as 0 | 1]]));
    }
  }
  const joined = new Map<string, string>();
  for (const { instanceName, properties } of blueprint.objects) {
    const other = properties.mConnectedComponent?.value?.pathName;
    if (other) joined.set(key(instanceName), key(other));
  }
  const into = (connection: string): End[] => enter.get(joined.get(key(connection)) ?? '') ?? [];
  ways.forEach((way, i) => (way.on = [into(ends[i]![0]), into(ends[i]![1])]));
  const entrances = Object.fromEntries(starts.flatMap((id) => into(`${id}.PipeHyperStartConnection`).slice(0, 1).map((end) => [id, end])));
  return { ways, entrances };
}

export const ride = (host: Host): Calls<RideReply> => ({
  ride: () => {
    const { ways, entrances } = waysThrough(host.blueprint);
    return { is: 'ride', ways, entrances };
  },
});
