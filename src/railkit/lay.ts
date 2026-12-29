import type { Quat, Transform, Vec3 } from '../blueprint/types';
import { slopedRailing } from '../catalog';
import { inMaterial, materialOfPart } from '../editor/materials';
import { backwards, type RoutePoint } from '../editor/routes';
import { limits } from '../rules';
import { familyOf, isBeam } from '../rules/families';
import { add, boxesOverlap, distance, dot, length as sizeOf, multiply, rotate, scale, sub, vec, type OrientedBox } from '../rules/geometry';
import { HALF_TRACK, anchorOf, type Fixed, type Lane, type Rod, type Row, type Straight } from './straight';
import { axesOf, placeIn, turnOf, type Frame, type Way } from './way';

// Lays the parts of a straight along lines that turn, climb and part. It only works out what goes where.

/** A line that the piece follows. All but the first go on from the end of another one. */
export interface Edge {
  way: Way;
  /** The narrowed, recentered source used only on a one-way road arm. */
  road?: Straight;
  /** A single-track arm keeps just the lane at this lateral offset from the way. */
  single?: number;
  /** How far along the straight's own pattern it starts. */
  offset: number;
  /** The edge that it goes on from, by its place in the list. */
  after?: number;
  /** Lies within a junction, with other edges at both ends. It gets no signals, and what stands at its ends is left to those. */
  isMiddle?: boolean;
  /** Goes away from a junction and ends at the outside. The others that aren't `isMiddle` start there. */
  isOut?: boolean;
  /** Where ways part, the side of this one that is the outside of the whole, to the right (1) or left (-1). 0 is neither, with other tracks on both. */
  outside?: Side | 0;
}
export const tracksOn = ({ tracks }: Straight, { single }: Edge): Lane[] =>
  single === undefined ? tracks : tracks.filter((lane) => lane.right === single);
type Side = -1 | 1;

/** The edges that go on from both ends of one, by their places in the list. */
interface Joint {
  before: number[];
  next: number[];
}
function jointsOf(edges: readonly Edge[]): Joint[] {
  const ends = edges.map(({ way }) => {
    const start = way.at(0);
    return [{ ...start, heading: start.heading + Math.PI }, way.end] as const;
  });
  const isOpposite = (a: Frame, b: Frame) => distance(a.at, b.at) < 1 && Math.cos(a.heading - b.heading) < -0.9999;
  const at = (end: Frame, own: number) => ends.flatMap((other, i) => (i !== own && other.some((one) => isOpposite(one, end)) ? [i] : []));
  return ends.map(([start, end], i) => ({ before: at(start, i), next: at(end, i) }));
}

export interface LaidLine {
  lane: Lane;
  /** Which of the straight's tracks it is part of. Undefined for belts and the like, which are joined where they touch. */
  track?: number;
  edge: number;
  route: RoutePoint[];
}

export interface Laid {
  /** Ramps are `as` another kind of part than the foundation that they are painted like. */
  tiles: { like: string; as?: string; at: Transform }[];
  rods: { like: string; at: Transform; length: number }[];
  /** Along each edge in turn, in the order that the straight goes. */
  lines: LaidLine[];
  /** Parts that were together in the straight, by their old names. */
  groups: { edge: number; places: Map<string, Transform> }[];
  /** The half foundations that the next pieces snap to. */
  anchors: Transform[];
  /** Where trains go into a junction, and where they are out of it again. */
  signals: { typePath: string; at: Transform }[];
  /** How many signals had no room, because no piece of track may be shorter than 12 m. */
  lostSignals: number;
  /** How many signals stand at an end of the piece. */
  endSignals: number;
}

/** The game's own sizes and small numbers here are in cm. */
const NEAR = 5;
/** The widest gap between two tiles that is left open. */
const GAP = 5;
/** The straight ends of a frame of beams, where a curve allows that long. As in turns built by hand in the game. */
const SQUARE = 400;
/** How far beams may run beside the curve they follow: at the corner after a straight end, and halfway between two corners. */
const CORNER = 16;
const SAG = 10;
/** Tiles that lie in one another are this much apart in height, so that neither flickers through the other. */
export const STEP = 1;
/** What reaches higher over the rails than this would be in the way of trains on another track. */
const LOW = 20;
/** Tracks that turn further are made of several, as the wiki advises for a turn of 90 degrees. */
const MOST_TURN = (46 * Math.PI) / 180;
const LONGEST: Record<Lane['kind'], number> = {
  rail: limits.RAIL_MAX_LENGTH, belt: limits.BELT_MAX_LENGTH, pipe: limits.PIPE_MAX_LENGTH, hyper: limits.HYPERTUBE_MAX_LENGTH,
};

/** How far the ramps go up that the hills are made of, and what they climb, in radians. */
const RISE = 200;
export const RAMP = Math.atan(RISE / limits.TILE);
/** As much as a slope may miss that. Over the length of a ramp, it is a centimeter. */
const NEARLY = 0.1 * (Math.PI / 180);
const PLAIN_RAMP = '/Game/FactoryGame/Buildable/Building/Ramp/Build_Ramp_8x2_01.Build_Ramp_8x2_01_C';

/** Half a foundation, with its long side across. The files have it as FGBuildableFoundation with the hologram of one, so blueprints snap to it. */
export const ANCHOR = { long: 400, high: 100, typePath: '/Game/FactoryGame/Buildable/Building/Foundation/ConcreteSet/Build_QuarterPipeMiddle_Concrete_8x1.Build_QuarterPipeMiddle_Concrete_8x1_C' };
/** The one in the material of the floor, and a part of that to paint it like. */
export function anchorPart({ rows }: Straight): { typePath: string; like?: string } {
  const floor = rows.find(({ tiles }) => familyOf(tiles[0]!.typePath) === 'foundation')?.tiles[0];
  const material = floor && materialOfPart(floor.typePath);
  return { typePath: (material && inMaterial(ANCHOR.typePath, material)) ?? ANCHOR.typePath, ...(floor && { like: floor.id }) };
}

const isSignal = ({ typePath }: Fixed): boolean => familyOf(typePath) === 'signal';
const heading = (angle: number): Quat => turnOf({ heading: angle, climb: 0 });
const middle = ({ min, max }: { min: Vec3; max: Vec3 }): Vec3 => scale(add(min, max), 0.5);
const placed = (translation: Vec3, rotation: Quat): Transform => ({ translation, rotation, scale3d: vec(1, 1, 1) });

/** Whether a part leans with the track where it climbs. Poles, pillars, signals and machines stay upright. */
function leans({ typePath, turn }: Fixed): boolean {
  if (isBeam(typePath)) return Math.abs(rotate(turn, vec(1, 0, 0)).z) < 0.99;
  const family = familyOf(typePath) ?? '';
  if (family === 'pillar') return Math.abs(rotate(turn, vec(0, 0, 1)).z) < 0.99;
  return ['foundation', 'wall', 'walkway', 'stairs', 'cornerWall', 'wallMount'].includes(family) || /Barrier_Corner/.test(typePath);
}

type Span = readonly [from: number, to: number];

const isSign = ({ typePath }: Fixed): boolean => /\/SignDigital\//.test(typePath);

/** Parts that stand together somewhere along the straight, such as a rib or a frame under a deck. Only all of it is brought along, or nothing. */
interface Cluster {
  from: number;
  to: number;
  parts: Fixed[];
}

