import type { Quat, Transform, Vec3 } from '../blueprint/types';
import type { LocalBox } from '../catalog/types';
import { attach, faceAt, mountOnPost, mounted, towards } from './attach';
import { familyOf, isBeam, isBelt, isFloorHole, isFoundation, isHypertube, isLift, isPipe, isTrack, isWire } from './families';
import {
  add, closest as toStep, conjugate, distance, limits, multiply, orientedBox, rotate, sub, vec, yawOf, yawQuat,
} from './geometry';
import { floorThickness, isPipeAttachment, PIPE_HEIGHT, isSloped, joins, restHeight, solidOf } from './joins';
import { BEAM_MAX_LENGTH, FINE_GRID, GRID } from './limits';
import { snapToLine } from './onLine';
import { FINE_TURN, isGranular, placementOf, type Side } from './placement';
import { snapSpecial } from './special';
import type { Need, PlacedPart, RulesContext } from './types';

export function rotationStep(typePath: string, fine = false): number {
  if (fine && (isFoundation(typePath) || isGranular(typePath))) return FINE_TURN;
  const placement = placementOf(typePath);
  return placement?.rotationStep ?? (placement?.gradual ? 45 : 90);
}

const toLocal = (part: PlacedPart, point: Vec3): Vec3 =>
  rotate(conjugate(part.transform.rotation), sub(point, part.transform.translation));
const toWorldPoint = (part: PlacedPart, point: Vec3): Vec3 =>
  add(part.transform.translation, rotate(part.transform.rotation, point));

/** How far the pointer may be from where two parts would meet. */
const REACH = 450;
/** Drawn models are a little off from the parts' structural size. */
const SURFACE = 15;
/** Foundations stack when the pointer is on the top or bottom quarter of their side (mSnapVerticalHitZoneRatio). */
const VERTICAL_ZONE = 0.25;

/** Pipe supports on a wall sit this much below its grid (`mWallSnapOffset`). */
const PIPE_DROP = 25;

/** The part under the pointer. */
function hostOf(point: Vec3, context: RulesContext): PlacedPart | undefined {
  const { partId } = context.hit ?? {};
  if (partId !== undefined) return context.parts.find((part) => part.id === partId);
  let best: PlacedPart | undefined;
  let bestTop = -Infinity;
  for (const part of context.parts) {
    if (distance(part.transform.translation, point) > (isBeam(part.typePath) ? BEAM_MAX_LENGTH + 100 : 1200)) continue;
    const solid = familyOf(part.typePath) && solidOf(part.typePath, part.length);
    if (!solid) continue;
    const { x, y, z } = toLocal(part, point);
    const { min, max } = solid;
    const inside =
      x > min.x - SURFACE && x < max.x + SURFACE && y > min.y - SURFACE && y < max.y + SURFACE &&
      z > min.z - SURFACE && z < max.z + SURFACE;
    // Where parts meet, the pointer is on the upper one.
    const top = part.transform.translation.z + max.z;
    if (inside && top > bestTop) [best, bestTop] = [part, top];
  }
  return best;
}

/** Ramps are level below, those that are upside down are not, and roofs with a slope have it on both sides. */
export function isLevelBelow(typePath: string): boolean {
  const { noSnapOn, size } = placementOf(typePath) ?? {};
  return !noSnapOn?.includes('bottom') && !(size?.elevation && /\.Build_Roof_/.test(typePath));
}

/** Whether a surface of a foundation that faces up or down is its level top or underside. `local` is in the foundation's own space. */
export function isLevelAt({ typePath }: PlacedPart, { min, max }: LocalBox, local: Vec3, up: number): boolean {
  // The curve of a quarter pipe faces up or down too, as does the whole underside of a sloping roof.
  if (/QuarterPipe/.test(typePath)) return Math.abs(up) > 0.99 && Math.abs(local.z - (up > 0 ? max.z : min.z)) < SURFACE;
  return up > 0 ? !isSloped(typePath) : isLevelBelow(typePath);
}

/**
 * The place pointed at, put on the level top, level underside or side of a foundation's structural size that the surface is.
 * The game's own shapes are up to 30 cm off from that size, and frames have bars inside it. Slopes keep the height.
 */
