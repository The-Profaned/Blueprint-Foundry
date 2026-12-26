import type { Blueprint, SaveComponent, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import {
  add,
  distance,
  isStill,
  movePoint,
  moveTransform,
  subtract,
  toLocal,
  toWorld,
  type RigidMove,
} from './math';
import { floorThickness } from '../rules';
import { isFloorHole } from '../rules/families';

// Every operation returns a new blueprint and leaves the one it was given unchanged,
// which is what makes undo a matter of keeping the old value.

export type GameObject = Blueprint['objects'][number];

export const isPart = (object: GameObject): object is SaveEntity => object.type === 'SaveEntity';

/** The part an object belongs to: itself, or the part that owns the component. */
export const ownerOf = (object: GameObject) => (isPart(object) ? object.instanceName : object.parentEntityName);

interface WireEnds {
  source: { pathName: string };
  target: { pathName: string };
}
const wireEnds = (object: GameObject): WireEnds | undefined =>
  object.specialProperties.type === 'PowerLineSpecialProperties' ? object.specialProperties : undefined;

export const isWire = (object: GameObject): boolean => wireEnds(object) !== undefined;

/** Component name to the part that owns it. */
export function componentOwners(blueprint: Blueprint): Map<string, string> {
  return new Map(blueprint.objects.map((object) => [object.instanceName, ownerOf(object)]));
}

/** The parts at the two ends of a wire. */
export function wireOwners(object: GameObject, owners: Map<string, string>): [string?, string?] | undefined {
  const ends = wireEnds(object);
  return ends && [owners.get(ends.source.pathName), owners.get(ends.target.pathName)];
}

/** The two ends of a wire, in blueprint space. */
export const wirePoints = (wire: SaveEntity): [Vec3, Vec3] | undefined => allWirePoints(wire)[0];

/** The same for each wire, as some connections are made of several side by side. */
export const allWirePoints = (wire: SaveEntity): [Vec3, Vec3][] =>
  (wire.properties.mWireInstances?.values ?? []).flatMap(({ properties }: any) => {
    const ends = properties?.CachedRelativeLocations;
    return Array.isArray(ends) && ends.length > 1 ? [ends.slice(0, 2).map(({ value }) => toWorld(wire.transform, value))] : [];
  });

/**
 * Replaces references to other objects in the blueprint, in place.
 * `replace` returns the new name, null for "nothing", or undefined to leave it.
 */
export function rewriteReferences(value: unknown, replace: (name: string) => string | null | undefined): void {
  if (value === null || typeof value !== 'object') return;
  if ('pathName' in value && typeof value.pathName === 'string') {
    const name = replace(value.pathName);
    if (name === undefined) return;
    // The game itself writes an empty reference for "not connected".
    Object.assign(value, name === null ? { levelName: '', pathName: '' } : { pathName: name });
    return;
  }
  for (const child of Object.values(value)) rewriteReferences(child, replace);
}

export function refersTo(value: unknown, test: (name: string) => boolean): boolean {
  if (value === null || typeof value !== 'object') return false;
  if ('pathName' in value && typeof value.pathName === 'string') return test(value.pathName);
  return Object.values(value).some((child) => refersTo(child, test));
}

/** Copies the object only if one of its references changes. */
function withReferences<T extends GameObject>(
  object: T,
  test: (name: string) => boolean,
  replace: (name: string) => string | null | undefined,
): T {
  if (!refersTo(object.properties, test) && !refersTo(object.specialProperties, test)) return object;
  const copy = structuredClone(object);
  rewriteReferences(copy.properties, replace);
  rewriteReferences(copy.specialProperties, replace);
  return copy;
}

/** The recipes a part was built with, which the blueprint's header lists. */
export function recipesOf(part: SaveEntity): string[] {
  return ['mBuiltWithRecipe', 'mBuiltWithPipelineRecipe']
    .map((name) => part.properties[name]?.value?.pathName)
    .filter((path): path is string => Boolean(path));
}

/** Puts new objects in the blueprint and keeps the header's recipe list in step. */
export function withObjects(before: Blueprint, objects: GameObject[]): Blueprint {
  const used = (list: GameObject[]) => new Set(list.filter(isPart).flatMap(recipesOf));
  const usedBefore = used(before.objects);
  const usedNow = used(objects);
  const kept = before.header.recipeReferences.filter(
    ({ pathName }) => usedNow.has(pathName) || !usedBefore.has(pathName),
  );
  const listed = new Set(kept.map(({ pathName }) => pathName));
  const added = [...usedNow]
    .filter((pathName) => !listed.has(pathName))
    .map((pathName) => ({ levelName: '', pathName }));
  return {
    ...before,
    objects,
    header: { ...before.header, recipeReferences: [...kept, ...added] },
  };
}

/** Parts that the game takes down with this one: the poles of a sign, the stops of an elevator, and the track of a train platform. */
export const takenAlong = ({ properties: { mSignPoles, mFloorStopInfos, mRailroadTrack } }: SaveEntity): string[] =>
  [...(mSignPoles?.values ?? []), ...(mFloorStopInfos?.values ?? []).map(({ properties }: any) => properties.FloorStop?.value), mRailroadTrack?.value]
    .flatMap((reference) => reference?.pathName || []);

/** These parts, and those that belong to them and so go where they go. The track of a train platform stands for the platform. */
export const withOwn = (blueprint: Blueprint, ids: ReadonlySet<string>): Set<string> =>
  new Set(blueprint.objects.filter(isPart).flatMap((part) =>
    ids.has(part.instanceName) || ids.has(part.properties.mRailroadTrack?.value?.pathName) ? [part.instanceName, ...takenAlong(part)] : []));

/** Takes stops and poles that are gone off the lists of an elevator and a sign, in place. Those of a track stay empty until `settleJoints`, because a switch counts them. */
function dropGone(object: GameObject): GameObject {
  if (!isPart(object)) return object;
  const { mFloorStopInfos: stops, mSignPoles: poles } = object.properties;
  if (stops) stops.values = stops.values.filter(({ properties }: any) => properties.FloorStop?.value.pathName);
  if (poles) poles.values = poles.values.filter(({ pathName }: any) => pathName);
  return object;
}

/** Deletes parts, and the power lines attached to them. */
export function removeParts(blueprint: Blueprint, ids: ReadonlySet<string>): Blueprint {
  const owners = componentOwners(blueprint);
  const doomed = new Set([...ids, ...withOwn(blueprint, ids)]);
  for (const object of blueprint.objects) {
    if (wireOwners(object, owners)?.some((owner) => owner !== undefined && doomed.has(owner))) doomed.add(object.instanceName);
  }
  const isGone = (name: string) => doomed.has(owners.get(name) ?? '');
  return withObjects(
    blueprint,
    blueprint.objects
      .filter((object) => !doomed.has(ownerOf(object)))
      .map((object) => {
        const kept = withReferences(object, isGone, (name) => (isGone(name) ? null : undefined));
        return kept === object ? object : dropGone(kept);
      }),
  );
}

const CONNECTIONS = ['mConnectedComponent', 'mConnectedComponents'];

function moveWire(wire: SaveEntity, movedEnds: [boolean, boolean], move: RigidMove): SaveEntity {
  if (movedEnds[0] && movedEnds[1]) return { ...wire, transform: moveTransform(move, wire.transform) } as SaveEntity;
  const points = wirePoints(wire);
  if (!points) return wire;
  const ends = points.map((point, i) => (movedEnds[i] ? movePoint(move, point) : point)) as [Vec3, Vec3];
  const copy = structuredClone(wire);
  setWireEnds(copy, ends);
  return copy;
}

/** Puts a power line between two points, in place. Any wires beside the first keep their distance to it. */
export function setWireEnds(wire: SaveEntity, ends: [Vec3, Vec3]): void {
  const [first, ...others] = allWirePoints(wire);
  if (!first) return;
  setWires(wire, [ends, ...others.map((points) => points.map((point, k) => add(point, subtract(ends[k]!, first[k]!))) as [Vec3, Vec3])]);
}

/** Gives a power line these wires, in place, each from its first end to its second. */
export function setWires(wire: SaveEntity, wires: [Vec3, Vec3][]): void {
  const list = wire.properties.mWireInstances;
  // The game places a power line at its second end.
  wire.transform.translation = { ...wires[0]![1] };
  list.values = wires.map((points, i) => {
    const instance = list.values[i] ?? structuredClone(list.values[0]);
    const { Locations, CachedRelativeLocations } = instance.properties;
    points.forEach((point, k) => {
      CachedRelativeLocations[k].value = toLocal(wire.transform, point);
      // The same in the world where it was built, which a moved wire has never been in.
      if (Locations?.[k]) Locations[k].value = { ...point };
    });
    return instance;
  });
  if (wire.properties.mCachedLength) wire.properties.mCachedLength.value = distance(...wires[0]!);
}

export interface MoveResult {
  blueprint: Blueprint;
  /** How many belt, pipe or rail joints came apart because only one side moved. */
  detached: number;
}

const HOLE_TIES = ['mSnappedPassthroughs', 'mTopSnappedConnection', 'mBottomSnappedConnection'];

/** Unties a line from a floor hole, or the hole from it. Both name the other on the part itself. */
export function cutHoleTies(part: SaveEntity, isApart: (name: string) => boolean): SaveEntity {
  const torn = HOLE_TIES.filter((name) => refersTo(part.properties[name], isApart));
  if (torn.length === 0) return part;
  const copy = structuredClone(part);
  for (const name of torn) rewriteReferences(copy.properties[name], (path) => (isApart(path) ? null : undefined));
  return copy;
}

/**
 * Moves parts as one group. Power lines follow. A belt, pipe or rail joint between a moved
 * part and one that stayed is taken apart, because the two no longer touch.
 */
export function moveParts(blueprint: Blueprint, ids: ReadonlySet<string>, move: RigidMove): MoveResult {
  if (isStill(move) || ids.size === 0) return { blueprint, detached: 0 };
  const owners = componentOwners(blueprint);
  let halves = 0;
  const objects = blueprint.objects.map((object): GameObject => {
    if (isPart(object)) {
      const ends = wireOwners(object, owners);
      if (ends) {
        const moved = ends.map((owner) => owner !== undefined && ids.has(owner)) as [boolean, boolean];
        return moved[0] || moved[1] ? moveWire(object, moved, move) : object;
      }
      const placed = ids.has(object.instanceName)
        ? ({ ...object, transform: moveTransform(move, object.transform) } as SaveEntity)
        : object;
      return cutHoleTies(placed, (name) => owners.has(name) && ids.has(owners.get(name)!) !== ids.has(object.instanceName));
    }
    const moved = ids.has(object.parentEntityName);
    const isCut = (name: string) => {
      const owner = owners.get(name);
      return owner !== undefined && ids.has(owner) !== moved;
    };
    const cut = CONNECTIONS.filter((name) => refersTo(object.properties[name], isCut));
    if (cut.length === 0) return object;
    halves++;
    const copy = structuredClone(object);
    for (const name of cut)
      rewriteReferences(copy.properties[name], (path) => (isCut(path) ? null : undefined));
    return copy;
  });
  return { blueprint: { ...blueprint, objects }, detached: Math.ceil(halves / 2) };
}

/** Hands out instance names that no object in the blueprint uses. */
export function nameSource(blueprint: Blueprint): (oldName: string) => string {
  let highest = 0;
  for (const object of blueprint.objects) {
    if (isPart(object)) highest = Math.max(highest, Number(/_(\d+)$/.exec(object.instanceName)?.[1] ?? 0));
  }
  // Unreal numbers names with a signed 32-bit value, though some saved names go beyond that.
  const taken = new Set(blueprint.objects.map((object) => object.instanceName));
  let next = highest + 1 < 2 ** 31 ? highest + 1 : 2_000_000_000;
  return (oldName) => {
    const base = oldName.replace(/_\d+$/, '');
    while (taken.has(`${base}_${next}`)) next++;
    return `${base}_${next++}`;
  };
}

/** Copies a self-contained set of objects under new names. References to anything else are cleared. */
function copyObjects(source: Blueprint, include: ReadonlySet<string>, newName: (old: string) => string) {
  const owners = componentOwners(source);
  const names = new Map<string, string>();
  for (const id of include) names.set(id, newName(id));
  const rename = (name: string): string | null | undefined => {
    const owner = owners.get(name);
    if (owner === undefined) return undefined;
    const newOwner = names.get(owner);
    return newOwner === undefined ? null : newOwner + name.slice(owner.length);
  };
  const copies = source.objects
    .filter((object) => include.has(ownerOf(object)))
    .map((object) => {
      const copy = structuredClone(object);
      copy.instanceName = rename(object.instanceName)!;
      if (isPart(copy)) rewriteReferences(copy.components, rename);
      else copy.parentEntityName = names.get(object.parentEntityName)!;
      rewriteReferences(copy.properties, rename);
      rewriteReferences(copy.specialProperties, rename);
      return dropGone(copy);
    });
  return { copies, names };
}

export interface AddResult {
  blueprint: Blueprint;
  /** The new parts, without the power lines that came along. */
  ids: string[];
}

/** Copies parts, with the joints and power lines between them, and moves the copies. */
export function duplicateParts(blueprint: Blueprint, ids: ReadonlySet<string>, move: RigidMove): AddResult {
  const owners = componentOwners(blueprint);
  const include = new Set(ids);
  for (const object of blueprint.objects) {
    const ends = wireOwners(object, owners);
    if (!ends) continue;
    if (ends.every((owner) => owner !== undefined && ids.has(owner))) include.add(object.instanceName);
    else include.delete(object.instanceName);
  }
  const { copies } = copyObjects(blueprint, include, nameSource(blueprint));
  const newIds = copies.filter((copy) => isPart(copy) && !isWire(copy)).map((copy) => copy.instanceName);
  const added = withObjects(blueprint, [...blueprint.objects, ...copies]);
  return { blueprint: moveParts(added, new Set(newIds), move).blueprint, ids: newIds };
}

/** Puts everything of another blueprint in this one, where it stood there. */
export function insertBlueprint(into: Blueprint, from: Blueprint): AddResult {
  if (from.header.saveVersion !== into.header.saveVersion || ue5Version(from) !== ue5Version(into))
    throw new Error('That blueprint was saved by a different version of the game than this one.');
  const { copies } = copyObjects(from, new Set(from.objects.filter(isPart).map(({ instanceName }) => instanceName)), nameSource(into));
  const ids = copies.filter((copy) => isPart(copy) && !isWire(copy)).map(({ instanceName }) => instanceName);
  return { blueprint: withObjects(into, [...into.objects, ...copies]), ids };
}

/** One part with its components, cut loose from the blueprint it came from. */
export interface PartTemplate {
  typePath: string;
  part: SaveEntity;
  components: SaveComponent[];
  saveVersion: number;
  ue5Version: number | undefined;
  /** False when the game's data gave the part and no saved one like it was there to compare. */
  proven?: boolean;
}

const ue5Version = (blueprint: Blueprint) => blueprint.header.objectVersionData?.packageFileVersion.ue5Version;

/** Settings that belong to one particular machine, not to its type. */
const OWN_SETTINGS = [
  'mCurrentRecipe', 'mPendingPotential', 'mCurrentPotential', 'mPendingProductionBoost', 'mCurrentProductionBoost',
];
/** Other parts that this one keeps, and where an elevator's cabin is. */
const OWN_PARTS = ['mSignPoles', 'mFloorStopInfos', 'mElevatorCabin', 'mHeightOfCabin', 'mRailroadTrack'];
const isOwnSetting = (name: string) =>
  OWN_PARTS.includes(name) || OWN_SETTINGS.includes(name) || /Productivity(Measurement|Monitor)/.test(name);

/** `keepSettings` keeps the recipe and clock speed, but never the production record. */
export function makeTemplate(blueprint: Blueprint, id: string, keepSettings = false): PartTemplate {
  const { copies } = copyObjects(blueprint, new Set([id]), (name) => name);
  const part = copies.find(isPart)!;
  for (const name of Object.keys(part.properties))
    if (isOwnSetting(name) && !(keepSettings && OWN_SETTINGS.includes(name))) delete part.properties[name];
  // The game doesn't save an empty one.
  for (const { properties } of copies) {
    delete properties.mFluidBox;
    // It is joined to nothing yet.
    if (properties.mConnectedComponents) properties.mConnectedComponents.values = [];
    if (properties.mSwitchPosition) properties.mSwitchPosition.value = 0;
    // Its legs reached down to what was under it there.
    for (const foot of properties.mCachedFeetOffset?.values ?? []) foot.properties.OffsetZ.value = 0;
  }
  return {
    typePath: part.typePath,
    part,
    components: copies.filter((copy): copy is SaveComponent => !isPart(copy)),
    saveVersion: blueprint.header.saveVersion,
    ue5Version: ue5Version(blueprint),
  };
}

/** True when a part of the same kind already stands in exactly this place. */
export const isOccupied = (blueprint: Blueprint, typePath: string, { translation, rotation }: Transform): boolean =>
  blueprint.objects.some(
    (part) =>
      isPart(part) &&
      part.typePath === typePath &&
      distance(part.transform.translation, translation) < 1 &&
      Math.abs(
        part.transform.rotation.x * rotation.x + part.transform.rotation.y * rotation.y +
        part.transform.rotation.z * rotation.z + part.transform.rotation.w * rotation.w,
      ) > 0.99999,
  );

/** Farther out than any designer reaches, in cm. A part beyond it comes from a mistyped number. */
export const FARTHEST = 100_000;

/** True when every part has a usable place. */
export const hasSoundPlaces = (blueprint: Blueprint): boolean =>
  blueprint.objects.every((part) => {
    if (!isPart(part)) return true;
    const { translation: t, rotation: r, scale3d: s } = part.transform;
    return (
      [t.x, t.y, t.z].every((value) => Math.abs(value) <= FARTHEST) &&
      [r.x, r.y, r.z, r.w, s.x, s.y, s.z].every(Number.isFinite)
    );
  });

/** How long a beam can be, in cm. The longest is the game's mMaxLength. */
export const SHORTEST_BEAM = 100;
export const LONGEST_BEAM = 4000;

/** Changes a beam's length. */
export function withLength(blueprint: Blueprint, id: string, length: number): Blueprint {
  const objects = blueprint.objects.map((part) => {
    if (part.instanceName !== id) return part;
    const copy = structuredClone(part);
    copy.properties.mLength.value = length;
    return copy;
  });
  return { ...blueprint, objects };
}

/** A floor hole that knows how thick the floor around it is, as the game saves it. Other parts stay as they are. */
export function throughFloor(blueprint: Blueprint, hole: SaveEntity): SaveEntity {
  if (!isFloorHole(hole.typePath)) return hole;
  for (const floor of blueprint.objects) {
    if (!isPart(floor)) continue;
    const thickness = floorThickness(floor.typePath);
    if (thickness === undefined) continue;
    const { x, y, z } = toLocal(floor.transform, hole.transform.translation);
    if (Math.max(Math.abs(x), Math.abs(y)) > 401 || Math.abs(z) > 1) continue;
    const mSnappedBuildingThickness = {
      type: 'FloatProperty',
      name: 'mSnappedBuildingThickness',
      propertyTagType: { name: 'FloatProperty', children: [] },
      value: thickness,
    };
    return { ...hole, properties: { ...hole.properties, mSnappedBuildingThickness } } as SaveEntity;
  }
  return hole;
}

/** A template can only go into a blueprint saved in the same file format. */
export const canUseTemplate = (blueprint: Blueprint, template: PartTemplate): boolean =>
  template.saveVersion === blueprint.header.saveVersion && template.ue5Version === ue5Version(blueprint);

export function addPart(
  blueprint: Blueprint,
  template: PartTemplate,
  transform: Transform,
  newName = nameSource(blueprint),
): AddResult {
  if (!canUseTemplate(blueprint, template))
    throw new Error('That part was saved by a different version of the game than this blueprint.');
  const source = { ...blueprint, objects: [template.part, ...template.components] };
  const { copies } = copyObjects(source, new Set([template.part.instanceName]), newName);
  const copy = copies.find(isPart)!;
  const part = throughFloor(blueprint, { ...copy, transform: structuredClone(transform) } as SaveEntity);
  return { blueprint: withObjects(blueprint, [...blueprint.objects, ...copies.map((object) => (object === copy ? part : object))]), ids: [part.instanceName] };
}