function clustersIn({ rows, loose, length }: Straight): Cluster[] {
  const single = rows.flatMap(({ tiles }) => (tiles.length === 1 && familyOf(tiles[0]!.typePath) === 'pillar' ? tiles : []));
  const clusters: Cluster[] = [];
  for (const part of [...single, ...loose.filter((one) => leans(one) || isSign(one))].sort((a, b) => a.min.x - b.min.x)) {
    const last = clusters.at(-1);
    if (last && part.min.x < last.to) {
      last.to = Math.max(last.to, part.max.x);
      last.parts.push(part);
    } else clusters.push({ from: part.min.x, to: part.max.x, parts: [part] });
  }
  // An upright beam among them, such as the one halfway up a rib, belongs to them. By itself, it is a post.
  const upright = loose.filter((one) => isBeam(one.typePath) && !leans(one));
  for (const { from, to, parts } of clusters) parts.push(...upright.filter(({ min, max }) => parts.length > 1 && min.x > from - NEAR && max.x < to + NEAR));
  return clusters.filter(({ from, to, parts }) => from > -NEAR && to < length + NEAR && to - from < length / 2 && parts.some((part) => familyOf(part.typePath) === 'pillar' || isBeam(part.typePath)));
}

/** A piece shorter than the straight is like the middle of it, where a rib may be, and begins and ends between two clusters where it can. */
function offsetFor(clusters: readonly Cluster[], length: number, period: number): number {
  const [middle, step, margin] = [(period - length) / 2, limits.GRID / 2, 60];
  const isCut = (at: number) => clusters.some(({ from, to }) => {
    const spot = ((at % period) + period) % period;
    return spot > from - margin && spot < to + margin;
  });
  const steps = Array.from({ length: Math.ceil(period / step) + 1 }, (_, i) => (i % 2 ? 1 : -1) * Math.ceil(i / 2) * step);
  const cuts = (offset: number) => Number(isCut(offset)) + Number(isCut(offset + length));
  return middle + steps.reduce((best, by) => (cuts(middle + by) < cuts(middle + best) ? by : best), 0);
}

/** Where something in the straight comes along an edge, when the straight is repeated as often as it takes. In places along the edge. */
function spansOn({ way, offset }: Edge, period: number, { from, to }: { from: number; to: number }): Span[] {
  const spans: [number, number][] = [];
  for (let start = Math.floor(offset / period) * period - offset; start < way.length; start += period) {
    const [a, b] = [Math.max(0, from + start), Math.min(way.length, to + start)];
    const before = spans.at(-1);
    if (b - a < 1) continue;
    if (before && a - before[1] < NEAR) before[1] = b;
    else spans.push([a, b]);
  }
  return spans;
}

/** A box on the frame of a tile. */
interface Tile {
  source: Fixed;
  /** The part that the game has for this slope, in place of one that leans. */
  sloped?: string;
  edge: number;
  frame: Frame;
  /** From the frame to the middle of the tile, along it. */
  ahead: number;
  box: OrientedBox;
}

const isUpright = (turn: Quat): boolean => rotate(turn, vec(0, 0, 1)).z > 0.9999;

/** The game's own part for a hill: a 2 m ramp of the same material for a foundation, and the sloped version of a railing. */
function slopedFor({ typePath, turn, min, max }: Fixed, climb: number): string | undefined {
  if (Math.abs(Math.abs(climb) - RAMP) > NEARLY || !isUpright(turn) || Math.abs(max.x - min.x - limits.TILE) > 1) return undefined;
  if (/Build_Foundation_\w*8x[124]/.test(typePath)) {
    const material = materialOfPart(typePath);
    return material && (inMaterial(PLAIN_RAMP, material) ?? PLAIN_RAMP);
  }
  // One that climbs towards its own left side is a left one.
  return slopedRailing(typePath, RISE, rotate(turn, vec(0, 1, 0)).x * climb > 0 ? 'left' : 'right');
}

/** The box around a part that keeps its own place on the frame. */
function boxOn(frame: Frame, part: Fixed): OrientedBox {
  const { ahead, right, up } = axesOf(frame);
  const [centre, size] = [middle(part), sub(part.max, part.min)];
  return { center: placeIn(frame, centre.y, centre.z, centre.x - part.at.x), axes: [ahead, right, up], half: [size.x / 2, size.y / 2, size.z / 2] };
}

/** The first and last tile of a row stand with one side at the frame, in front of it or behind it. */
function tileAt(source: Fixed, edge: number, frame: Frame, side: -1 | 0 | 1): Tile {
  const { ahead: a, right, up } = axesOf(frame);
  const [centre, size] = [middle(source), sub(source.max, source.min)];
  const sloped = slopedFor(source, frame.climb);
  // Ramps are as long as foundations from above, so along the slope they are longer.
  const half = (sloped ? size.x / Math.cos(frame.climb) : size.x) / 2;
  const ahead = side * half;
  return {
    source, ...(sloped && { sloped }), edge, frame, ahead,
    box: { center: placeIn(frame, centre.y, centre.z, ahead), axes: [a, right, up], half: [half, size.y / 2, size.z / 2] },
  };
}

/** In a turn on a hill, the outer side climbs as high as the inner one over a longer way. So a tile there is less steep, about its end or its middle. */
function tileOnSide(source: Fixed, edge: number, way: Way, along: number, side: -1 | 0 | 1): Tile {
  const { y } = middle(source);
  const frame = way.at(along);
  const [from, to] = [-1, 1].map((by) => way.at(Math.min(way.length, Math.max(0, along + by * 50)))) as [Frame, Frame];
  const across = (right: number) => {
    const { x, y } = sub(placeIn(to, right, 0), placeIn(from, right, 0));
    return Math.hypot(x, y);
  };
  const tile = tileAt(source, edge, frame, side);
  const own = tileAt(source, edge, { ...frame, climb: Math.atan((Math.tan(frame.climb) * across(0)) / across(y)) }, side);
  const gap = sub(corner(tile.box, -side, 0, 1), corner(own.box, -side, 0, 1));
  return tileAt(source, edge, { ...own.frame, at: add(own.frame.at, gap) }, side);
}

/** Where the part of a tile goes, `depth` lower than the tile. */
function spotOf({ source, sloped, frame, ahead, box }: Tile, depth: number): Transform {
  if (!sloped) return placed(placeIn(frame, source.at.y, source.at.z - depth, ahead + source.at.x - middle(source).x), multiply(turnOf(frame), source.turn));
  // Both climb towards their own back, or for railings their left. Ramps have their origin halfway up the slope, railings level with its foot.
  const uphill = frame.heading + (frame.climb > 0 ? Math.PI : 0);
  if (familyOf(source.typePath) === 'foundation') return placed(sub(corner(box, 0, 0, 1), scale(box.axes[2], depth)), heading(uphill));
  return placed(sub(placeIn(frame, source.at.y, source.at.z, ahead), vec(0, 0, RISE / 2)), heading(uphill + Math.PI / 2));
}

const corner = ({ center, axes, half }: OrientedBox, x: number, y: number, z: number): Vec3 =>
  add(center, add(scale(axes[0], x * half[0]), add(scale(axes[1], y * half[1]), scale(axes[2], z * half[2]))));

