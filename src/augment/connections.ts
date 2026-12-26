import type { Blueprint, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { joinColumns } from '../editor/columns';
import { join } from '../editor/connect';
import { canJoin, freeConnectors, type Connector } from '../editor/connectors';
import { endsInHoles } from '../editor/holes';
import { distance, inverse, rotate, subtract, toWorld } from '../editor/math';
import { isPart, isWire } from '../editor/operations';
import { connectionsOf } from './gameData';

/** Ends this close, in cm, count as touching. Saved positions drift by a few hundredths. */
const TOUCHING = 2;
/** A lift's end can stop this far short of the machine it feeds, as in the sample "Refinery pair". */
const LIFT_GAP = 200;
/** The game stops a tube 21 cm from where the class data puts a junction's end, as in the sample "Hypertube row". */
const TUBE_GAP = 25;

const isLift = (id: string): boolean => id.includes('Build_ConveyorLift');
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

/** Whether two connections meet face to face, so that the game would have joined them. */
export function meet(a: Connector, b: Connector): boolean {
  if (!canJoin(a, b) || dot(a.facing, b.facing) > -0.999) return false;
  const gap = subtract(b.position, a.position);
  const ahead = dot(gap, a.facing);
  const aside = distance(gap, { x: a.facing.x * ahead, y: a.facing.y * ahead, z: a.facing.z * ahead });
  const reach = isLift(a.partId) || isLift(b.partId) ? LIFT_GAP : a.kind === 'hyper' ? TUBE_GAP : 0;
  return aside <= TOUCHING && ahead >= (a.kind === 'hyper' ? -TUBE_GAP : -TOUCHING) && ahead <= reach + TOUCHING;
}

/** Belt, pipe, hypertube and rail connections that nothing is attached to. One in a floor hole only goes on through it. `base` is a blueprint that this one was made from by a few edits, which makes it quicker. */
export function openConnections(blueprint: Blueprint, base?: Blueprint): Connector[] {
  const taken = endsInHoles(blueprint, base);
  return (['belt', 'pipe', 'hyper', 'rail'] as const)
    .flatMap((kind) => freeConnectors(blueprint, kind, connectionsOf, base))
    .filter(({ id }) => !taken.has(id));
}

/** Joins every open connection of `ids` that meets another open one. */
export function joinTouching(blueprint: Blueprint, ids: ReadonlySet<string>): Blueprint {
  const open = openConnections(blueprint);
  const taken = new Set<string>();
  let result = blueprint;
  for (const a of open) {
    if (!ids.has(a.partId) || taken.has(a.id)) continue;
    const [nearest] = open
      .filter((b) => !taken.has(b.id) && meet(a, b))
      .sort((b, c) => distance(a.position, b.position) - distance(a.position, c.position));
    if (!nearest) continue;
    taken.add(a.id).add(nearest.id);
    result = join(result, a.id, nearest.id);
  }
  return joinColumns(result, ids);
}

/** The parts of a blueprint that aren't power lines. */
export const solidParts = (blueprint: Blueprint): SaveEntity[] =>
  blueprint.objects.filter((object): object is SaveEntity => isPart(object) && !isWire(object));

/** Where a point fixed to a part ends up when the part is placed elsewhere. */
export const carry = (from: Transform, to: Transform, point: Vec3): Vec3 =>
  toWorld(to, rotate(inverse(from.rotation), subtract(point, from.translation)));
