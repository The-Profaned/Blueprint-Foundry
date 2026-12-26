import type { Blueprint, SaveComponent, SaveEntity, Transform } from '../blueprint/types';
import { familyOf } from '../rules/families';
import { isLiftAttachment, lineSpot, toPlacedParts, type LineSpot, type PlacedPart } from '../rules';
import { addLift, addSpline, edit, endOf, join, withoutHead, type LineResult } from './connect';
import { holesOf, tieToHole } from './holes';
import { inverse, multiply } from './math';
import { addPart, makeTemplate, nameSource, removeParts, type AddResult, type PartTemplate } from './operations';
import { cutTrackAt } from './tracks';

const OBJECT = { type: 'ObjectProperty', name: 'mSnappedSplineBuildable', propertyTagType: { name: 'ObjectProperty', children: [] } };
const FLOAT = { type: 'FloatProperty', name: 'mOffsetAlongConveyor', propertyTagType: { name: 'FloatProperty', children: [] } };

/** A throughput monitor keeps which belt it is on, and how far along. Without a spot it is on none. */
const watch = (blueprint: Blueprint, monitor: string, spot: Exclude<LineSpot, { kind: 'part' }> | undefined): Blueprint =>
  edit(blueprint, monitor, ({ properties }) => {
    const value = spot ? { levelName: 'Persistent_Level', pathName: spot.line.id } : { levelName: '', pathName: '' };
    properties.mSnappedSplineBuildable = { ...OBJECT, value };
    properties.mOffsetAlongConveyor = { ...FLOAT, value: spot?.kind === 'on' ? spot.offset : 0 };
  });

const beltOf = ({ properties }: Blueprint['objects'][number]): string => properties.mSnappedSplineBuildable?.value?.pathName ?? '';

/** Lets monitors name the belts they are on after an edit. What the edit didn't touch stays as the game saved it. */
export function settleMonitors(from: Blueprint, to: Blueprint): Blueprint {
  const monitors = to.objects.filter(({ typePath }) => typePath.endsWith('.Build_ConveyorMonitor_C'));
  if (monitors.length === 0 || from === to) return to;
  const old = new Set(from.objects);
  const now = new Map(to.objects.map((object) => [object.instanceName, object]));
  const parts = toPlacedParts(to);
  let result = to;
  for (const monitor of monitors) {
    const belt = beltOf(monitor);
    if (belt && old.has(monitor) && old.has(now.get(belt)!)) continue;
    const spot = lineSpot(parts.find(({ id }) => id === monitor.instanceName)!, parts);
    if (spot?.kind !== 'part' && (spot || belt)) result = watch(result, monitor.instanceName, spot);
  }
  return result;
}

/** What the connection of one end of a line is joined to. */
function joinedTo(blueprint: Blueprint, line: string, end: 0 | 1): string | undefined {
  const own = endOf(blueprint, line, end);
  const object = blueprint.objects.find(({ instanceName }) => instanceName === own) as SaveComponent | undefined;
  return object?.properties.mConnectedComponent?.value?.pathName || undefined;
}

/** Unreal ignores case in names, and the class data sometimes differs from the saved name. */
function connectionNamed(blueprint: Blueprint, id: string, name: string): string {
  const part = blueprint.objects.find(({ instanceName }) => instanceName === id) as SaveEntity;
  const wanted = `${id}.${name}`.toLowerCase();
  const found = part.components.find(({ pathName }) => pathName.toLowerCase() === wanted);
  if (!found) throw new Error(`${part.typePath} has no ${name}`);
  return found.pathName;
}

type NewName = (oldName: string) => string;

/** Cuts a lift where a splitter or merger stands on it. Both pieces end at its origin, turned as the lift's output was. */
function cutLift(blueprint: Blueprint, lift: PlacedPart, id: string, height: number, newName: NewName): [LineResult, LineResult] {
  const { transform, liftTop, liftReversed } = lift;
  const { x, y, z } = transform.translation;
  const base = { z, rotation: transform.rotation };
  const top = { z: z + liftTop!.translation.z, rotation: multiply(transform.rotation, liftTop!.rotation) };
  const [from, to] = liftReversed ? [top, base] : [base, top];
  const middle = { z: height, rotation: to.rotation };
  const like = makeTemplate(blueprint, lift.id, true);
  const outer = [joinedTo(blueprint, lift.id, 0), joinedTo(blueprint, lift.id, 1)] as const;
  const [into, out] = to.z > from.z ? ['BottomConnection', 'TopConnection'] : ['TopConnection', 'BottomConnection'];
  const piece = (within: Blueprint, a: typeof base, b: typeof base, joins: readonly [string | undefined, string | undefined]) =>
    addLift(
      within, like,
      { translation: { x, y, z: a.z }, rotation: a.rotation, scale3d: { x: 1, y: 1, z: 1 } },
      { translation: { x: 0, y: 0, z: b.z - a.z }, rotation: multiply(inverse(a.rotation), b.rotation) },
      joins, newName,
    );
  const before = piece(removeParts(blueprint, new Set([lift.id])), from, middle, [outer[0], connectionNamed(blueprint, id, into!)]);
  const after = piece(withoutHead(before.blueprint, before.id, 1), middle, to, [connectionNamed(blueprint, id, out!), outer[1]]);
  return [before, { ...after, blueprint: withoutHead(after.blueprint, after.id, 0) }];
}

/** Adds a part. A splitter, junction or pump that is on a belt or pipe cuts it in two and is joined to both. So does one on a lift. A signal cuts a track. */
export function placePart(blueprint: Blueprint, template: PartTemplate, at: Transform): AddResult {
  if (familyOf(template.typePath) === 'signal') return addPart(cutTrackAt(blueprint, at.translation), template, at);
  const spot = lineSpot({ id: '', typePath: template.typePath, transform: at }, toPlacedParts(blueprint));
  const newName = nameSource(blueprint);
  const added = addPart(blueprint, template, at, newName);
  const id = added.ids[0]!;
  const result = added.blueprint;
  if (!spot) return added;
  if (spot.kind === 'part') {
    const met = join(result, connectionNamed(result, spot.host.id, spot.to), connectionNamed(result, id, spot.connection));
    return { ...added, blueprint: met };
  }
  const line = spot.line.id;
  if (spot.kind === 'end') {
    const met = join(result, endOf(result, line, spot.end), connectionNamed(result, id, spot.connection));
    return { ...added, blueprint: spot.end === 1 && isLiftAttachment(template.typePath) ? withoutHead(met, line, 1) : met };
  }
  const holes = holesOf(result, line);
  const retie = (cut: Blueprint, before: string, after: string) =>
    holes.reduce((all, { end, hole, side }) => tieToHole(all, end ? after : before, end, hole, side), cut);
  if (spot.kind === 'lift') {
    const [before, after] = cutLift(result, spot.line, id, at.translation.z, newName);
    return { blueprint: retie(after.blueprint, before.id, after.id), ids: [id] };
  }
  if (!spot.pieces) return { ...added, blueprint: settleMonitors(blueprint, result) };

  const like = makeTemplate(result, line, true);
  const outer = [joinedTo(result, line, 0), joinedTo(result, line, 1)] as const;
  const [first, last] = spot.pieces;
  const before = addSpline(removeParts(result, new Set([line])), like, first!.route, [outer[0], connectionNamed(result, id, first!.connection)], newName);
  const after = addSpline(before.blueprint, like, last!.route, [connectionNamed(result, id, last!.connection), outer[1]], newName);
  return { blueprint: settleMonitors(blueprint, retie(after.blueprint, before.id, after.id)), ids: [id] };
}
