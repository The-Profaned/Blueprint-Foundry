import { getParts } from '../../src/blueprint/io';
import type { Blueprint, SaveEntity, Transform, Vec3 } from '../../src/blueprint/types';
import type { Connector } from '../../src/editor/connectors';
import { distance, moveBetween, moveTransform } from '../../src/editor/math';
import { isWire, wirePoints } from '../../src/editor/operations';
import { toPlacedParts, type PlacedPart } from '../../src/rules';
import { nearestOn, pointsAlong } from '../../src/rules/onLine';
import type { Host } from './host';

export interface Box {
  min: Vec3;
  max: Vec3;
}

/** Two ends that were joined. `tips` are where each is and a point ahead of it, seen from the `origin` of the group. */
export type Joint = Record<'own' | 'other', Pick<Connector, 'kind' | 'flow'> & { tips: Vec3[] }>;

/** A blueprint that was placed since this one was opened. The file doesn't say which parts came together. */
export interface Group {
  id: string;
  /** Of the blueprint, and of its file. */
  name: string;
  path: string;
  /** Seen from the middle of its designer's floor. */
  box: Box;
  /** Where the middle of its designer's floor and its parts were put. */
  origin: Transform;
  /** Whether it was placed with Auto Connect. */
  connects: boolean;
  parts: ReadonlyMap<string, Transform>;
  /** Those of the parts that Auto Connect made. */
  joining: ReadonlySet<string>;
  /** What it joined to those before it. */
  joints: readonly Joint[];
}

/** How far off a new part may be, in cm. */
const NEAR = 1;

/** Whether a new part stands where one was that the same edit took away: another kind in its place, or a piece of a line that was cut. */
function tookPlaceOf(old: SaveEntity, now: SaveEntity, shapeOf: (part: SaveEntity) => PlacedPart): boolean {
  if (isWire(old) || isWire(now)) {
    const [ends, others] = [wirePoints(old), wirePoints(now)];
    return Boolean(ends && others && [0, 1].some((end) => distance(ends[end]!, others[end]!) < NEAR));
  }
  const [line, piece] = [shapeOf(old), shapeOf(now)];
  if (line.spline || piece.spline)
    return Boolean(line.spline && piece.spline && pointsAlong(piece).every((point) => distance(nearestOn(line, point).position, point) < NEAR));
  const [from, to] = [old.transform.translation, now.transform.translation];
  if (!line.liftTop || !piece.liftTop) return !line.liftTop === !piece.liftTop && distance(from, to) < NEAR;
  const heights = [from.z, from.z + line.liftTop.translation.z];
  return Math.hypot(from.x - to.x, from.y - to.y) < NEAR
    && [to.z, to.z + piece.liftTop.translation.z].every((z) => z > Math.min(...heights) - NEAR && z < Math.max(...heights) + NEAR);
}

/** What is left of them after an edit. What took a part's place belongs to them as that did. A new part can get the name of one that is gone. */
function standing(groups: readonly Group[], before: Blueprint, blueprint: Blueprint, renamed?: ReadonlyMap<string, string>): readonly Group[] {
  if (groups.length === 0) return groups;
  const names = new Set(blueprint.objects.map(({ instanceName }) => instanceName));
  const isGone = (name: string) => !names.has(name);
  const old = new Map(groups.some(({ parts }) => [...parts.keys()].some(isGone)) ? getParts(before).map((part) => [part.instanceName, part]) : []);
  const added = old.size > 0 ? getParts(blueprint).filter(({ instanceName }) => !old.has(instanceName)) : [];
  const news = new Map(added.map((part) => [part.instanceName, part]));
  let shapes: Map<string, PlacedPart> | undefined;
  const shapeOf = ({ instanceName }: SaveEntity) => (shapes ??= new Map([before, blueprint].flatMap((one) => toPlacedParts(one)).map((part) => [part.id, part]))).get(instanceName)!;
  const heirsOf = (name: string, placed: Transform): [string, Transform][] => {
    const part = old.get(name);
    if (!part) return [];
    // Comparing shapes takes long for hundreds of parts, so only where the edit doesn't say which is which.
    const heir = renamed?.get(name);
    const heirs = heir === undefined ? added.filter((other) => tookPlaceOf(part, other, shapeOf)) : [news.get(heir) ?? []].flat();
    // As if it had come with the others, before they were moved.
    const back = moveBetween(part.transform, placed);
    return heirs.map(({ instanceName, transform }) => [instanceName, moveTransform(back, transform)]);
  };
  return groups
    .map((group) => ({ ...group, parts: new Map([...group.parts].flatMap((part) => (isGone(part[0]) ? heirsOf(...part) : [part]))) }))
    .filter(({ parts }) => parts.size > 0);
}

class Groups {
  private now: readonly Group[] = [];
  private blueprint: Blueprint | undefined;
  /** Undo and redo go back to a blueprint that was open before, with the groups that it had. */
  private readonly before = new WeakMap<Blueprint, readonly Group[]>();
  private made = 0;
  /** What the next edit makes into other kinds somewhere else, by the old names. */
  renamed: ReadonlyMap<string, string> | undefined;

  constructor(private readonly host: Host) {
    host.watch((isOpened) => {
      if (isOpened) this.now = [];
      this.keep(this.before.get(host.blueprint) ?? standing(this.now, this.blueprint!, host.blueprint, this.renamed));
      this.renamed = undefined;
    });
  }

  private keep(groups: readonly Group[]): void {
    this.now = groups;
    this.blueprint = this.host.blueprint;
    this.before.set(this.host.blueprint, groups);
  }

  /** Call it after the blueprint with its parts became the open one. */
  add(group: Omit<Group, 'id'>): void {
    this.keep([...this.now, { ...group, id: `placed ${++this.made}` }]);
  }

  get(id: string): Group | undefined {
    return this.now.find((group) => group.id === id);
  }

  /** In the order they were placed. */
  all(): readonly Group[] {
    return this.now;
  }

  /** The placed blueprint that a part belongs to. */
  with(part: string | undefined): Group | undefined {
    return part === undefined ? undefined : this.now.find(({ parts }) => parts.has(part));
  }
}

/** The group where it stands now, as all of it may have been moved since. By this part of it, or else by any. */
export function whereNow(group: Group, blueprint: Blueprint, part?: string): Group | undefined {
  // A power line's own place says nothing about where the rest stands.
  const now = getParts(blueprint).find((one) => (part === undefined ? group.parts.has(one.instanceName) : one.instanceName === part) && !isWire(one));
  if (!now) return undefined;
  const move = moveBetween(group.parts.get(now.instanceName)!, now.transform);
  return { ...group, origin: moveTransform(move, group.origin) };
}

const known = new WeakMap<Host, Groups>();

/** The blueprints placed in the open one, the same for every call that asks. */
export function groupsIn(host: Host): Groups {
  const groups = known.get(host) ?? new Groups(host);
  known.set(host, groups);
  return groups;
}