/** The widest gap between a tile and the next, at any of the four edges along them. */
const gapBetween = (a: OrientedBox, b: OrientedBox): number => {
  const way = add(a.axes[0], b.axes[0]);
  const size = sizeOf(way);
  return Math.max(...[-1, 1].flatMap((y) => [-1, 1].map((z) => dot(sub(corner(b, -1, y, z), corner(a, 1, y, z)), way) / size)));
};

/**
 * Where a floor starts to climb, its first tile stays level with the end and so gets under or over the curve, by a few times as much
 * as the others do. Those take on that much too, more or less towards the last one, so that there is no step between any two.
 */
function withoutSteps(tiles: Tile[], way: Way, along: (tile: number) => number): Tile[] {
  const last = tiles.length - 1;
  if (last < 2 || tiles.every(({ frame }) => Math.abs(frame.climb - tiles[0]!.frame.climb) < 1e-6)) return tiles;
  const { source } = tiles[0]!;
  /** On the curve, halfway from the middle of the tile before to the middle of this one. */
  const joints = tiles.map((_, i) => placeIn(way.at(along(i - 0.5)), middle(source).y, source.max.z));
  /** How far a tile's face is over a joint. */
  const over = ({ box: { center, axes, half } }: Tile, point: Vec3) => {
    const gap = sub(add(center, scale(axes[2], half[2])), point);
    return dot(gap, axes[2]) / axes[2].z;
  };
  const [low, high] = [over(tiles[0]!, joints[1]!), over(tiles[last]!, joints[last]!)];
  const height = (i: number) => joints[i]!.z + low + ((high - low) * (i - 1)) / (last - 1);
  return tiles.map((tile, i) => {
    if (i === 0 || i === last) return tile;
    const [from, to] = [joints[i]!, joints[i + 1]!];
    const climb = Math.atan2(height(i + 1) - height(i), Math.hypot(to.x - from.x, to.y - from.y));
    const leaning = tileAt(tile.source, tile.edge, { ...tile.frame, climb }, 0);
    // Its face goes through both of its joints.
    const middleOfBoth = scale(add({ ...from, z: height(i) }, { ...to, z: height(i + 1) }), 0.5);
    return tileAt(tile.source, tile.edge, { ...leaning.frame, at: add(leaning.frame.at, vec(0, 0, -over(leaning, middleOfBoth))) }, 0);
  });
}

/** A floor lower than this under another one is its underside. */
const STORY = 800;
/**
 * Flat tiles can't follow a hill that bends or turns without steps between them, and those are much smaller with tiles half as long.
 * Where there is something else to snap to, the ramps make way for them too. The underside of a floor stays as it is, with its ramps.
 */
function inHalves(row: Row, rows: readonly Row[], way: Way, [from, to]: Span, road = false): Row {
  const [start, end] = [way.at(from + 1), way.at(to - 1)];
  const isBent = Math.abs(end.climb - start.climb) > 1e-3 || ((road || Math.abs(start.climb) > 1e-3) && Math.abs(end.heading - start.heading) > 1e-3);
  const [first] = row.tiles as [Fixed];
  const size = sub(first.max, first.min);
  const isWholeOne = /Build_Foundation_\w*8x1/.test(first.typePath) && isUpright(first.turn) && Math.abs(size.x - limits.TILE) < 1 && Math.abs(size.y - limits.TILE) < 1;
  const isUnderside = rows.some(({ tiles: [other] }) => {
    const up = other!.max.z - first.max.z;
    return familyOf(other!.typePath) === 'foundation' && up > limits.GRID && up < STORY && other!.min.y < first.max.y && other!.max.y > first.min.y;
  });
  if (!isBent || !isWholeOne || isUnderside) return row;
  const halves = row.tiles.map(tile => {
    const material = materialOfPart(road ? tile.typePath : first.typePath);
    if (road && material === materialOfPart(ANCHOR.typePath)) return ANCHOR.typePath;
    return material && inMaterial(ANCHOR.typePath, material);
  });
  if (halves.some(type => !type)) return row;
  const pitch = row.pitch / 2;
  const tiles = row.tiles.flatMap((tile, i) => [tile.min.x, tile.min.x + pitch].map((x): Fixed => {
    const [min, max] = [{ ...tile.min, x }, { ...tile.max, x: x + pitch }];
    return { ...tile, isHalf: true, typePath: halves[i]!, turn: heading(0), min, max, at: middle({ min, max }) };
  }));
  return { ...row, pitch, tiles };
}

/**
 * Beside each other in a bend, two columns of tiles leave slits, as straight edges can't follow it. The farther one from the middle goes
 * this much towards the other then, where something lies over its outer edge. To the right, in cm.
 */
function towardsNext(row: Row, rows: readonly Row[], way: Way, [from, to]: Span, road = false): number {
  const bend = Math.abs(way.at(to).heading - way.at(from).heading);
  const [tile] = row.tiles as [Fixed];
  if (bend < 1e-4 || familyOf(tile.typePath) !== 'foundation') return 0;
  const side = middle(tile).y < 0 ? -1 : 1;
  const edgeOf = ({ min, max }: Fixed, way: number) => (way > 0 ? max.y : min.y);
  const inner = edgeOf(tile, -side);
  const isBeside = rows.some(({ tiles: [other] }) =>
    familyOf(other!.typePath) === 'foundation' && Math.abs(other!.max.z - tile.max.z) < NEAR && Math.abs(edgeOf(other!, side) - inner) < NEAR);
  if (!isBeside || side * inner < -NEAR) return 0;
  const size = tile.max.x - tile.min.x;
  const slit = (size * size * bend) / (8 * way.beside(from, to, inner, tile.max.z));
  const outer = edgeOf(tile, side);
  const isHidden = rows.some(({ tiles: [other] }) =>
    familyOf(other!.typePath) === 'pillar' && other!.min.z < tile.max.z && other!.max.z >= tile.max.z && side * edgeOf(other!, -side) < side * outer - slit && side * edgeOf(other!, side) > side * outer - NEAR);
  return isHidden || road ? -side * slit : 0;
}

/**
 * Lays a row again along its own curve. The first and last tile of a floor stand square to the ends, so that they meet the
 * next piece without a gap. The others turn evenly, and on the outside of a bend there are more of them, a little into each other.
 */