export function onFace(host: PlacedPart | undefined, point: Vec3, normal: Vec3 | undefined): Vec3 {
  const solid = host && isFoundation(host.typePath) && solidOf(host.typePath);
  if (!solid || !normal) return point;
  const { min, max } = solid;
  const local = toLocal(host, point);
  const out = rotate(conjugate(host.transform.rotation), normal);
  const { z: up } = out;
  const at = (z: number): Vec3 => toWorldPoint(host, { ...local, z });
  if (Math.abs(up) <= 0.7) {
    const axis = Math.abs(out.x) > Math.abs(out.y) ? 'x' : 'y';
    const side = (out[axis] > 0 ? max : min)[axis];
    if (Math.abs(local[axis] - side) < SURFACE) local[axis] = side;
    return at(isSloped(host.typePath) ? local.z : Math.min(max.z - 2, Math.max(min.z + 2, local.z)));
  }
  return isLevelAt(host, solid, local, up) ? at(up > 0 ? max.z : min.z) : point;
}

/** Whether `other` already stands where a part of the same kind would go, also when it is thicker or thinner. */
function fillsSame(own: LocalBox | undefined, at: Vec3, other: PlacedPart): boolean {
  const spot = other.transform.translation;
  if (Math.hypot(spot.x - at.x, spot.y - at.y) > 1) return false;
  const solid = solidOf(other.typePath);
  if (!own || !solid) return Math.abs(spot.z - at.z) < 1;
  return at.z + own.min.z < spot.z + solid.max.z - 1 && spot.z + solid.min.z < at.z + own.max.z - 1;
}

interface Spot {
  transform: Transform;
  away: number;
  /** Asked only of spots that matter, because it looks at every part. */
  isTaken(): boolean;
}

/** Every place next to `host` where the part fits, nearest to the pointer first. */
function spotsOn(host: PlacedPart, part: PlacedPart, point: Vec3, context: RulesContext): Spot[] {
  // Leaning hosts would hand their lean on.
  const { x: leanX, y: leanY } = host.transform.rotation;
  if (Math.hypot(leanX, leanY) > 0.01) return [];
  const family = familyOf(part.typePath);
  const turn = yawOf(multiply(conjugate(host.transform.rotation), part.transform.rotation));
  const local = toLocal(host, point);
  const own = solidOf(part.typePath);
  return joins(part.typePath, host.typePath, turn, Math.round(((yawOf(part.transform.rotation) % 360) + 360) % 360) % 360 >= 180)
    .map((join) => {
      const translation = toWorldPoint(host, join.at);
      const isTaken = () =>
        context.parts.some((other) => fillsSame(own, translation, other) && familyOf(other.typePath) === family);
      const rotation = multiply(host.transform.rotation, yawQuat(join.turn));
      return { transform: { ...part.transform, translation, rotation }, away: distance(join.aim, local), isTaken };
    })
    // Walls and stairs don't hang below the designer's floor.
    .filter(
      ({ transform }) =>
        (family !== 'wall' && family !== 'stairs') || transform.translation.z + (own?.min.z ?? 0) > -SURFACE,
    )
    .sort((a, b) => a.away - b.away);
}

/** Foundations stack from the upper or lower part of a side, and where every side in reach is taken. */
function stackFoundation(part: PlacedPart, host: PlacedPart, point: Vec3, onTop: boolean): Transform | undefined {
  const [own, other] = [solidOf(part.typePath), solidOf(host.typePath)];
  const [ownRules, otherRules] = [placementOf(part.typePath), placementOf(host.typePath)];
  if (!own || !other || !ownRules || !otherRules) return undefined;
  const { z } = toLocal(host, point);
  const height = other.max.z - other.min.z;
  const onSide = z < other.max.z - 1 && z > other.min.z + 1;
  const up = onTop || (onSide && z > other.max.z - height * VERTICAL_ZONE);
  // The low sides of ramps are all in the bottom quarter, and join.
  const down = !up && z < other.min.z + (isSloped(host.typePath) ? 1 : height * VERTICAL_ZONE);
  if (!up && !down) return undefined;
  const [facing, ownFacing] = up ? (['top', 'bottom'] as const) : (['bottom', 'top'] as const);
  if (otherRules.noSnapOn.includes(facing) || ownRules.noSnapOn.includes(ownFacing)) return undefined;

  const turn = toStep(yawOf(multiply(conjugate(host.transform.rotation), part.transform.rotation)), 90);
  const offset = up ? other.max.z - own.min.z : other.min.z - own.max.z;
  return {
    ...part.transform,
    translation: toWorldPoint(host, vec(0, 0, offset)),
    rotation: multiply(host.transform.rotation, yawQuat(turn)),
  };
}

