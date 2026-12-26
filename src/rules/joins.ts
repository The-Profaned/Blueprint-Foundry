import type { Vec3 } from '../blueprint/types';
import { slopedRailing } from '../catalog/railings';
import { className, familyOf, type Family } from './families';
import { add, conjugate, distance, multiply, rotate, sub, vec, yawOf, yawQuat } from './geometry';
import { BEAM_SIZE } from './limits';
import { placementOf, type Placement, type Side } from './placement';
import type { PlacedPart } from './types';

/** A place where one part fits against another, in the other part's own space. */
export interface Join {
  at: Vec3;
  /** Rotation of the part relative to the other one, in degrees. */
  turn: number;
  /** Where the player points to get it. */
  aim: Vec3;
}

/** How long a new beam is, in cm. */
const NEW_BEAM = 400;

/** How long stations and platforms are. */
export const PLATFORM = 1600;

/** Splitters and mergers stack 2 m apart, as saved blueprints have them. */
export const ATTACHMENT_STACK = 200;

const SIDES: readonly Side[] = ['front', 'right', 'back', 'left'];
const opposite = (value: number): number => (value + 180) % 360;
const quarters = (turn: number): number => (((Math.round(turn / 90) % 4) + 4) % 4);

/** A part seen from above, with the height of its walking surface along each side. */
interface Tile {
  halfDepth: number;
  halfWidth: number;
  /** Undefined where the surface slopes along that side. */
  level(side: Side): number | undefined;
  top: number;
  bottom: number;
  noSnapOn: readonly Side[];
}

/** The flat roofs don't name their height, but their clearance has it. */
function heightOf({ size, clearance }: Placement): number {
  const box = clearance?.[0];
  return size.height ?? (box ? box.max.z - box.min.z : 0);
}

/**
 * Corner ramps, from the corners of their models. Outer ones are high only at the back right,
 * inner ones low only at the back right. Upside down ones are flat on top.
 */
function cornerOf(typePath: string): 'outer' | 'inner' | undefined {
  const [, up, down, diagonal] = /^Build_Ramp_(?:(UpCorner)|(DownCorner)|Diagonal_8x\d_0(\d))/.exec(className(typePath)) ?? [];
  if (up || diagonal === '2') return 'outer';
  return down || diagonal === '1' ? 'inner' : undefined;
}

export const isSloped = (typePath: string): boolean =>
  Boolean(cornerOf(typePath) || placementOf(typePath)?.noSnapOn.includes('top'));

function tileOf(typePath: string, family: Family | undefined, placement: Placement): Tile | undefined {
  const { size, noSnapOn } = placement;
  const height = heightOf(placement);
  const elevation = size.elevation ?? 0;
  if (family === 'foundation') {
    // Sloped on top when nothing may stand on it. It goes down towards the front.
    const slope = noSnapOn.includes('top') ? elevation : 0;
    const corner = cornerOf(typePath);
    return {
      halfDepth: (size.depth ?? 800) / 2,
      halfWidth: (size.width ?? 800) / 2,
      level: (side) => {
        if (corner) return side === 'back' || side === 'right' ? undefined : corner === 'inner' ? height / 2 : -height / 2;
        if (!slope || side === 'back') return height / 2;
        return side === 'front' ? height / 2 - slope : undefined;
      },
      top: height / 2,
      bottom: -height / 2,
      noSnapOn,
    };
  }
  if (family === 'walkway') {
    // Goes up towards the front. The origin is at the bottom.
    const half = (size.size as number) / 2;
    return {
      halfDepth: half,
      halfWidth: half,
      level: (side) => (side === 'front' ? elevation : side === 'back' || !elevation ? 0 : undefined),
      top: elevation,
      bottom: 0,
      noSnapOn,
    };
  }
  return undefined;
}

const halfAlong = (tile: Tile, side: Side): number =>
  side === 'front' || side === 'back' ? tile.halfDepth : tile.halfWidth;
const halfAcross = (tile: Tile, side: Side): number =>
  side === 'front' || side === 'back' ? tile.halfWidth : tile.halfDepth;

/** Positions along an edge for a part that may be shorter than the edge. */
function slots(edge: number, own: number): number[] {
  const count = Math.max(1, Math.floor(edge / own + 0.01));
  return Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * own);
}

/** A point `out` cm beyond the middle of a tile's side, `along` cm along it. */
const beside = (side: number, out: number, along: number, z: number): Vec3 =>
  add(rotate(yawQuat(side * 90), vec(out, along, 0)), vec(0, 0, z));

