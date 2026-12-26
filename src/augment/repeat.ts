import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { addWire } from '../editor/connect';
import { add, distance, subtract, toWorld, translationOnly, ZERO } from '../editor/math';
import { duplicateParts, isPart, makeTemplate, wirePoints } from '../editor/operations';
import { catalog } from '../catalog';
import { designerSize, rules, toPlacedParts, type PlacementIssue } from '../rules';
import { joinTouching, openConnections, solidParts } from './connections';
import { connectionsOf } from './gameData';
import { Notes, type EditResult } from './result';

export interface RepeatOptions {
  /** The section to repeat. */
  ids: ReadonlySet<string>;
  /** From one copy to the next, in cm. */
  step: Vec3;
  /** How many copies to add. */
  count: number;
}

export interface RepeatResult extends EditResult {
  /** How many copies were added, which is less than asked if the next one wouldn't fit. */
  added: number;
}

const designerOf = (blueprint: Blueprint): Vec3 =>
  designerSize((blueprint.header as unknown as { designerDimension: Vec3 }).designerDimension);
/** So large that nothing is ever outside. */
const ANYWHERE: Vec3 = { x: 1e7, y: 1e7, z: 1e7 };

/** What the game would refuse about these parts. */
function errorsOf(blueprint: Blueprint, ids: ReadonlySet<string>, size = designerOf(blueprint)): PlacementIssue[] {
  const parts = toPlacedParts(blueprint);
  return rules
    .check(parts.filter(({ id }) => ids.has(id)), { parts, catalog, designerSize: size })
    .filter(({ severity }) => severity === 'error');
}

/** Finds the part of the same kind that stands exactly `shift` away from another. */
function neighbour(parts: readonly SaveEntity[], part: SaveEntity, shift: Vec3): SaveEntity | undefined {
  const place = add(part.transform.translation, shift);
  return parts.find(
    (other) => other.typePath === part.typePath && distance(other.transform.translation, place) < 1,
  );
}

interface Link {
  wire: SaveEntity;
  /** The connection inside the section, and which end of the wire it is. */
  inner: string;
  innerEnd: 0 | 1;
  /** The same connection as the outer end's, but on the section's own matching part. */
  match: string;
  /** Where the outer end is, counted in steps from its match: -1 for the section before, 1 for the one after. */
  side: -1 | 1;
}

/** Power lines from the section to the section before or after it, which the copies should have as well. */
function outsideLinks(blueprint: Blueprint, { ids, step }: RepeatOptions): Link[] {
  const parts = solidParts(blueprint);
  const byName = new Map(parts.map((part) => [part.instanceName, part]));
  const split = (path: string) => [path.slice(0, path.lastIndexOf('.')), path.slice(path.lastIndexOf('.'))] as const;
  const links: Link[] = [];
  for (const wire of blueprint.objects) {
    const special = wire.specialProperties;
    if (!isPart(wire) || special.type !== 'PowerLineSpecialProperties') continue;
    const ends = [special.source.pathName, special.target.pathName] as const;
    const isInside = ends.map((end) => ids.has(split(end)[0]));
    if (isInside[0] === isInside[1]) continue;
    const innerEnd = isInside[0] ? 0 : 1;
    const [outerId, connection] = split(ends[innerEnd === 0 ? 1 : 0]);
    const outer = byName.get(outerId);
    if (!outer) continue;
    for (const side of [-1, 1] as const) {
      const back = { x: -side * step.x, y: -side * step.y, z: -side * step.z };
      const match = neighbour(parts, outer, back);
      if (match && ids.has(match.instanceName))
        links.push({ wire, inner: ends[innerEnd], innerEnd, match: match.instanceName + connection, side });
    }
  }
  return links;
}

/** The copy of each part of the section, found by where it stands. */
function copyNames(section: readonly SaveEntity[], copies: readonly SaveEntity[], shift: Vec3): Map<string, string> {
  const names = new Map<string, string>();
  const left = new Set(copies);
  for (const part of section) {
    const copy = neighbour([...left], part, shift);
    if (!copy) continue;
    left.delete(copy);
    names.set(part.instanceName, copy.instanceName);
  }
  return names;
}

const renamed = (connection: string, names: ReadonlyMap<string, string>): string | undefined => {
  const dot = connection.lastIndexOf('.');
  const owner = names.get(connection.slice(0, dot));
  return owner && owner + connection.slice(dot);
};

/**
 * Adds copies of a section in a row. Belts, pipes and tracks that meet between copies are joined,
 * and a power line that ran to the section before is repeated too. Stops at the first copy that
 * the game would refuse.
 */