const NO_LEAN: Quat = { x: 0, y: 0, z: 0, w: 1 };
/** These don't go on a leaning wall (`mCanSnapToAngularWalls`). */
const UPRIGHT_ONLY = /\.Build_(ConveyorPoleWall|ConveyorCeilingAttachment|ConveyorWallHole)_C$/;

/** From upright to the slope of a leaning wall. Undefined for walls that stand straight. */
function leanOf({ typePath }: PlacedPart): Quat | undefined {
  const { angularDepth = 0, height = 400 } = placementOf(typePath)?.size ?? {};
  if (!angularDepth) return undefined;
  const half = Math.atan2(angularDepth, height) / 2;
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
}

/** Wall outlets, signs, fans and similar on the face of a wall or the side of a foundation. Beams stick out of them. */
function mountOnSide(part: PlacedPart, host: PlacedPart, point: Vec3, normal: Vec3 | undefined): Transform | undefined {
  const rules = placementOf(part.typePath);
  const solid = solidOf(host.typePath);
  if (!rules || !solid) return undefined;
  const lean = familyOf(host.typePath) === 'wall' ? leanOf(host) : undefined;
  if (lean && UPRIGHT_ONLY.test(part.typePath)) return undefined;
  const local = lean ? rotate(conjugate(lean), toLocal(host, point)) : toLocal(host, point);
  const beam = isBeam(part.typePath);
  const refuses = (side: Side): boolean => placementOf(host.typePath)?.noFittingsOn?.includes(side) === true;
  let at: Vec3;
  let out: Vec3;
  if (familyOf(host.typePath) === 'wall') {
    // The origin sits in the middle of the wall, facing whoever builds it. Signs stand off from it.
    const [away = 0, , up = 0] = rules.wallOffset ?? [];
    const side = local.x < 0 ? -1 : 1;
    at = vec(side * away, toStep(local.y, GRID), toStep(local.z - up, GRID) + up);
    out = vec(side, 0, 0);
  } else if (familyOf(host.typePath) === 'foundation' && (rules.onFoundationSide || rules.onCeiling || beam)) {
    if (local.z > solid.max.z - 1) return undefined;
    // The slopes of most ramps take none.
    const up = normal ? rotate(conjugate(host.transform.rotation), normal).z : 0;
    if (!beam && Math.abs(up) > 0.7 && refuses(up > 0 ? 'top' : 'bottom')) return undefined;
    if (local.z < solid.min.z + 1) {
      // Hanging from the underside, sunk in as on the side. How signs and fans hang isn't known.
      if (refuses('bottom')) return undefined;
      if (!beam && !(rules.onCeiling && (rules.facing === 'z' || rules.inset))) return undefined;
      const spot = vec(toStep(local.x, GRID), toStep(local.y, GRID), solid.min.z + (rules.inset ?? 0));
      return mountedAt(part, host, spot, vec(0, 0, -1));
    }
    if (!beam && !rules.onFoundationSide) return undefined;
    out = faceAt({ ...local, z: 0 }, { min: { ...solid.min, z: -Infinity }, max: { ...solid.max, z: Infinity } });
    if (refuses(out.x ? (out.x > 0 ? 'front' : 'back') : out.y > 0 ? 'right' : 'left')) return undefined;
    const inset = rules.inset ?? 0;
    const z = toStep(local.z - solid.min.z, FINE_GRID) + solid.min.z;
    at = out.x
      ? vec(out.x * (solid.max.x - inset), toStep(local.y, GRID), z)
      : vec(toStep(local.x, GRID), out.y * (solid.max.y - inset), z);
  } else {
    return undefined;
  }
  return mountedAt(part, host, at, out, lean);
}