function layRow(row: Row, { way, offset }: Edge, edge: number, period: number, [from, to]: Span, aside = 0, road = false): Tile[] {
  const { tiles } = row;
  const long = to - from;
  const { climb } = way.at((from + to) / 2);
  const pitch = slopedFor(tiles[0]!, climb) ? row.pitch / Math.cos(climb) : row.pitch;
  if (long < pitch / 2) return [];
  const like = (along: number): Fixed => {
    const at = (((along + offset) % period) + period) % period;
    return tiles.reduce((best, tile) => (Math.abs(middle(tile).x - at) < Math.abs(middle(best).x - at) ? tile : best));
  };
  if (road && familyOf(tiles[0]!.typePath) === 'wall' && way.bend(from, to) > 1e-4) {
    // Follow the curb itself. A tangent at the centerline can leave the end
    // of an 8 m railing more than a metre inside the lane on a tight corner.
    const y = middle(tiles[0]!).y;
    const z = tiles[0]!.min.z;
    const point = (s: number) => placeIn(way.at(s), y, z);
    const run = way.beside(from, to, y, z);
    const count = Math.max(2, Math.ceil(run / row.pitch));
    if (distance(point(from), point(to)) < row.pitch - 1) return [];
    const chord = (start: number, end: number) => {
      let near = start, far = end;
      const a = point(start);
      for (let i = 0; i < 16; i++) {
        const mid = (near + far) / 2;
        if (distance(a, point(mid)) < row.pitch) near = mid;
        else far = mid;
      }
      return far;
    };
    const first = chord(from, to), last = chord(to, from);
    return Array.from({ length: count }, (_, i) => {
      const t = i / (count - 1);
      const a = from + (last - from) * t;
      const b = i === 0 ? first : i === count - 1 ? to : chord(a, to);
      const [start, end] = [point(a), point(b)];
      const frame = { ...directionOf(start, end), at: vec(0, 0, 0) };
      const at = sub(scale(add(start, end), 0.5), placeIn(frame, y, z));
      return tileAt(like((a + b) / 2), edge, { ...frame, at }, 0);
    });
  }
  if (long < pitch + 1) {
    const at = from < 1 ? pitch / 2 : to > way.length - 1 ? way.length - pitch / 2 : (from + to) / 2;
    return [tileAt(like((from + to) / 2), edge, way.at(at), 0)];
  }
  // A floor far under the tracks goes a shorter way over a hilltop than they do, and a longer one through a dip.
  // Each road row has its own arc length. Using the centerline count on
  // the inner lane stacks slabs and makes painted markings bunch up.
  const own = way.beside(from, to, road ? middle(tiles[0]!).y : 0, tiles[0]!.max.z);
  const few = Math.max(2, Math.ceil(own / pitch - 0.02));
  const first = ((pitch / 2) * long) / own;
  const spot = (i: number, count: number) => from + first + ((long - 2 * first) * i) / (count - 1);
  const isFloor = familyOf(tiles[0]!.typePath) !== 'wall';
  // A tilted fence can protrude a metre behind the start of a bend. Its
  // outside face also sets the box that the game snaps, just like the deck.
  const squareEnds = isFloor || road;
  const tileOn = (at: number, along: number, side: -1 | 0 | 1, by = 0): Tile => {
    const { min, max, at: spot, ...rest } = like(at);
    const source = { ...rest, min: { ...min, y: min.y + by }, max: { ...max, y: max.y + by }, at: { ...spot, y: spot.y + by } };
    return source.isHalf ? tileOnSide(source, edge, way, along, side) : tileAt(source, edge, way.at(along), side);
  };
  const lay = (count: number): Tile[] => Array.from({ length: count }, (_, i) => {
    const at = spot(i, count);
    if (squareEnds && i === 0) return tileOn(at, from, 1);
    if (squareEnds && i === count - 1) return tileOn(at, to, -1);
    return tileOn(at, at, 0, aside);
  });
  for (let count = few; ; count++) {
    const all = isFloor ? withoutSteps(lay(count), way, (at) => spot(at, count)) : lay(count);
    if (count >= few * 4 || all.every((tile, i) => i === 0 || gapBetween(all[i - 1]!.box, tile.box) <= (road ? 0.5 : GAP))) return all;
  }
}

/**
 * A line of straight pieces beside a way, by its corners. Its first and last pieces are square to the ends, so that it goes on
 * straight in the next piece, and those between cut the corners of the curve. Turns that were built by hand in the game are like this.
 */
function cornersOf(way: Way, [from, to]: Span, right: number, up: number): Vec3[] {
  const stops = [from, ...way.joints.filter((joint) => joint > from + 1 && joint < to - 1), to];
  const beside = (along: number) => placeIn(way.at(along), right, up);
  return stops.slice(1).reduce<Vec3[]>((corners, stop, i) => {
    const start = stops[i]!;
    const [bend, long] = [way.bend(start, stop), way.beside(start, stop, right, up)];
    if (bend < 1e-4) return [...corners, beside(stop)];
    const radius = long / bend;
    const end = Math.min(SQUARE, Math.sqrt(2 * radius * CORNER), long / 3);
    const [first, last] = [axesOf(way.at(start + 1e-3)).ahead, axesOf(way.at(stop - 1e-3)).ahead];
    const [a, b] = [add(beside(start), scale(first, end)), sub(beside(stop), scale(last, end))];
    const count = Math.max(1, Math.ceil(distance(a, b) / Math.sqrt(8 * radius * SAG)));
    const between = Array.from({ length: count - 1 }, (_, k) => {
      const along = start + ((stop - start) * (end + ((long - 2 * end) * (k + 1)) / count)) / long;
      // As far outside of the curve as the two corners are.
      const inwards = sub(axesOf(way.at(along + 5)).ahead, axesOf(way.at(along - 5)).ahead);
      return sub(beside(along), scale(inwards, (end * end) / (2 * radius * sizeOf(inwards))));
    });
    return [...corners, a, ...between, b, beside(stop)];
  }, [beside(from)]);
}
const directionOf = (from: Vec3, to: Vec3): Pick<Frame, 'heading' | 'climb'> => {
  const { x, y, z } = sub(to, from);
  return { heading: Math.atan2(y, x), climb: Math.atan2(z, Math.hypot(x, y)) };
};

/** Beams can't bend, so along a curve there are several short ones from corner to corner. */
function layRod(rod: { turn: Quat; right: number; up: number }, way: Way, span: Span): { at: Transform; length: number }[] {
  const corners = cornersOf(way, span, rod.right, rod.up);
  const isBack = rotate(rod.turn, vec(1, 0, 0)).x < 0;
  return corners.slice(1).flatMap((corner, i) => {
    const from = corners[i]!;
    const count = Math.max(1, Math.ceil(distance(from, corner) / limits.BEAM_MAX_LENGTH - 1e-4));
    const point = (k: number) => add(from, scale(sub(corner, from), k / count));
    const turn = multiply(turnOf(directionOf(from, corner)), rod.turn);
    return Array.from({ length: count }, (_, k) => ({ at: placed(point(isBack ? k + 1 : k), turn), length: distance(from, corner) / count }));
  });
}

/** Lying pillars go along the same corners as the beams that they lie on. */
function laySleepers({ pitch, tiles }: Row, { way, offset }: Edge, edge: number, period: number, span: Span): Tile[] {
  const centre = middle(tiles[0]!);
  const corners = cornersOf(way, span, centre.y, centre.z);
  let along = span[0] + offset;
  return corners.slice(1).flatMap((corner, i) => {
    const from = corners[i]!;
    const long = distance(from, corner);
    const way = directionOf(from, corner);
    const { ahead } = axesOf({ at: from, ...way });
    const count = Math.max(1, Math.ceil(long / pitch - 0.02));
    return Array.from({ length: count }, (_, k) => {
      // One that is longer than its piece of the line doesn't reach over the end of the whole.
      const at = count > 1 ? pitch / 2 + ((long - pitch) * k) / (count - 1) : i === 0 ? pitch / 2 : i === corners.length - 2 ? long - pitch / 2 : long / 2;
      const like = tiles[Math.floor((((along + at) % period) + period) % period / pitch) % tiles.length]!;
      if (k === count - 1) along += long;
      const spot = add(from, scale(ahead, at));
      const frame: Frame = { at: vec(0, 0, 0), ...way };
      return tileAt(like, edge, { ...frame, at: sub(spot, placeIn(frame, centre.y, centre.z)) }, 0);
    });
  });
}