function tileJoins(own: Tile, host: Tile, turn: number): Join[] {
  const quarter = quarters(turn);
  return SIDES.flatMap((side, i) => {
    const ownSide = SIDES[(i + 2 - quarter + 4) % 4]!;
    if (host.noSnapOn.includes(side) || own.noSnapOn.includes(ownSide)) return [];
    const [hostLevel, ownLevel] = [host.level(side), own.level(ownSide)];
    // Two slopes side by side line up as they are.
    const z = (hostLevel ?? host.top) - (ownLevel ?? own.top);
    const out = halfAlong(host, side) + halfAlong(own, ownSide);
    return slots(halfAcross(host, side) * 2, halfAcross(own, ownSide) * 2).map((along) => ({
      at: beside(i, out, along, z),
      turn: quarter * 90,
      aim: beside(i, halfAlong(host, side), along, hostLevel ?? host.top),
    }));
  });
}

/** Whichever of the two ways round is closer to how the part is turned now. */
function closestWay(turn: number, wanted: number, isTurned: boolean): number {
  const off = Math.abs((((wanted - turn) % 360) + 540) % 360 - 180);
  // Halfway between the two, turning around still has to make a difference.
  if (Math.abs(off - 90) < 1) return isTurned ? opposite(turn) : turn;
  return off < 90 ? turn : opposite(turn);
}

/** How far a tile climbs along the two sides that slope. Undefined for level ones and for corners. */
function climbOf(typePath: string): number | undefined {
  const { size, noSnapOn } = placementOf(typePath) ?? {};
  return familyOf(typePath) === 'foundation' && noSnapOn?.includes('top') && !cornerOf(typePath) ? size!.elevation : undefined;
}

/**
 * The sloped version of a railing that stands on the sloping side of a ramp or stairs, and how it is turned. It always
 * climbs towards its own +Y, so of the two ways round that a railing can have, one takes a right version turned around.
 */
export function onSlope({ typePath, transform }: Pick<PlacedPart, 'typePath' | 'transform'>, parts: readonly PlacedPart[]): Pick<PlacedPart, 'typePath' | 'transform'> | undefined {
  if (!slopedRailing(typePath, 100, 'left')) return undefined;
  for (const host of parts) {
    const climb = climbOf(host.typePath);
    if (!climb) continue;
    const { size } = placementOf(host.typePath)!;
    const toHost = conjugate(host.transform.rotation);
    const { x, y, z } = rotate(toHost, sub(transform.translation, host.transform.translation));
    if (distance(vec(x, Math.abs(y), z), vec(0, (size.width ?? 800) / 2, heightOf(placementOf(host.typePath)!) / 2 - climb)) > 1) continue;
    // Ramps climb towards their back.
    const turn = yawOf(multiply(toHost, transform.rotation));
    const isUp = Math.sin((turn * Math.PI) / 180) > 0;
    const sloped = slopedRailing(typePath, climb, isUp ? 'left' : 'right');
    if (sloped) return { typePath: sloped, transform: { ...transform, rotation: multiply(host.transform.rotation, yawQuat(90)) } };
  }
  return undefined;
}

function wallOnTile(ownPath: string, own: Placement, hostPath: string, host: Tile, turn: number, isTurned: boolean): Join[] {
  const climb = climbOf(hostPath);
  const isSloped = own.size.elevation !== undefined;
  const width = own.size.width ?? 800;
  const height = own.size.height ?? 0;
  return SIDES.flatMap((side, i) => {
    const across = halfAcross(host, side) * 2;
    const level = host.level(side) ?? host.bottom;
    // One sloped railing is as long as the ramp, also where two level ones would fit.
    const slopes = host.level(side) === undefined && (isSloped ? climb === own.size.elevation : climb && slopedRailing(ownPath, climb, 'left'));
    if (slopes) {
      const at = beside(i, halfAlong(host, side), 0, level);
      return [{ at, turn: isSloped ? 90 : closestWay(i * 90, turn, isTurned), aim: add(at, vec(0, 0, climb! / 2)) }];
    }
    const way = closestWay((i * 90) % 360, turn, isTurned);
    const half = halfAlong(host, side);
    // A garage door is wider than one foundation, and goes on over the next one.
    const over = (width - across) / 2;
    return (over > 1 ? [-over, over] : slots(across, width)).flatMap((along) => [
      { at: beside(i, half, along, level), turn: way, aim: beside(i, half, along, level) },
      // Hanging below the edge.
      ...(host.noSnapOn.includes('bottom') || height === 0
        ? []
        : [
            {
              at: beside(i, half, along, host.bottom - height),
              turn: way,
              aim: beside(i, half, along, host.bottom - 50),
            },
          ]),
    ]);
  });
}

