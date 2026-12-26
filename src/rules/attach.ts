import type { Quat, Transform, Vec3 } from '../blueprint/types';
import raw from './attachments.json';
import { familyOf, isBeam } from './families';
import { add, closest, conjugate, distance, multiply, rotate, sub, vec, yawQuat, yawOf } from './geometry';
import { solidOf } from './joins';
import { BEAM_SIZE, GRID, TOUCH_TOLERANCE } from './limits';
import { FINE_TURN, isGranular, placementOf, type Placement } from './placement';
import type { PlacedPart } from './types';

/** A spot where the game joins two parts, from the part's own files. It faces along its own X axis. */
interface AttachmentPoint {
  type: string;
  /** Some only take other parts (host), and some only join this part to others (own). */
  only?: 'host' | 'own';
  at: Vec3;
  rotation: Quat;
}

interface AttachmentType {
  /** What it fits besides its own type. */
  with?: string[];
  /** Signs: the edge that is held, and the largest sign that fits, as width and height. */
  sign?: string;
  max?: number[];
}

const types = raw.types as Record<string, AttachmentType>;
const parts = raw.parts as unknown as Record<string, { type: string; only?: 'host' | 'own'; at: number[]; rotation: number[] }[]>;

const BEAM_POINT = 'FGBeamAttachmentPoint';
/** Beams and pillars turn around the point they are on. */
const TURNABLE = [BEAM_POINT, 'APT_Pillar'];
/** These only turn right round, to face the other way (`mFlipSnappedDirection`). */
const FLIPS = 'APT_StorageBox';
/** How far the pointer may be from a point (mAttachmentPointSnapDistanceThreshold). */
const REACH = 500;
/** Connectors were saved 160 cm along a beam, so their steps are small. */
const CONNECTOR_STEP = 10;

const points = new Map<string, AttachmentPoint[]>();
function pointsOf(typePath: string): AttachmentPoint[] {
  let found = points.get(typePath);
  if (!found) {
    found = (parts[typePath] ?? []).map(({ at, rotation, ...point }) => ({
      ...point,
      at: vec(at[0]!, at[1]!, at[2]!),
      rotation: { x: rotation[0]!, y: rotation[1]!, z: rotation[2]!, w: rotation[3]! },
    }));
    points.set(typePath, found);
  }
  return found;
}

const X = vec(1, 0, 0);
const Z = vec(0, 0, 1);

/** The rotation that points X along one of the six axes, with Z up where possible. */
export function towards({ x, y, z }: Vec3): Quat {
  if (z) return { x: 0, y: -Math.sign(z) * Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
  return yawQuat(y ? y * 90 : x < 0 ? 180 : 0);
}

const roll = (degrees: number): Quat => {
  const { z, w } = yawQuat(degrees);
  return { x: z, y: 0, z: 0, w };
};

/** The rotation that points the part's own mounting axis along `out`, turned around it. */
export const mounted = (facing: Placement['facing'], out: Vec3, turn = 0): Quat => {
  const own = facing === 'z' ? Z : facing === 'y' ? vec(0, 1, 0) : X;
  return multiply(multiply(towards(out), roll(turn)), conjugate(towards(own)));
};

/** The face of a box that a point is on, or closest to, as the axis that points out of it. */
export function faceAt({ x, y, z }: Vec3, { min, max }: { min: Vec3; max: Vec3 }): Vec3 {
  const faces: [number, Vec3][] = [
    [max.x - x, X], [x - min.x, vec(-1, 0, 0)],
    [max.y - y, vec(0, 1, 0)], [y - min.y, vec(0, -1, 0)],
    [max.z - z, Z], [z - min.z, vec(0, 0, -1)],
  ];
  return faces.reduce((best, face) => (face[0] < best[0] ? face : best))[1];
}

const lengthOf = (beam: PlacedPart): number => solidOf(beam.typePath, beam.length)!.max.x;

/** How far along a beam something starts. Its ends win when they are near. */
function alongBeam(beam: PlacedPart, x: number, step: number): number {
  const end = lengthOf(beam);
  if (x < BEAM_SIZE / 2) return 0;
  return x > end - BEAM_SIZE / 2 ? end : closest(x, step);
}

/** Signs fit where the same edge is held and there is room for them. */
function signFits(typePath: string, own: AttachmentType, host: AttachmentType): boolean {
  const box = placementOf(typePath)?.clearance?.[0];
  if (own.sign !== host.sign || !box) return false;
  const [width = Infinity, height = Infinity] = host.max ?? [];
  return box.max.x - box.min.x <= width + 1 && box.max.z - box.min.z <= height + 1;
}

function fits(typePath: string, own: string, host: string): boolean {
  const [a, b] = [types[own] ?? {}, types[host] ?? {}];
  if (a.sign && b.sign) return signFits(typePath, a, b);
  return own === host || Boolean(a.with?.includes(host) || b.with?.includes(own));
}

/** The points a part offers while the pointer is on `local`. */
function offered(host: PlacedPart, local: Vec3, part: PlacedPart): AttachmentPoint[] {
  const known = pointsOf(host.typePath).filter(({ only }) => only !== 'own');
  const solid = solidOf(host.typePath, host.length);
  if (!solid || !known.some(({ type }) => type === BEAM_POINT)) return known;
  if (isBeam(host.typePath)) {
    // Beams start anywhere on another beam's centre line, and leave it from the side pointed at.
    if (isBeam(part.typePath)) {
      return [{ type: BEAM_POINT, at: vec(alongBeam(host, local.x, GRID), 0, 0), rotation: towards(faceAt(local, solid)) }];
    }
    return [...known, { type: BEAM_POINT, at: vec(lengthOf(host), 0, 0), rotation: towards(X) }];
  }
  // The point in the middle of a connector works on every side.
  const isConnector = known.every(({ only }) => only === 'host');
  return isConnector ? known.map((point) => ({ ...point, rotation: towards(faceAt(local, solid)) })) : known;
}

/** Where a part goes on another one's attachment points, nearest to the pointer first. */
export function attach(part: PlacedPart, host: PlacedPart, local: Vec3, others: readonly PlacedPart[]): Transform | undefined {
  const own = pointsOf(part.typePath).filter(({ only }) => only !== 'host');
  if (!own.length) return undefined;
  const reach = placementOf(part.typePath)?.attachReach ?? REACH;
  const wanted = part.transform.rotation;
  const base = host.transform;
  const spots = offered(host, local, part)
    .map((target) => ({ target, away: distance(target.at, local) }))
    .filter(({ away }) => away <= reach)
    .sort((a, b) => a.away - b.away)
    .flatMap(({ target }) => {
      const ways = own.filter((point) => fits(part.typePath, point.type, target.type)).flatMap((point) => {
        // Two joined points face each other.
        const facing = multiply(multiply(base.rotation, target.rotation), yawQuat(180));
        const upright = Math.abs(rotate(facing, X).z) > 0.99;
        const turns = !TURNABLE.includes(point.type) ? [0] : upright ? [0, 90, 180, 270] : [closest(yawOf(wanted), 90)];
        return turns.flatMap((turn) => {
          const rotation = multiply(multiply(facing, roll(turn)), conjugate(point.rotation));
          return [rotation, ...(point.type === FLIPS ? [multiply(yawQuat(180), rotation)] : [])].map((way) =>
            ({ ...part.transform, translation: sub(add(base.translation, rotate(base.rotation, target.at)), rotate(way, point.at)), rotation: way }));
        });
      });
      // The way round that is closest to how the part is turned now.
      return ways.length ? [ways.reduce((best, way) => (alike(way.rotation, wanted) > alike(best.rotation, wanted) + 1e-6 ? way : best))] : [];
    });
  const isFree = (spot: Transform): boolean =>
    isBeam(part.typePath) ||
    !others.some((other) => other.typePath === part.typePath && distance(other.transform.translation, spot.translation) < TOUCH_TOLERANCE);
  return spots.find(isFree) ?? spots[0];
}

/** 1 for the same rotation, 0 for the opposite one. */
const alike = (a: Quat, b: Quat): number => Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w);

