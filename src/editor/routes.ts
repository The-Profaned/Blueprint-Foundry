import type { Vec3 } from '../blueprint/types';
import { measureSpline } from '../rules/geometry';
import { PIPE_BEND_RADIUS, PIPE_MIN_BEND_RADIUS, BELT_BEND_RADIUS } from '../rules/limits';
import { add, distance, subtract, ZERO } from './math';

// Works out the curve of a new belt, pipe, hypertube or rail. The shapes follow the ones the
// game saved in the sample blueprints: a 1 m straight at each end, round bends, and a straight
// between them, stored as Hermite points.

/** Where a line starts or ends, and the way it travels there. */
export interface End {
  position: Vec3;
  /** Unit vector in the direction of travel. */
  heading: Vec3;
}
export interface RoutePoint {
  location: Vec3;
  arriveTangent: Vec3;
  leaveTangent: Vec3;
}

const STUB = 100;

const scale = ({ x, y, z }: Vec3, by: number): Vec3 => ({ x: x * by, y: y * by, z: z * by });
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const size = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
const unit = (v: Vec3) => scale(v, 1 / (size(v) || 1));
const flat = (v: Vec3): Vec3 => ({ ...v, z: 0 });
/** A quarter turn to the left or right, seen from above. */
const sideways = (v: Vec3, side: number): Vec3 => ({ x: -v.y * side, y: v.x * side, z: 0 });
const turnBy = (v: Vec3, angle: number): Vec3 => ({
  x: v.x * Math.cos(angle) - v.y * Math.sin(angle),
  y: v.x * Math.sin(angle) + v.y * Math.cos(angle),
  z: v.z,
});

/** Builds the point list one segment at a time. */
class Path {
  private points: RoutePoint[];
  constructor(private end: End) {
    this.points = [{ location: end.position, arriveTangent: end.heading, leaveTangent: end.heading }];
  }
  /** A segment that arrives at `to`. `reach` is the length of the tangents at both its ends. */
  private segment(to: End, reach: number): void {
    this.points.at(-1)!.leaveTangent = scale(this.end.heading, reach);
    this.points.push({ location: to.position, arriveTangent: scale(to.heading, reach), leaveTangent: to.heading });
    this.end = to;
  }
  straight(position: Vec3, heading = this.end.heading): this {
    const length = distance(this.end.position, position);
    if (length > 0.5) this.segment({ position, heading }, length / 2);
    return this;
  }
  /** Part of a circle, `angle` radians long. */
  bend(to: End, radius: number, angle: number): this {
    if (angle > 1e-3) this.segment(to, 4 * Math.tan(angle / 4) * radius);
    return this;
  }
  /** One long bend with the given tangents. */
  sweep(to: End, reach: number): this {
    this.segment(to, reach);
    return this;
  }
  finish(): RoutePoint[] {
    return this.points;
  }
}

/** Level bends with the climb on the straight between them, as belts are built. */
export function routeBelt(from: End, to: End): RoutePoint[] | undefined {
  const start = { ...from, heading: unit(flat(from.heading)) };
  const goal = { ...to, heading: unit(flat(to.heading)) };
  const gap = subtract(goal.position, start.position);
  const isAligned =
    dot(start.heading, goal.heading) > 0.99999 && size(flat(gap)) - dot(gap, start.heading) < 0.01 && dot(gap, start.heading) > 0;
  if (isAligned) return new Path(start).straight(goal.position).finish();

  const a = add(start.position, scale(start.heading, STUB));
  const b = add(goal.position, scale(goal.heading, -STUB));
  const radius = BELT_BEND_RADIUS;
  let best: { length: number; build: () => RoutePoint[] } | undefined;
  // The shortest way between two headings is bend, straight, bend. Try left and right for each.
  for (const s of [1, -1]) {
    for (const e of [1, -1]) {
      const c1 = add(a, scale(sideways(start.heading, s), radius));
      const c2 = add(b, scale(sideways(goal.heading, e), radius));
      const between = flat(subtract(c2, c1));
      const apart = size(between);
      let line = unit(between);
      if (s !== e) {
        if (apart < 2 * radius) continue;
        line = turnBy(line, s * Math.asin((2 * radius) / apart));
      } else if (apart < 1e-6) line = start.heading;
      const run = s === e ? apart : Math.sqrt(apart ** 2 - 4 * radius ** 2);
      const swept = (v: Vec3, w: Vec3, side: number) => {
        const angle = Math.atan2(v.x * w.y - v.y * w.x, v.x * w.x + v.y * w.y) * side;
        return angle < -1e-6 ? angle + 2 * Math.PI : Math.max(angle, 0);
      };
      const first = swept(start.heading, line, s);
      const second = swept(line, goal.heading, e);
      const length = (first + second) * radius + run;
      if (best && best.length <= length) continue;
      best = {
        length,
        build: () => {
          const path = new Path(start).straight(a);
          const arc = (centre: Vec3, heading: Vec3, angle: number, side: number, z: number) => {
            const pieces = Math.max(1, Math.ceil(angle / (Math.PI / 2) - 1e-6));
            for (let i = 1; i <= pieces; i++) {
              const now = turnBy(heading, (side * angle * i) / pieces);
              const position = { ...add(centre, scale(sideways(now, side), -radius)), z };
              path.bend({ position, heading: now }, radius, angle / pieces);
            }
          };
          arc(c1, start.heading, first, s, a.z);
          path.straight({ ...add(c2, scale(sideways(line, e), -radius)), z: b.z }, line);
          arc(c2, line, second, e, b.z);
          return path.straight(goal.position, goal.heading).finish();
        },
      };
    }
  }
  return best?.build();
}

