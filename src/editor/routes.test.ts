import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../blueprint/types';
import { measureSpline } from '../rules/geometry';
import { distance, ZERO } from './math';
import {
  backwards, route2D, routeHorizontalToVertical, routeNoodle, routePipe, routeStraight, squareHeading, turnedRound,
  type End, type RoutePoint,
} from './routes';

const at = (x: number, y: number, z = 0): Vec3 => ({ x, y, z });
const [X, Y, UP] = [at(1, 0), at(0, 1), at(0, 0, 1)];
const start: End = { position: ZERO, heading: X };
const unit = (v: Vec3) => at(v.x / Math.hypot(v.x, v.y, v.z), v.y / Math.hypot(v.x, v.y, v.z), v.z / Math.hypot(v.x, v.y, v.z));

/** The directions of the straight runs, as text. A run's tangents point along it. */
function runs(route: RoutePoint[]): string[] {
  return route.slice(1).flatMap((point, i) => {
    const before = route[i]!;
    const [a, b] = [unit(before.leaveTangent), unit(point.arriveTangent)];
    const way = unit(at(point.location.x - before.location.x, point.location.y - before.location.y, point.location.z - before.location.z));
    return distance(a, b) < 1e-6 && distance(a, way) < 1e-3 ? [[a.x, a.y, a.z].map((n) => Math.round(n * 100) / 100 + 0).join()] : [];
  });
}
function expectEnds(route: RoutePoint[], to: End) {
  expect(route[0]!.location).toEqual(ZERO);
  expect(distance(route.at(-1)!.location, to.position)).toBeLessThan(0.01);
  expect(distance(unit(route.at(-1)!.arriveTangent), to.heading)).toBeLessThan(1e-6);
}

describe('Straight', () => {
  it.each<[string, Vec3, Vec3, string[]]>([
    ['one run', at(900, 0), X, ['1,0,0']],
    ['a corner', at(900, 700), Y, ['1,0,0', '0,1,0']],
    ['an S', at(900, 700), X, ['1,0,0', '0,1,0', '1,0,0']],
    ['a U', at(300, 700), at(-1, 0), ['1,0,0', '0,1,0', '-1,0,0']],
  ])('builds a belt as %s', (_, position, heading, expected) => {
    const route = routeStraight(start, { position, heading }, 'belt', 199)!;
    expectEnds(route, { position, heading });
    expect(runs(route)).toEqual(expected);
    expect(measureSpline(route).minFlatRadius).toBeGreaterThan(195);
  });

  it('climbs with a belt on its longest run only', () => {
    const route = routeStraight(start, { position: at(1500, 500, 300), heading: Y }, 'belt', 199)!;
    expect(route.map(({ location }) => Math.round(location.z))).toEqual([0, 300, 300, 300]);
  });

  it('turns a pipe upwards with square corners', () => {
    const position = at(900, 700, 600);
    const route = routeStraight(start, { position, heading: Y }, 'pipe', 100)!;
    expectEnds(route, { position, heading: Y });
    expect(runs(route)).toEqual(['1,0,0', '0,0,1', '0,1,0']);
  });

  it('goes as in Auto when a square corner is no use', () => {
    const slanted = { position: at(900, 700), heading: at(Math.SQRT1_2, Math.SQRT1_2) };
    expect(routeStraight(start, slanted, 'pipe', 100)).toEqual(routePipe(start, slanted));
  });

  it('turns a loose end so that one corner reaches it', () => {
    expect(squareHeading(X, at(900, 700), 199)).toEqual(Y);
    expect(squareHeading(X, at(900, 100), 199)).toEqual(X);
    expect(squareHeading(UP, at(500, 0, 900), 100)).toEqual(X);
  });
});

describe('Auto 2D', () => {
  it('bends level and climbs between the bends', () => {
    const to = { position: at(1200, 800, 200), heading: X };
    const route = route2D(start, to)!;
    expectEnds(route, to);
    for (const { arriveTangent, leaveTangent } of route) expect([arriveTangent.z, leaveTangent.z]).toEqual([0, 0]);
    expect(measureSpline(route).minFlatRadius).toBeGreaterThan(195);
  });

  it("can't end upright", () => expect(route2D(start, { position: at(500, 0, 500), heading: UP })).toBeUndefined());
});

it('Noodle is a single curve', () => {
  const to = { position: at(1000, 600, 300), heading: Y };
  const route = routeNoodle(start, to);
  expect(route).toHaveLength(2);
  expectEnds(route, to);
  expect(measureSpline(route).minRadius).toBeGreaterThan(75);
});

describe('Horizontal to Vertical', () => {
  it.each<[string, Vec3, Vec3, number]>([
    ['up, then level', at(1200, 0, 800), X, 100],
    ['down, then level', at(1200, 500, -800), X, 100],
    ['up into an upright end', at(1200, 500, 800), UP, 100],
    ['with the wide bends of a hypertube', at(1500, 0, 900), X, 300],
  ])('goes %s', (_, position, heading, radius) => {
    const route = routeHorizontalToVertical(start, { position, heading }, radius)!;
    expectEnds(route, { position, heading });
    const upright = `0,0,${Math.sign(position.z)}`;
    expect(runs(route)).toContain(upright);
    // Nothing slopes but the bends.
    for (const run of runs(route)) expect(run === upright || run.endsWith(',0')).toBe(true);
    expect(measureSpline(route).minRadius).toBeGreaterThan(radius * 0.95);
  });

  it('goes as in Auto without the height for two bends', () => {
    const to = { position: at(1200, 0, 100), heading: X };
    expect(routeHorizontalToVertical(start, to)).toEqual(routePipe(start, to));
  });

  it('is level with the other end when run backwards', () => {
    const to = { position: at(1200, 0, 800), heading: X };
    const route = backwards(routeHorizontalToVertical(turnedRound(to), turnedRound(start)))!;
    expectEnds(route, to);
    expect(route.findIndex(({ location }) => location.z > 799)).toBeLessThan(route.length - 2);
  });
});