function wallOnWall(own: Placement, host: Placement, turn: number, isTurned: boolean): Join[] {
  const [ownWidth, hostWidth] = [own.size.width ?? 800, host.size.width ?? 800];
  const [ownHeight, hostHeight] = [own.size.height ?? 400, host.size.height ?? 400];
  // A sloped railing's far end is higher up.
  const climb = host.size.elevation ?? 0;
  const foot = (end: number) => (end > 0 ? climb : 0);
  const joins: Join[] = [];
  const quarter = quarters(turn) * 90;
  for (const end of [-1, 1]) {
    if (quarter % 180 === 0) {
      joins.push({
        at: vec(0, (end * (hostWidth + ownWidth)) / 2, foot(end)),
        turn: quarter,
        aim: vec(0, (end * hostWidth) / 2, foot(end) + hostHeight / 2),
      });
      continue;
    }
    for (const out of [-1, 1]) {
      joins.push({
        at: vec((out * ownWidth) / 2, (end * hostWidth) / 2, foot(end)),
        turn: quarter,
        aim: vec(out * 25, (end * hostWidth) / 2, foot(end) + hostHeight / 2),
      });
    }
  }
  if (climb) return joins;
  const way = closestWay(0, turn, isTurned);
  // Tilted walls stand on their origin and end further out along +X.
  const hostLean = host.size.angularDepth ?? 0;
  const ownLean = (own.size.angularDepth ?? 0) * (way === 0 ? 1 : -1);
  for (const along of slots(hostWidth, ownWidth)) {
    joins.push(
      { at: vec(hostLean, along, hostHeight), turn: way, aim: vec(hostLean, along, hostHeight) },
      { at: vec(-ownLean, along, -ownHeight), turn: way, aim: vec(0, along, -50) },
    );
  }
  return joins;
}

/** Corner walls fill a tile, and go on from the ends of a wall along the tile's edge. */
function cornerOnWall(own: Placement, host: Placement, turn: number): Join[] {
  const half = (own.size.size as number) / 2;
  const width = host.size.width ?? 800;
  const height = host.size.height ?? 400;
  return [-1, 1].flatMap((end) =>
    [-1, 1].map((out) => ({
      at: vec(out * half, end * (width / 2 + half), 0),
      turn: quarters(turn) * 90,
      aim: vec(out * 25, (end * width) / 2, height / 2),
    })),
  );
}

function wallOnCorner(own: Placement, host: Placement, turn: number, isTurned: boolean): Join[] {
  const half = (host.size.size as number) / 2;
  const width = own.size.width ?? 800;
  const height = host.size.height ?? 400;
  return SIDES.flatMap((_, i) => {
    const way = closestWay((i * 90) % 180, turn, isTurned);
    return [-1, 1].map((end) => ({
      at: beside(i, half, end * (half + width / 2), 0),
      turn: way,
      aim: beside(i, half, end * half, height / 2),
    }));
  });
}

function above(own: Placement, host: Placement, turn: number, step: number): Join[] {
  const height = host.size.height ?? 400;
  return [
    { at: vec(0, 0, height), turn: Math.round(turn / step) * step, aim: vec(0, 0, height) },
    { at: vec(0, 0, -(own.size.height ?? 400)), turn: Math.round(turn / step) * step, aim: vec(0, 0, -50) },
  ];
}

const isRoofCorner = (typePath: string): boolean => /^Build_Roof_.*Corner/.test(className(typePath));

/** Roof corners fill a tile next to a roof or another corner, with level undersides. */
function roofCornerJoins(
  hostPath: string,
  host: Placement,
  hostTile: Tile | undefined,
  turn: number,
  ownTile: Tile | undefined,
): Join[] | undefined {
  const hostIsCorner = isRoofCorner(hostPath);
  if (!hostIsCorner && !hostTile && familyOf(hostPath) !== 'wall') return undefined;
  const quarter = quarters(turn) * 90;
  const half = 400;
  if (!hostIsCorner && !hostTile) {
    const height = host.size.height ?? 400;
    return [-1, 1].map((out) => ({ at: vec(out * half, 0, height), turn: quarter, aim: vec(out * 25, 0, height) }));
  }
  // Corners have their origin at the bottom, roofs in the middle.
  const hostBottom = hostTile?.bottom ?? 0;
  const ownBottom = ownTile?.bottom ?? 0;
  const top = hostBottom + (host.size.height ?? 0);
  return SIDES.map((_, i) => ({
    at: beside(i, half * 2, 0, hostBottom - ownBottom),
    turn: quarter,
    aim: beside(i, half, 0, (hostBottom + top) / 2),
  }));
}