/** One sweeping bend between the 1 m ends, as belts, pipes and hypertubes get in the game's Curve mode. */
export function routeCurve(from: End, to: End): RoutePoint[] | undefined {
  // In one line with no room for both 1 m ends, it is just straight.
  const gap = subtract(to.position, from.position);
  const ahead = dot(gap, from.heading);
  const isAligned = dot(from.heading, to.heading) > 0.99999 && size(gap) - ahead < 0.01;
  if (isAligned && ahead > 0 && ahead < 2 * STUB + 1) return new Path(from).straight(to.position).finish();
  const a = add(from.position, scale(from.heading, STUB));
  const b = add(to.position, scale(to.heading, -STUB));
  const chord = subtract(b, a);
  // Belts climb without tilting their ends, so there only the level distance counts.
  const level = from.heading.z === 0 && to.heading.z === 0 ? flat(chord) : chord;
  const along = unit(level);
  const turned = 1 + Math.max(dot(from.heading, along), dot(to.heading, along));
  // Both ends face away from each other.
  if (size(level) < 1 || turned < 0.2) return undefined;
  return new Path(from).straight(a).sweep({ position: b, heading: to.heading }, (2 * size(level)) / turned).straight(to.position).finish();
}

/**
 * Bends in any direction, so that a pipe can also run straight up. Without room for bends of the
 * game's radius it tries one sweeping bend, then a detour, and then tighter bends.
 */
export function routePipe(from: End, to: End, radius = PIPE_BEND_RADIUS): RoutePoint[] | undefined {
  const isFine = (route: RoutePoint[] | undefined): route is RoutePoint[] =>
    route !== undefined && measureSpline(route).minRadius > PIPE_MIN_BEND_RADIUS;
  const attempts = [
    () => bentPipe(from, to, radius),
    () => routeCurve(from, to),
    () => detouredPipe(from, to, radius),
    ...[0.9, 0.6, 0.3].map((share) => () => bentPipe(from, to, Math.max(PIPE_BEND_RADIUS * 0.9, radius * share))),
  ];
  for (const attempt of attempts) {
    const route = attempt();
    if (isFine(route)) return route;
  }
  return undefined;
}

/** Level bends for a pipe, with the belt's own radius. It can't start or end on a slope. */
export function route2D(from: End, to: End): RoutePoint[] | undefined {
  return [from, to].some(({ heading }) => Math.abs(heading.z) > 0.01) ? undefined : routeBelt(from, to);
}

/** One loose curve from end to end. */
export function routeNoodle(from: End, to: End): RoutePoint[] {
  return new Path(from).sweep(to, distance(from.position, to.position)).finish();
}

/** Level with the start, then straight up or down close to the end. Without the height for that it goes as in Auto. */
export function routeHorizontalToVertical(from: End, to: End, radius = PIPE_BEND_RADIUS): RoutePoint[] | undefined {
  const auto = () => routePipe(from, to, radius);
  const rise = to.position.z - from.position.z;
  const upright = { x: 0, y: 0, z: Math.sign(rise) };
  const endsUpright = dot(to.heading, upright) > 0.999;
  if (Math.abs(from.heading.z) > 0.01 || (!endsUpright && Math.abs(to.heading.z) > 0.01)) return auto();
  if (Math.abs(rise) < (endsUpright ? radius + STUB : 2 * radius)) return auto();

  const a = { position: add(from.position, scale(from.heading, STUB)), heading: from.heading };
  const riser = endsUpright ? to.position : add(to.position, scale(to.heading, -radius - STUB));
  const foot = { position: { ...riser, z: from.position.z + upright.z * radius }, heading: upright };
  const bends = findBends(a, foot, radius);
  if (!bends || Math.abs(bends.line.z) > 0.01) return auto();
  const path = addBends(new Path(from).straight(a.position), a, foot, bends, radius);
  if (!endsUpright) {
    path.straight({ ...riser, z: to.position.z - upright.z * radius });
    path.bend({ position: add(riser, scale(to.heading, radius)), heading: to.heading }, radius, Math.PI / 2);
  }
  const route = path.straight(to.position).finish();
  return measureSpline(route).minRadius > PIPE_MIN_BEND_RADIUS ? route : auto();
}

