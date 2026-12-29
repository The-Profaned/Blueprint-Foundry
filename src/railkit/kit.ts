import { withSettings } from '../blueprint/settings';
import { designerOf, designerByMark, type DesignerMark } from '../blueprint/designers';
import type { Blueprint, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import type { PartTemplate } from '../editor/operations';
import { designerSize, limits, rules, toPlacedParts, type PlacedPart } from '../rules';
import { clearanceBoxes } from '../rules/clearance';
import { familyOf, isBeam, isTrack, mayCrossEdge } from '../rules/families';
import { add, dot, limits as limitsOf, measureSpline, rotate, scale, sub, toWorld, vec, yawQuat } from '../rules/geometry';
import { build, type Spot } from './build';
import { ANCHOR, RAMP, STEP, UP_FROM, anchorPart, boxAlong, layAlong, leanAt, routeAlong, tracksOn, type Edge, type Laid } from './lay';
import { isPlainLook, lookOf } from './looks';
import { HALF_TRACK, anchorOf, isSameBothWays, readStraight, rightTrackOf, turnedRound, type Straight } from './straight';
import { Way, axesOf, placeIn, type Frame, type Stretch } from './way';
import { roadJunction, wholeCrossing, wholeT } from './whole';

// Makes a whole set of railway pieces from one straight: turns, hills, turns on a hill, splits, mergers and junctions.

export const TURNS: readonly number[] = [1, 2, 3, 4, 5, 10, 15];
export const GROUPS = [
  'Straights', 'Turns', 'Hills', 'Sloped turns', 'Turning hill starts and ends', 'Splits', 'Mergers', 'Junctions',
] as const;
export type Group = (typeof GROUPS)[number];

export interface KitOptions {
  /** Generate a separate one-track kit from the right side of a dual straight. */
  singleTrack?: boolean;
  /** Use the right-hand lanes of a road instead of the full deck. */
  oneWay?: boolean;
  /** The designer that the pieces are for. Missing means the straight's own. */
  mark?: DesignerMark;
  /** How steep the hills are, in degrees. Missing means 2 m up for every foundation, which is as steep as trains can climb. */
  slope?: number;
  /** The turns to make, in degrees, besides the one of 90. */
  turns?: readonly number[];
}

export interface Piece {
  id: string;
  name: string;
  group: Group;
  /** `changed` is made, but not quite as asked, and `message` says how. */
  state: 'ready' | 'changed' | 'impossible';
  message?: string;
  /** Where to point in the game when it isn't the middle of what it snaps to. */
  aim?: string;
  /** A piece that is this one when it is turned right round. */
  same?: string;
  /** Along its middle, in cm. Missing when there is none. */
  length?: number;
  blueprint?: Blueprint;
}

export interface Kit {
  straight: { length: number; width: number; tracks: number };
  mark: DesignerMark;
  /** How steep its hills are, in degrees. */
  slope: number;
  notes: string[];
  pieces: Piece[];
}

/** A way to make a piece. The first one that fits in the designer is taken. */
interface Try {
  edges: Edge[];
  message?: string;
}
interface Plan {
  id: string;
  name: string;
  group: Group;
  same?: string;
  /** Runs the other way along the straight. */
  isBack?: boolean;
  /** Has its trunk at the far end, so that is the start of the piece. */
  isMerger?: boolean;
  /** Only the right-hand rail branches. Both main tracks continue. */
  single?: boolean;
  /** Has all of a junction in it, where tracks cross and meet, and is larger than any designer. */
  isJunction?: boolean;
  tries: () => Iterable<Try>;
  /** What to tell when nothing fits. */
  why: string;
}

const RAD = Math.PI / 180;
/**
 * What trains can travel is less than what can be built. Chains of 2 m ramps are the steepest that players tell of (the wiki
 * on fandom.com), and 17 m is the smallest radius (satisfactory.wiki.gg/wiki/Railway).
 */
const MOST_CLIMB = RAMP / RAD;
const TIGHTEST = 1700;
const tenth = (climb: number): number => Math.round((climb / RAD) * 10) / 10;
const degrees = (value: number): string => `${Math.round(value * 10) / 10}°`;
const down = function* (from: number, to: number, step: number): Generator<number> {
  for (let value = from; value >= to - 1e-6; value -= step) yield value;
};

const line = (...stretches: Stretch[]): Edge[] => [{ way: new Way(stretches), offset: 0 }];

/** Use the outer lane centers to check the slope and clearance of a road.
 * They are planning coordinates only. No guide rails go into the blueprint. */
const pathsOf = (straight: Straight, edge?: Edge) => {
  if (edge?.road) straight = edge.road;
  if (!straight.roadWidth) return edge ? tracksOn(straight, edge) : straight.tracks;
  const outside = (straight.roadWidth - limits.TILE) / 2;
  return outside < 1 ? [{ right: 0, up: 0 }] : [{ right: -outside, up: 0 }, { right: outside, up: 0 }];
};
const steepestOn = (way: Way, straight: Straight): number =>
  Math.max(...pathsOf(straight).map(({ right, up }) => measureSpline(routeAlong(way, 0, way.length, right, up)).steepest));

/** The steepest hills on which the inner track of the sharpest turn isn't too steep, as it climbs as high on a shorter way. */
function steepestSlope(straight: Straight, sharpest: number, long: number, wanted: number): number {
  for (const slope of down(Math.min(wanted, limits.RAIL_MAX_INCLINE), 1, 0.1)) {
    const climb = [slope * RAD, slope * RAD] as const;
    const ways = [[0, climb], [sharpest, climb], [-sharpest, climb], [sharpest, [0, climb[0]]], [-sharpest, [climb[0], 0]]] as const;
    if (ways.every(([turn, rise]) => steepestOn(new Way([{ length: long, turn: turn * RAD, climb: rise }]), straight) <= limits.RAIL_MAX_INCLINE + 0.005)) return slope;
  }
  return 1;
}

/** A hill, by how far each of its pieces goes ahead and up. */
interface Hill {
  /** Horizontal distances for the flat lead, curve and inclined tail. */
  transition?: [number, number, number];
  /** In radians. */
  climb: number;
  /** What the bend at its foot and top turns, which is as good as the same. */
  bend: number;
  straight: { ahead: number; up: number };
  curve: { ahead: number; up: number };
}
/** Blueprints are nudged by half metres in the game, so a piece that ends on one can have the next put against it. */
const NUDGE = limits.GRID / 2;
/** As much as a bend may miss the slope that it leads to, in radians. */
const KINK = 0.03 * RAD;

/** Hills of which all pieces end on a half metre, the best first: steep, and about as long as they may be. `isExact` takes no other slope. */
function hillsFor(slope: number, longest: number, isExact: boolean): Hill[] {
  const kink = isExact ? 3 * KINK : KINK;
  const [most, hills] = [slope * RAD + 1e-6, [] as { hill: Hill; loss: number }[]];
  const sizes = [...down(Math.floor(longest / NUDGE) * NUDGE, Math.max(1100, longest / 2), NUDGE)];
  const curves = sizes.map((ahead) => {
    const up = Math.round((ahead * Math.tan(most / 2)) / NUDGE) * NUDGE;
    return [up, up - NUDGE].map((height) => ({ ahead, up: height, bend: 2 * Math.atan(height / ahead) }));
  }).flat().filter(({ up, bend }) => up > 0 && bend <= Math.min(limits.RAIL_MAX_INCLINE * RAD, most + kink));
  for (const ahead of sizes)
    for (const up of down(Math.floor((ahead * Math.tan(most)) / NUDGE) * NUDGE, Math.max(NUDGE, ahead * Math.tan(most * 0.85)), NUDGE)) {
      const climb = Math.atan(up / ahead);
      for (const { bend, ...curve } of curves)
        if (Math.abs(bend - climb) < kink && (!isExact || most - climb < 1e-4)) hills.push({ hill: { climb, bend, straight: { ahead, up }, curve }, loss: (most - climb) / RAD / 0.3 + (2 * longest - ahead - curve.ahead) / limits.TILE });
    }
  return hills.sort((a, b) => a.loss - b.loss).map(({ hill }) => hill);
}
/** As long as this or a little shorter, so that it climbs by whole half metres. */
function evenly(long: number, [from, to]: readonly [number, number], step = NUDGE): number {
  const rise = Math.abs(from === to ? Math.sin(from) : (Math.cos(from) - Math.cos(to)) / (to - from));
  return Math.max(limits.RAIL_MIN_LENGTH, (Math.floor((long * rise) / step + 1e-6) * step) / rise);
}
/** Fit the change in grade between whole foundation edges. The rise of the
 * circular section is its horizontal run times tan(grade / 2). */
function roadHill(ahead: number, climb: number): Hill {
  const incline = Math.tan(climb);
  const bend = ahead / 2;
  const rise = ahead * incline;
  const tail = (rise / 2 - bend * Math.tan(climb / 2)) / incline;
  return { climb, bend: climb, straight: { ahead, up: rise }, curve: { ahead, up: rise / 2 }, transition: [ahead - bend - tail, bend, tail] };
}

function gradeChange({ bend, curve, transition }: Hill, way: number, start: boolean): Edge[] {
  const up = way * bend;
  const turn: Stretch = {
    length: ((transition?.[1] ?? curve.ahead) * bend) / Math.sin(bend),
    climb: start ? [0, up] : [up, 0],
  };
  if (!transition) return line(turn);
  const flat = { length: transition[0] };
  const ramp: Stretch = { length: transition[2] / Math.cos(bend), climb: [up, up] };
  return start ? line(flat, turn, ramp) : line(ramp, turn, flat);
}
const hillEdges = {
  straight: ({ climb, straight: { ahead } }: Hill, way = 1): Edge[] => line({ length: ahead / Math.cos(climb), climb: [way * climb, way * climb] }),
  start: (hill: Hill, way = 1): Edge[] => gradeChange(hill, way, true),
  end: (hill: Hill, way = 1): Edge[] => gradeChange(hill, way, false),
};

/** The turn of 90 degrees on whole foundations first, best with a large radius, and then those that are nearly like one of these. */
const radii = (most: number, least: number): number[] => {
  const all = [...down(Math.floor(most / 100) * 100, least, 100)];
  const round = [800, 400].flatMap((step) => all.filter((radius) => radius % step === 0));
  const off = (radius: number) => Math.abs(radius - Math.round(radius / 800) * 800);
  return [...new Set([...round, ...all.sort((a, b) => off(a) - off(b) || a - b)])];
};

/** The part of the straight that the rails take up, from its middle. */
const spread = (straight: Straight): number => Math.max(...pathsOf(straight).map(({ right }) => Math.abs(right)));

/**
 * How long a short turn is. Turns built by hand in the game have 4 m straight, a slanted part and 4 m straight again, with 8 m of slant
 * along their outer edge. That makes 15.1 m for 5 degrees and 14.2 m for 10. A tight one is as long as its inner track has to be,
 * and one with a floor has room for two foundations.
 */
function shortTurn(straight: Straight, angle: number): number {
  const edge = Math.ceil(Math.max(-straight.min.y, straight.max.y) / 200 - 0.01) * 200;
  const slant = limits.TILE - 2 * edge * Math.tan(angle / 2);
  const radius = (limits.TILE / 2 + slant * Math.cos(angle / 2) + (limits.TILE / 2) * Math.cos(angle)) / Math.sin(angle);
  const floor = 2 * Math.max(0, ...straight.rows.filter(({ tiles }) => familyOf(tiles[0]!.typePath) === 'foundation').map(({ pitch }) => pitch));
  return Math.max(radius, floor / angle, (limits.RAIL_MIN_LENGTH + 1) / angle + spread(straight), TIGHTEST + spread(straight)) * angle;
}

/** As long as the straight, or as much shorter as it takes, by whole tiles. */
function lengthsOf({ length, rows }: Straight, room: number): number[] {
  const step = Math.min(800, Math.max(100, ...rows.map(({ pitch }) => Math.round(pitch))));
  const longest = Math.min(length, room);
  return [...new Set([longest, ...down(Math.floor(longest / step) * step, limits.RAIL_MIN_LENGTH, step)])];
}

/** Whether the tracks are level and as far from the middle on both sides, so that they go on in every direction. */
const isEvenlyWide = ({ tracks }: Straight): boolean =>
  tracks.every(({ right, up }) => tracks.some((other) => Math.abs(other.right + right) < 2 && Math.abs(other.up - up) < 2));

/** Belts and pipes can't part, and machines would stand in one another. */
const forJunctions = (straight: Straight): Straight => ({
  ...straight, lines: [],
  loose: straight.loose.filter(({ typePath, min, max }) => isBeam(typePath) || Math.max(max.x - min.x, max.y - min.y) < limits.TILE / 2),
});
const BRANCH_RADIUS = 700 / (1 - Math.cos(Math.PI / 4));

function plansFor(straight: Straight, hill: Hill, room: number, turns: readonly number[], singleTrack: boolean, oneWay: boolean): Plan[] {
  const { length } = straight;
  const narrow = !oneWay && straight.roadWidth && straight.roadWidth >= 2 * limits.TILE - 2
    ? readStraight(straight.blueprint, true) : undefined;
  const isEven = isSameBothWays(straight);
  const tightest = TIGHTEST + spread(straight);
  /** `times` is how much longer it is than from above, so that ramps fit on it. */
  const along = (stretch: Omit<Stretch, 'length'>, times: number) => function* (): Generator<Try> {
    for (const long of lengthsOf(straight, room)) {
      for (const by of straight.roadWidth ? [0, 50, 100, 150, 200] : [0]) {
        const run = (long - by) * times;
        yield { edges: line({ length: stretch.climb ? evenly(run, stretch.climb, straight.roadWidth ? 5 : NUDGE) : run, ...stretch }) };
      }
    }
  };
  // The game rounds the two sides of the box separately. A small flat lead
  // can make the start snap exactly while leaving the turn and radius intact.
  function* flatTurn(stretches: Stretch[]): Generator<Try> {
    yield { edges: line(...stretches) };
    if (straight.roadWidth) for (const length of [60, 100, 150]) yield { edges: line({ length }, ...stretches) };
  }
  const tooSmall = "It doesn't fit in this designer. A larger one, or a narrower straight, has room for it.";
  const sides = [['left', -1], ['right', 1]] as const;
  const plans: Plan[] = [];

  if (straight.roadWidth || singleTrack || anchorOf(straight) !== undefined) plans.push({ id: 'straight-long', name: 'Straight long', group: 'Straights', why: tooSmall, tries: () => [{ edges: line({ length: Math.min(length, room) }) }] });
  const shortest = lengthsOf(straight, room).at(-1)!;
  if (shortest < length - 1) plans.push({ id: 'straight-short', name: 'Straight short', group: 'Straights', why: tooSmall, tries: () => [{ edges: line({ length: shortest }) }] });
  // Match the exit's radius unless the road needs a wider inner curve.
  if (singleTrack || straight.roadWidth) for (const [side, way] of sides) plans.push({
    id: `bend-${side}-45`, name: `Bend ${side} 45`, group: 'Turns', why: tooSmall,
    tries: () => flatTurn([{ length: Math.max(BRANCH_RADIUS, tightest) * Math.PI / 4, turn: way * Math.PI / 4 }]),
  });
  for (const [size, times] of [['short', 1], ['long', 2]] as const)
    for (const angle of turns)
      for (const [side, way] of sides)
        plans.push({
          id: `turn-${side}-${angle}-${size}`, name: `Turn ${side} ${angle} ${size}`, group: 'Turns', why: tooSmall,
          tries: () => flatTurn(Array<Stretch>(times).fill({ length: shortTurn(straight, angle * RAD), turn: way * angle * RAD })),
        });
  for (const [side, way] of sides)
    plans.push({
      id: `turn-${side}-90`, name: `Turn ${side} 90`, group: 'Turns', why: tooSmall,
      *tries() {
        for (const radius of radii(room, tightest)) yield { edges: line({ length: radius * 90 * RAD, turn: way * 90 * RAD }) };
        for (const angle of [45, 30])
          for (const radius of radii(room * 2, tightest))
            if (radius * angle * RAD >= limits.RAIL_MIN_LENGTH)
              yield { edges: line({ length: radius * angle * RAD, turn: way * angle * RAD }), message: `A turn of 90° doesn't fit in this designer, so this is one of ${angle}°. ${90 / angle === 2 ? 'Two' : 'Three'} in a row make 90°.` };
      },
    });

  const onHill = (group: Group, id: string, name: string, tries: Plan['tries'], same?: string) =>
    plans.push({ id, name, group, ...(isEven && same && { same }), tries, why: tooSmall });
  const hillsOf = () => {
    for (const [kind, end, back] of [['start', ' start', 'end'], ['straight', '', 'straight'], ['end', ' end', 'start']] as const) {
      const idOf = (way: string, what: string) => `hill-${way}${what === 'straight' ? '' : `-${what}`}`;
      onHill('Hills', idOf('up', kind), `Hill up${end}`, () => [{ edges: hillEdges[kind](hill) }]);
      onHill('Hills', idOf('down', kind), `Hill down${end}`, () => [{ edges: hillEdges[kind](hill, -1) }], idOf('up', back));
    }
  };
  // Going down to the right is going up to the left for who comes the other way.
  const slopedTurns = () => {
    const { climb } = hill;
    for (const [rise, up] of [['up', 1], ['down', -1]] as const)
      for (const angle of turns)
        for (const [side, way] of sides)
          onHill('Sloped turns', `hill-${rise}-${side}-${angle}`, `Hill ${rise} ${side} ${angle}`, along({ turn: way * angle * RAD, climb: [up * climb, up * climb] }, 1 / Math.cos(climb)),
            up < 0 ? `hill-up-${side === 'left' ? 'right' : 'left'}-${angle}` : undefined);
  };
  hillsOf();
  slopedTurns();
  for (const [rise, up] of [['up', 1], ['down', -1]] as const)
    for (const [kind, back] of [['start', 'end'], ['end', 'start']] as const)
      for (const angle of turns)
        for (const [side, way] of sides)
          onHill('Turning hill starts and ends', `hill-${rise}-${kind}-${side}-${angle}`, `Hill ${rise} ${kind} ${side} ${angle}`, function* () {
            const climb = (kind === 'start' ? [0, up * hill.climb] : [up * hill.climb, 0]) as [number, number];
            yield* along({ turn: way * angle * RAD, climb }, 1)();
          }, up < 0 ? `hill-up-${back}-${side === 'left' ? 'right' : 'left'}-${angle}` : undefined);
  const splits: { id: string; name: string; arms: readonly number[] }[] = [
    { id: 'left', name: 'left', arms: [0, -1] },
    { id: 'right', name: 'right', arms: [0, 1] },
  ];
  const [min, max] = [straight.min.y, straight.max.y];
  const stem = straight.roadWidth ? limits.TILE : limits.RAIL_MIN_LENGTH;
  const forkRadius = straight.roadWidth ? straight.roadWidth / 2 + limits.TILE : tightest;
  /** Arms that turn aside, and one straight ahead, from the same place. */
  const fork = function* (arms: readonly number[]): Generator<Try> {
    for (const angle of [90, 75, 60, 45, 30])
      for (const long of [Math.max(stem, 1600), stem])
        for (const radius of radii(room, forkRadius)) {
          if (radius * angle * RAD < limits.RAIL_MIN_LENGTH) continue;
          const reach = long + radius * Math.sin(angle * RAD) + Math.max(-min, max) * Math.sin(angle * RAD);
          if (reach > room + 10) continue;
          const trunk = new Way([{ length: long }]);
          // In reverse the main outlet is the snap face. Keep the entire
          // side arm behind it even when the source is shorter than the turn.
          const ahead = straight.roadWidth
            ? Math.min(room - long, Math.max(2 * limits.TILE, length - long, Math.ceil((reach - 1) / limits.TILE) * limits.TILE - long))
            : Math.max(limits.RAIL_MIN_LENGTH, Math.floor((Math.min(length, room) - long) / 100) * 100);
          yield {
            edges: [{ way: trunk, offset: 0 }, ...arms.map((way): Edge => ({
              after: 0, offset: long, way: new Way([way === 0 ? { length: ahead } : { length: radius * angle * RAD, turn: way * angle * RAD }], trunk.end),
            }))],
            ...(angle < 90 && { message: `A branch that turns 90° doesn't fit in this designer, so it turns ${angle}°.` }),
          };
        }
  };
  for (const isMerger of [false, true]) {
    const [word, group] = isMerger ? ['Merge', 'Mergers'] as const : ['Split', 'Splits'] as const;
    for (const split of splits) {
      // What joins from the left leaves to the right for who comes the other way.
      const back = split.id === 'left' ? 'right' : 'left';
      plans.push({
        id: `${word.toLowerCase()}-${split.id}`, name: `${word} ${split.name}`, group, isBack: isMerger, isMerger, why: tooSmall,
        ...(isMerger && isEven && { same: `split-${back}` }), tries: () => fork(isMerger ? split.arms.map((way) => -way) : split.arms),
      });
    }
    if (narrow) {
      const arm = isMerger ? turnedRound(narrow) : narrow;
      for (const angle of [45, 90] as const) {
        const action = isMerger ? 'merge' : 'exit';
        plans.push({
          id: `one-way-${action}-right-${angle}`, name: `One-way ${action} right ${angle}`, group,
          isBack: isMerger, isMerger, why: tooSmall,
          tries: () => roadFork(straight, arm, room, angle, isMerger),
        });
      }
    }
    if (straight.tracks.length === 2 && spread(straight) > 0) {
      for (const angle of [45, 90] as const) {
        const action = isMerger ? 'merge' : 'exit';
        plans.push({
          id: `single-${action}-right-${angle}`, name: `Single ${action} right ${angle}`, group,
          single: true, isBack: isMerger, isMerger, why: tooSmall,
          tries: () => singleFork(straight, room, angle, isMerger),
        });
      }
    }
  }

  const isBalanced = isEvenlyWide(straight);
  const isLarge = 'It is larger than any designer, so the game can place it, but not open it in one.';
  // On whole foundations from end to end.
  const reach = Math.ceil(tightest / 400) * 400;
  const junctions: { id: string; name: string; message: string; edges: typeof wholeT }[] = [
    { id: 't-junction', name: 'T junction', message: `All of the T. Start with it, or put its foot at the end of a line. ${isLarge}`, edges: wholeT },
    { id: 'crossing', name: '4 way crossing', message: `All of the crossing. Any of its four sides goes at the end of a line. ${isLarge}`, edges: wholeCrossing },
  ];
  for (const { id, name, message, edges } of junctions)
    plans.push({
      id, name, group: 'Junctions', isJunction: true, tries: () => straight.roadWidth
        ? [{ edges: roadJunction(straight, id === 'crossing') }]
        : (isBalanced ? [{ edges: edges(straight, reach), message }] : []),
      why: 'The tracks have to be level, and as far from the middle on both sides, to go on in every direction.',
    });
  return plans;
}

/** Start in the center of the outgoing lane. Reverse both the turn and the
 * lateral offset for a merge, so it rejoins the same physical side. */
function* roadFork(main: Straight, road: Straight, room: number, angle: 45 | 90, merge: boolean): Generator<Try> {
  const side = merge ? -1 : 1;
  const offset = side * (main.roadWidth! - road.roadWidth!) / 2;
  const sweep = angle * RAD;
  const radius = angle === 45 ? BRANCH_RADIUS : 2 * limits.TILE;
  // On a wide exit extend the tangent until its entire end clears the main road.
  const extra = (road.roadWidth! / 2 * (1 + Math.cos(sweep)) - radius * (1 - Math.cos(sweep))) / Math.sin(sweep);
  for (const stem of [1600, 800]) {
    const trunk = new Way([{ length: stem }]);
    const start = { ...trunk.end, at: placeIn(trunk.end, offset, 0) };
    const turn = { length: radius * sweep, turn: side * sweep };
    const arm = new Way(extra > 0 ? [turn, { length: Math.max(800, Math.ceil(extra / 100) * 100) }] : [turn], start);
    const reach = arm.end.at.x + Math.sin(sweep) * road.roadWidth! / 2;
    const length = Math.min(room, Math.max(4 * limits.TILE, main.length, Math.ceil((reach - 1) / limits.TILE) * limits.TILE));
    if (reach > length + 1) continue;
    yield { edges: [
      { way: trunk, offset: 0 },
      { way: new Way([{ length: length - stem }], trunk.end), after: 0, offset: stem },
      { way: arm, after: 0, offset: stem, road },
    ] };
  }
}

/** Keep the branch angle fixed so a matching return can be built. The reference
 * way runs between the rails, one half-spacing outside the actual curve. */
function* singleFork(straight: Straight, room: number, angle: 45 | 90, merge: boolean): Generator<Try> {
  const side = merge ? -1 : 1;
  const half = Math.max(...straight.tracks.map(lane => lane.right));
  const sweep = angle * RAD;
  // A 45 and its counterbend give a 14 m parallel offset. A quarter turn
  // reaches 19 m out from the right rail. Try tighter curves for small rooms.
  const preferred = angle === 45 ? BRANCH_RADIUS : 1900;
  const length = Math.min(room, Math.max(4000, straight.length));
  for (const radius of [preferred, ...(angle === 90 ? [1800, TIGHTEST] : [2200, 2100])]) {
    for (const stem of [1600, limits.RAIL_MIN_LENGTH]) {
      const trunk = new Way([{ length: stem }]);
      const arm = new Way([{ length: (radius + half) * sweep, turn: side * sweep }], trunk.end);
      yield { edges: [
        { way: trunk, offset: 0 },
        { way: new Way([{ length: length - stem }], trunk.end), after: 0, offset: stem },
        { way: arm, after: 0, offset: stem, single: side * half },
      ] };
    }
  }
}

/** The tracks of an edge from above, as short straight lines. */
const drawnOf = (straight: Straight, edge: Edge): Vec3[][] => {
  const { way } = edge;
  const steps = Math.ceil(way.length / 100);
  const frames = Array.from({ length: steps + 1 }, (_, k) => way.at((way.length * k) / steps));
  return pathsOf(straight, edge).map(({ right, up }) => frames.map((frame) => placeIn(frame, right, up)));
};
const sideOf = (from: Vec3, to: Vec3, point: Vec3): number => (to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x);
/** Whether two lines cross each other, seen from above. */
const isCrossing = (a: readonly Vec3[], b: readonly Vec3[]): boolean =>
  a.some((from, i) => i + 1 < a.length && b.some((start, k) => k + 1 < b.length
    && sideOf(from, a[i + 1]!, start) * sideOf(from, a[i + 1]!, b[k + 1]!) < 0 && sideOf(start, b[k + 1]!, from) * sideOf(start, b[k + 1]!, a[i + 1]!) < 0));

const endsOf = (edges: readonly Edge[]): Edge[] => edges.filter((_, i) => !edges.some(({ after }) => after === i));

/** Whether trains that leave by one way are clear of the others there. */
function endsApart(straight: Straight, edges: readonly Edge[]): boolean {
  const sides = endsOf(edges).map((edge) => ({ ahead: axesOf(edge.way.end).ahead, spots: pathsOf(straight, edge).map(({ right, up }) => placeIn(edge.way.end, right, up)) }));
  return sides.every(({ spots }, i) => sides.every(({ ahead, spots: others }, k) => i === k || spots.every((spot) => others.every((other) => {
    const gap = sub(spot, other);
    return Math.hypot(gap.x, gap.y) >= 2 * HALF_TRACK || Math.abs(gap.x * ahead.x + gap.y * ahead.y) > 2 * HALF_TRACK;
  }))));
}

/** Whether a straight piece of 48 m after each end would cross no other track. */
function isParted(straight: Straight, edges: readonly Edge[]): boolean {
  const next = endsOf(edges).map((edge) => ({ edge, lines: drawnOf(straight, { ...edge, way: new Way([{ length: 4800 }], edge.way.end) }) }));
  return next.every(({ edge, lines }) => {
    const others = [...edges.filter((one) => one !== edge).flatMap((one) => drawnOf(straight, one)), ...next.filter((one) => one.edge !== edge).flatMap((one) => one.lines)];
    return lines.every((one) => !others.some((other) => isCrossing(one, other)));
  });
}

/** What the plan puts where, for the size of it. */
function partsOf(straight: Straight, laid: Laid): PlacedPart[] {
  const own = new Map(toPlacedParts(straight.blueprint).map((part) => [part.id, part]));
  const typeOf = (id: string) => own.get(id)!.typePath;
  return [
    ...laid.tiles.map(({ like, as, at }) => ({ id: like, typePath: as ?? typeOf(like), transform: at })),
    ...laid.rods.map(({ like, at, length }) => ({ id: like, typePath: typeOf(like), transform: at, length })),
    ...laid.anchors.map((at, i) => ({ id: `${ANCHOR_ID} ${i}`, typePath: anchorPart(straight).typePath, transform: at })),
    ...laid.signals.map(({ typePath, at }, i) => ({ id: `signal ${i}`, typePath, transform: at })),
    ...laid.lines.map(({ lane, route }) => ({
      id: lane.like, typePath: typeOf(lane.like), spline: route, transform: { translation: vec(0, 0, 0), rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: vec(1, 1, 1) },
    })),
    ...laid.groups.flatMap(({ places }) => [...places].map(([id, transform]) => ({ ...own.get(id)!, transform }))),
  ];
}

/** The points that say how far a part reaches: its place, the course of a line, and the corners of its clearance, unless that is `isFree`. */
function cornersOf(part: PlacedPart, isFree = false): Vec3[] {
  const { transform, spline, length } = part;
  if (spline) return spline.map(({ location }) => toWorld(transform, location));
  const boxes = isFree ? [] : clearanceBoxes(part, catalog).map(({ box }) => limitsOf(box));
  return [transform.translation, ...(length === undefined ? [] : [toWorld(transform, vec(length, 0, 0))]), ...boxes.flatMap(({ min, max }) => [min, max])];
}

const ANCHOR_ID = 'anchor';
/** Whether the game's box around what reaches from here to there begins at a place, whichever its exact limits are, and not only just. */
const landsAt = ([from, to]: readonly [number, number], start: number): boolean =>
  UP_FROM.every((limit) => [-0.5, 0, 0.5].every((more) => Math.abs(boxAlong([from, to + more], limit)[0] - start) < 1));
const isWhole = (value: number): boolean => Math.abs(value / limits.GRID - Math.round(value / limits.GRID)) < 1e-3;

/**
 * Where a piece goes so that all of it is inside: where the straight was, or as little beside that as it takes. With `lean`, which is
 * how far its parts reach behind its start, also so that it lands at the end of another piece by itself, if that can be. `isExact` takes no
 * other place.
 */
function fit(parts: readonly PlacedPart[], heading: number, wanted: Vec3, size: Vec3, lean?: number, isExact = false): Vec3 | undefined {
  const turn = yawQuat(heading / RAD);
  const [min, max] = [vec(Infinity, Infinity, Infinity), vec(-Infinity, -Infinity, -Infinity)];
  /** Of everything, along the way that it starts. */
  const [ahead, reach] = [rotate(turn, vec(1, 0, 0)), [0, 0] as [number, number]];
  const along = ({ x, y }: Vec3) => x * ahead.x + y * ahead.y;
  const take = (point: Vec3) => {
    for (const axis of ['x', 'y', 'z'] as const) {
      min[axis] = Math.min(min[axis], point[axis]);
      max[axis] = Math.max(max[axis], point[axis]);
    }
  };
  for (const part of parts) {
    const placed = { ...part, transform: { ...part.transform, translation: rotate(turn, part.transform.translation), rotation: multiplied(turn, part) } };
    for (const point of cornersOf(placed)) [reach[0], reach[1]] = [Math.min(reach[0], along(point)), Math.max(reach[1], along(point))];
    // What the next piece snaps to is the lowest part, and stays above the ground.
    cornersOf(placed, mayCrossEdge(part.typePath) && !part.id.startsWith(ANCHOR_ID)).forEach(take);
  }
  const [low, high] = [vec(-size.x / 2, -size.y / 2, 0), vec(size.x / 2, size.y / 2, size.z)];
  const at = { ...wanted };
  const isInside = (spot: Vec3) => (['x', 'y'] as const).every((axis) =>
    spot[axis] + min[axis] >= low[axis] - limits.DESIGNER_TOLERANCE && spot[axis] + max[axis] <= high[axis] + limits.DESIGNER_TOLERANCE);
  for (const axis of ['x', 'y', 'z'] as const) {
    const [least, most] = [low[axis] - limits.DESIGNER_TOLERANCE - min[axis], high[axis] + limits.DESIGNER_TOLERANCE - max[axis]];
    if (least > most) return undefined;
    // Where it has to move, it moves by whole metres if it can, or else by half ones.
    const moved = Math.min(most, Math.max(least, wanted[axis]));
    const rounded = (step: number) => wanted[axis] + Math.sign(moved - wanted[axis]) * Math.ceil(Math.abs(moved - wanted[axis]) / step - 1e-6) * step;
    at[axis] = [rounded(limits.GRID), rounded(NUDGE)].find((round) => round >= least && round <= most) ?? moved;
  }
  if (lean !== undefined) {
    const start = Math.round(along(at) / limits.GRID);
    const spot = [0, 1, -1, 2, -2, 3, -3, 4, -4].map((more) => add(at, scale(ahead, (start + more) * limits.GRID - along(at)))).find((one) =>
      // Whether the box can be larger than the designer isn't known, so it never is.
      isInside(one) && reach[1] - reach[0] < size.x + limits.GRID && landsAt([reach[0] + along(one), reach[1] + along(one)], along(one) - lean));
    if (spot) Object.assign(at, { x: spot.x, y: spot.y });
    const aside = sub(at, wanted);
    if (isExact && (!spot || !isWhole(aside.x * ahead.y - aside.y * ahead.x))) return undefined;
  }
  // The game puts the floor of the designer level with the underside of what is pointed at. So what
  // is under the start lies on that floor, and where a piece goes down, the rest is under it. Tried in the game.
  const start = parts.find(({ id }) => id.startsWith(ANCHOR_ID));
  if (start) at.z = ANCHOR.high / 2 - start.transform.translation.z;
  return at;
}

/**
 * A piece of some lengths would be held 1 m too far ahead by the game, which counts its box in whole metres (tried there). So a block at its
 * far end is there twice, and the second one goes on into the same block of the next piece, by as little as makes the box right.
 */
function reachingOn(straight: Straight, laid: Laid, end: Frame, lean: number): Laid | undefined {
  const parts = partsOf(straight, laid);
  const reach = parts.flatMap((part) => cornersOf(part)).reduce<[number, number]>(([low, high], { x }) => [Math.min(low, x), Math.max(high, x)], [0, 0]);
  const { ahead } = axesOf(end);
  const blocks = laid.tiles.flatMap((tile, i) => {
    const part = parts[i]!;
    const [clearance] = clearanceBoxes(part, catalog);
    if (!clearance || familyOf(part.typePath) !== 'pillar') return [];
    const { center, axes, half } = clearance.box;
    const face = dot(sub(center, end.at), ahead) + half.reduce((sum, long, k) => sum + long * Math.abs(dot(axes[k]!, ahead)), 0);
    return Math.abs(face) < 2 ? [{ tile, to: Math.max(...cornersOf(part).map(({ x }) => x)) }] : [];
  });
  const [last] = blocks.sort((a, b) => b.to - a.to);
  for (let more = 5; last && more <= 150; more += 5) {
    if (!landsAt([reach[0], Math.max(reach[1], last.to + more * ahead.x)], -lean)) continue;
    // A little lower, so that they don't share a face.
    const at = { ...last.tile.at, translation: add(last.tile.at.translation, add(scale(ahead, more), vec(0, 0, -STEP))) };
    return { ...laid, tiles: [...laid.tiles, { ...last.tile, at }] };
  }
  return undefined;
}

/**
 * A junction can go against a line by any of its ends. Where nothing is across from one, as with the foot of the T, the game could count
 * the box so that it ends 1 m past that end. So what reaches farthest on the other side is there twice, and the second one a little farther out.
 */
function reachingOut(straight: Straight, laid: Laid, ends: readonly Frame[]): Laid {
  const parts = partsOf(straight, laid);
  return ends.reduce((result, end): Laid => {
    const { ahead } = axesOf(end);
    const back = (part: PlacedPart) => -Math.min(...cornersOf(part).map((point) => dot(point, ahead)));
    const all = parts.map(back);
    const [start, most] = [-dot(end.at, ahead), all.reduce((a, b) => Math.max(a, b))];
    const more = Array.from({ length: 21 }, (_, i) => i * 5).find((by) => landsAt([start, most + by], start));
    if (!more) return result;
    const farthest = parts.filter(({ spline, typePath }, i) => all[i]! >= most - 1 && !spline && !isTrack(typePath));
    const doubled = farthest.map(({ id, transform, length }) => ({ like: id, at: { ...transform, translation: add(transform.translation, scale(ahead, -more)) }, length }));
    return {
      ...result,
      tiles: [...result.tiles, ...doubled.flatMap(({ length, ...tile }) => (length === undefined ? [tile] : []))],
      rods: [...result.rods, ...doubled.flatMap(({ length, ...rod }) => (length === undefined ? [] : [{ ...rod, length }]))],
    };
  }, laid);
}

const multiplied = (turn: ReturnType<typeof yawQuat>, { transform: { rotation: b } }: PlacedPart) => ({
  x: turn.w * b.x - turn.z * b.y, y: turn.w * b.y + turn.z * b.x, z: turn.w * b.z + turn.z * b.w, w: turn.w * b.w - turn.z * b.z,
});

/** The game holds a piece by the middle of its box, which is beside its tracks when it turns far. It says so in the piece's description. */
function aimFor(parts: readonly PlacedPart[], heading: number, start: Vec3): string | undefined {
  const right = vec(-Math.sin(heading), Math.cos(heading), 0);
  const across = parts.flatMap((part) => cornersOf(part)).map((point) => dot(point, right));
  const [from, to] = boxAlong([across.reduce((a, b) => Math.min(a, b)), across.reduce((a, b) => Math.max(a, b))]);
  const aside = Math.round(((from + to) / 2 - dot(start, right)) / limits.GRID);
  if (aside === 0) return undefined;
  const where = `${Math.abs(aside)} m to the ${aside < 0 ? 'left' : 'right'}`;
  return Math.abs(aside) <= limits.TILE / 2 / limits.GRID ? `Point ${where} of the middle of what it snaps to.` : `Point at the middle of what it snaps to, and nudge it ${where}.`;
}

const nameOf = (typePath: string): string => catalog.get(typePath)?.name ?? 'a part';

/** The kinds of part that block each other when the straight is placed behind itself, such as a pole that stands at both ends. */
function doubledIn({ blueprint, heading, length }: Straight): string[] {
  const own = toPlacedParts(blueprint).filter(({ spline, wire }) => !spline && !wire);
  const ahead = rotate(yawQuat(heading / RAD), vec(length, 0, 0));
  const next = own.map((part) => ({ ...part, id: `${part.id} next`, transform: { ...part.transform, translation: add(part.transform.translation, ahead) } }));
  const blocked = (parts: PlacedPart[], among: PlacedPart[]) =>
    parts.filter((part) => rules.check([part], { parts: among, catalog, designerSize: vec(1e6, 1e6, 1e6) }).some(({ severity, message }) => severity === 'error' && /identical|overlaps/i.test(message)));
  const before = new Set(blocked(own, own).map(({ id }) => `${id} next`));
  return [...new Set(blocked(next, [...own, ...next]).filter(({ id }) => !before.has(id)).map(({ typePath }) => typePath))];
}

/** As long as a description gets, so that it can be read at a glance in the game. How much the game takes isn't known. */
const LONGEST_TEXT = 200;
/** What the saved blueprint of a piece says about it, as nothing else in the game tells how it is used. As many whole sentences as fit. */
export function describe({ name, message, aim }: Pick<Piece, 'name' | 'message' | 'aim'>, from: string): string {
  const text = [message ?? `${name}, made from ${from}.`, aim].filter(Boolean).join(' ');
  if (!message && text.length >= LONGEST_TEXT) return [`${name}.`, aim].filter(Boolean).join(' ');
  return text.split(/(?<=\.) (?=[A-Z])/).reduce((text, next) => (text.length + next.length < LONGEST_TEXT ? `${text} ${next}` : text));
}

/** Works out a kit. Its pieces are only made when they are asked for, one by one. */
export class KitMaker {
  readonly kit: Omit<Kit, 'pieces'>;
  private readonly straight: Straight;
  private readonly plans: Plan[];
  private readonly made = new Map<string, Piece>();
  private other: Straight | undefined;

  constructor(blueprint: Blueprint, private readonly templates: readonly PartTemplate[], { mark, slope, turns = TURNS, singleTrack = false, oneWay = false }: KitOptions = {}) {
    const source = readStraight(blueprint, oneWay);
    const straight = (this.straight = singleTrack ? rightTrackOf(source) : source.roadWidth
      ? { ...source, heading: 0, origin: vec(-source.length / 2, 0, source.origin.z) } : source);
    const own = mark ?? designerOf(blueprint)?.mark ?? 3;
    const room = designerByMark(own).foundations * limits.TILE;
    if (slope !== undefined && !(slope >= 1 && slope <= MOST_CLIMB + 0.05)) throw new Error('Hills can climb from 1° to 14°, which is 2 m for every foundation.');
    const angles = [...new Set(turns)].filter((angle) => angle !== 90).sort((a, b) => a - b);
    if (!angles.every((angle) => angle >= 0.5 && angle <= 45)) throw new Error('Turns can be from 0.5° to 45°, besides the one of 90°.');
    if (straight.length < limits.RAIL_MIN_LENGTH - 1) throw new Error('The straight is shorter than 12 m, which is as short as a track can be.');
    const steepest = this.slopeFor(Math.max(0, ...angles), room, slope ?? MOST_CLIMB);
    const isRamp = slope === undefined || Math.abs(slope - MOST_CLIMB) < 0.05;
    const hill = this.hillFor(isRamp ? Math.min(MOST_CLIMB, steepest) : steepest, room);
    this.plans = plansFor(straight, hill, room, angles, singleTrack, oneWay);
    const climbs = hill.climb / RAD;
    const notes: string[] = [];
    if (straight.roadWidth) {
      notes.push(oneWay ? 'One-way uses the right side and keeps both outer edges. Set vehicle routes in the game.' : 'Two-way uses the full deck. Choose One-way to keep the right side. Set vehicle routes in the game.');
      if (climbs < (slope ?? MOST_CLIMB) - 0.05) notes.push(`Hills use ${degrees(climbs)} to fit the sloped turns.`);
    } else if (steepest < (slope ?? MOST_CLIMB) - 0.05)
      notes.push(`The hills climb ${degrees(climbs)}. That is as steep as this straight can go: in a sloped turn, the inner track is steeper than the middle, and the game's limit is ${limits.RAIL_MAX_INCLINE}°.`);
    else if (climbs < steepest - 0.05) notes.push(`The hills climb ${degrees(climbs)}, so that each piece ends on a half metre, where the next one can be nudged to.`);
    if (straight.roadWidth)
      notes.push('Use Auto Connect on the lower half foundation at each end. Start with Straight long. Follow the aim hints after turns.');
    else if (anchorOf(straight) !== undefined)
      notes.push('Every piece has half a foundation under its ends for the next one to snap to. Use the build mode Auto Connect and point at it, also after a turn, where Blueprint Snap can\'t follow. Pieces that go down lie partly under the floor of the designer, so that they land by themselves too. The straight has the half foundations too, as "Straight long".');
    const doubled = doubledIn(straight.roadWidth ? source : straight);
    if (doubled.length)
      notes.push(`Where one piece goes on into the next, these would stand in the same place, which the game refuses: ${doubled.map(nameOf).join(', ')}. Take them away at one end of the straight.`);
    if (straight.left.length) notes.push(`Left out, because they can't follow a bend: ${straight.left.map(nameOf).join(', ')}.`);
    this.kit = {
      straight: { length: Math.round(straight.length), width: Math.round(straight.roadWidth ?? straight.max.y - straight.min.y), tracks: straight.tracks.length },
      mark: own, slope: tenth(hill.climb), notes,
    };
  }

  /** The longer the turns are, the wider they are, and the less steep is the inner track. So it goes by the longest that fit. */
  private slopeFor(sharpest: number, room: number, wanted: number): number {
    const { straight } = this;
    const size = vec(room, room, room);
    for (const long of lengthsOf(straight, room)) {
      const slope = steepestSlope(straight, sharpest, long, wanted);
      const fits = [-1, 1].every((way) => {
        const climb = slope * RAD;
        const edges = line({ length: long, turn: way * sharpest * RAD, climb: [climb, climb] });
        return fit(partsOf(straight, layAlong(straight, edges)), straight.heading, straight.origin, size);
      });
      if (fits) return slope;
    }
    return steepestSlope(straight, sharpest, limits.RAIL_MIN_LENGTH, wanted);
  }

  private hillFor(steepest: number, room: number): Hill {
    const { straight } = this;
    const size = vec(room, room, room);
    const doesFit = (isExact: boolean) => (hill: Hill) => Object.values(hillEdges).every((edgesOf) => [1, -1].every((way) => {
      const edges = edgesOf(hill, way);
      const laid = layAlong(straight, edges);
      const fits = (one: Laid | undefined, lean?: number) => one && fit(partsOf(straight, one), straight.heading, straight.origin, size, lean, isExact);
      if (!isExact) return fits(laid);
      const lean = leanAt(straight, edges[0]!.way.at(0).climb);
      return fits(laid, lean) ?? fits(reachingOn(straight, laid, edges[0]!.way.end, lean), lean);
    }));
    const longest = Math.min(straight.length, room);
    if (straight.roadWidth) {
      for (const ahead of lengthsOf(straight, room)) {
        const rise = Math.floor(ahead * Math.tan(steepest * RAD) / limits.GRID + 1e-4) * limits.GRID;
        // Keep the selected slope for shallow custom grades when a whole
        // metre would force the road to flatten out.
        if (rise <= 0 || rise < 0.9 * ahead * Math.tan(steepest * RAD)) continue;
        const hill = roadHill(ahead, Math.atan(rise / ahead));
        if (doesFit(false)(hill)) return hill;
      }
    }
    const hills = [longest, room].flatMap((most) => hillsFor(steepest, most, steepest === RAMP / RAD).slice(0, 40));
    const found = (anchorOf(straight) === undefined ? undefined : hills.find(doesFit(true))) ?? hills.find(doesFit(false));
    if (found) return found;
    const climb = steepest * RAD;
    const ahead = Math.max(1100, longest * 0.8);
    return { climb, bend: climb, straight: { ahead, up: ahead * Math.tan(climb) }, curve: { ahead, up: ahead * Math.tan(climb / 2) } };
  }

  get ids(): string[] {
    return this.plans.map(({ id }) => id);
  }

  piece(id: string): Piece {
    const known = this.made.get(id);
    if (known) return known;
    const plan = this.plans.find((one) => one.id === id);
    if (!plan) throw new Error('The kit has no such piece.');
    const piece = this.make(plan);
    this.made.set(id, piece);
    return piece;
  }

  all(): Kit {
    return { ...this.kit, pieces: this.ids.map((id) => this.piece(id)) };
  }

  private make({ id, name, group, same, isBack = false, isMerger = false, isJunction = false, single, tries, why }: Plan): Piece {
    const about = { id, name, group, ...(same && { same }) };
    // A merger is a split of the straight's other end, turned right round.
    const whole = isBack ? (this.other ??= turnedRound(this.straight)) : this.straight;
    const straight = !whole.roadWidth && (isJunction || single) ? forJunctions(whole) : whole;
    const heading = straight.heading + (isMerger ? Math.PI : 0);
    const size = designerSize(vec(1, 1, 1));
    const { foundations } = designerByMark(this.kit.mark);
    let room = scale(size, foundations);
    const wanted = isMerger ? add(straight.origin, rotate(yawQuat(straight.heading / RAD), vec(straight.length, 0, 0))) : straight.origin;
    // It is better when no track crosses another one any more where the piece ends. When none is like that, the first that fits will do.
    const all = [...tries()].filter(({ edges }) => isJunction || endsApart(straight, edges));
    const parted = all.filter(({ edges }) => isJunction || edges.length === 1 || isParted(straight, edges));
    const others = all.filter((one) => !parted.includes(one))
      .map(({ edges, message = '' }): Try => ({ edges, message: `${message} Its branches still cross each other where it ends, so the next pieces do too.`.trim() }));
    const isOnNudge = (origin: Vec3) => (['x', 'y', 'z'] as const).every((axis) => Math.abs((origin[axis] - wanted[axis]) / NUDGE - Math.round((origin[axis] - wanted[axis]) / NUDGE)) < 1e-3);
    const left: { edges: Edge[]; message?: string; laid: Laid; origin: Vec3 }[] = [];
    const nudged: typeof left = [];
    const inTurn = function* () {
      for (const { edges, message } of [...parted, ...others]) {
        // Another size may land by itself where the best ones have to be nudged. What only stands in for it comes after them.
        if (nudged[0] && message !== nudged[0].message) yield* nudged.splice(0);
        const outer = isJunction ? edges.filter(({ isMiddle }) => !isMiddle).map(({ way, isOut }) => (isOut ? way.end : { ...way.at(0), heading: way.at(0).heading + Math.PI })) : [];
        const layout = layAlong(straight, edges, isJunction);
        const laid = straight.roadWidth ? layout : reachingOut(straight, layout, outer);
        const placed = partsOf(straight, laid);
        const lean = isJunction || anchorOf(straight) === undefined ? undefined : leanAt(straight, edges[0]!.way.at(0).climb);
        // A junction has no designer. Its file says how large one would have to be.
        for (let more = foundations; isJunction && !fit(placed, heading, wanted, room); room = scale(size, ++more));
        const origin = fit(placed, heading, wanted, room, lean);
        if (!origin) continue;
        const found = { edges, message, laid, origin };
        // One that has to stand between two half metres can't be nudged against another in the game, so a shorter one is better.
        if (!isOnNudge(origin)) left.push(found);
        else if (lean === undefined || fit(placed, heading, wanted, room, lean, true)) yield found;
        else {
          const longer = edges.length === 1 ? reachingOn(straight, laid, edges[0]!.way.end, lean) : undefined;
          const there = longer && fit(partsOf(straight, longer), heading, wanted, room, lean, true);
          if (there) yield { ...found, laid: longer, origin: there };
          else nudged.push(found);
        }
      }
      yield* [...nudged, ...left];
    };
    for (const { edges, message, laid, origin } of inTurn()) {
      const spot: Spot = { origin, heading };
      const within = build(straight, edges, laid, spot, this.kit.mark, this.templates);
      const made = isJunction ? { ...within, header: { ...within.header, designerDimension: vec(room.x / size.x, room.y / size.y, room.z / size.z) } } : within;
      const parts = toPlacedParts(made);
      // What reaches under the floor is checked as if it stood in it.
      const inside = fit(partsOf(straight, laid), heading, wanted, room)!;
      const by = vec(inside.x - origin.x, inside.y - origin.y, -Math.min(0, ...parts.map(({ transform }) => transform.translation.z)));
      const moved = parts.map((part) => ({ ...part, transform: { ...part.transform, translation: add(part.transform.translation, by) } }));
      const problems = rules.check(moved, { parts: moved, catalog, designerSize: room });
      if (problems.some(({ message: text }) => /outside|too long|track (is|climbs|bends)|this track/i.test(text))) continue;
      const hasEndSignals = straight.loose.some(({ typePath, at }) => familyOf(typePath) === 'signal' && (at.x < 1 || at.x > straight.length - 1));
      const left = whole.loose.filter((part) => !straight.loose.includes(part));
      const messages = [message, straight.roadWidth && isJunction && room.x > size.x * foundations ? 'This junction is larger than the selected designer. Place it in the world.' : undefined,
        left.some(({ typePath }) => familyOf(typePath) !== 'signal') || straight.lines.length < whole.lines.length ? 'Its belts, pipes and machines are left out, because they would be in the way.' : undefined,
        left.some(({ typePath }) => familyOf(typePath) === 'signal') && laid.signals.length === 0 ? 'Its signals are left out.' : undefined, laid.lostSignals ? `${laid.lostSignals === 1 ? 'A signal is' : `${laid.lostSignals} signals are`} left out, because each piece of track between them has to be 12 m or longer.` : undefined,
        laid.endSignals && !hasEndSignals ? "A signal stands at its end, so that end can't go against another one with a signal." : undefined];
      const text = messages.filter(Boolean).join(' ');
      const aim = anchorOf(straight) === undefined || (isJunction && !straight.roadWidth) ? undefined : aimFor(parts, single || straight.roadWidth ? straight.heading : heading, origin);
      return {
        ...about, state: text ? 'changed' : 'ready', ...(text && { message: text }), ...(aim && { aim }), length: Math.round(edges[0]!.way.length),
        blueprint: this.named(made, { ...about, message: text, ...(aim && { aim }) }),
      };
    }
    return { ...about, state: 'impossible', message: why };
  }

  private named(blueprint: Blueprint, piece: Pick<Piece, 'id' | 'name' | 'group' | 'message' | 'aim'>): Blueprint {
    const own = this.straight.blueprint;
    return withSettings(blueprint, { name: `${own.name} ${piece.name}`, description: describe(piece, own.name), ...(isPlainLook(own) && lookOf(piece, !!this.straight.roadWidth)) });
  }
}