/** The wheel turns most things on a wall too. Conveyor fittings and floodlights stay upright (`mIsWallRotationAllowed`, and no step of their own). */
function mountedAt(part: PlacedPart, host: PlacedPart, at: Vec3, out: Vec3, lean = NO_LEAN): Transform {
  const { facing, rotationStep: step } = placementOf(part.typePath) ?? {};
  // What was turned with Ctrl stays so when the key is let go.
  const wheel = toStep(yawOf(part.transform.rotation), rotationStep(part.typePath, true));
  const turn = facing === 'z' || isBeam(part.typePath) || step ? wheel : 0;
  return {
    ...part.transform,
    translation: toWorldPoint(host, rotate(lean, at)),
    rotation: multiply(multiply(host.transform.rotation, lean), mounted(facing, out, turn)),
  };
}

/**
 * Pumps, valves and junctions on a wall. Pipes run along it, and the wheel turns them. That they go there is on the wiki.
 * How far out is a guess: as far as from a floor, which is where the wall supports hold a pipe.
 */
function hangOnWall(part: PlacedPart, host: PlacedPart, point: Vec3): Transform {
  const local = toLocal(host, point);
  const side = local.x < 0 ? -1 : 1;
  const at = vec(side * (solidOf(host.typePath)!.max.x + PIPE_HEIGHT), toStep(local.y, GRID), toStep(local.z + PIPE_DROP, GRID) - PIPE_DROP);
  const wheel = toStep(yawOf(part.transform.rotation), 45);
  return { ...part.transform, translation: toWorldPoint(host, at), rotation: multiply(host.transform.rotation, mounted('z', vec(side, 0, 0), wheel + 90)) };
}

const isSign = ({ typePath }: PlacedPart): boolean => placementOf(typePath)?.hologram === 'FGStandaloneSignHologram';

/** Against the edge of another sign that is nearest to the pointer, in one plane with it and in line with its middle. */
function besideSign(part: PlacedPart, host: PlacedPart, local: Vec3, context: RulesContext): Transform | undefined {
  const [own, other] = [part, host].map(({ typePath }) => {
    const box = boundsOf(typePath, context);
    // Without the frame, this is the sign's mWorldDimensions.
    return box && { x: toStep(box.max.x - box.min.x, 50), z: toStep(box.max.z - box.min.z, 50) };
  });
  if (!own || !other) return undefined;
  const isAside = other.x / 2 - Math.abs(local.x) < other.z / 2 - Math.abs(local.z);
  const offset = isAside ? vec((Math.sign(local.x) || 1) * (other.x + own.x) / 2, 0, 0) : vec(0, 0, (Math.sign(local.z) || 1) * (other.z + own.z) / 2);
  return { ...part.transform, translation: toWorldPoint(host, offset), rotation: host.transform.rotation };
}

function joinOther(part: PlacedPart, point: Vec3, context: RulesContext): Transform | undefined {
  const host = hostOf(point, context);
  if (host && [part, host].every(isSign)) return besideSign(part, host, toLocal(host, point), context);
  if (host) {
    const local = toLocal(host, point);
    const joined = snapToLine(part, host, point, rotationStep(part.typePath), context.parts) ?? snapSpecial(part, host, local, context.parts) ?? mountOnPost(part, host, local) ?? attach(part, host, local, context.parts);
    if (joined) return joined;
  }
  const family = familyOf(part.typePath);
  if (family === 'wallMount' || family === 'beam') return host && mountOnSide(part, host, point, context.hit?.normal);
  // Ceiling mounts.
  if (!family && host && isPipeAttachment(part.typePath) && familyOf(host.typePath) === 'wall' && !leanOf(host)) return hangOnWall(part, host, point);
  if (!family) return host && isFoundation(host.typePath) ? mountOnSide(part, host, point, context.hit?.normal) : undefined;

  if (host) {
    const top = solidOf(host.typePath)?.max.z ?? 0;
    const hostIsFloor = isFoundation(host.typePath);
    // Walkways go anywhere on top of a floor, and only join it from the side.
    if (family === 'walkway' && hostIsFloor && toLocal(host, point).z > top - 1) return undefined;
    if (family === 'foundation' && hostIsFloor) {
      const stacked = stackFoundation(part, host, point, false);
      if (stacked) return stacked;
    }
    const spots = spotsOn(host, part, point, context);
    if (family === 'foundation' && hostIsFloor && spots[0]?.isTaken()) {
      const stacked = stackFoundation(part, host, point, true);
      if (stacked) return stacked;
    }
    return (spots.find((spot) => !spot.isTaken()) ?? spots[0])?.transform;
  }

  let best: Spot | undefined;
  for (const other of context.parts) {
    if (!familyOf(other.typePath) || distance(other.transform.translation, point) > 1600) continue;
    for (const spot of spotsOn(other, part, point, context)) {
      if (spot.away < (best?.away ?? REACH) && !spot.isTaken()) best = spot;
    }
  }
  return best?.transform;
}

