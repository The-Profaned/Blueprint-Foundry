import type { Blueprint, SaveComponent, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { remembered } from '../blueprint/since';
import { familyOf } from './families';
import { LADDER_SEGMENT } from './limits';
import type { ConnectionRef, PlacedPart, SplinePoint } from './types';

/** The parser's property types are a wide union, so only the few fields used here are described. */
interface Reference {
  pathName: string;
}
interface SavedProperties {
  mSplineData?: { values: { properties: Record<string, { value: Vec3 }> }[] };
  mTopTransform?: {
    value: { properties: { Rotation?: { value: Transform['rotation'] }; Translation?: { value: Vec3 } } };
  };
  mLength?: { value: number };
  /** Ladders. */
  mNumSegments?: { value: number };
  /** Elevators, and poles. */
  mHeight?: { value: number };
  mIsReversed?: { value: boolean };
  mSnappedPassthroughs?: { values: Reference[] };
  mConnectedComponent?: { value: Reference };
  /** The ends of tracks, which can be joined to several. */
  mConnectedComponents?: { values: Reference[] };
}

const ZERO: Vec3 = { x: 0, y: 0, z: 0 };

/** "...Build_SmelterMk1_C_12.PowerConnection" is connection PowerConnection on part "...Build_SmelterMk1_C_12". */
function toRef(pathName: string): ConnectionRef {
  const dot = pathName.lastIndexOf('.');
  return { partId: pathName.slice(0, dot), connection: pathName.slice(dot + 1) };
}

function toPart(entity: SaveEntity, links: PlacedPart['links']): PlacedPart {
  const saved = entity.properties as unknown as SavedProperties;
  const part: PlacedPart = {
    id: entity.instanceName,
    typePath: entity.typePath,
    transform: entity.transform,
  };
  if (links) part.links = links;
  if (saved.mSplineData) {
    part.spline = saved.mSplineData.values.map(
      ({ properties }): SplinePoint => ({
        location: properties['Location']?.value ?? ZERO,
        arriveTangent: properties['ArriveTangent']?.value ?? ZERO,
        leaveTangent: properties['LeaveTangent']?.value ?? ZERO,
      }),
    );
  }
  const holes = saved.mSnappedPassthroughs?.values ?? [];
  // The holes are listed from the origin on, whichever way the items go.
  const isReversed = saved.mIsReversed?.value;
  const ends = ([0, 1] as const).filter((end) => holes[isReversed ? 1 - end : end]?.pathName);
  if (ends.length > 0) part.holeEnds = ends;
  if (saved.mLength) part.length = saved.mLength.value;
  const family = familyOf(part.typePath);
  if (family === 'ladder') part.height = Math.max(1, saved.mNumSegments?.value ?? 1) * LADDER_SEGMENT;
  if (family === 'elevator') part.height = saved.mHeight?.value ?? 0;
  const top = saved.mTopTransform?.value.properties;
  if (top) {
    part.liftTop = {
      translation: top.Translation?.value ?? ZERO,
      rotation: top.Rotation?.value ?? { ...ZERO, w: 1 },
      scale3d: { x: 1, y: 1, z: 1 },
    };
    if (isReversed) part.liftReversed = true;
  }
  const special = entity.specialProperties as unknown as {
    type?: string;
    source?: Reference;
    target?: Reference;
  };
  if (special?.type === 'PowerLineSpecialProperties' && special.source && special.target) {
    part.wire = [toRef(special.source.pathName), toRef(special.target.pathName)];
  }
  return part;
}

/** Edits make a new blueprint, so one that was read before still has the same parts. */
const cache = new WeakMap<Blueprint, PlacedPart[]>();

/** Turns a loaded blueprint into the parts that the rules check. `base` is one that it was made from by a few edits, which makes this quicker. */
export function toPlacedParts(blueprint: Blueprint, base?: Blueprint): PlacedPart[] {
  const known = cache.get(blueprint);
  if (known) return known;
  const parts = partsSince(blueprint, base);
  cache.set(blueprint, parts);
  return parts;
}

type Links = NonNullable<PlacedPart['links']>;

/** Edits copy the objects they change, so the same object still reads the same. */
const knownParts = new WeakMap<SaveEntity, PlacedPart>();
const knownLinks = new WeakMap<SaveComponent, { partId: string; links: Links[number][] }>();

function linksOf(component: SaveComponent) {
  const { mConnectedComponent: one, mConnectedComponents: many } = component.properties as unknown as SavedProperties;
  const targets = [one?.value, ...(many?.values ?? [])].flatMap((reference) => reference?.pathName || []);
  if (targets.length === 0) return undefined;
  let known = knownLinks.get(component);
  if (!known) {
    const own = toRef(component.instanceName);
    known = { partId: own.partId, links: targets.map((target) => ({ own: own.connection, to: toRef(target) })) };
    knownLinks.set(component, known);
  }
  return known;
}

const isSame = (a: Links = [], b: Links = []): boolean => a.length === b.length && a.every((link, i) => link === b[i]);

function partOf(entity: SaveEntity, links: PlacedPart['links']): PlacedPart {
  const known = knownParts.get(entity);
  if (known && isSame(known.links, links)) return known;
  const part = toPart(entity, links);
  knownParts.set(entity, part);
  return part;
}

function readParts(blueprint: Blueprint): PlacedPart[] {
  const links = new Map<string, Links[number][]>();
  for (const object of blueprint.objects) {
    const found = object.type === 'SaveComponent' && linksOf(object as SaveComponent);
    if (!found) continue;
    const list = links.get(found.partId);
    if (list) list.push(...found.links);
    else links.set(found.partId, [...found.links]);
  }
  return blueprint.objects
    .filter((object): object is SaveEntity => object.type === 'SaveEntity')
    .map((entity) => partOf(entity, links.get(entity.instanceName)));
}

const partsSince = remembered(readParts, ({ id }) => id);
