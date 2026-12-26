import type { Blueprint, SaveComponent, SaveEntity, Vec3 } from '../blueprint/types';
import { PLATFORM_TRACK } from '../blueprint/parts';
import { remembered } from '../blueprint/since';
import { catalog, mostWires, type ConnectionPoint } from '../catalog';
import { isFloorHole } from '../rules/families';
import { dot } from '../rules/geometry';
import { isLiftAttachment } from '../rules/onLift';
import { placementOf } from '../rules/placement';
import { add, distance, rotate, toWorld, yawOf } from './math';
import type { Hole } from './holes';
import { isPart } from './operations';

/** What can be drawn between two connectors. */
export type LineKind = 'belt' | 'pipe' | 'hyper' | 'rail' | 'power';
type Flow = 'input' | 'output' | 'any';

/** A place on a placed part where a belt, pipe, rail, lift or wire can attach. */
export interface Connector {
  /** The saved component's full name. */
  id: string;
  partId: string;
  kind: LineKind;
  flow: Flow;
  /** In blueprint space, cm. */
  position: Vec3;
  /** Unit vector pointing away from the part. */
  facing: Vec3;
  /** How far out a lift that joins here stands, in cm. */
  liftReach: number;
  /** Set where a lift goes straight up or down: which way the part is turned, in degrees. A lift here is square to that. */
  turn?: number;
  /** Set when this is a side of a floor hole, which has no connection of its own. `id` then only names the place. */
  hole?: Hole;
  /**
   * Set at a joint or in the middle of a track, where a new track branches off. In the middle, the track is cut there
   * first, and `id` is the end that the piece there will have.
   */
  branch?: 'joint' | 'middle';
}

const KINDS: readonly string[] = ['belt', 'pipe', 'hyper', 'rail', 'power'] satisfies LineKind[];

/** What a drawn part carries, from the class name of its own connection components. */
const LINE_ENDS: Record<string, LineKind> = {
  ConveyorAny: 'belt',
  PipelineConnection: 'pipe',
  PipeHyperConnection: 'hyper',
  TrackConnection: 'rail',
};

const unit = ({ x, y, z }: Vec3): Vec3 => {
  const size = Math.hypot(x, y, z) || 1;
  return { x: x / size, y: y / size, z: z / size };
};
const negate = ({ x, y, z }: Vec3): Vec3 => ({ x: -x, y: -y, z: -z });

/** A lift stands 1 m out from a splitter, a merger or another belt or lift. */
const LIFT_REACH = 100;
/** Machines need 2 m more, which is the lift's own mConnectorClearance. */
const MACHINE_LIFT_REACH = 300;

const liftReach = (part: SaveEntity): number =>
  /Splitter|Merger|Conveyor/.test(placementOf(part.typePath)?.native ?? 'Conveyor') ? LIFT_REACH : MACHINE_LIFT_REACH;

/** The two ends of a belt, pipe, rail or lift, in the part's own space. */
function lineEnds(part: SaveEntity): [Vec3, Vec3][] {
  const spline: any[] | undefined = part.properties.mSplineData?.values;
  if (spline && spline.length > 1) {
    const [first, last] = [spline[0].properties, spline.at(-1).properties];
    return [
      [first.Location.value, negate(unit(first.ArriveTangent.value))],
      [last.Location.value, unit(last.LeaveTangent.value)],
    ];
  }
  const top = part.properties.mTopTransform?.value.properties;
  if (!top) return [];
  const ahead = { x: 1, y: 0, z: 0 };
  const topAhead = top.Rotation ? rotate(top.Rotation.value, ahead) : ahead;
  const height: Vec3 = top.Translation?.value ?? { x: 0, y: 0, z: 0 };
  const reach = (from: Vec3, way: Vec3) => add(from, { x: way.x * LIFT_REACH, y: way.y * LIFT_REACH, z: 0 });
  const ends: [Vec3, Vec3][] = [
    [reach({ x: 0, y: 0, z: 0 }, ahead), ahead],
    [reach(height, topAhead), topAhead],
  ];
  // Older saves have lifts whose items go in at the top.
  return part.properties.mIsReversed?.value ? ends.reverse() : ends;
}

