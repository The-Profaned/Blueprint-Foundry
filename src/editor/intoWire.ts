import type { Blueprint, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { catalog, type ConnectionPoint } from '../catalog';
import { placementOf } from '../rules';
import { addWire, type WireEnd } from './connect';
import { add, distance, multiply, rotate, subtract, yaw } from './math';
import { addPart, allWirePoints, isPart, isWire, makeTemplate, nameSource, removeParts, wirePoints, type AddResult, type PartTemplate } from './operations';
import { towerWires } from './towers';

// A power pole or tower that is pointed at a power line goes in the middle of it: the line makes way for two shorter ones.

const scaled = ({ x, y, z }: Vec3, by: number): Vec3 => ({ x: x * by, y: y * by, z: z * by });

/** Nearer to an end of the line than this there is no room for a pole. */
const ROOM = 100;

/** The connection that takes lines of this kind: those between two towers go to the top of another tower only. */
function connectionFor(blueprint: Blueprint, wire: SaveEntity, typePath: string): ConnectionPoint | undefined {
  if (!isWire(wire) || wire.specialProperties.type !== 'PowerLineSpecialProperties') return undefined;
  const { source, target } = wire.specialProperties;
  const isBetweenTowers = towerWires(blueprint, source.pathName, target.pathName) !== undefined;
  return catalog.get(typePath)?.connections?.find(({ kind, hidden, powerTower = false }) => kind === 'power' && !hidden && powerTower === isBetweenTowers);
}

const isPole = (typePath: string) => /^FGPower(Pole|Tower)Hologram$/.test(placementOf(typePath)?.hologram ?? '');

/**
 * Where a pole in hand goes that is pointed at this power line: turned along it, with its connection on it.
 * How the game lines it up is a guess. Undefined where it can't go in the line.
 */
export function placeInWire(blueprint: Blueprint, wire: SaveEntity, typePath: string, point: Vec3, degrees: number): Transform | undefined {
  const connection = isPole(typePath) ? connectionFor(blueprint, wire, typePath) : undefined;
  const [first, ...others] = allWirePoints(wire);
  if (!connection || !first || first.some((end) => distance(end, point) < ROOM)) return undefined;
  const way = subtract(first[1], first[0]);
  const rotation = multiply(yaw(degrees), yaw((Math.atan2(way.y, way.x) * 180) / Math.PI));
  // Where a straight line would run, not the one that hangs through, so a pole between two others stands as high as they do.
  // The two wires of a line between towers hang from the arms, and the tower stands between them.
  const along = subtract(point, first[0]);
  const part = Math.min(1, Math.max(0, (along.x * way.x + along.y * way.y + along.z * way.z) / distance(...first) ** 2));
  const spots = [first, ...others].map(([from, to]) => add(from, scaled(subtract(to, from), part)));
  const middle = scaled(spots.reduce(add), 1 / spots.length);
  const place = others.length > 0 ? { ...middle, z: middle.z - (connection.wirePoints?.[0]?.z ?? 0) } : middle;
  const translation = subtract(place, rotate(rotation, connection.position));
  // It never goes through the floor of the designer.
  return { translation: { ...translation, z: Math.max(0, translation.z) }, rotation, scale3d: { x: 1, y: 1, z: 1 } };
}

/** Puts the pole there, and two lines of the same kind in the place of the one. */
export function insertInWire(blueprint: Blueprint, wire: SaveEntity, template: PartTemplate, at: Transform): AddResult {
  const connection = connectionFor(blueprint, wire, template.typePath)!;
  const [from, to] = wirePoints(wire)!;
  const { source, target } = wire.specialProperties as unknown as Record<'source' | 'target', { pathName: string }>;
  const line = makeTemplate(blueprint, wire.instanceName, true);
  // Neither half gets the old line's name.
  const newName = nameSource(blueprint);
  const added = addPart(removeParts(blueprint, new Set([wire.instanceName])), template, at, newName);
  const own = `${added.ids[0]}.${connection.name}`.toLowerCase();
  const id = added.blueprint.objects.find((object) => !isPart(object) && object.instanceName.toLowerCase() === own)!.instanceName;
  const middle: WireEnd = { id, position: add(at.translation, rotate(at.rotation, connection.position)) };
  const first = addWire(added.blueprint, line, { id: source.pathName, position: from }, middle, newName);
  return { blueprint: addWire(first.blueprint, line, middle, { id: target.pathName, position: to }, newName).blueprint, ids: added.ids };
}