/** One piece of a track or another line, as a single curve through the middle of the way that it follows. */
export function routeAlong(way: Way, from: number, to: number, right: number, up: number): RoutePoint[] {
  const [start, half, end] = [from, (from + to) / 2, to].map((at) => way.at(at)) as [Frame, Frame, Frame];
  const [a, m, b] = [start, half, end].map((frame) => placeIn(frame, right, up)) as [Vec3, Vec3, Vec3];
  const [out, into] = [axesOf(start).ahead, axesOf(end).ahead];
  // Halfway, the curve is an eighth of the tangents' difference off the straight line between its ends.
  const bend = sub(out, into);
  const off = scale(sub(m, scale(add(a, b), 0.5)), 8);
  const reach = dot(bend, bend) > 1e-7 ? dot(off, bend) / dot(bend, bend) : distance(a, b);
  const [first, last] = [scale(out, reach), scale(into, reach)];
  return [
    { location: a, arriveTangent: first, leaveTangent: first },
    { location: b, arriveTangent: last, leaveTangent: last },
  ];
}

/**
 * Where a lane is cut along a span: at the signals, and where one piece would turn too far or be too long. A signal moves along,
 * as little as it takes to leave long enough pieces on both sides. Without room for that, `moved` doesn't have it.
 */
function cutsOf(lane: Lane, way: Way, [from, to]: Span, signals: readonly number[], moved = new Map<number, number>()): number[] {
  const between = (start: number, end: number): number[] => {
    const long = way.beside(start, end, lane.right, lane.up);
    const [least, wanted] = [long / LONGEST[lane.kind], Math.abs(way.at(end).heading - way.at(start).heading) / MOST_TURN].map((parts) => Math.max(1, Math.ceil(parts - 1e-6))) as [number, number];
    // One that turns far stays whole when its parts would be too short.
    const count = lane.kind === 'rail' ? Math.max(least, Math.min(wanted, Math.floor(long / limits.RAIL_MIN_LENGTH))) : Math.max(least, wanted);
    return Array.from({ length: count }, (_, k) => start + ((end - start) * (k + 1)) / count);
  };
  const isLongEnough = (start: number, end: number): boolean => {
    if (end - start < 1) return false;
    return lane.kind !== 'rail' || between(start, end).every((at, i, all) => way.beside(i ? all[i - 1]! : start, at, lane.right, lane.up) >= limits.RAIL_MIN_LENGTH);
  };
  const joints = way.joints.filter((joint) => joint > from + 1 && joint < to - 1);
  if (joints.length > 0) {
    // A signal stands where two pieces of track meet anyway.
    for (const signal of signals) {
      const free = [from, ...joints, to].filter((joint) => ![...moved.values()].includes(joint));
      const [nearest] = free.sort((a, b) => Math.abs(a - signal) - Math.abs(b - signal));
      if (nearest !== undefined) moved.set(signal, nearest);
    }
    const stops = [from, ...joints, to];
    return stops.flatMap((stop, i) => (i === 0 ? [stop] : between(stops[i - 1]!, stop)));
  }
  const cuts = [from];
  for (const signal of signals) {
    if (signal < from + 1 || signal > to - 1) {
      moved.set(signal, signal);
      continue;
    }
    const last = cuts.at(-1)!;
    const spots = [signal, ...Array.from({ length: Math.floor((to - last) / 10) + 1 }, (_, i) => last + i * 10)].sort((a, b) => Math.abs(a - signal) - Math.abs(b - signal));
    const spot = spots.find((at) => isLongEnough(last, at) && isLongEnough(at, to));
    if (spot === undefined) continue;
    moved.set(signal, spot);
    cuts.push(spot);
  }
  cuts.push(to);
  return cuts.flatMap((end, i) => (i === 0 ? [end] : between(cuts[i - 1]!, end)));
}

/** How far under the rails something is no longer part of what carries them, but of a floor below. */
const BELOW = 500;
/**
 * Where ways part, only what is on the outside goes along: edges, railings and ribs. The floors go on under everything, with what lies
 * along the middle of a lower one.
 */
function isLeftOut({ min, max, typePath }: Fixed, outside: Edge['outside']): boolean {
  if (outside === undefined) return false;
  const { y } = middle({ min, max });
  if (familyOf(typePath) === 'foundation' || (max.z < -BELOW && Math.abs(y) < NEAR)) return false;
  if (Math.abs(y) < NEAR) return max.z > -limits.GRID;
  return y * outside <= 0;
}

/** Where it stays open between the tracks, they lie on beams across, from the deck on the outside to the next one or the end of the track. */
function crossbeams({ rods, tracks }: Straight, edges: readonly Edge[], tiles: readonly Tile[]): Laid['rods'] {
  if (!tracks.length) return [];
  const [like] = rods.filter(({ max }) => max.z > -BELOW).sort((a, b) => Math.abs(b.right) - Math.abs(a.right));
  if (!like) return [];
  const decks = tiles.filter(({ source }) => familyOf(source.typePath) === 'foundation' && source.max.z > -BELOW);
  const isOnDeck = (point: Vec3) => decks.some(({ box: { center, axes, half } }) => {
    const gap = sub(point, center);
    return Math.abs(dot(gap, axes[0])) < half[0] && Math.abs(dot(gap, axes[1])) < half[1];
  });
  const farthest = Math.max(...tracks.map(({ right }) => Math.abs(right))) + HALF_TRACK;
  return edges.flatMap(({ way, outside }, e) => {
    if (outside === undefined) return [];
    const count = Math.max(1, Math.round(way.length / (limits.TILE / 2)));
    return Array.from({ length: count }, (_, i) => way.at((way.length * (i + 0.5)) / count)).flatMap((frame) => ([-1, 1] as const).flatMap((side) => {
      if (side === outside) return [];
      let length = 0;
      while (length < farthest && !isOnDeck(placeIn(frame, side * (length + 25), 0))) length += 50;
      // Its top is just under the rails, and no two lie in the same height where they cross.
      const under = -(like.max.z - like.min.z) / 2 - STEP * (e + 1);
      return length < limits.GRID ? [] : [{ like: like.id, at: placed(placeIn(frame, 0, under), heading(frame.heading + (side * Math.PI) / 2)), length }];
    }));
  });
}

/** Whether a place is where the trains of an edge go, or with `isWide` between its two sides. */
function isOn(frames: readonly Frame[], { min, max, tracks, roadWidth }: Straight, box: OrientedBox, isWide: boolean): boolean {
  const points = [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([x, y]) => corner(box, x!, y!, 0));
  return points.some((point, i) => {
    const near = frames.reduce((best, frame) => (distance(frame.at, point) < distance(best.at, point) ? frame : best));
    const gap = sub(point, near.at);
    const { ahead, right } = axesOf(near);
    if (Math.abs(dot(gap, ahead)) > 60) return false;
    const aside = dot(gap, right);
    if (roadWidth) return Math.abs(aside) < roadWidth / 2 - LOW;
    return (isWide && i === 0 && aside > min.y + LOW && aside < max.y - LOW) || tracks.some((track) => Math.abs(aside - track.right) < HALF_TRACK);
  });
}

