import type { Transform, Vec3 } from '../blueprint/types';
import { Curve } from './curve';
import { isPipe } from './families';
import { distance, scale, vec } from './geometry';
import { facing } from './pathClearance';
import { placementOf } from './placement';
import type { PlacedPart } from './types';

// While a pump is on a pipe, the game marks where it can no longer lift the fluid, on every branch behind it. The ends
// of the pumps that are there already are marked too, and the next pump snaps to them.

/** mDesignPressure in cm. Valves lift nothing. */
const HEAD_LIFT: [RegExp, number][] = [[/Build_PipelinePump_C$/, 2000], [/Build_PipelinePumpMk2_C$/, 5000]];
/** mMaxJunctionRecursions and mMaxTraversalDistance of the pump's hologram. */
const MAX_JUNCTIONS = 5;
const MAX_TRAVEL = 10_000;
/** How far apart the points of a path are. */
const STEP = 50;
/** mOffsetEstimationBinaryDivisionCount. */
const HALVINGS = 8;

export interface LiftEnd {
  pipe: PlacedPart;
  offset: number;
  /** Its X runs along the pipe. */
  at: Transform;
}

/** Where a pump's lift ends, and the ways there: points in blueprint space, the first one `from` cm behind the pump. */
export interface HeadLift {
  ends: LiftEnd[];
  paths: { from: number; line: Vec3[] }[];
}

export const headLiftOf = (typePath: string): number => HEAD_LIFT.find(([name]) => name.test(typePath))?.[1] ?? 0;

const isJunction = ({ typePath }: PlacedPart): boolean => placementOf(typePath)?.native === 'FGBuildablePipelineJunction';
const endNamed = (connection: string): 0 | 1 => (connection.endsWith('1') ? 1 : 0);

type ById = ReadonlyMap<string, PlacedPart>;
interface Way {
  pipe: PlacedPart;
  offset: number;
  /** 1 along the pipe, -1 back. */
  way: 1 | -1;
}

/** Where a way goes on from a connection of another part. */
const into = (byId: ById, { partId, connection }: { partId: string; connection: string }): Way | undefined => {
  const pipe = byId.get(partId);
  if (!pipe || !isPipe(pipe.typePath) || (pipe.spline?.length ?? 0) < 2) return undefined;
  const end = endNamed(connection);
  return { pipe, offset: end ? Curve.of(pipe).length : 0, way: end ? -1 : 1 };
};

/** Every way on from the end of a pipe, and whether a junction is between. */
function onwards(byId: ById, { pipe, way }: Way): { ways: Way[]; junction: boolean } {
  const to = pipe.links?.find(({ own }) => endNamed(own) === (way > 0 ? 1 : 0))?.to;
  const next = to && byId.get(to.partId);
  if (!next) return { ways: [], junction: false };
  if (!isJunction(next)) return { ways: [into(byId, to)].filter((each) => each !== undefined), junction: false };
  const others = next.links?.filter(({ own }) => own !== to.connection) ?? [];
  return { ways: others.map((link) => into(byId, link.to)).filter((each) => each !== undefined), junction: true };
}

/** Only ways that get to an end are kept. */
function follow(byId: ById, start: Way, top: number, from: number, junctions: number, passed: ReadonlySet<string>): HeadLift | undefined {
  const { pipe, offset, way } = start;
  if (passed.has(pipe.id) || junctions > MAX_JUNCTIONS) return undefined;
  const curve = Curve.of(pipe);
  const at = (travelled: number) => curve.position(curve.at(offset + way * travelled));
  const left = way > 0 ? curve.length - offset : offset;
  const reach = Math.min(left, MAX_TRAVEL - from);
  const line = [at(0)];
  for (let travelled = 0; travelled < reach; ) {
    const next = Math.min(reach, travelled + STEP);
    if (at(next).z >= top) {
      let [low, high] = [travelled, next];
      for (let i = 0; i < HALVINGS; i++) {
        const middle = (low + high) / 2;
        if (at(middle).z >= top) high = middle;
        else low = middle;
      }
      const end = offset + way * high;
      const place = curve.at(end);
      line.push(curve.position(place));
      const transform = { translation: line.at(-1)!, rotation: facing(scale(curve.direction(place), way)), scale3d: vec(1, 1, 1) };
      return { ends: [{ pipe, offset: end, at: transform }], paths: [{ from, line }] };
    }
    line.push(at(next));
    travelled = next;
  }
  if (reach < left) return undefined;
  const { ways, junction } = onwards(byId, start);
  const seen = new Set([...passed, pipe.id]);
  const found = ways.flatMap((next) => {
    const gap = distance(line.at(-1)!, Curve.of(next.pipe).position(Curve.of(next.pipe).at(next.offset)));
    return follow(byId, next, top, from + left + gap, junctions + Number(junction), seen) ?? [];
  });
  return found.length > 0
    ? { ends: found.flatMap(({ ends }) => ends), paths: [{ from, line }, ...found.flatMap(({ paths }) => paths)] }
    : undefined;
}

const byIdOf = (parts: readonly PlacedPart[]): ById => new Map(parts.map((part) => [part.id, part]));

/** For a pump that is about to be built on `pipe`, pumping `way`. */
export function headLiftFrom(pump: PlacedPart, start: Way, parts: readonly PlacedPart[]): HeadLift | undefined {
  const lift = headLiftOf(pump.typePath);
  return lift ? follow(byIdOf(parts), start, pump.transform.translation.z + lift, 0, 0, new Set()) : undefined;
}

/** Where the lift of the pumps ends that are in one network with this pipe. */
export function liftEndsAround(pipe: PlacedPart, parts: readonly PlacedPart[]): LiftEnd[] {
  const byId = byIdOf(parts);
  const seen = new Set([pipe.id]);
  const open = [pipe];
  const pumps: PlacedPart[] = [];
  for (let part = open.pop(); part; part = open.pop()) {
    if (headLiftOf(part.typePath)) pumps.push(part);
    // The network goes on behind a pump, where the next one's lift may start.
    for (const { to } of part.links ?? []) {
      const next = byId.get(to.partId);
      if (!next || seen.has(next.id) || !(isPipe(next.typePath) || isJunction(next) || headLiftOf(next.typePath))) continue;
      seen.add(next.id);
      open.push(next);
    }
  }
  return pumps.flatMap((pump) => {
    const out = placementOf(pump.typePath)?.connections.find(({ kind, direction }) => kind === 'pipe' && direction === 'output');
    const to = pump.links?.find(({ own }) => own === out?.name)?.to;
    const start = to && into(byId, to);
    const top = pump.transform.translation.z + headLiftOf(pump.typePath);
    return (start && follow(byId, start, top, 0, 0, new Set())?.ends) ?? [];
  });
}
