import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { join, withoutHead } from './connect';
import { canJoin, freeConnectors, type Connector } from './connectors';
import { endsInHoles, holeConnectors, joinOf, tieToHole } from './holes';
import { add, distance, rotate, yawOf } from './math';
import { isPart } from './operations';

// Lifts and pipes meet floor holes, and lifts meet splitters on them, without two connections that face each other.

/** Ends this close, in cm, count as touching. Saved positions drift by a few hundredths. */
const TOUCHING = 2;

interface LineEnd {
  own: Connector;
  end: 0 | 1;
  at: Vec3;
  /** Up or down along the lift, from this end to the other. */
  way: number;
  turn: number;
}

/** The free ends of lifts, on the lift's own axis. */
function liftEnds(blueprint: Blueprint, free: readonly Connector[]): LineEnd[] {
  const lifts = new Map(blueprint.objects.flatMap((part) => (isPart(part) && part.properties.mTopTransform ? [[part.instanceName, part] as const] : [])));
  return free.flatMap((own): LineEnd[] => {
    const lift = lifts.get(own.partId);
    if (!lift) return [];
    const end = own.id.endsWith('1') ? 1 : 0;
    const top = lift.properties.mTopTransform.value.properties;
    const height: number = top.Translation?.value.z ?? 0;
    const isFar = (end === 1) !== Boolean(lift.properties.mIsReversed?.value);
    const turned = yawOf(lift.transform.rotation) + (isFar && top.Rotation ? yawOf(top.Rotation.value) : 0);
    const { translation, rotation } = lift.transform;
    const at = isFar ? add(translation, rotate(rotation, { x: 0, y: 0, z: height })) : translation;
    return [{ own, end, at, way: Math.sign(height) * (isFar ? -1 : 1), turn: turned }];
  });
}

const isSquare = (a: number, b: number): boolean => Math.abs(a - b - Math.round((a - b) / 90) * 90) < 1;

/**
 * Ties the free ends of `ids` to the floor holes they are in, and joins lifts to the splitters and mergers on them.
 * `base` is a blueprint that this one was made from by a few edits, which makes it quicker.
 * shortcut: a hole that is moved back between two lines that stayed joined isn't tied, until someone misses it.
 */
export function joinColumns(blueprint: Blueprint, ids: ReadonlySet<string>, base?: Blueprint): Blueprint {
  const taken = endsInHoles(blueprint, base);
  const free = (kind: 'belt' | 'pipe') => freeConnectors(blueprint, kind, undefined, base).filter(({ id }) => !taken.has(id));
  const belts = free('belt');
  const lifts = liftEnds(blueprint, belts);
  const isAsked = (a: Connector, b: Connector) => ids.has(a.partId) || ids.has(b.partId);
  let result = blueprint;

  const joined = new Set<LineEnd>();
  const uprights = belts.filter(({ turn }) => turn !== undefined);
  const parts = new Map(uprights.length ? blueprint.objects.map((part) => [part.instanceName, part as SaveEntity]) : []);
  for (const lift of lifts) {
    const met = uprights.find((on) => {
      // A lift that was cut ends in the middle of the part, and one that was drawn from it at its connection.
      const middle = parts.get(on.partId)!.transform.translation;
      const touches = [middle, on.position].some((at) => distance(at, lift.at) < TOUCHING);
      return touches && Math.sign(on.facing.z) === lift.way && canJoin(on, lift.own) && isAsked(on, lift.own);
    });
    if (!met) continue;
    uprights.splice(uprights.indexOf(met), 1);
    joined.add(lift);
    result = join(result, lift.own.id, met.id);
    // One that was drawn from the part starts with a head, above or below it.
    const middle = parts.get(met.partId)!.transform.translation;
    if (lift.end === 1 || distance(middle, lift.at) < TOUCHING) result = withoutHead(result, lift.own.partId, lift.end);
  }

  const pipes = free('pipe').map((own): LineEnd => ({ own, end: own.id.endsWith('1') ? 1 : 0, at: own.position, way: -Math.sign(own.facing.z), turn: 0 }));
  for (const [kind, ends] of [['lift', lifts], ['pipe', pipes]] as const) {
    const holes = holeConnectors(result, kind);
    for (const line of ends) {
      const { own, end, at, way, turn } = line;
      if (joined.has(line) || !holes.some((on) => distance(on.position, at) < TOUCHING)) continue;
      const side = way > 0 ? 'Top' : 'Bottom';
      // Asked again each time, because the line on one side decides about the other.
      const met = holeConnectors(result, kind).find(
        (on) =>
          on.hole!.free.includes(side) && distance(on.position, at) < TOUCHING && canJoin(on, own) && isAsked(on, own) &&
          (kind === 'pipe' ? Math.abs(own.facing.z) > 0.999 : isSquare(on.turn!, turn)),
      );
      if (!met) continue;
      result = tieToHole(result, own.partId, end, met.hole!.id, side);
      const other = joinOf(met);
      if (other) result = join(result, own.id, other);
    }
  }
  return result;
}
