import type { Vec3 } from '../blueprint/types';
import type { ConnectionPoint } from '../catalog/types';
import { mostWires } from '../catalog/wires';
import { familyOf, isBelt, isHypertube, isLift, isPipe, isTrack } from './families';
import { distance, measureSpline, toWorld } from './geometry';
import * as limit from './limits';
import { lineProblem } from './onLine';
import { connectionOf, placementOf } from './placement';
import { elevatorAt, joinsPlatform, stopHeights } from './special';
import type { ConnectionRef, PlacedPart, PlacementIssue, RulesContext } from './types';

type Report = (severity: PlacementIssue['severity'], message: string) => void;

const metres = (cm: number): string => `${Math.round(cm / 10) / 10} m`;
/** Rounded up, as it is told next to the limit that it is over. */
const degrees = (angle: number): string => `${Math.ceil(angle)}°`;

function checkBelt(part: PlacedPart, report: Report): void {
  const belt = measureSpline(part.spline!);
  if (belt.length > limit.BELT_MAX_LENGTH) {
    report('error', `This belt is ${metres(belt.length)} long. The longest allowed is 56 m.`);
  }
  if (belt.length < limit.BELT_MIN_LENGTH - 0.1) report('error', 'This belt is too short.');
  if (belt.incline > limit.BELT_MAX_INCLINE + 0.1) {
    report('error', `This belt climbs at ${degrees(belt.incline)}. The steepest allowed is 35°.`);
  } else if (belt.steepest > limit.BELT_MAX_INCLINE + 0.1) {
    report('warning', `Part of this belt climbs at ${degrees(belt.steepest)}. The game may refuse it.`);
  }
  // The curve is only close to a true circle, so allow 2% before calling a bend too tight.
  if (belt.minFlatRadius < limit.BELT_BEND_RADIUS * 0.98) {
    report('warning', 'This belt bends tighter than 2 m. The game may refuse it.');
  }
}

function checkPipe(part: PlacedPart, report: Report): void {
  const pipe = measureSpline(part.spline!);
  if (pipe.length > limit.PIPE_MAX_LENGTH) {
    report('error', `This pipe is ${metres(pipe.length)} long. The longest allowed is 56 m.`);
  }
  if (pipe.length < limit.PIPE_MIN_LENGTH - 0.1) {
    report('warning', 'This pipe is shorter than 1 m. The game may refuse it.');
  }
  if (pipe.minRadius < limit.PIPE_MIN_BEND_RADIUS) report('error', 'This pipe bends too tightly.');
}

function checkHypertube(part: PlacedPart, report: Report): void {
  const tube = measureSpline(part.spline!);
  if (tube.length > limit.HYPERTUBE_MAX_LENGTH) {
    report('error', `This hypertube is ${metres(tube.length)} long. The longest allowed is 100 m.`);
  }
  // The game places hypertubes with the pipe's code, and doesn't change its minimum.
  if (tube.minRadius < limit.PIPE_MIN_BEND_RADIUS) report('error', 'This hypertube bends too tightly.');
}

function checkTrack(part: PlacedPart, report: Report): void {
  const track = measureSpline(part.spline!);
  if (track.length < limit.RAIL_MIN_LENGTH - limit.TOUCH_TOLERANCE) {
    report('error', `This track is ${metres(track.length)} long. The shortest allowed is 12 m.`);
  }
  if (track.length > limit.RAIL_MAX_LENGTH + limit.TOUCH_TOLERANCE) {
    report('error', `This track is ${metres(track.length)} long. The longest allowed is 100 m.`);
  }
  if (track.incline > limit.RAIL_MAX_INCLINE + 0.1) {
    report('error', `This track climbs at ${degrees(track.incline)}. The steepest allowed is 25°.`);
  } else if (track.steepest > limit.RAIL_MAX_INCLINE + 0.1) {
    report('warning', `Part of this track climbs at ${degrees(track.steepest)}. The game may refuse it.`);
  }
  // Saved tracks are close to true curves, but not exactly.
  if (track.minFlatRadius < limit.RAIL_MIN_BEND_RADIUS * 0.95) {
    report('warning', 'This track bends tighter than 15 m. The game may refuse it.');
  }
}

