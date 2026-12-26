import { remembered } from '../blueprint/since';
import type { Blueprint, SaveComponent, SaveEntity, Vec3 } from '../blueprint/types';
import { edit, endOf, reference } from './connect';
import { isConnected, type Connector } from './connectors';
import { rotate, toWorld, yawOf } from './math';
import { isPart } from './operations';
import { isFloorHole } from '../rules/families';
import { holeThickness } from './shapes';

// A lift or pipe through a floor is two of them that meet in a floor hole. The hole has no connection of its own. It
// names the end of the line on each side, and each line names the holes at its two ends. Both ends name each other too.

type Side = 'Top' | 'Bottom';
const SIDES: readonly Side[] = ['Top', 'Bottom'];
const PROPERTY = { Top: 'mTopSnappedConnection', Bottom: 'mBottomSnappedConnection' } as const;

/** The floor hole that a connector stands for. */
export interface Hole {
  id: string;
  thickness: number;
  /** The sides that have no line yet. */
  free: readonly Side[];
  /** The end of the line on the other side, when there is one. */
  other: string | undefined;
}

/** How far inside the floor's face a pipe ends, in cm. */
const PIPE_INSET = 25;
const UP: Vec3 = { x: 0, y: 0, z: 1 };

const lineOn = (hole: SaveEntity, side: Side): string | undefined =>
  hole.properties[PROPERTY[side]]?.value?.pathName || undefined;

const linesInHoles = remembered(
  (blueprint) => blueprint.objects.filter(isPart).flatMap((part) =>
    SIDES.flatMap((side) => {
      const line = lineOn(part, side);
      return line ? [{ hole: part.instanceName, line }] : [];
    })),
  ({ hole }) => hole,
);

/** The ends of lines that are in a floor hole. Nothing else can go there, so the hole is offered instead. */
export const endsInHoles = (blueprint: Blueprint, base?: Blueprint): Set<string> =>
  new Set(linesInHoles(blueprint, base).map(({ line }) => line));

/** Where a lift or pipe can start or end in a floor hole. No save shows how hypertubes do it. */
export function holeConnectors(blueprint: Blueprint, line: 'lift' | 'pipe'): Connector[] {
  const kind = line === 'lift' ? 'belt' : 'pipe';
  const isOwn = new RegExp(`\\.Build_FoundationPassthrough_${line}_C$`, 'i');
  const holes = blueprint.objects.filter(isPart).filter(({ typePath }) => isFloorHole(typePath) && isOwn.test(typePath));
  if (holes.length === 0) return [];
  const joined = new Set(blueprint.objects.flatMap((it) => (!isPart(it) && isConnected(it) ? [it.instanceName] : [])));
  return holes.flatMap((part): Connector[] => {
    const thickness = holeThickness(part);
    const free = SIDES.filter((side) => !lineOn(part, side));
    const other = SIDES.map((side) => lineOn(part, side)).find(Boolean);
    // Items go into a lift at its end 0, so that is what meets the end 1 of another.
    const flow = kind !== 'belt' || !other ? 'any' : other.endsWith('0') ? 'input' : 'output';
    const at = (name: string, height: number, way: number, sides: readonly Side[]): Connector => ({
      id: `${part.instanceName}.${name}`,
      partId: part.instanceName,
      kind,
      flow,
      position: toWorld(part.transform, { ...UP, z: height }),
      facing: rotate(part.transform.rotation, { ...UP, z: way }),
      liftReach: 0,
      turn: yawOf(part.transform.rotation),
      hole: { id: part.instanceName, thickness, free: sides, other },
    });
    // The line on the other side can already be joined to one that doesn't name the hole.
    if (free.length === 0 || (other && joined.has(other))) return [];
    // A lift ends in the middle of the floor on either side. Which side is known once its other end is.
    if (line === 'lift') return [at('Lift', 0, 1, free)];
    return free.map((side) => {
      const way = side === 'Top' ? 1 : -1;
      return at(side, way * (thickness / 2 - PIPE_INSET), way, [side]);
    });
  });
}

/** What the end of a line is joined to on a connector. */
export const joinOf = (connector: Connector | undefined): string | undefined =>
  connector?.hole ? connector.hole.other : connector?.id;

/** Where a line lists the hole at one of its ends. In older saves, a lift's input can be the end that comes last. */
const placeOf = (line: SaveEntity | SaveComponent, end: 0 | 1): 0 | 1 =>
  line.properties.mIsReversed?.value ? ((1 - end) as 0 | 1) : end;

/** Ties one end of a lift or pipe to a side of a floor hole, without joining it to the line on the other side. */
export function tieToHole(blueprint: Blueprint, line: string, end: 0 | 1, hole: string, side: Side): Blueprint {
  const own = endOf(blueprint, line, end);
  const nothing = { levelName: '', pathName: '' };
  const tied = edit(blueprint, line, (part) => {
    const { properties } = part;
    const [first = nothing, last = nothing] = properties.mSnappedPassthroughs?.values ?? [];
    properties.mSnappedPassthroughs = {
      type: 'ArrayProperty',
      name: 'mSnappedPassthroughs',
      propertyTagType: { name: 'ArrayProperty', children: [{ name: 'ObjectProperty', children: [] }] },
      ...properties.mSnappedPassthroughs,
      values: placeOf(part, end) === 0 ? [reference(hole), last] : [first, reference(hole)],
    };
  });
  return edit(tied, hole, ({ properties }) => {
    properties[PROPERTY[side]] = {
      type: 'ObjectProperty',
      name: PROPERTY[side],
      propertyTagType: { name: 'ObjectProperty', children: [] },
      value: reference(own),
    };
  });
}

/** The holes a line goes into, and on which side, by its ends. */
export function holesOf(blueprint: Blueprint, line: string): { end: 0 | 1; hole: string; side: Side }[] {
  return ([0, 1] as const).flatMap((end) => {
    const part = blueprint.objects.find(({ instanceName }) => instanceName === line) as SaveEntity;
    const id: string | undefined = part.properties.mSnappedPassthroughs?.values[placeOf(part, end)]?.pathName;
    const hole = id && blueprint.objects.find(({ instanceName }) => instanceName === id);
    const side = hole && SIDES.find((s) => lineOn(hole as SaveEntity, s) === endOf(blueprint, line, end));
    return id && side ? [{ end, hole: id, side }] : [];
  });
}