/** The legs of a way from one heading to another with only square corners, or undefined if the bends don't fit. */
function squareLegs(gap: Vec3, start: Vec3, goal: Vec3, radius: number): Vec3[] | undefined {
  const turn = dot(start, goal);
  const ahead = dot(gap, start);
  const isParallel = Math.abs(turn) > 0.999;
  if (!isParallel && Math.abs(turn) > 0.001) return undefined;
  let [first, last] = [ahead, dot(gap, goal)];
  const aside = subtract(gap, add(scale(start, first), isParallel ? ZERO : scale(goal, last)));
  const hasMiddle = size(aside) > 1;
  if (isParallel) {
    if (!hasMiddle) return turn > 0 && ahead > 0 ? [gap] : undefined;
    // An S turns halfway. A U goes on just past the end that lies furthest ahead.
    first = turn > 0 ? ahead / 2 : Math.max(ahead, 0) + radius + STUB;
    last = turn > 0 ? first : first - ahead;
  }
  if (first < radius || last < radius || (hasMiddle && size(aside) < 2 * radius)) return undefined;
  return [scale(start, first), ...(hasMiddle ? [aside] : []), scale(goal, last)];
}

/** Straight runs with square corners. Where those don't fit it goes as in Default or Auto. */
export function routeStraight(from: End, to: End, kind: 'belt' | 'pipe', radius: number): RoutePoint[] | undefined {
  const isBelt = kind === 'belt';
  const level = (v: Vec3) => (isBelt ? flat(v) : v);
  const [start, goal] = [from, to].map((end) => ({ ...end, heading: unit(level(end.heading)) })) as [End, End];
  const legs = squareLegs(level(subtract(to.position, from.position)), start.heading, goal.heading, radius);
  if (!legs) return isBelt ? routeBelt(from, to) : routePipe(from, to, radius);

  const runs = legs.map((leg, i) => size(leg) - radius * (Number(i > 0) + Number(i < legs.length - 1)));
  // Belts bend level, so the longest straight does all the climbing.
  const climb = isBelt ? runs.indexOf(Math.max(...runs)) : legs.length;
  const path = new Path(start);
  let corner = start.position;
  legs.forEach((leg, i) => {
    corner = add(corner, leg);
    if (i === climb) corner = { ...corner, z: goal.position.z };
    if (i === legs.length - 1) return;
    const [heading, next] = [unit(leg), unit(legs[i + 1]!)];
    path.straight(subtract(corner, scale(heading, radius)));
    path.bend({ position: add(corner, scale(next, radius)), heading: next }, radius, Math.PI / 2);
  });
  return path.straight(goal.position).finish();
}

/** The level heading that lets a loose end be reached from the other end's heading with one square corner, or none. */
export function squareHeading(known: Vec3, gap: Vec3, radius: number): Vec3 {
  const ahead = dot(gap, known);
  const aside = flat(subtract(gap, scale(known, ahead)));
  const isUpright = Math.abs(known.z) > 0.9;
  return size(aside) >= radius && (ahead >= radius || isUpright) ? unit(aside) : known;
}

/** The same line, travelled the other way. */
export const turnedRound = ({ position, heading }: End): End => ({ position, heading: scale(heading, -1) });
export const backwards = (route: RoutePoint[] | undefined): RoutePoint[] | undefined =>
  route
    ?.map(({ location, arriveTangent, leaveTangent }) => ({
      location, arriveTangent: scale(leaveTangent, -1), leaveTangent: scale(arriveTangent, -1),
    }))
    .reverse();

/** Bend, straight, bend, with 1 m of straight at each end. */
function bentPipe(from: End, to: End, radius: number): RoutePoint[] | undefined {
  const gap = subtract(to.position, from.position);
  if (dot(from.heading, to.heading) > 0.99999 && dot(gap, from.heading) > size(gap) - 0.01)
    return new Path(from).straight(to.position).finish();
  const a = { position: add(from.position, scale(from.heading, STUB)), heading: from.heading };
  const b = { position: add(to.position, scale(to.heading, -STUB)), heading: to.heading };
  const bends = findBends(a, b, radius);
  return bends && addBends(new Path(from).straight(a.position), a, b, bends, radius).straight(to.position).finish();
}

