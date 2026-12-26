import type { Blueprint, Quat, SaveComponent, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { catalog, type ConnectionPoint } from '../catalog';
import {
  componentOwners, cutHoleTies, duplicateParts, isPart, isWire, nameSource, ownerOf, rewriteReferences, takenAlong, wireOwners,
  setWireEnds,
  wirePoints,
  withObjects,
} from '../editor/operations';
import { isLeftHanded } from '../editor/shapes';
import { isSignal, withHand } from '../editor/signals';
import { sortBranchesOf } from '../editor/tracks';
import { distance, multiply, rotate, translationOnly, ZERO } from '../editor/math';
import { carry, joinTouching } from './connections';
import feetPlaces from './data/feet.json';
import { flipsOf, twinOf, type LocalFlip } from './flips';
import { connectionsOf } from './gameData';
import { Notes, type EditResult } from './result';

// The game can turn a part but not turn it inside out. So a part is mirrored by first flipping it
// in its own space, across a plane where the flipped part looks the same, and then flipping the
// whole placement. The two flips together make an ordinary turn, which the game can store.

export interface MirrorOptions {
  /** The parts to mirror. Missing means everything. */
  ids?: ReadonlySet<string>;
  /** The axis whose direction is reversed. */
  axis: 'x' | 'y';
  /** Where the mirror stands on that axis, in cm. */
  at: number;
  /** Keep the original and add a mirrored copy. */
  copy?: boolean;
  /** Go ahead without the parts that can't be mirrored. Otherwise one such part stops the whole edit. */
  skipBlocked?: boolean;
}

const className = (typePath: string) => typePath.slice(typePath.lastIndexOf('.') + 1);
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const away = (v: Vec3, normal: Vec3, amount: number): Vec3 => ({
  x: v.x - normal.x * amount,
  y: v.y - normal.y * amount,
  z: v.z - normal.z * amount,
});
/** Flips a point or direction across the plane through the origin with this normal. */
const flip = (v: Vec3, normal: Vec3): Vec3 => away(v, normal, 2 * dot(v, normal));

/** Two flips in a row, the second across normal `a` and the first across normal `b`, as one turn. */
const twoFlips = (a: Vec3, b: Vec3): Quat => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
  w: -dot(a, b),
});
const normalized = (q: Quat): Quat => {
  const size = Math.hypot(q.x, q.y, q.z, q.w);
  return { x: q.x / size, y: q.y / size, z: q.z / size, w: q.w / size };
};

const FORWARD: Vec3 = { x: 1, y: 0, z: 0 };

/** For each connection, the one that takes its place when the part is flipped. */
function matchConnections(points: readonly ConnectionPoint[], { normal }: LocalFlip): Map<string, string> {
  const matches = new Map<string, string>();
  const taken = new Set<string>();
  for (const point of points) {
    const position = flip(point.position, normal);
    const facing = flip(rotate(point.rotation, FORWARD), normal);
    // Two connections can share one spot. Each then keeps its own name, and none is used twice.
    const match = [point, ...points].find(
      (other) =>
        !taken.has(other.name) &&
        other.kind === point.kind &&
        other.direction === point.direction &&
        distance(other.position, position) < 2 &&
        (point.kind === 'power' || dot(rotate(other.rotation, FORWARD), facing) > 0.999),
    );
    if (!match) continue;
    taken.add(match.name);
    matches.set(point.name, match.name);
  }
  return matches;
}

interface Form {
  plane: LocalFlip;
  swaps: Map<string, string>;
  /** The part to use instead, when the game has a left and a right version. */
  twin?: string;
}

/** How a kind of part can be mirrored, or why it can't. */
export function mirrorForm(typePath: string): Form | { reason: string } {
  const twin = twinOf(typePath);
  if (twin) return { plane: twin.flip, swaps: new Map(), twin: twin.typePath };
  const planes = flipsOf(typePath);
  if (!planes) return { reason: 'It is not known yet how this kind of part looks mirrored.' };
  const points = connectionsOf(typePath);
  const forms = planes.map((plane) => ({ plane, swaps: matchConnections(points, plane) }));
  // Power connections may end up elsewhere, because power lines can follow them.
  const fits = forms.find(({ swaps }) => points.every(({ name, kind }) => kind === 'power' || swaps.has(name)));
  if (fits) return fits;
  if (points.some(({ kind }) => kind !== 'power'))
    return { reason: "The left and right sides differ, so belts or pipes wouldn't fit, and the game has no mirrored version." };
  return { reason: 'The left and right sides differ, and the game has no mirrored version.' };
}

const mirrorPoint = (point: Vec3, axis: 'x' | 'y', at: number): Vec3 => ({ ...point, [axis]: 2 * at - point[axis] });

function mirrorTransform(transform: Transform, { normal }: LocalFlip, axis: 'x' | 'y', at: number): Transform {
  const world: Vec3 = { x: axis === 'x' ? 1 : 0, y: axis === 'y' ? 1 : 0, z: 0 };
  return {
    translation: mirrorPoint(transform.translation, axis, at),
    rotation: normalized(multiply(twoFlips(world, rotate(transform.rotation, normal)), transform.rotation)),
    scale3d: transform.scale3d,
  };
}