/** How far up the next part goes when they stack, or undefined when they don't. */
export function stackHeight(typePath: string): number | undefined {
  const placement = placementOf(typePath);
  const family = familyOf(typePath);
  if (!placement) return undefined;
  if (family === 'beltAttachment') return ATTACHMENT_STACK;
  if (family !== 'stackable') return undefined;
  if (placement.size.stackHeight) return placement.size.stackHeight;
  if (Array.isArray(placement.size.size)) return placement.size.size[2];
  const tops = (placement.clearance ?? []).map((box) => box.max.z + box.translation.z);
  return tops.length ? Math.max(...tops) : undefined;
}

const stacksOn = (own: string, host: string): boolean => {
  const [a, b] = [placementOf(own), placementOf(host)];
  return own === host || (a?.hologram === b?.hologram && a?.hologram !== 'FGStackablePoleHologram' && (a?.hologram !== undefined || a?.native === b?.native));
};

const isRailing = (typePath: string): boolean => /Fence|Rail|Barrier/.test(className(typePath));

/** Every place where a part fits against another one. `turn` is its rotation relative to it. `isTurned` is whether the player has turned it around. */
export function joins(ownPath: string, hostPath: string, turn: number, isTurned = false): Join[] {
  const [own, host] = [placementOf(ownPath), placementOf(hostPath)];
  if (!own || !host) return [];
  const [family, hostFamily] = [familyOf(ownPath), familyOf(hostPath)];
  const [ownTile, hostTile] = [tileOf(ownPath, family, own), tileOf(hostPath, hostFamily, host)];

  if (ownTile && hostTile) return tileJoins(ownTile, hostTile, turn);

  if (family === 'stairs' && hostTile) {
    // Stairs start or end level with the surface next to them.
    const half = (own.size.size as number) / 2;
    const rise = (own.size.height ?? 200) / 2;
    return SIDES.flatMap((side, i) => {
      if (host.noSnapOn.includes(side)) return [];
      const edge = halfAlong(hostTile, side);
      const level = hostTile.level(side) ?? hostTile.top;
      return [rise, -rise].map((z) => ({
        at: beside(i, edge + half, 0, level + z),
        turn: quarters(turn) * 90,
        aim: beside(i, edge, 0, level + z),
      }));
    });
  }
  if (family === 'stairs' && hostFamily === 'stairs') {
    const half = (own.size.size as number) / 2;
    const rise = own.size.height ?? 200;
    return SIDES.flatMap((_, i) =>
      [rise, -rise].map((z) => ({
        at: beside(i, half * 2, 0, z),
        turn: quarters(turn) * 90,
        aim: beside(i, half, 0, z / 2),
      })),
    );
  }

  if (family === 'wall') {
    if (hostFamily === 'foundation' && hostTile) return wallOnTile(ownPath, own, hostPath, hostTile, turn, isTurned);
    if (hostFamily === 'wall') return wallOnWall(own, host, turn, isTurned);
    if (hostFamily === 'cornerWall') return wallOnCorner(own, host, turn, isTurned);
  }
  if (isRoofCorner(ownPath) || (isRoofCorner(hostPath) && family === 'foundation')) {
    const corners = roofCornerJoins(hostPath, host, hostTile, turn, ownTile);
    if (corners) return corners;
  }
  if (family === 'cornerWall') {
    if (hostFamily === 'wall') return cornerOnWall(own, host, turn);
    if (hostFamily === 'cornerWall') return above(own, host, turn, 90);
    if (hostFamily === 'foundation' && hostTile) {
      const at = vec(0, 0, hostTile.top);
      return host.noSnapOn.includes('top') ? [] : [{ at, turn: quarters(turn) * 90, aim: at }];
    }
  }
  if (family === 'foundation' && hostFamily === 'wall' && ownTile && !isRailing(hostPath)) {
    // A floor resting on the top edge of a wall.
    const height = host.size.height ?? 400;
    const lean = host.size.angularDepth ?? 0;
    const half = quarters(turn) % 2 ? ownTile.halfWidth : ownTile.halfDepth;
    return [-1, 1].map((out) => ({
      at: vec(lean + out * half, 0, height - ownTile.bottom),
      turn: quarters(turn) * 90,
      aim: vec(lean + out * 25, 0, height),
    }));
  }
  if (family === 'pillar' && hostFamily === 'pillar') {
    const [ownHeight, hostHeight] = [own, host].map((p) => (p.size.size as number[])[2]!) as [number, number];
    const out = (ownHeight + hostHeight) / 2;
    return [1, -1].map((way) => ({
      at: vec(0, 0, way * out),
      turn: quarters(turn) * 90,
      aim: vec(0, 0, (way * hostHeight) / 2),
    }));
  }
  if (family === 'platform' && hostFamily === 'platform') {
    // Stations and platforms meet at their track, 8 m from the middle, either way round.
    return [1, -1].map((end) => ({ at: vec(end * PLATFORM, 0, 0), turn: closestWay(0, turn, isTurned), aim: vec((end * PLATFORM) / 2, 0, 0) }));
  }
  if (stackHeight(hostPath) !== undefined && family === hostFamily && stacksOn(ownPath, hostPath)) {
    const z = stackHeight(hostPath)!;
    const step = own.gradual ? 45 : 90;
    return [{ at: vec(0, 0, z), turn: Math.round(turn / step) * step, aim: vec(0, 0, z) }];
  }
  return [];
}