/** Connectors in the middle of a beam, and signs, outlets, fans and supports on the faces of beams and pillars. */
export function mountOnPost(part: PlacedPart, host: PlacedPart, local: Vec3): Transform | undefined {
  const rules = placementOf(part.typePath);
  const solid = solidOf(host.typePath, host.length);
  const onBeam = isBeam(host.typePath);
  const mode = onBeam ? rules?.onBeams : familyOf(host.typePath) === 'pillar' ? rules?.onPillars : undefined;
  if (!rules || !solid || !mode) return undefined;
  const { translation: origin, rotation: base } = host.transform;
  const place = (at: Vec3, turned: Quat): Transform => ({
    ...part.transform,
    translation: add(origin, rotate(base, at)),
    rotation: multiply(base, turned),
  });
  const wheel = closest(yawOf(part.transform.rotation), isGranular(part.typePath) ? FINE_TURN : (rules.rotationStep ?? 90));
  if (mode === 'Center') return place(vec(alongBeam(host, local.x, CONNECTOR_STEP), 0, 0), yawQuat(wheel));

  const out = faceAt(local, solid);
  const up = rotate(base, out).z;
  if (mode === 'KeepUpright' ? Math.abs(up) > 0.01 : mode === 'Underneath' && up > -0.99) return undefined;
  const step = (value: number, min: number, max: number) => Math.min(max, Math.max(min, closest(value, GRID)));
  const { min, max } = solid;
  const at = vec(
    out.x ? (out.x > 0 ? max.x : min.x) : step(local.x, min.x, max.x),
    out.y ? (out.y * (max.y - min.y)) / 2 : onBeam ? 0 : step(local.y, min.y, max.y),
    out.z ? (out.z * (max.z - min.z)) / 2 : onBeam ? 0 : step(local.z, min.z, max.z),
  );
  if (rules.facing === 'z') return place(at, mounted('z', out, wheel));
  // Kept as upright as the face allows.
  const height = (turn: number) => rotate(multiply(base, mounted(rules.facing, out, turn)), Z).z;
  const turn = [0, 90, 180, 270].reduce((best, next) => (height(next) > height(best) + 0.01 ? next : best));
  return place(at, mounted(rules.facing, out, turn));
}

/** Whether the game holds two parts together at a beam's end or somewhere on its centre line. */
export function sharesBeam(a: PlacedPart, b: PlacedPart): boolean {
  return ([[a, b], [b, a]] as const).some(([beam, other]) => {
    if (!isBeam(beam.typePath)) return false;
    const { translation, rotation } = beam.transform;
    const isOn = (point: Vec3): boolean => {
      const { x, y, z } = rotate(conjugate(rotation), sub(point, translation));
      return Math.hypot(y, z) < TOUCH_TOLERANCE && x > -TOUCH_TOLERANCE && x < lengthOf(beam) + TOUCH_TOLERANCE;
    };
    const { translation: start, rotation: turn } = other.transform;
    return pointsOf(other.typePath).some(({ type, at }) => type === BEAM_POINT && isOn(add(start, rotate(turn, at))));
  });
}
