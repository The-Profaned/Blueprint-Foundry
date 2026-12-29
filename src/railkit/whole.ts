import type { Vec3 } from '../blueprint/types';
import { limits } from '../rules';
import { vec } from '../rules/geometry';
import type { Edge } from './lay';
import type { Straight } from './straight';
import { Way, type Frame, type Stretch } from './way';

// Junctions, each in one blueprint. With 12 m of track before the switches and the curves after them, they are larger than any designer. The
// game places them all the same, but no designer can open them.

const QUARTER = Math.PI / 2;
const STEM = limits.RAIL_MIN_LENGTH;

/** Where the straight's pattern starts for a way of this length, so that its middle is in the middle of that. */
const centred = ({ length }: Straight, long: number): number => (length - long) / 2;
/** On its way in to the centre from one side, each a quarter turn to the right of the one before. The first comes from behind. */
const inwards = (centre: Vec3, side: number, far: number): Frame => {
  const heading = side * QUARTER;
  return { at: vec(centre.x - Math.cos(heading) * far, centre.y - Math.sin(heading) * far, 0), heading, climb: 0 };
};
const way = (from: Frame, ...stretches: Stretch[]): Way => new Way(stretches, from);

/** End every approach at the edge of a single paved square. */
export function roadJunction(straight: Straight, crossing: boolean): Edge[] {
  const width = straight.roadWidth!;
  const apron = limits.TILE;
  const center = vec(apron + width / 2, 0, 0);
  const first = way(inwards(center, 0, apron + width / 2), { length: apron });
  const middle = way(first.end, { length: width });
  const arms: Edge[] = [
    { way: first, offset: 0 },
    { way: middle, offset: apron, isMiddle: true, outside: crossing ? 0 : -1, after: 0 },
    { way: way(middle.end, { length: apron }), offset: straight.length - apron, isOut: true, after: 1 },
  ];
  for (const side of crossing ? [1, 3] : [3])
    arms.push({ way: way(inwards(center, side, apron + width / 2), { length: apron }), offset: 0 });
  return arms;
}

/** From where a line comes in to where it goes out on the other side, as the edges from this place in the list on. */
function through(straight: Straight, from: Frame, reach: number, outside: Edge['outside'], index: number): Edge[] {
  const first = way(from, { length: STEM });
  const middle = way(first.end, { length: 2 * reach });
  return [
    { way: first, offset: 0 },
    { way: middle, after: index, offset: centred(straight, 2 * reach), isMiddle: true, outside },
    { way: way(middle.end, { length: STEM }), after: index + 1, offset: straight.length - STEM, isOut: true },
  ];
}
/** From the inner end of the edge `after`. */
const curve = (straight: Straight, from: Frame, reach: number, side: -1 | 1, after: number): Edge => {
  const long = reach * QUARTER;
  return { way: way(from, { length: long, turn: side * QUARTER }), after, offset: centred(straight, long), isMiddle: true, outside: side };
};

/** `reach` is from the switches to the centre, and as much is the radius of the curves. The foot is on the right. */
export function wholeT(straight: Straight, reach: number): Edge[] {
  const centre = vec(STEM + reach, 0, 0);
  const foot = way(inwards(centre, 3, STEM + reach), { length: STEM });
  return [
    ...through(straight, inwards(centre, 0, STEM + reach), reach, -1, 0),
    { way: foot, offset: 0 }, curve(straight, foot.end, reach, 1, 3), curve(straight, foot.end, reach, -1, 3),
  ];
}

/** Two lines that cross, with a curve from each side to both of those next to it. */
export function wholeCrossing(straight: Straight, reach: number): Edge[] {
  const centre = vec(STEM + reach, 0, 0);
  return [
    ...[0, 3].flatMap((side, i) => through(straight, inwards(centre, side, STEM + reach), reach, 0, 3 * i)),
    ...[0, 5, 2, 3].map((after, side) => curve(straight, inwards(centre, side, reach), reach, 1, after)),
  ];
}