function boundsOf(typePath: string, context: RulesContext): LocalBox | undefined {
  const shape = context.catalog.get(typePath)?.shape;
  return shape && 'bounds' in shape ? shape.bounds : undefined;
}

/** From the part's origin down to its underside. */
function undersideOf(part: PlacedPart, context: RulesContext): number | undefined {
  const rest = restHeight(part.typePath);
  if (rest !== undefined) return -rest;
  // Parts the game's data doesn't have rest on the bottom of their drawn shape.
  const bounds = boundsOf(part.typePath, context);
  const { translation } = part.transform;
  return bounds && limits(orientedBox(bounds.min, bounds.max, part.transform)).min.z - translation.z;
}

/**
 * Parts stand on top of a flat foundation, also when the pointer is on its side. Ramps keep the pointed height.
 * Floor holes are built outwards from their origin, half the floor's thickness each way, so it is in the middle.
 */
function surfaceOf(floor: PlacedPart, part: PlacedPart, pointed: number): number {
  if (isFloorHole(part.typePath) && floorThickness(floor.typePath)) return 0;
  if (isSloped(floor.typePath) || placementOf(part.typePath)?.onCeiling) return pointed;
  return solidOf(floor.typePath)?.max.z ?? pointed;
}

/**
 * With Ctrl, a foundation on bare ground takes the game's world grid of 8 m. Here that is the designer's own, so that
 * foundations fill it from edge to edge, by their own depth and width.
 */
function onTiles(typePath: string, { translation, rotation }: Transform, size: Vec3): Vec3 {
  const { max } = solidOf(typePath)!;
  const isAcross = Math.abs(Math.sin((yawOf(rotation) * Math.PI) / 180)) > Math.SQRT1_2;
  const [x, y] = isAcross ? [max.y, max.x] : [max.x, max.y];
  const place = (value: number, half: number, whole: number) => toStep(value + whole / 2 - half, 2 * half) - whole / 2 + half;
  return vec(place(translation.x, x, size.x), place(translation.y, y, size.y), translation.z);
}

/** On a foundation the grid turns with it. Elsewhere it is the designer's own. */
function onGrid(part: PlacedPart, context: RulesContext): Transform {
  const { typePath, transform } = part;
  const step = context.fine ? FINE_GRID : (placementOf(typePath)?.grid ?? GRID);
  const underside = isLift(typePath) ? undefined : undersideOf(part, context);
  const { hit } = context;
  const floor = hit && hostOf(hit.point, context);
  if (floor && isFoundation(floor.typePath) && underside !== undefined) {
    const { x, y } = toLocal(floor, transform.translation);
    const z = surfaceOf(floor, part, toLocal(floor, hit.point).z);
    const turnStep = rotationStep(typePath, context.fine || isGranular(typePath));
    const turn = toStep(yawOf(multiply(conjugate(floor.transform.rotation), transform.rotation)), turnStep);
    return {
      ...transform,
      translation: toWorldPoint(floor, vec(toStep(x, step), toStep(y, step), z - underside)),
      rotation: multiply(floor.transform.rotation, yawQuat(turn)),
    };
  }
  const isTiled = context.fine && isFoundation(typePath) && !hit?.partId;
  const translation = isTiled ? onTiles(typePath, transform, context.designerSize) : transform.translation;
  if (isTiled && underside !== undefined && hit) return { ...transform, translation: { ...translation, z: hit.point.z - underside } };
  const x = toStep(translation.x, step);
  const y = toStep(translation.y, step);
  if (underside === undefined) return { ...transform, translation: vec(x, y, toStep(translation.z, step)) };
  const surface = hit ? hit.point.z : toStep(translation.z + underside, step);
  return { ...transform, translation: vec(x, y, surface - underside) };
}