export function repeatParts(blueprint: Blueprint, options: RepeatOptions): RepeatResult {
  const { step, count } = options;
  const notes = new Notes();
  const section = solidParts(blueprint).filter(({ instanceName }) => options.ids.has(instanceName));
  if (section.length === 0 || count < 1 || distance(step, ZERO) < 1)
    return { blueprint, ids: [], notes: [], added: 0 };
  const ids = new Set(section.map(({ instanceName }) => instanceName));
  const links = outsideLinks(blueprint, { ...options, ids });

  let result = blueprint;
  const newIds: string[] = [];
  let previous = new Map(section.map(({ instanceName }) => [instanceName, instanceName]));
  let added = 0;
  while (added < count) {
    const times = added + 1;
    const shift = { x: step.x * times, y: step.y * times, z: step.z * times };
    const copy = duplicateParts(result, ids, translationOnly(shift));
    const fresh = new Set(copy.ids);
    let next = joinTouching(copy.blueprint, new Set([...fresh, ...previous.values()]));
    const names = copyNames(section, solidParts(next).filter(({ instanceName }) => fresh.has(instanceName)), shift);

    for (const link of links) {
      // A line to the section after is repeated from the copy before this one. The original has its own.
      if (link.side === 1 && added === 0) continue;
      const [inside, outside] = link.side === -1 ? [names, previous] : [previous, names];
      const inner = renamed(link.inner, inside);
      const outer = renamed(link.match, outside);
      const points = wirePoints(link.wire);
      if (!inner || !outer || !points) continue;
      const from = link.side === -1 ? shift : subtract(shift, step);
      const ends = [
        { id: link.innerEnd === 0 ? inner : outer, position: add(points[0], from) },
        { id: link.innerEnd === 0 ? outer : inner, position: add(points[1], from) },
      ] as const;
      next = addWire(next, makeTemplate(blueprint, link.wire.instanceName), ends[0], ends[1]).blueprint;
    }

    const [problem] = errorsOf(next, fresh);
    if (problem) {
      // The copy that didn't fit isn't kept, so the note points at the last one that is.
      const [last] = previous.values();
      if (added === 0) notes.add('blocked', `A copy doesn't fit there. ${problem.message}`, last!);
      else notes.add('warning', `Only ${added} of ${count} copies fit. The next one: ${problem.message}`, last!);
      break;
    }
    result = next;
    newIds.push(...copy.ids);
    previous = names;
    added = times;
  }

  if (added > 0) {
    const unpowered = withoutPower(result, new Set(newIds));
    for (const id of unpowered) notes.add('warning', 'These copies still need a power line.', id);
  }
  return { blueprint: result, ids: newIds, notes: notes.list(), added };
}

/** Machines among `ids` that have a power connection with nothing attached. */
function withoutPower(blueprint: Blueprint, ids: ReadonlySet<string>): string[] {
  const wired = new Set<string>();
  for (const { specialProperties: special } of blueprint.objects) {
    if (special.type !== 'PowerLineSpecialProperties') continue;
    for (const { pathName } of [special.source, special.target]) wired.add(pathName.slice(0, pathName.lastIndexOf('.')));
  }
  return solidParts(blueprint)
    .filter(({ instanceName }) => ids.has(instanceName) && !wired.has(instanceName))
    .filter(({ typePath }) => connectionsOf(typePath).some(({ kind }) => kind === 'power'))
    .map(({ instanceName }) => instanceName);
}

/**
 * A step that suits the section along one axis: the shortest that makes an open belt, pipe or track
 * end of one copy meet the next copy without overlaps, or else the section's own length, in whole metres.
 */
export function suggestStep(blueprint: Blueprint, ids: ReadonlySet<string>, axis: 'x' | 'y' | 'z'): number {
  const open = openConnections(blueprint).filter(({ partId }) => ids.has(partId));
  const others = (['x', 'y', 'z'] as const).filter((name) => name !== axis);
  const lengths: number[] = [];
  for (const a of open)
    for (const b of open) {
      const gap = subtract(a.position, b.position);
      const faces = a.facing.x * b.facing.x + a.facing.y * b.facing.y + a.facing.z * b.facing.z < -0.999;
      const fits = a.kind === b.kind && (a.flow === 'any' || b.flow === 'any' || a.flow !== b.flow);
      if (faces && fits && a.facing[axis] > 0.999 && gap[axis] > 1 && others.every((name) => Math.abs(gap[name]) < 2))
        lengths.push(gap[axis]);
    }
  // The ends can meet while bulkier parts beside them collide, so each length is tried out.
  const fits = [...new Set(lengths.map(Math.round))]
    .sort((a, b) => a - b)
    .find((length) => {
      const copy = duplicateParts(blueprint, ids, translationOnly({ ...ZERO, [axis]: length }));
      return errorsOf(joinTouching(copy.blueprint, new Set(copy.ids)), new Set(copy.ids), ANYWHERE).length === 0;
    });
  if (fits) return fits;

  const { low, high } = extentOf(blueprint, ids, axis);
  return Math.max(100, Math.round((high - low) / 100) * 100);
}

/** Where a section begins and ends along an axis, in cm. */
export function extentOf(blueprint: Blueprint, ids: ReadonlySet<string>, axis: 'x' | 'y' | 'z'): { low: number; high: number } {
  let low = Infinity;
  let high = -Infinity;
  const reach = (point: Vec3) => {
    low = Math.min(low, point[axis]);
    high = Math.max(high, point[axis]);
  };
  for (const { instanceName, typePath, transform } of solidParts(blueprint)) {
    if (!ids.has(instanceName)) continue;
    reach(transform.translation);
    const shape = catalog.get(typePath)?.shape;
    if (!shape || !('bounds' in shape)) continue;
    const { min, max } = shape.bounds;
    for (const x of [min.x, max.x])
      for (const y of [min.y, max.y])
        for (const z of [min.z, max.z])
          reach(toWorld(transform, { x, y, z }));
  }
  return { low, high };
}