/** Both ends of every railway, joined or not. */
export const trackEnds = (blueprint: Blueprint): { id: string; partId: string; position: Vec3; facing: Vec3 }[] =>
  blueprint.objects.filter(isPart).flatMap((part) => {
    const names = part.components.flatMap(({ pathName }) => /\.TrackConnection([01])$/.exec(pathName) ?? []).filter((_, i) => i % 2);
    const ends = names.length === 2 ? lineEnds(part) : [];
    return ends.map(([position, facing], i) => ({
      id: `${part.instanceName}.TrackConnection${i}`,
      partId: part.instanceName,
      position: toWorld(part.transform, position),
      facing: rotate(part.transform.rotation, facing),
    }));
  });

/**
 * Tells which tracks go on from an end. In a few saved switches the branches list each other too. No train goes that way,
 * so those are left out.
 */
export function onwardLinks(blueprint: Blueprint): (end: string) => string[] {
  const facings = new Map(trackEnds(blueprint).map(({ id, facing }) => [id, facing]));
  const objects = new Map(blueprint.objects.map((object) => [object.instanceName, object]));
  const isBeside = (a: string, b: string): boolean => facings.has(a) && facings.has(b) && dot(facings.get(a)!, facings.get(b)!) > 0;
  return (end) => (objects.get(end)?.properties.mConnectedComponents?.values ?? [])
    .flatMap(({ pathName }: { pathName: string }) => (pathName && !isBeside(end, pathName) ? pathName : []));
}

export function isConnected(component: SaveComponent): boolean {
  const { mConnectedComponent: one, mConnectedComponents: many } = component.properties;
  return Boolean(one?.value?.pathName) || Boolean(many?.values?.some((ref: any) => ref.pathName));
}

/** Items enter a belt or lift at end 0 and leave at end 1. */
const beltFlow = (end: number): Flow => (end === 0 ? 'input' : 'output');

type PointLookup = (typePath: string) => readonly ConnectionPoint[] | undefined;
const fromCatalog: PointLookup = (typePath) => catalog.get(typePath)?.connections;

const asked = new Map<PointLookup, Map<LineKind, (blueprint: Blueprint, base?: Blueprint) => Connector[]>>();

/** Every connector of one kind that still has room. `base` is a blueprint that this one was made from by a few edits, which makes it quicker. */
export function freeConnectors(blueprint: Blueprint, kind: LineKind, pointsOf = fromCatalog, base?: Blueprint): Connector[] {
  if (!base) return findFree(blueprint, kind, pointsOf);
  const kinds = asked.get(pointsOf) ?? new Map();
  if (kinds.size === 0) asked.set(pointsOf, kinds);
  if (!kinds.has(kind)) kinds.set(kind, remembered((all) => findFree(all, kind, pointsOf), ({ partId }: Connector) => partId));
  return kinds.get(kind)(blueprint, base);
}

