import { newPart, objectProperty, PLATFORM_TRACK, straightSpline } from '../blueprint/parts';
import type { Blueprint, SaveComponent, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { edit, endOf, join } from './connect';
import { freeConnectors, isConnected } from './connectors';
import { catalog } from '../catalog';
import { distance, NO_ROTATION, rotate, toWorld } from './math';
import { addPart, canUseTemplate, isPart, nameSource, removeParts, rewriteReferences } from './operations';

// A train station or platform has a piece of railway of its own, and names the platform before and after it. All 99 that
// were measured agree: the track starts at the platform's +X end and is never turned, so its shape says where it goes.

const HALF = 800;
const TANGENT = 1200;
/** Ends this close, in cm, count as touching. */
const TOUCHING = 5;

const ends = [0, 1] as const;
type End = (typeof ends)[number];

export const isPlatform = (part: SaveEntity): boolean => part.components.some(({ pathName }) => pathName.endsWith('.PlatformConnection0'));
const trackOf = (part: SaveEntity): string | undefined => part.properties.mRailroadTrack?.value?.pathName || undefined;
const facing = ({ rotation }: Transform, end: End): Vec3 => rotate(rotation, { x: end ? -1 : 1, y: 0, z: 0 });
const endAt = (transform: Transform, end: End): Vec3 => toWorld(transform, { x: end ? -HALF : HALF, y: 0, z: 0 });
const isOpposite = (a: Vec3, b: Vec3): boolean => a.x * b.x + a.y * b.y + a.z * b.z < -0.999;

const without = (properties: object, name: string) => Object.fromEntries(Object.entries(properties).filter(([key]) => key !== name));

type Parts = ReadonlyMap<string, SaveEntity | SaveComponent>;
const byName = (blueprint: Blueprint): Parts => new Map(blueprint.objects.map((object) => [object.instanceName, object]));

/** Lays the platform's track from one end to the other. Rails that it leaves behind are no longer joined to it. */
function layTrack(blueprint: Blueprint, platform: SaveEntity, track: string): Blueprint {
  const { transform } = platform;
  const from = endAt(transform, 0);
  const way = facing(transform, 1);
  const reach = (length: number): Vec3 => ({ x: way.x * length, y: way.y * length, z: way.z * length });
  const { transform: old, properties } = byName(blueprint).get(track) as SaveEntity;
  const shape = straightSpline(reach(2 * HALF), reach(TANGENT));
  const last: Vec3 | undefined = properties.mSplineData?.values.at(-1)?.properties.Location?.value;
  const isThere = last && distance(old.translation, from) < 0.1 && Math.abs(old.rotation.w) > 0.999999 && distance(last, reach(2 * HALF)) < 0.1;
  if (isThere) return blueprint;
  let result = edit(blueprint, track, (part) => {
    Object.assign(part, { transform: { translation: from, rotation: { ...NO_ROTATION }, scale3d: { x: 1, y: 1, z: 1 } } });
    part.properties = { mSplineData: shape, ...without(part.properties, 'mSplineData') } as unknown as SaveEntity['properties'];
  });
  for (const end of ends) {
    const own = endOf(result, track, end);
    const joints: { pathName: string }[] = byName(result).get(own)?.properties.mConnectedComponents?.values ?? [];
    const here = endAt(transform, end);
    for (const { pathName } of joints) {
      if (!pathName || distance(railEnd(result, pathName) ?? from, here) < TOUCHING) continue;
      for (const [name, other] of [[own, pathName], [pathName, own]] as const)
        result = edit(result, name, (component) => rewriteReferences(component.properties.mConnectedComponents, (path) => (path === other ? null : undefined)));
    }
  }
  return result;
}

/** Where the end of a railway is, or the point of a buffer stop that meets one. */
function railEnd(blueprint: Blueprint, connection: string): Vec3 | undefined {
  const rail = byName(blueprint).get(connection.slice(0, connection.lastIndexOf('.'))) as SaveEntity | undefined;
  const points = rail?.properties.mSplineData?.values;
  const at: Vec3 | undefined = points
    ? points.at(connection.endsWith('0') ? 0 : -1)?.properties.Location?.value
    : catalog.get(rail?.typePath ?? '')?.connections?.find(({ kind }) => kind === 'rail')?.position;
  return rail && at && toWorld(rail.transform, at);
}

/** Joins the ends of these tracks to the railways that meet them there. */
function joinRails(blueprint: Blueprint, tracks: ReadonlySet<string>): Blueprint {
  let result = blueprint;
  const open = freeConnectors(blueprint, 'rail');
  for (const own of open) {
    if (!tracks.has(own.partId)) continue;
    const met = open.find((other) => other.partId !== own.partId && distance(other.position, own.position) < TOUCHING && isOpposite(other.facing, own.facing));
    const isFree = (id: string) => !isConnected(byName(result).get(id) as SaveComponent);
    if (met && isFree(own.id) && isFree(met.id)) result = join(result, own.id, met.id);
  }
  return result;
}

const isBufferStop = (part: SaveEntity): boolean => /\.Build_RailroadEndStop_C$/.test(part.typePath);

/** Joins buffer stops to the free end of a railway that they close. A stop and a railway that an edit didn't touch stay as they were. */
export function settleBufferStops(from: Blueprint, to: Blueprint): Blueprint {
  const stops = from === to ? [] : to.objects.filter(isPart).filter(isBufferStop);
  if (stops.length === 0) return to;
  const old = new Set(from.objects);
  const touched = new Set(to.objects.filter((object) => !old.has(object)).map(({ instanceName }) => instanceName));
  if (touched.size === 0) return to;
  const isStop = new Set(stops.map(({ instanceName }) => instanceName));
  const open = freeConnectors(to, 'rail');
  const taken = new Set<string>();
  let result = to;
  for (const stop of open.filter(({ partId }) => isStop.has(partId))) {
    const met = open.find((end) => !isStop.has(end.partId) && !taken.has(end.id) && [stop, end].some(({ id, partId }) => touched.has(id) || touched.has(partId))
      && distance(end.position, stop.position) < TOUCHING && isOpposite(end.facing, stop.facing));
    if (!met) continue;
    taken.add(met.id);
    result = join(result, stop.id, met.id);
  }
  return result;
}

/** Sets a reference, or takes it away. Leaves the object as it is when it has that already. */
function refer(blueprint: Blueprint, name: string, property: string, to: string | undefined, old: ReadonlySet<unknown> = new Set()): Blueprint {
  const object = byName(blueprint).get(name);
  const now: string | undefined = object?.properties[property]?.value?.pathName;
  // Files can name nothing where there is nothing, which stays.
  if (now === to || (!now && !to && old.has(object))) return blueprint;
  return edit(blueprint, name, (object) => {
    if (to) object.properties[property] = objectProperty(property, to) as never;
    else delete object.properties[property];
  });
}

/** Gives train stations and platforms their track, and joins those that stand end to end. What an edit didn't touch stays as it was. */
export function settlePlatforms(from: Blueprint, to: Blueprint): Blueprint {
  if (from === to) return to;
  const old = new Set(from.objects);
  const isOwned = (part: SaveEntity) => isPlatform(part) || part.typePath === PLATFORM_TRACK;
  const parts = to.objects.filter(isPart).filter(isOwned);
  const before = from.objects.filter(isPart).filter(isOwned);
  if (parts.length === before.length && parts.every((part) => old.has(part))) return to;
  const platforms = parts.filter(isPlatform);
  const template = newPart(PLATFORM_TRACK)!;

  let result = to;
  const newName = nameSource(to);
  const claimed = new Set<string>();
  const laid = new Set<string>();
  for (const platform of platforms) {
    let track = trackOf(platform);
    const saved = track && !claimed.has(track) ? parts.find(({ instanceName }) => instanceName === track) : undefined;
    if (saved) {
      claimed.add(saved.instanceName);
      if (old.has(platform) && old.has(saved)) continue;
    } else {
      if (!canUseTemplate(result, template)) continue;
      const added = addPart(result, template, platform.transform, newName);
      result = added.blueprint;
      track = added.ids[0]!;
      claimed.add(track);
    }
    result = layTrack(result, platform, track!);
    result = refer(result, platform.instanceName, 'mRailroadTrack', track);
    for (const end of ends) result = refer(result, `${platform.instanceName}.PlatformConnection${end}`, 'mRailroadTrackConnection', endOf(result, track!, end));
    laid.add(track!);
  }
  const lost = parts.filter((part) => part.typePath === PLATFORM_TRACK && !claimed.has(part.instanceName) && !old.has(part));
  if (lost.length > 0) result = removeParts(result, new Set(lost.map(({ instanceName }) => instanceName)));

  const stops = platforms.flatMap(({ instanceName, transform }) =>
    ends.map((end) => ({ name: `${instanceName}.PlatformConnection${end}`, instanceName, at: endAt(transform, end), way: facing(transform, end) })));
  // Two that stand in the same place can't both have the platform next to them, so the one that had it keeps it.
  const saved = byName(to);
  const isSaved = (one: string, other: string) => saved.get(one)?.properties.mConnectedTo?.value?.pathName === other;
  const pairs = new Map<string, string>();
  const meeting = stops.flatMap((stop, i) => stops.slice(i + 1).filter((other) =>
    other.instanceName !== stop.instanceName && distance(other.at, stop.at) < TOUCHING && isOpposite(other.way, stop.way)).map((other) => [stop.name, other.name] as const));
  for (const [one, other] of meeting.sort((a, b) => Number(isSaved(...b)) - Number(isSaved(...a))))
    if (!pairs.has(one) && !pairs.has(other)) pairs.set(one, other).set(other, one);
  for (const { name } of stops) result = refer(result, name, 'mConnectedTo', pairs.get(name), old);
  return joinRails(result, laid);
}
