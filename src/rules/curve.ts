import type { Vec3 } from '../blueprint/types';
import { add, distance, dot, length, rotate, scale, splinePosition, sub } from './geometry';
import type { PlacedPart, SplinePoint } from './types';

/** A place on the curve: which piece of it, and how far along that piece from 0 to 1. */
interface Place {
  piece: number;
  t: number;
  offset: number;
}

const SAMPLES = 64;
const knownCurves = new WeakMap<PlacedPart, Curve>();

/** A belt, pipe or hypertube measured along its length, in blueprint space. */
export class Curve {
  readonly points: SplinePoint[];
  readonly length: number;
  private readonly places: (Place & { at: Vec3 })[];

  static of(line: PlacedPart): Curve {
    let curve = knownCurves.get(line);
    if (!curve) knownCurves.set(line, (curve = new Curve(line)));
    return curve;
  }

  private constructor({ transform, spline = [] }: PlacedPart) {
    const turn = (v: Vec3) => rotate(transform.rotation, v);
    this.points = spline.map(({ location, arriveTangent, leaveTangent }) => ({
      location: add(transform.translation, turn(location)),
      arriveTangent: turn(arriveTangent),
      leaveTangent: turn(leaveTangent),
    }));
    let offset = 0;
    this.places = [{ piece: 0, t: 0, offset, at: this.points[0]!.location }];
    for (let piece = 0; piece < this.points.length - 1; piece++) {
      for (let i = 1; i <= SAMPLES; i++) {
        const at = this.position({ piece, t: i / SAMPLES });
        offset += distance(at, this.places.at(-1)!.at);
        this.places.push({ piece, t: i / SAMPLES, offset, at });
      }
    }
    this.length = offset;
  }

  position({ piece, t }: Pick<Place, 'piece' | 't'>): Vec3 {
    return splinePosition(this.points[piece]!, this.points[piece + 1]!, t);
  }

  /** How the curve moves on at a place, per whole piece. */
  tangent({ piece, t }: Pick<Place, 'piece' | 't'>): Vec3 {
    const [a, b] = [this.points[piece]!, this.points[piece + 1]!];
    return add(
      scale(sub(b.location, a.location), 6 * t - 6 * t * t),
      add(scale(a.leaveTangent, 3 * t * t - 4 * t + 1), scale(b.arriveTangent, 3 * t * t - 2 * t)),
    );
  }

  direction(place: Pick<Place, 'piece' | 't'>): Vec3 {
    const way = this.tangent(place);
    return scale(way, 1 / (length(way) || 1));
  }

  at(offset: number): Place {
    const end = Math.max(1, this.places.findIndex((place) => place.offset >= offset));
    const [a, b] = offset >= this.length ? [this.places.at(-2)!, this.places.at(-1)!] : [this.places[end - 1]!, this.places[end]!];
    const part = Math.min(1, Math.max(0, (offset - a.offset) / (b.offset - a.offset || 1)));
    // The first sample of a piece is the last one of the piece before it.
    const from = a.piece === b.piece ? a.t : 0;
    return { piece: b.piece, t: from + (b.t - from) * part, offset: a.offset + (b.offset - a.offset) * part };
  }

  nearest(point: Vec3): Place {
    let best = 1;
    let least = Infinity;
    for (let i = 1; i < this.places.length; i++) {
      const [a, b] = [this.places[i - 1]!, this.places[i]!];
      const way = sub(b.at, a.at);
      const part = Math.min(1, Math.max(0, dot(sub(point, a.at), way) / (dot(way, way) || 1)));
      const away = distance(point, add(a.at, scale(way, part)));
      if (away < least) [least, best] = [away, i];
    }
    // The curve itself is up to a few centimetres off the straight lines between its samples.
    let low = this.places[Math.max(0, best - 2)]!.offset;
    let high = this.places[Math.min(this.places.length - 1, best + 1)]!.offset;
    while (high - low > 1e-7) {
      const place = this.at((low + high) / 2);
      if (dot(sub(point, this.position(place)), this.tangent(place)) > 0) low = place.offset;
      else high = place.offset;
    }
    return this.at((low + high) / 2);
  }

  /** The curve between two places, with the same shape. */
  between(from: Place, to: Place): SplinePoint[] {
    const points: SplinePoint[] = [];
    for (let piece = from.piece; piece <= to.piece; piece++) {
      const start = piece === from.piece ? from.t : 0;
      const stop = piece === to.piece ? to.t : 1;
      // A cut next to where two pieces meet would leave a sliver, which any rounding bends out of shape.
      const isPartial = start > 0 || stop < 1;
      if (isPartial && distance(this.position({ piece, t: start }), this.position({ piece, t: stop })) < 1) continue;
      const point = (t: number): SplinePoint => {
        const tangent = scale(this.tangent({ piece, t }), stop - start);
        return { location: this.position({ piece, t }), arriveTangent: tangent, leaveTangent: tangent };
      };
      const first = point(start);
      const before = points.at(-1);
      if (before) before.leaveTangent = first.leaveTangent;
      else points.push(first);
      points.push(point(stop));
    }
    return points;
  }
}

/** Where a line ends, and which way it would go on. */
export function endOf(curve: Curve, end: 0 | 1): { at: Vec3; out: Vec3 } {
  const place = curve.at(end ? curve.length : 0);
  return { at: curve.position(place), out: scale(curve.direction(place), end ? 1 : -1) };
}