function findFree(blueprint: Blueprint, kind: LineKind, pointsOf: PointLookup): Connector[] {
  // Unreal ignores case in names, and the class data sometimes differs from the saved name.
  const components = new Map<string, SaveComponent>();
  for (const object of blueprint.objects) if (!isPart(object)) components.set(object.instanceName.toLowerCase(), object);

  /** Items go one way through a splitter or merger on a lift, so the lift that is there decides about the other one. */
  const flowThrough = (part: SaveEntity, name: string): Flow => {
    const other = components.get(`${part.instanceName}.${name === 'TopConnection' ? 'Bottom' : 'Top'}Connection`.toLowerCase());
    const end = /ConveyorAny([01])$/.exec(other?.properties.mConnectedComponent?.value?.pathName ?? '')?.[1];
    return end ? (end === '0' ? 'input' : 'output') : 'any';
  };

  const found: Connector[] = [];
  const offer = (part: SaveEntity, name: string, flow: Flow, position: Vec3, facing: Vec3, room = Infinity) => {
    const component = components.get(`${part.instanceName}.${name}`.toLowerCase());
    if (!component) return;
    const wires = component.properties.mWires?.values.filter((ref: any) => ref.pathName).length ?? 0;
    if (kind === 'power' ? wires >= room : isConnected(component)) return;
    found.push({
      id: component.instanceName,
      partId: part.instanceName,
      kind,
      flow,
      position: toWorld(part.transform, position),
      facing: rotate(part.transform.rotation, facing),
      ...(kind === 'belt' && Math.abs(facing.z) > 0.9
        ? { liftReach: 0, turn: yawOf(part.transform.rotation) }
        : { liftReach: liftReach(part) }),
    });
  };

  for (const part of blueprint.objects) {
    if (!isPart(part)) continue;
    // Only lifts and pipes go there, and not as they join anything else. See holes.ts.
    if (isFloorHole(part.typePath)) continue;
    const ends = lineEnds(part);
    for (const { pathName } of ends.length ? part.components : []) {
      const [, name, end] = /\.(\w+?)([01])$/.exec(pathName) ?? [];
      if (!name || LINE_ENDS[name] !== kind) continue;
      const index = Number(end);
      offer(part, name + end, kind === 'belt' ? beltFlow(index) : 'any', ...ends[index]!);
    }
    if (ends.length) continue;
    for (const point of pointsOf(part.typePath) ?? []) {
      if (!KINDS.includes(point.kind) || point.kind !== kind) continue;
      // Poles hold a line up without joining it, and hidden points take no wires.
      if (point.snapOnly || point.hidden) continue;
      const facing = rotate(point.rotation, { x: 1, y: 0, z: 0 });
      const isUpright = isLiftAttachment(part.typePath) && Math.abs(facing.z) > 0.9;
      offer(part, point.name, isUpright ? flowThrough(part, point.name) : point.direction, point.position, facing, mostWires(point));
    }
  }
  return found;
}

/** Whether new tracks can branch. Switches that are there already stay as they are when it is off. */
export const railways = { canBranch: true };

/** The switch positions of an end: a train can go on to this many tracks (MAX_NUM_SWITCH_POSITIONS). */
export const MOST_BRANCHES = 3;

/** The joined ends of railways from which one more track can go on. Not beside a train station or platform (satisfactory.wiki.gg/wiki/Railway). Only one side of a joint branches: that fits every switch in three saved worlds. The game probably allows both since 1.1 (`BackToBackRailroadSwitches`), but how it saves that isn't known. */
export function branchConnectors(blueprint: Blueprint): Connector[] {
  if (!railways.canBranch) return [];
  const ends = trackEnds(blueprint);
  const objects = new Map(blueprint.objects.map((object) => [object.instanceName, object]));
  const known = new Set(ends.filter(({ partId }) => objects.get(partId)?.typePath !== PLATFORM_TRACK).map(({ id }) => id));
  const joined = onwardLinks(blueprint);
  return ends.flatMap(({ id, partId, position, facing }): Connector[] => {
    const others = joined(id);
    const isOpen = known.has(id) && others.length > 0 && others.length < MOST_BRANCHES && others.every((other) => known.has(other) && joined(other).length === 1);
    return isOpen ? [{ id, partId, kind: 'rail', flow: 'any', position, facing, liftReach: 0, branch: 'joint' }] : [];
  });
}

/** The game adds this to the distance of a power tower's lower connection, so that the arms are picked first (`mConnectionDistanceBias`). */
const LOWER_IN_TOWER = 1500;
/** How far a connector on the part that is pointed at counts as being away. */
export const awayFrom = (point: Vec3, { id, position }: Pick<Connector, 'id' | 'position'>): number =>
  distance(point, position) + (/\.?Build_PowerTower_C_\w+\.PowerConnection$/.test(id) ? LOWER_IN_TOWER : 0);

/** A track can lead back to the other end of the one it starts on. */
export const canJoin = (a: Connector, b: Connector): boolean =>
  a.kind === b.kind && (a.kind === 'rail' ? a.id !== b.id : a.partId !== b.partId) && (a.flow === 'any' || b.flow === 'any' || a.flow !== b.flow);