/** Flips the shape a belt, pipe, track or lift stores for itself, in place. */
function mirrorShape(part: SaveEntity, { normal }: LocalFlip): void {
  for (const point of part.properties.mSplineData?.values ?? []) {
    for (const name of ['Location', 'ArriveTangent', 'LeaveTangent']) {
      const saved = point.properties[name];
      if (saved) saved.value = flip(saved.value, normal);
    }
  }
  const top = part.properties.mTopTransform?.value?.properties;
  if (top?.Translation) top.Translation.value = flip(top.Translation.value, normal);
  if (top?.Rotation) {
    const { x, y, z, w } = top.Rotation.value;
    // The axis of a turn flips the opposite way to an ordinary direction.
    const axis = flip({ x, y, z }, normal);
    top.Rotation.value = { ...top.Rotation.value, x: -axis.x, y: -axis.y, z: -axis.z, w };
  }
}

/** The order in which the game lists the outputs of a smart splitter. */
const SMART_ORDER = [0, 2, 1];

/** Settings of a splitter or merger that name its left or right side. */
function mirrorSettings(part: SaveEntity, { normal }: LocalFlip): void {
  // One in a lift can also be flipped from front to back, and then its sides stay where they are.
  if (Math.abs(normal.y) < 0.5) return;
  const priorities = part.properties.mInputPriorities?.values;
  // Input 0 is straight ahead, 1 and 2 are the sides.
  if (priorities) [priorities[1], priorities[2]] = [priorities[2], priorities[1]];
  const rules = part.properties.mSortRules?.values;
  if (!rules) return;
  const outputOf = (rule: (typeof rules)[number]): number => rule.properties.OutputIndex?.value ?? 0;
  // Output 0 is straight ahead, 1 and 2 are the sides.
  for (const rule of rules) if (outputOf(rule) > 0) rule.properties.OutputIndex.value = 3 - outputOf(rule);
  if (part.typePath.includes('SplitterSmart')) rules.sort((a: any, b: any) => SMART_ORDER.indexOf(outputOf(a)) - SMART_ORDER.indexOf(outputOf(b)));
}

/** Where each foot of a machine stands, by its number: x and y in the part's own space, in cm. Read from the sockets of the game's models. */
const FEET: Record<string, Record<string, number[]> | undefined> = feetPlaces;
/** How far a foot's mirror image may be from the foot that takes its place, in cm. */
const SAME_FOOT = 50;

/** Each foot reached down to the ground under it, so the one on the other side takes that over. A foot without a partner there keeps its own. */
function mirrorFeet(typePath: string, legs: SaveComponent, { normal }: LocalFlip): void {
  const saved = legs.properties.mCachedFeetOffset?.values;
  const places = Object.entries(FEET[className(typePath)] ?? {}).map(([foot, [x, y]]) => ({ foot: Number(foot), at: { x: x!, y: y!, z: 0 } }));
  if (!saved || places.length === 0) return;
  const nearest = (at: Vec3) => places.reduce((best, one) => (distance(one.at, at) < distance(best.at, at) ? one : best));
  const partnerOf = (foot: number): number => {
    const own = places.find((one) => one.foot === foot);
    if (!own) return foot;
    const image = flip(own.at, normal);
    const other = nearest(image);
    return distance(other.at, image) < SAME_FOOT && nearest(flip(other.at, normal)) === own ? other.foot : foot;
  };
  const numberOf = (entry: any): number => entry.properties.FeetIndex.value.value;
  const heights = new Map<number, number>(saved.map((entry: any) => [numberOf(entry), entry.properties.OffsetZ.value]));
  for (const entry of saved) entry.properties.OffsetZ.value = heights.get(partnerOf(numberOf(entry))) ?? entry.properties.OffsetZ.value;
}

/** Joints between a moved part and one that stayed no longer touch, so both sides are emptied. */
function cutJoints(blueprint: Blueprint, moved: ReadonlySet<string>): Blueprint {
  const owners = componentOwners(blueprint);
  const objects = blueprint.objects.map((object) => {
    const isMoved = moved.has(ownerOf(object));
    const isCut = ({ pathName }: { pathName: string }) => {
      const owner = owners.get(pathName);
      return owner !== undefined && moved.has(owner) !== isMoved;
    };
    if (isPart(object)) return cutHoleTies(object, (pathName) => isCut({ pathName }));
    const { mConnectedComponent: one, mConnectedComponents: many } = object.properties;
    if (!(one?.value && isCut(one.value)) && !many?.values?.some(isCut)) return object;
    const copy = structuredClone(object);
    const empty = { levelName: '', pathName: '' };
    if (copy.properties.mConnectedComponent) copy.properties.mConnectedComponent.value = empty;
    const list = copy.properties.mConnectedComponents;
    if (list) list.values = list.values.map((value: { pathName: string }) => (isCut(value) ? empty : value));
    return copy;
  });
  return { ...blueprint, objects };
}