/** Whether every spot on top of a tile has another one there already. */
function isCovered({ box }: Tile, others: readonly Tile[]): boolean {
  const spots = [-1, -0.5, 0, 0.5, 1].flatMap((x) => [-1, -0.5, 0, 0.5, 1].map((y) => corner(box, x * 0.98, y * 0.98, 1)));
  return spots.every((spot) => others.some(({ box: { center, axes, half } }) => {
    const gap = sub(spot, center);
    return Math.abs(dot(gap, axes[0])) <= half[0] + 1 && Math.abs(dot(gap, axes[1])) <= half[1] + 1 && Math.abs(dot(gap, axes[2]) - half[2]) < 5;
  }));
}

const down = (box: OrientedBox, by: number): OrientedBox => ({ ...box, center: sub(box.center, scale(box.axes[2], by)) });
/** Floors, and what lies like one. Walls that run into each other don't have a face in common. */
const isFlat = ({ source }: Tile): boolean => familyOf(source.typePath) !== 'wall';
/** The straight can have the same fence at both of its ends, which is one where it is repeated. */
const isSame = (a: Tile, b: Tile): boolean =>
  a.source.typePath === b.source.typePath && distance(a.box.center, b.box.center) < NEAR && a.box.axes.every((axis, i) => Math.abs(dot(axis, b.box.axes[i]!)) > 0.999);
/** Quick to tell for most of them, as every tile of a piece is compared with all others. */
const reachOf = ({ half: [x, y, z] }: OrientedBox): number => Math.sqrt(x * x + y * y + z * z);
const isNearBy = ({ center: a }: OrientedBox, { center: b }: OrientedBox, reach: number): boolean => {
  const [x, y, z] = [a.x - b.x, a.y - b.y, a.z - b.z];
  return x * x + y * y + z * z < reach * reach;
};
/** Those of which a box can touch this one. */
const nearBy = (box: OrientedBox, tiles: readonly Tile[]): Tile[] => {
  const reach = reachOf(box) + GAP;
  return tiles.filter((one) => isNearBy(box, one.box, reach + reachOf(one.box)));
};
const isLevelWith = (a: OrientedBox, b: OrientedBox): boolean =>
  Math.abs(dot(sub(corner(a, 0, 0, 1), corner(b, 0, 0, 1)), b.axes[2])) < STEP / 2 && boxesOverlap(a, b, GAP);

/** In whole metres, as the game counts how far the box around a blueprint reaches. Exactly half a one goes down. */
export const inMeters = (reach: number): number => Math.ceil(reach / limits.GRID - 0.5 - 1e-3) * limits.GRID + 0;

/** Half its length goes up to the next metre from somewhere between these parts of one on, by the boxes in saved worlds. */
export const UP_FROM = [0.255, 0.332] as const;

/**
 * From where to where the game's box around a blueprint goes along one side, by how far its parts reach: its middle and half its length are
 * whole metres. See `boxAround` in unreal/helper/stamp.ts, which has the sources.
 */
export function boxAlong([from, to]: Span, upFrom: number = UP_FROM[1]): Span {
  const middle = Math.sign(from + to) * inMeters(Math.abs(from + to) / 2);
  const half = Math.ceil((to - from) / 2 / limits.GRID - upFrom) * limits.GRID;
  return [middle - half, middle + half];
}

/** How far the parts at the start of a piece reach out behind it by the box around it, because they lean with the slope there. */
export function leanAt({ min, max, roadWidth }: Straight, climb: number): number {
  // Light poles and piers are upright, not part of the road's inclined face.
  if (roadWidth) return 0;
  return inMeters(Math.max(0, climb < 0 ? -min.z : max.z) * Math.sin(Math.abs(climb)));
}

/**
 * Under each open end, level also where the tracks climb, so that the next piece stays upright. All ends of the same slope have it at
 * the same place. On a slope it is some whole metres lower, because there the parts over it reach lower and hang out over its outer side.
 * Where the next piece leans back over the end, it is as much farther back, as the game puts the box around a blueprint against it.
 */
function anchorsAt(straight: Straight, edges: readonly Edge[], isJunction: boolean): Transform[] {
  const low = anchorOf(straight);
  if (low === undefined) return [];
  const ends = edges.flatMap(({ way, after, isMiddle, isOut, single }, e) => [
    ...(after === undefined && !isMiddle && !isOut ? [{ frame: way.at(0), inwards: 1 }] : []),
    ...(isOut || (!isJunction && !edges.some((other) => other.after === e)) ? [{
      frame: single === undefined ? way.end : { ...way.end, at: placeIn(way.end, single, 0) }, inwards: -1,
    }] : []),
  ]);
  return ends.map(({ frame: { at, heading: way, climb }, inwards }) => {
    const aside = inwards < 0 ? -ANCHOR.long / 2 - leanAt(straight, climb) : ANCHOR.long / 2;
    const lean = -low / Math.cos(climb) + low + ANCHOR.long * Math.abs(Math.tan(climb));
    const under = low - Math.ceil(lean / limits.GRID - 1e-3) * limits.GRID;
    // Every road pad points out of the piece, including the far side of a
    // merge and the perpendicular approaches of a crossing.
    const facing = straight.roadWidth && inwards > 0 ? way + Math.PI : way;
    return placed(add(at, vec(Math.cos(way) * aside, Math.sin(way) * aside, under + ANCHOR.high / 2)), heading(facing));
  });
}

const SIGNALS = '/Game/FactoryGame/Buildable/Factory/Train/Signal/';
/**
 * Signals for a junction of a straight without any: before the switch on each side, a path signal on each track on the right, where the
 * trains come in, and a block signal on each one on the left, where they are out of it again.
 */
function signalsAt({ tracks }: Straight, edges: readonly Edge[]): Laid['signals'] {
  const places = edges.flatMap(({ way, isMiddle, isOut }): Frame[] => {
    const start = way.at(0);
    return isMiddle ? [] : [isOut ? { ...start, heading: start.heading + Math.PI } : way.end];
  });
  return places.flatMap((end) => tracks.filter(({ right }) => Math.abs(right) > NEAR).map(({ right, up }) => {
    const isIn = right > 0;
    const name = `Build_Railroad${isIn ? 'Path' : 'Block'}Signal`;
    return { typePath: `${SIGNALS}${name}.${name}_C`, at: placed(placeIn(end, right, up), heading(end.heading + (isIn ? 0 : Math.PI))) };
  }));
}

/** A sign on a floor lies as flat on that as it did in the straight, also where the floor cuts the corner of a curve. */
function onFloor(sign: Tile, floors: readonly Tile[]): Tile {
  const { source, box, frame, edge } = sign;
  for (const { source: floor, box: under } of floors) {
    const high = middle(source).z - floor.max.z;
    if (Math.abs(high) > 30 || middle(source).y < floor.min.y || middle(source).y > floor.max.y) continue;
    const gap = sub(box.center, under.center);
    if (Math.abs(dot(gap, under.axes[0])) > under.half[0] + 1 || Math.abs(dot(gap, under.axes[1])) > under.half[1] + 1 || Math.abs(dot(gap, under.axes[2])) > limits.TILE / 2) continue;
    const leaning = tileAt(source, edge, { ...frame, climb: Math.asin(under.axes[0].z) }, 0);
    const spot = add(box.center, vec(0, 0, (high + under.half[2] - dot(gap, under.axes[2])) / under.axes[2].z));
    return tileAt(source, edge, { ...leaning.frame, at: add(leaning.frame.at, sub(spot, leaning.box.center)) }, 0);
  }
  return sign;
}