/** Turns a quarter to some side first, which gets a pipe to places right behind its start. */
function detouredPipe(from: End, to: End, radius: number): RoutePoint[] | undefined {
  const a = add(from.position, scale(from.heading, STUB));
  const b = { position: add(to.position, scale(to.heading, -STUB)), heading: to.heading };
  const side = unit(cross(from.heading, Math.abs(from.heading.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 1, y: 0, z: 0 }));
  const up = cross(side, from.heading);
  let best: { length: number; turned: End; bends: Bends } | undefined;
  for (let step = 0; step < 8; step++) {
    const angle = (step * Math.PI) / 4;
    const heading = add(scale(side, Math.cos(angle)), scale(up, Math.sin(angle)));
    const turned = { position: add(a, scale(add(from.heading, heading), radius)), heading };
    const bends = findBends(turned, b, radius);
    if (bends && (!best || bends.length < best.length - 1)) best = { length: bends.length, turned, bends };
  }
  if (!best) return undefined;
  const path = new Path(from).straight(a).bend(best.turned, radius, Math.PI / 2);
  return addBends(path, best.turned, b, best.bends, radius).straight(to.position).finish();
}

/** The straight between two bends, and the length of all three together. */
interface Bends {
  line: Vec3;
  leave: Vec3;
  arrive: Vec3;
  length: number;
}

/** The shortest way from one end to the other with a bend at each. */
function findBends(a: End, b: End, radius: number): Bends | undefined {
  const between = subtract(b.position, a.position);
  // When both ends and the way between them lie in one plane, so does the pipe. Holding it there
  // keeps rounding noise from tipping over a turn that doubles back.
  const normal = unit(cross(a.heading, between));
  const isPlanar = Math.abs(dot(normal, b.heading)) < 1e-3;
  let best: Bends | undefined;
  for (const start of [between, a.heading, b.heading, add(a.heading, b.heading), subtract(between, scale(a.heading, 2 * radius))]) {
    if (size(start) < 1e-6) continue;
    let line = unit(start);
    let leave = a.position;
    let arrive = b.position;
    // Find the straight that touches both bends by correcting its direction until it settles.
    for (let round = 0; round < 100; round++) {
      leave = add(a.position, bendOffset(a.heading, line, radius, between));
      arrive = subtract(b.position, bendOffset(b.heading, line, radius, between));
      const next = subtract(arrive, leave);
      if (size(next) < 1) break;
      // Smaller corrections as it goes on, or it can swing from side to side for ever.
      line = add(scale(line, 1 + round / 10), unit(next));
      if (isPlanar) line = subtract(line, scale(normal, dot(line, normal)));
      if (size(line) < 1e-6) break;
      line = unit(line);
    }
    const run = subtract(arrive, leave);
    if (size(run) > 1 && dot(unit(run), line) < 0.9999) continue;
    const length = size(run) + radius * (angleBetween(a.heading, line) + angleBetween(line, b.heading));
    if (!best || length < best.length - 1) best = { length, line, leave, arrive };
  }
  return best;
}

function addBends(path: Path, a: End, b: End, { line, leave, arrive }: Bends, radius: number): Path {
  path.bend({ position: leave, heading: line }, radius, angleBetween(a.heading, line));
  if (distance(leave, arrive) > 1) path.straight(arrive);
  return path.bend(b, radius, angleBetween(line, b.heading));
}

const angleBetween = (a: Vec3, b: Vec3) => Math.acos(Math.min(1, Math.max(-1, dot(a, b))));

/**
 * How far a bend between `heading` and `line` carries the pipe. A full turn back could go any
 * way round, so it goes `towards` the other end.
 */
function bendOffset(heading: Vec3, line: Vec3, radius: number, towards: Vec3): Vec3 {
  const angle = angleBetween(heading, line);
  const perpendicular = (v: Vec3) => subtract(v, scale(heading, dot(v, heading)));
  const across = perpendicular(angle > Math.PI - 1e-3 ? towards : line);
  if (size(across) < 1e-9) return { x: 0, y: 0, z: 0 };
  return add(scale(heading, Math.sin(angle) * radius), scale(unit(across), (1 - Math.cos(angle)) * radius));
}

/** One smooth curve, as rails are saved. */
export function routeRail(from: End, to: End): RoutePoint[] {
  const reach = distance(from.position, to.position);
  const tangent = ({ heading }: End) => scale(heading, reach);
  return [
    { location: from.position, arriveTangent: tangent(from), leaveTangent: tangent(from) },
    { location: to.position, arriveTangent: tangent(to), leaveTangent: tangent(to) },
  ];
}