/** The box that a part fills for pointing at it: its structural size, in its own space. Beams are as long as they say. */
export function solidOf(typePath: string, length = NEW_BEAM): { min: Vec3; max: Vec3 } | undefined {
  const placement = placementOf(typePath);
  if (!placement) return undefined;
  const { size } = placement;
  const height = heightOf(placement);
  switch (familyOf(typePath)) {
    case 'foundation': {
      const [x, y] = [(size.depth ?? 800) / 2, (size.width ?? 800) / 2];
      return { min: vec(-x, -y, -height / 2), max: vec(x, y, height / 2) };
    }
    case 'wall': {
      const y = (size.width ?? 800) / 2;
      return { min: vec(-25, -y, 0), max: vec((size.angularDepth ?? 0) + 25, y, height) };
    }
    case 'pillar': {
      const [x = 0, y = 0, z = 0] = (size.size as number[]).map((value) => value / 2);
      return { min: vec(-x, -y, -z), max: vec(x, y, z) };
    }
    case 'beam': {
      const half = BEAM_SIZE / 2;
      return { min: vec(0, -half, -half), max: vec(length, half, half) };
    }
    default: {
      const box = placement.clearance?.[0];
      return box && { min: add(box.min, box.translation), max: add(box.max, box.translation) };
    }
  }
}

/** How far junctions, pumps and valves stand off from what they are on, so that pipes on supports meet them. */
export const PIPE_HEIGHT = 175;

export function isPipeAttachment(typePath: string): boolean {
  const { native, hologram } = placementOf(typePath) ?? {};
  return native === 'FGBuildablePipelinePump' || hologram === 'FGPipelineJunctionHologram' || hologram === 'FGPipeHyperAttachmentHologram';
}

/** How far a part's origin sits above the floor it stands on. Undefined for parts not in the game's data. */
export function restHeight(typePath: string): number | undefined {
  const placement = placementOf(typePath);
  if (!placement) return undefined;
  const { size, hologram } = placement;
  // These heights are the ones in blueprints saved by the game.
  if (hologram === 'FGPipePartHologram') return 75;
  if (isPipeAttachment(typePath)) return PIPE_HEIGHT;
  switch (familyOf(typePath)) {
    case 'foundation': {
      // Double ramps reach further down than their height says.
      const box = placement.clearance?.[0];
      return box ? -(box.min.z + box.translation.z) : heightOf(placement) / 2;
    }
    case 'stairs':
      return heightOf(placement) / 2;
    case 'pillar':
      return (size.size as number[])[2]! / 2;
    case 'beltAttachment':
      return 100;
    default:
      return 0;
  }
}

/** How thick the floor is that a floor hole goes through (mSnappedBuildingThickness). Ramps aren't known. */
export function floorThickness(typePath: string): number | undefined {
  const solid = familyOf(typePath) === 'foundation' && !isSloped(typePath) ? solidOf(typePath) : undefined;
  return solid && solid.max.z - solid.min.z;
}
