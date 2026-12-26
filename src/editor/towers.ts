import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { add, distance, rotate, subtract, toWorld } from './math';
import { allWirePoints, isPart, setWires } from './operations';

// A line between two power towers is one part with two wires, one on each arm. All other lines have one.

/** The arms of a tower that this connection is at, in blueprint space. Undefined for any other connection. */
function armsAt(parts: ReadonlyMap<string, SaveEntity>, connection: string): { tower: SaveEntity; at: Vec3[]; side: Vec3 } | undefined {
  const dot = connection.lastIndexOf('.');
  const tower = parts.get(connection.slice(0, dot));
  if (!tower) return undefined;
  const point = catalog.get(tower.typePath)?.connections?.find(({ name }) => name === connection.slice(dot + 1));
  if (!point?.powerTower || point.wirePoints?.length !== 2) return undefined;
  const at = point.wirePoints.map((arm) => toWorld(tower.transform, add(point.position, arm)));
  return { tower, at, side: rotate(tower.transform.rotation, { x: 0, y: 1, z: 0 }) };
}

const partsOf = (blueprint: Blueprint) => new Map(blueprint.objects.filter(isPart).map((part) => [part.instanceName, part]));

/** Where the two wires between these towers end. Undefined unless both ends are at the top of a tower. */
export function towerWires(blueprint: Blueprint, from: string, to: string, parts = partsOf(blueprint)): [Vec3, Vec3][] | undefined {
  const [a, b] = [armsAt(parts, from), armsAt(parts, to)];
  if (!a || !b) return undefined;
  const way = subtract(b.at[0]!, a.at[0]!);
  const length = Math.hypot(way.x, way.y) || 1;
  const across = (side: Vec3) => (side.y * way.x - side.x * way.y) / length;
  // Each wire stays on its side of the way to the other tower, so arms trade places when that one faces back.
  const sides = across(a.side) * across(b.side);
  const isCrossed = (Math.abs(sides) > 1e-3 ? sides : a.side.x * b.side.x + a.side.y * b.side.y) < 0;
  const [first, second] = isCrossed ? [...b.at].reverse() : b.at;
  return [[a.at[0]!, first!], [a.at[1]!, second!]];
}

/** Puts both wires of a line back on the arms after its towers were placed, moved, turned or mirrored. */
export function settleTowerWires(from: Blueprint, to: Blueprint): Blueprint {
  if (from === to) return to;
  const old = new Set(from.objects);
  let parts: Map<string, SaveEntity> | undefined;
  let hasChanged = false;
  const objects = to.objects.map((object) => {
    if (!isPart(object) || object.specialProperties.type !== 'PowerLineSpecialProperties') return object;
    parts ??= partsOf(to);
    const { source, target } = object.specialProperties;
    const ends = [source.pathName, target.pathName] as const;
    const isUntouched = [object, ...ends.map((name) => parts!.get(name.slice(0, name.lastIndexOf('.'))))].every((part) => part && old.has(part));
    const wires = isUntouched ? undefined : towerWires(to, ...ends, parts);
    if (!wires) return object;
    const saved = allWirePoints(object);
    if (saved.length === 2 && saved.every((points, i) => points.every((point, k) => distance(point, wires[i]![k]!) < 0.1))) return object;
    hasChanged = true;
    const copy = structuredClone(object);
    setWires(copy, wires);
    return copy;
  });
  return hasChanged ? { ...to, objects } : to;
}