function checkLift(part: PlacedPart, report: Report): void {
  const height = Math.abs(part.liftTop!.translation.z);
  if (height > limit.LIFT_MAX_HEIGHT + limit.TOUCH_TOLERANCE && part.holeEnds?.length !== 2) {
    report('error', `This lift is ${metres(height)} high. The highest allowed is 48 m.`);
  }
  const lowest = part.holeEnds?.length === 1 ? limit.LIFT_LOWEST_FROM_HOLE : limit.LIFT_LOWEST_SEEN;
  if (height < lowest - limit.TOUCH_TOLERANCE) {
    report('warning', `This lift is lower than ${metres(lowest)}. The game may refuse it.`);
  }
}

/** Looks up placed parts and their connection points. */
class Connections {
  private readonly parts = new Map<string, PlacedPart>();
  private readonly uses = new Map<string, number>();
  private readonly wirePairs = new Map<string, number>();
  private readonly linked = new Map<string, Set<string>>();

  /** Only knows the parts that `asking` are joined to, because there can be thousands of others. */
  constructor(
    asking: readonly PlacedPart[],
    all: readonly PlacedPart[],
    private readonly context: RulesContext,
  ) {
    const wanted = new Set(
      asking.flatMap(({ links = [], wire = [] }) => [...links.map(({ to }) => to), ...wire]).map(({ partId }) => partId),
    );
    if (wanted.size === 0) return;
    for (const part of all) {
      if (wanted.has(part.id)) this.parts.set(part.id, part);
      for (const link of part.links ?? []) {
        if (!wanted.has(link.to.partId)) continue;
        const key = this.key(link.to);
        this.linked.set(key, (this.linked.get(key) ?? new Set()).add(part.id));
      }
      if (!part.wire?.some(({ partId }) => wanted.has(partId))) continue;
      for (const end of part.wire) this.bump(this.uses, this.key(end));
      this.bump(this.wirePairs, this.pairKey(part.wire));
    }
  }

  part = (ref: ConnectionRef): PlacedPart | undefined => this.parts.get(ref.partId);

  point(ref: ConnectionRef): ConnectionPoint | undefined {
    const part = this.part(ref);
    return part && connectionOf(part.typePath, ref.connection, this.context.catalog);
  }

  position(ref: ConnectionRef): Vec3 | undefined {
    const part = this.part(ref);
    const point = this.point(ref);
    return part && point && toWorld(part.transform, point.position);
  }

  /** How many different parts attach a belt or pipe to this point. */
  partsOn = (ref: ConnectionRef): number => this.linked.get(this.key(ref))?.size ?? 0;
  wiresOn = (ref: ConnectionRef): number => this.uses.get(this.key(ref)) ?? 0;
  wiresBetween = (wire: readonly [ConnectionRef, ConnectionRef]): number =>
    this.wirePairs.get(this.pairKey(wire)) ?? 0;