export function mirrorParts(blueprint: Blueprint, options: MirrorOptions): EditResult {
  const { axis, at, copy: keepsOriginal = false, skipBlocked = false } = options;
  const notes = new Notes();
  const forms = new Map<string, Form>();
  const chosen = new Set<string>();
  /** What belongs to parts that can't be mirrored, such as the pole of a sign. */
  const left = new Set<string>();
  for (const part of blueprint.objects) {
    if (!isPart(part) || isWire(part) || (options.ids && !options.ids.has(part.instanceName))) continue;
    let form = forms.get(part.typePath);
    if (!form) {
      const found = mirrorForm(part.typePath);
      if ('reason' in found) {
        notes.add('blocked', found.reason, part.instanceName);
        for (const id of takenAlong(part)) left.add(id);
        continue;
      }
      forms.set(part.typePath, (form = found));
    }
    chosen.add(part.instanceName);
  }
  for (const id of left) chosen.delete(id);
  const isBlocked = notes.list().length > 0;
  if (chosen.size === 0 || (isBlocked && !skipBlocked)) return { blueprint, ids: [], notes: notes.list() };

  let start = blueprint;
  let moved: ReadonlySet<string> = chosen;
  if (keepsOriginal) {
    const added = duplicateParts(blueprint, chosen, translationOnly(ZERO));
    start = added.blueprint;
    moved = new Set(added.ids);
  } else start = cutJoints(blueprint, chosen);

  const newName = nameSource(start);
  const newNames = new Map<string, string>();
  const owners = componentOwners(start);
  const formOf = new Map<string, Form>();
  const typeOf = new Map<string, string>();
  const placements = new Map<string, { from: Transform; to: Transform }>();
  for (const part of start.objects) {
    if (!isPart(part) || !moved.has(part.instanceName)) continue;
    const form = forms.get(part.typePath)!;
    formOf.set(part.instanceName, form);
    typeOf.set(part.instanceName, part.typePath);
    if (form.twin)
      newNames.set(part.instanceName, newName(part.instanceName.replace(className(part.typePath), className(form.twin))));
    placements.set(part.instanceName, {
      from: part.transform,
      to: mirrorTransform(part.transform, form.plane, axis, at),
    });
  }

  /** Connections on opposite sides trade places, which here means they trade names. */
  const rename = (name: string): string | undefined => {
    const owner = owners.get(name);
    // Stairs and fences have no components, so a new name only matters for the part itself.
    if (owner === name) return newNames.get(name);
    const component = owner && name.slice(owner.length + 1);
    const other = component && formOf.get(owner)?.swaps.get(component);
    return other && other !== component ? `${owner}.${other}` : undefined;
  };
  /** Where a wire's end goes. It keeps its place on the part if the flipped part has no match for it. */
  const wireEnd = (point: Vec3, owner: string | undefined, connection: string): Vec3 => {
    const placement = owner && placements.get(owner);
    if (!placement) return point;
    const hasMatch = formOf.get(owner)!.swaps.has(connection.slice(owner.length + 1));
    return hasMatch ? mirrorPoint(point, axis, at) : carry(placement.from, placement.to, point);
  };

  const objects = start.objects.map((object) => {
    const copy = structuredClone(object);
    copy.instanceName = rename(object.instanceName) ?? object.instanceName;
    rewriteReferences(copy.properties, rename);
    rewriteReferences(copy.specialProperties, rename);
    if (!isPart(copy) || !isPart(object)) {
      const machine = copy.typePath.endsWith('.FGFactoryLegsComponent') ? typeOf.get(ownerOf(object)) : undefined;
      if (machine) mirrorFeet(machine, copy as SaveComponent, formOf.get(ownerOf(object))!.plane);
      return copy;
    }
    rewriteReferences(copy.components, rename);
    const placement = placements.get(object.instanceName);
    const ends = object.specialProperties;
    if (placement) {
      const { plane, twin } = formOf.get(object.instanceName)!;
      const recipe = twin && catalog.get(twin)?.recipePath;
      if (twin) copy.typePath = twin;
      if (recipe && copy.properties.mBuiltWithRecipe) copy.properties.mBuiltWithRecipe.value.pathName = recipe;
      copy.transform = structuredClone(placement.to);
      mirrorShape(copy, plane);
      mirrorSettings(copy, plane);
      if (isSignal(copy)) copy.properties = withHand({ part: copy }, !isLeftHanded(copy)).part.properties;
    } else if (ends.type === 'PowerLineSpecialProperties') {
      const [source, target] = wireOwners(object, owners)!;
      const points = wirePoints(object);
      const isAttached = (source && moved.has(source)) || (target && moved.has(target));
      if (points && isAttached)
        setWireEnds(copy, [
          wireEnd(points[0], source, ends.source.pathName),
          wireEnd(points[1], target, ends.target.pathName),
        ]);
    }
    return copy;
  });
  const ids = new Set([...moved].map((id) => newNames.get(id) ?? id));
  const mirrored = sortBranchesOf(joinTouching(withObjects(start, objects), ids), ids);
  return { blueprint: mirrored, ids: [...ids], notes: notes.list(), renamed: newNames };
}