export function layAlong(straight: Straight, given: readonly Edge[], isJunction = false): Laid {
  const { length: period } = straight;
  const signals = straight.loose.filter(isSignal);
  const mainClusters = clustersIn(straight);
  const hasAnchors = anchorOf(straight) !== undefined;
  const isAlone = given.length === 1 && !isJunction && given[0]!.offset === 0 && signals.length === 0 && mainClusters.length > 0;
  const edges = isAlone ? [{ ...given[0]!, offset: offsetFor(mainClusters, given[0]!.way.length, period) }]
    : given.map((edge) => ({ ...edge, offset: edge.offset < 0 ? edge.offset + Math.ceil(-edge.offset / period) * period : edge.offset }));
  const laid: Laid = { tiles: [], rods: [], lines: [], groups: [], anchors: [], signals: [], lostSignals: 0, endSignals: 0 };
  const tiles: Tile[] = [];
  /** The same ones before they were lowered. */
  const wanted: Tile[] = [];
  /** The edges that a part of this one could be in the way of. */
  const joints = jointsOf(edges);
  const others = (edge: number) => edges.filter((_, i) => i !== edge && !joints[edge]!.before.includes(i) && !joints[edge]!.next.includes(i));
  const framesOf = ({ way }: Edge): Frame[] => {
    const steps = Math.ceil(way.length / 50);
    return Array.from({ length: steps + 1 }, (_, i) => way.at((way.length * i) / steps));
  };

  edges.forEach((edge, e) => {
    const profile = edge.road ?? straight;
    const { rows, rods, loose } = profile;
    const clusters = edge.road ? clustersIn(profile) : mainClusters;
    const { way, isMiddle, single } = edge;
    const tracks = tracksOn(straight, edge);
    // Keep the side carrying this rail, including shared center supports.
    const omitted = (part: Fixed) => isLeftOut(part, edge.outside) ||
      (single !== undefined && middle(part).y * Math.sign(single) < -NEAR);
    const lanes = others(e).map((other) => ({
      frames: framesOf(other), route: other.road ?? (other.single === undefined ? straight : { ...straight, tracks: tracksOn(straight, other) }),
      wide: edge.outside === undefined && other.single === undefined,
    }));
    const [isFirst, isLast] = [joints[e]!.before.length === 0, joints[e]!.next.length === 0];
    /** Beyond its own tracks, on the outside, where no other way goes. Next to a switch it is as near to those as to its own. */
    const isBeyond = (source: Fixed) => Boolean(edge.outside) && tracks.length > 0 && tracks.every(({ right }) => middle(source).y * edge.outside! > right * edge.outside!);
    const isInTheWay = (source: Fixed, box: OrientedBox) => (source.max.z > LOW || (profile.roadWidth !== undefined && isSign(source))) && !isBeyond(source) &&
      lanes.some(({ frames, route, wide }) => isOn(frames, route, box, wide));
    /** The stretches of a beam that no other track crosses. */
    const freeOn = (rod: Rod, [from, to]: Span): Span[] => {
      if (rod.max.z <= LOW || lanes.length === 0) return [[from, to]];
      const [step, free] = [limits.GRID / 4, [] as [number, number][]];
      for (let at = from; at < to - 1; at += step) {
        const end = Math.min(at + step, to);
        const box = { ...boxOn(way.at((at + end) / 2), { ...rod, at: middle(rod) }), half: [step / 2, (rod.max.y - rod.min.y) / 2, 0] } as OrientedBox;
        if (isInTheWay(rod, box)) continue;
        if (free.at(-1)?.[1] === at) free.at(-1)![1] = end;
        else free.push([at, end]);
      }
      return free.filter(([a, b]) => b - a >= limits.GRID);
    };
    const moved = tracks.map(() => new Map<number, number>());
    const sides = [
      ...(isFirst ? [{ end: way.at(0), inwards: 1 }] : []), ...(isLast ? [{ end: way.end, inwards: -1 }] : []),
    ].map(({ end, inwards }) => ({ end, inwards, ahead: axesOf(end).ahead }));
    /** The frame of a part at a place along the edge. Parts that stand together keep their places to each other, also in a bend. */
    const frameOf = (part: Fixed, along: number): Frame => {
      const cluster = clusters.find(({ parts }) => parts.includes(part));
      if (!cluster) return way.at(along);
      const ahead = part.at.x - (cluster.from + cluster.to) / 2;
      const frame = way.at(along - ahead);
      return { ...frame, at: placeIn(frame, 0, 0, ahead) };
    };
    const known = new Map<string, boolean>();
    /** Whether all of the parts that this one stands with are within the ends, when it is at a place along the edge. */
    const isWhole = (part: Fixed, along: number): boolean => {
      const index = clusters.findIndex(({ parts }) => parts.includes(part));
      if (index < 0) return true;
      const start = along - part.at.x;
      const key = `${index} ${Math.round(start)}`;
      if (!known.has(key)) known.set(key, clusters[index]!.parts.every((one) => {
        const at = start + one.at.x;
        if (at < 0 || at > way.length) return false;
        const box = boxOn(frameOf(one, at), one);
        return sides.every(({ end, inwards, ahead }) => {
          const reach = box.half.reduce((sum, half, i) => sum + half * Math.abs(dot(box.axes[i]!, ahead)), 0);
          return inwards * dot(sub(box.center, end.at), ahead) - reach > -NEAR;
        });
      }));
      return known.get(key)!;
    };
    tracks.forEach((lane, track) => {
      const own = (isMiddle ? [] : signals).filter(({ at }) => Math.abs(at.y - lane.right) < NEAR && Math.abs(at.z - lane.up) < NEAR);
      const places = repeats(edge, isFirst, isLast, period, own).map(({ along }) => along).sort((a, b) => a - b);
      const cuts = cutsOf(lane, way, [0, way.length], places, moved[track]);
      cuts.slice(1).forEach((to, i) => laid.lines.push({ lane, track, edge: e, route: directed(lane, routeAlong(way, cuts[i]!, to, lane.right, lane.up)) }));
    });
    for (const lane of single === undefined ? straight.lines : [])
      for (const span of spansOn(edge, period, lane)) {
        const cuts = cutsOf(lane, way, span, []);
        cuts.slice(1).forEach((to, i) => laid.lines.push({ lane, edge: e, route: directed(lane, routeAlong(way, cuts[i]!, to, lane.right, lane.up)) }));
      }

    const { outside } = edge;
    const laidRows = rows.filter(({ tiles: [tile] }) => !omitted(tile!)).flatMap((row) => spansOn(edge, period, row).flatMap((span) => {
      const [first] = row.tiles as [Fixed];
      if (familyOf(first.typePath) !== 'pillar') {
        const own = hasAnchors ? inHalves(row, rows, way, span, !!profile.roadWidth) : row;
        return [layRow(own, edge, e, period, span, towardsNext(own, rows, way, span, !!profile.roadWidth), !!profile.roadWidth)];
      }
      if (row.tiles.length > 1) return [laySleepers(row, edge, e, period, span)];
      // One by itself, such as a block of a rib. Cut off by the end of the piece, it is left out.
      const along = span[0] + first.at.x - first.min.x;
      if (span[1] - span[0] < row.pitch - NEAR || !isWhole(first, along)) return [];
      const frame = frameOf(first, along);
      return [[tileAt(first, e, { ...frame, at: placeIn(frame, 0, 0, middle(first).x - first.at.x) }, 0)]];
    }));
    const floors = laidRows.flat().filter(({ source }) => familyOf(source.typePath) === 'foundation');
    const strips = laidRows.map((strip) => (isSign(strip[0]?.source ?? rows[0]!.tiles[0]!) ? strip.map((sign) => onFloor(sign, floors)) : strip));
    // Those at the ends come first, and at the ends of the piece they keep their height, because the next one is put against them.
    const touches = ({ box }: Tile, at: number) => {
      const frame = way.at(at);
      const { ahead } = axesOf(frame);
      return Math.abs(dot(ahead, box.axes[0])) > 0.9999 && Math.abs(Math.abs(dot(sub(frame.at, box.center), ahead)) - box.half[0]) < 1;
    };
    const isEnd = (_: Tile, i: number, all: Tile[]) => i === 0 || i === all.length - 1;
    for (const tile of [...strips.flatMap((strip) => strip.filter(isEnd)), ...strips.flatMap((strip) => strip.filter((...at) => !isEnd(...at)))]) {
      if (isInTheWay(tile.source, tile.box) || wanted.some((one) => isSame(one, tile))) continue;
      // Where ways part, the lines along their middles would lie in one another.
      if (outside !== undefined && isSign(tile.source) && tiles.some((one) => one.edge !== e && isSign(one.source) && distance(one.box.center, tile.box.center) < one.box.half[0] + tile.box.half[0] + limits.GRID / 2)) continue;
      wanted.push(tile);
      if (e > 0 && isFlat(tile) && isCovered(tile, nearBy(tile.box, tiles).filter((one) => one.edge !== e))) continue;
      // Each goes as high as it can without sharing its face with one that it runs into.
      let depth = 0;
      const isOuter = (isFirst && touches(tile, 0)) || (isLast && touches(tile, way.length));
      const around = isFlat(tile) ? nearBy(tile.box, tiles).filter((one) => (one.edge !== e || !isOuter) && isFlat(one)) : [];
      while (around.some((one) => isLevelWith(down(tile.box, depth * STEP), one.box))) depth++;
      const box = down(tile.box, depth * STEP);
      tiles.push({ ...tile, box });
      const as = tile.sloped ?? (tile.source.isHalf ? tile.source.typePath : undefined);
      laid.tiles.push({ like: tile.source.id, ...(as && { as }), at: spotOf(tile, depth * STEP) });
    }
    for (const rod of rods) {
      if (omitted(rod)) continue;
      for (const span of spansOn(edge, period, { from: rod.min.x, to: rod.max.x }).flatMap((one) => freeOn(rod, one)))
        for (const { at, length } of layRod(rod, way, span)) laid.rods.push({ like: rod.id, at, length });
    }

    const groups = new Map<number, Map<string, Transform>>();
    for (const { part, along: wanted, round } of repeats(edge, isFirst, isLast, period, loose)) {
      if (isMiddle && (isSignal(part) || wanted < 100 || wanted > way.length - 100)) continue;
      const track = isSignal(part) ? tracks.findIndex(({ right, up }) => Math.abs(part.at.y - right) < NEAR && Math.abs(part.at.z - up) < NEAR) : -1;
      const along = track < 0 ? wanted : moved[track]!.get(wanted);
      if (along === undefined) {
        laid.lostSignals++;
        continue;
      }
      const frame = frameOf(part, along);
      const box = boxOn(frame, part);
      if (omitted(part) || isInTheWay(part, box) || !isWhole(part, along)) continue;
      if (track >= 0 && ((along < 1 && isFirst) || (along > way.length - 1 && isLast))) laid.endSignals++;
      const group = groups.get(round) ?? new Map<string, Transform>();
      groups.set(round, group.set(part.id, placeOf(part, frame, track >= 0, clusters.some(({ parts }) => parts.includes(part)))));
    }
    // An end that several edges go on from belongs to the one before them.
    for (const places of groups.values()) laid.groups.push({ edge: e, places });

    function directed(lane: Lane, route: RoutePoint[]): RoutePoint[] {
      return lane.isBack ? backwards(route)! : route;
    }
  });
  laid.rods.push(...crossbeams(straight, edges, tiles));
  laid.anchors = anchorsAt(straight, edges, isJunction);
  if (isJunction && signals.length === 0) laid.signals = signalsAt(straight, edges);
  return laid;
}