  private key = (ref: ConnectionRef): string => `${ref.partId}|${ref.connection.toLowerCase()}`;
  private pairKey = (wire: readonly [ConnectionRef, ConnectionRef]): string =>
    wire.map(this.key).sort().join('||');
  private bump(counts: Map<string, number>, key: string): void {
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
}

/** Only the top of a power tower reaches 300 m. Its foot is an ordinary connection. */
const isTowerPoint = (part: PlacedPart, connection: string): boolean =>
  placementOf(part.typePath)?.connections.some(
    (point) => point.tower && point.name.toLowerCase() === connection.toLowerCase(),
  ) ?? false;

function checkWire(part: PlacedPart, connections: Connections, report: Report): void {
  const wire = part.wire!;
  const [a, b] = wire;
  if (!connections.part(a) || !connections.part(b)) {
    report('error', 'This power line is not connected at both ends.');
    return;
  }
  if (a.partId === b.partId && a.connection === b.connection) {
    report('error', 'This power line connects to itself.');
    return;
  }
  // Two sides of a switch, control panel or double outlet can be joined, but not the top and foot of a tower (wiki, Power Line).
  if (a.partId === b.partId && [a, b].some((end) => isTowerPoint(connections.part(end)!, end.connection))) {
    report('error', "A power tower can't be connected to itself.");
    return;
  }
  if (connections.wiresBetween(wire) > 1) report('error', 'These two are already connected.');

  for (const end of new Set([a, b])) {
    const point = connections.point(end);
    const most = point && mostWires(point);
    const used = connections.wiresOn(end);
    if (most !== undefined && used > most) {
      report('error', `Too many power lines here: ${used}, and the most allowed is ${most}.`);
    }
  }

  const from = connections.position(a);
  const to = connections.position(b);
  if (!from || !to) return;
  const long = distance(from, to);
  const towers = [a, b].every((end) => isTowerPoint(connections.part(end)!, end.connection));
  const most = towers ? limit.TOWER_WIRE_MAX_LENGTH : limit.WIRE_MAX_LENGTH;
  if (long > most) {
    report('error', `This power line is ${metres(long)} long. The longest allowed is ${metres(most)}.`);
  }
}

/** Items enter a belt or lift at ConveyorAny0 and leave at ConveyorAny1, though the game types both as "any". */
function flow(part: PlacedPart, connection: string, point?: ConnectionPoint): ConnectionPoint['direction'] {
  if (isBelt(part.typePath) || isLift(part.typePath)) {
    if (connection === 'ConveyorAny0') return 'input';
    if (connection === 'ConveyorAny1') return 'output';
  }
  return point?.direction ?? 'any';
}

function checkLinks(part: PlacedPart, connections: Connections, context: RulesContext, report: Report): void {
  for (const link of part.links ?? []) {
    const other = connections.part(link.to);
    if (!other) continue;
    // Up to three tracks go on from the end of one.
    if (!isTrack(part.typePath) && connections.partsOn(link.to) > 1) {
      report('error', 'Something else is already connected here.');
    }
    const from = connectionOf(part.typePath, link.own, context.catalog);
    const to = connections.point(link.to);
    if (from && to && from.kind !== to.kind) {
      report('error', "These two connections don't fit together.");
      continue;
    }
    const ownFlow = flow(part, link.own, from);
    if (ownFlow !== 'any' && ownFlow === flow(other, link.to.connection, to)) {
      report('error', `This joins an ${ownFlow} to another ${ownFlow}.`);
    }
  }
}

export function checkLogistics(parts: readonly PlacedPart[], context: RulesContext): PlacementIssue[] {
  const placing = new Set(parts.map((part) => part.id));
  const all = [...parts, ...context.parts.filter((part) => !placing.has(part.id))];
  const built = new Set(context.parts.filter((part) => placing.has(part.id)).map((part) => part.id));
  const connections = new Connections(parts, all, context);
  const issues: PlacementIssue[] = [];
  for (const part of parts) {
    const report: Report = (severity, message) => issues.push({ partId: part.id, severity, message });
    if (part.spline && isBelt(part.typePath)) checkBelt(part, report);
    if (part.spline && isPipe(part.typePath)) checkPipe(part, report);
    if (part.spline && isHypertube(part.typePath)) checkHypertube(part, report);
    if (part.spline && isTrack(part.typePath)) checkTrack(part, report);
    if (part.liftTop) checkLift(part, report);
    if (part.length !== undefined && part.length > limit.BEAM_MAX_LENGTH + limit.TOUCH_TOLERANCE) {
      report('error', `This beam is ${metres(part.length)} long. The longest allowed is 40 m.`);
    }
    if (familyOf(part.typePath) === 'elevatorStop') {
      const elevator = elevatorAt(part, all);
      const others = elevator && stopHeights(elevator, all, part.id);
      const [own] = elevator ? stopHeights(elevator, [part]) : [];
      if (!others) report('error', 'An elevator stop has to be on an elevator.');
      else if (others.length >= limit.ELEVATOR_MAX_STOPS) report('error', 'An elevator has 25 stops at most.');
      else if (others.some((other) => Math.abs(other - own!) < limit.ELEVATOR_STOPS_APART - limit.TOUCH_TOLERANCE))
        report('error', 'The stops of an elevator have to be 5 m apart.');
    }
    // It can still be there after its neighbour was taken away.
    if (familyOf(part.typePath) === 'platform' && placementOf(part.typePath)?.mustSnap && !joinsPlatform(part, all)) {
      report('warning', 'This platform can only be built next to a train station or another platform.');
    }
    const onLine = lineProblem(part, all, built.has(part.id));
    if (onLine) report(onLine.severity, onLine.message);
    if (part.wire) checkWire(part, connections, report);
    checkLinks(part, connections, context, report);
  }
  return issues;
}