/** What a part has to go on, by the class that places it. Snow dispensers and wreaths also lie on a floor. */
const NEEDS: Record<string, Need> = {
  FGWallAttachmentHologram: 'wall',
  FGPowerPoleWallHologram: 'wall',
  FGCeilingLightHologram: 'ceiling',
  FGCornerWallHologram: 'building',
  FGPassthroughHologram: 'building',
  FGPassthroughPipeHyperHologram: 'building',
  FGRailroadSignalHologram: 'track',
  FGRailroadAttachmentHologram: 'track',
  FGElevatorFloorStopHologram: 'elevator',
};

function needOf(typePath: string): Need | undefined {
  const own = placementOf(typePath);
  if (!own || own.onFloor) return undefined;
  if (familyOf(typePath) === 'platform') return own.mustSnap ? 'platform' : undefined;
  if (own.hologram === 'FGFloodlightHologram') return own.onWalls ? 'wall' : undefined;
  const need = NEEDS[own.hologram ?? ''];
  return need === 'wall' && !familyOf(typePath) ? 'ceiling' : need;
}

/** The steepest surface that a part stands on, in degrees (mMaxPlacementFloorAngle). */
const STEEPEST = 35;
const STEEPEST_TILE = 85;
/** Holograms that need no floor, or that find a place of their own on what is pointed at. */
const FLOORLESS = /^FG(Beam|ConveyorBelt|ConveyorLift|Elevator|ElevatorFloorStop|Pipe(line|line.+|Hyper.+|Part)|SplineBuildableSnap|Wire|Railroad.+|VehiclePath.+|WallAttachment|PowerPoleWall|CeilingLight|Passthrough.*|StandaloneSign|Ladder|StackableShelf|StorageBox|WaterPump|GeoThermal.+)Hologram$/;

/** Whether the part would stand on a surface that is too steep for it, and on nothing else. */
function isTooSteep(part: PlacedPart, context: RulesContext): boolean {
  const { normal, point } = context.hit!;
  const { hologram = '', onWalls } = placementOf(part.typePath) ?? {};
  if (!normal || onWalls || (FLOORLESS.test(hologram) && hologram !== 'FGPipelinePoleHologram')) return false;
  const most = isFoundation(part.typePath) || familyOf(part.typePath) === 'cornerWall' ? STEEPEST_TILE : STEEPEST;
  return normal.z < Math.cos((most * Math.PI) / 180) && !joinOther(part, point, context);
}

/** What is missing where the pointer is, for a part that the game doesn't let stand by itself. */
export function missingAt(part: PlacedPart, context: RulesContext): Need | undefined {
  const need = needOf(part.typePath);
  const { hit } = context;
  if (!hit) return undefined;
  if (!need) return isTooSteep(part, context) ? 'level' : undefined;
  const host = hostOf(hit.point, context);
  const isOn = isFloorHole(part.typePath) ? host && isFoundation(host.typePath) : joinOther(part, hit.point, context);
  return isOn ? undefined : need;
}

export function snap(part: PlacedPart, context: RulesContext): Transform {
  const { typePath, transform } = part;
  // These follow what they connect to, not the grid.
  if ([isBelt, isPipe, isHypertube, isTrack, isWire].some((is) => is(typePath))) return transform;
  if (!context.fine) {
    const underside = undersideOf(part, context) ?? 0;
    const point = context.hit?.point ?? add(transform.translation, vec(0, 0, underside));
    const joined = joinOther(part, point, context);
    if (joined) return joined;
  }
  const placed = onGrid(part, context);
  // Beams stand up from what is under them. With `fine` they can lie down.
  const stands = isBeam(typePath) && context.hit && !context.fine;
  return stands ? { ...placed, rotation: multiply(placed.rotation, towards(vec(0, 0, 1))) } : placed;
}