/** What stands together leans together, with the upright ones among it. */
function placeOf(part: Fixed, frame: Frame, isOnTrack: boolean, isInCluster: boolean): Transform {
  if (isInCluster || leans(part)) return placed(placeIn(frame, part.at.y, part.at.z), multiply(turnOf(frame), part.turn));
  const rotation = multiply(heading(frame.heading), part.turn);
  if (isOnTrack) return placed(placeIn(frame, part.at.y, part.at.z), rotation);
  // It hangs under the slope by its top, and stands on it by its foot.
  const joint = part.max.z <= LOW ? part.max.z : part.min.z;
  const { x, y, z } = add(frame.at, scale(axesOf(frame).right, part.at.y));
  return placed(vec(x, y, z + joint / Math.cos(frame.climb) + part.at.z - joint), rotation);
}

/**
 * Every place along an edge where these parts come. The straight can have a part at both of its ends, which is one where it is
 * repeated. What the straight starts with is left out at the end of a piece, as the next one starts with it.
 */
function repeats({ way, offset }: Edge, isFirst: boolean, isLast: boolean, period: number, parts: readonly Fixed[]): { part: Fixed; along: number; round: number }[] {
  const first = Math.floor(offset / period) - 1;
  const rounds = Array.from({ length: Math.ceil((way.length + offset) / period) - first + 2 }, (_, i) => first + i);
  const found: { part: Fixed; along: number; round: number }[] = [];
  const isAlike = (a: Fixed, b: Fixed) => a.typePath === b.typePath && Math.abs(a.at.y - b.at.y) < NEAR && Math.abs(a.at.z - b.at.z) < NEAR;
  // The last end of the round before the first is only there for the start.
  for (const round of [...rounds.slice(1), first])
    for (const part of parts) {
      const along = part.at.x + round * period - offset;
      if (along < (isFirst ? -NEAR : NEAR) || along > way.length + NEAR) continue;
      if (round > 0 && part.at.x < NEAR && along > way.length - NEAR) continue;
      if (round < 0 && part.at.x + NEAR < period) continue;
      if (isLast && along > way.length - NEAR && parts.some((other) => other.at.x < NEAR && isAlike(other, part))) continue;
      const isThere = found.some((other) => isAlike(other.part, part) && Math.abs(other.along - along) < NEAR && other.round !== round);
      if (!isThere) found.push({ part, along, round });
    }
  return parts.flatMap((part) => found.filter((one) => one.part === part).sort((a, b) => a.round - b.round));
}
