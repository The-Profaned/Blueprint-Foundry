import type { Quat, Vec3 } from '../blueprint/types';
import { add, multiply, scale, vec } from '../rules/geometry';

// The line that a piece of the kit follows. Everything in the straight is kept by how far along that line it is, how far
// to the right and how far above, and put there again on a line that turns or climbs.

/** A stretch that turns evenly, changes its climb evenly, or both. Lengths in cm along the line, angles in radians. */
export interface Stretch {
  length: number;
  /** To the right is positive, as in the game. */
  turn?: number;
  /** The climb at its start and end. */
  climb?: readonly [number, number];
}

/** A place on the line, and which way it goes there. */
export interface Frame {
  at: Vec3;
  heading: number;
  climb: number;
}

export const LEVEL: Frame = { at: vec(0, 0, 0), heading: 0, climb: 0 };

/** Which way a frame points, and what is to its right and above it. It never leans to a side, as tracks don't. */
export function axesOf({ heading, climb }: Frame): { ahead: Vec3; right: Vec3; up: Vec3 } {
  const [c, s, cc, sc] = [Math.cos(heading), Math.sin(heading), Math.cos(climb), Math.sin(climb)];
  return { ahead: vec(cc * c, cc * s, sc), right: vec(-s, c, 0), up: vec(-sc * c, -sc * s, cc) };
}

const aboutZ = (angle: number): Quat => ({ x: 0, y: 0, z: Math.sin(angle / 2), w: Math.cos(angle / 2) });
const aboutY = (climb: number): Quat => ({ x: 0, y: -Math.sin(climb / 2), z: 0, w: Math.cos(climb / 2) });
/** The turn from the straight, along +X, to a frame. */
export const turnOf = ({ heading, climb }: Pick<Frame, 'heading' | 'climb'>): Quat => multiply(aboutZ(heading), aboutY(climb));

/** The place `ahead`, `right` and `up` of a frame. */
export function placeIn(frame: Frame, right: number, up: number, ahead = 0): Vec3 {
  const axes = axesOf(frame);
  return add(add(frame.at, scale(axes.ahead, ahead)), add(scale(axes.right, right), scale(axes.up, up)));
}

/** How far cos and sin of an angle add up to while it goes evenly from one value to another over a length. */
function swept(from: number, to: number, length: number): [cos: number, sin: number] {
  const bend = to - from;
  return Math.abs(bend) < 1e-9
    ? [length * Math.cos(from), length * Math.sin(from)]
    : [(length * (Math.sin(to) - Math.sin(from))) / bend, (length * (Math.cos(from) - Math.cos(to))) / bend];
}

/** Where a stretch gets to from a frame after `along` cm. */
function follow({ at, heading }: Frame, { length, turn = 0, climb: [low, high] = [0, 0] }: Stretch, along: number): Frame {
  const part = along / length;
  const climb = low + (high - low) * part;
  const now = heading + turn * part;
  // cos a cos b is half of cos (a + b) and cos (a - b), and so on.
  const [plus, minus] = [swept(heading + low, now + climb, along), swept(heading - low, now - climb, along)];
  const [, rise] = swept(low, climb, along);
  return { at: add(at, vec((plus[0] + minus[0]) / 2, (plus[1] + minus[1]) / 2, rise)), heading: now, climb };
}

export class Way {
  readonly length: number;
  private readonly starts: { from: number; frame: Frame; stretch: Stretch }[] = [];

  private readonly measures = new Map<string, { along: number; length: number }[]>();

  constructor(stretches: readonly Stretch[], readonly start: Frame = LEVEL) {
    let from = 0;
    let frame = start;
    for (const stretch of stretches) {
      this.starts.push({ from, frame: { ...frame, climb: stretch.climb?.[0] ?? 0 }, stretch });
      frame = follow(frame, stretch, stretch.length);
      from += stretch.length;
    }
    this.length = from;
  }

  get end(): Frame {
    return this.at(this.length);
  }

  /** Where one stretch ends and the next begins, along the line. */
  get joints(): number[] {
    return this.starts.slice(1).map(({ from }) => from);
  }

  /** Before its start and after its end it goes on straight. */
  at(along: number): Frame {
    const inside = Math.min(this.length, Math.max(0, along));
    const { from, frame, stretch } = [...this.starts].reverse().find((one) => one.from <= inside + 1e-6)!;
    const place = follow(frame, stretch, Math.min(stretch.length, inside - from));
    return inside === along ? place : { ...place, at: placeIn(place, 0, 0, along - inside) };
  }

  /** How long the line is that runs beside this one from one place to another. */
  beside(from: number, to: number, right: number, up: number): number {
    const key = `${right} ${up}`;
    if (!this.measures.has(key)) this.measures.set(key, this.measure(right, up));
    const marks = this.measures.get(key)!;
    const upTo = (along: number): number => {
      let i = 1;
      while (i < marks.length - 1 && marks[i]!.along < along) i++;
      const [a, b] = [marks[i - 1]!, marks[i]!];
      return a.length + ((b.length - a.length) * (along - a.along)) / (b.along - a.along);
    };
    return upTo(to) - upTo(from);
  }

  /** How long a line beside this one is up to a number of places. Between two of them it is as good as even. */
  private measure(right: number, up: number): { along: number; length: number }[] {
    const marks = [{ along: 0, length: 0 }];
    let last = placeIn(this.at(0), right, up);
    for (const { from, stretch } of this.starts)
      for (let i = 1; i <= 64; i++) {
        const along = from + (stretch.length * i) / 64;
        const next = placeIn(this.at(along), right, up);
        marks.push({ along, length: marks.at(-1)!.length + Math.hypot(next.x - last.x, next.y - last.y, next.z - last.z) });
        last = next;
      }
    return marks;
  }

  /** How much it bends between two places, sideways and up together, in radians. */
  bend(from: number, to: number): number {
    const [a, b] = [this.at(from), this.at(to)];
    return Math.hypot(b.heading - a.heading, b.climb - a.climb);
  }
}
