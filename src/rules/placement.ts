import type { ClearanceBox, ConnectionPoint, PartCatalog } from '../catalog/types';
import type { Quat, Vec3 } from '../blueprint/types';
import { vec } from './geometry';
import raw from './placement.json';

/** Sides of a part: front is +X, right is +Y, back is -X, left is -Y. */
export type Side = 'front' | 'right' | 'back' | 'left' | 'top' | 'bottom';

/** What the game's own files say about placing a part. Made by tools/game-files/extract.py. */
export interface Placement {
  /** The C++ class behind the part. */
  native: string;
  /** The C++ class that places it. */
  hologram?: string;
  rotationStep?: number;
  /** Can't stand alone. */
  mustSnap?: boolean;
  /** Turns in 45 degree steps on a floor. */
  gradual?: boolean;
  grid?: number;
  /** May cross the edge of the designer. */
  edge?: boolean;
  onWalls?: boolean;
  onFloor?: boolean;
  onFoundationSide?: boolean;
  onCeiling?: boolean;
  /** How far the part sinks into the side of a foundation. */
  inset?: number;
  /** Shift on a wall: outwards, sideways and up. */
  wallOffset?: readonly number[];
  /** How it goes on beams and pillars, when it can. */
  onBeams?: 'Center' | 'KeepUpright' | 'AllSides';
  onPillars?: 'Underneath' | 'KeepUpright' | 'AllSides';
  /** How far away an attachment point may be, when it isn't the usual 5 m. */
  attachReach?: number;
  /** The part's own axis that points out of the wall. X when missing. */
  facing?: 'x' | 'y' | 'z';
  size: Partial<Record<'width' | 'depth' | 'height' | 'elevation' | 'stackHeight' | 'angularDepth', number>> & {
    /** One number for square parts, three for pillars and shelves. */
    size?: number | number[];
  };
  noSnapOn: readonly Side[];
  /** Where nothing for walls and undersides goes on it. */
  noFittingsOn?: readonly Side[];
  /** Missing when the game works it out while building, as for belts and pipes. */
  clearance?: ClearanceBox[];
  connections: (ConnectionPoint & { tower?: boolean })[];
}

type Triple = [number, number, number];
interface RawPlacement extends Omit<Placement, 'size' | 'noSnapOn' | 'clearance' | 'connections'> {
  size?: Placement['size'];
  noSnapOn?: Side[];
  clearance?: {
    type: ClearanceBox['type'];
    min: Triple;
    max: Triple;
    at: Triple;
    rotation: number[];
    scale: Triple;
    excludeForSnapping?: boolean;
    softOverlap?: string;
  }[];
  connections?: {
    name: string;
    kind: string;
    direction: ConnectionPoint['direction'];
    at: Triple;
    rotation: number[];
    maxWires?: number;
    tower?: boolean;
  }[];
}

const source = raw as unknown as Record<string, RawPlacement>;
const cache = new Map<string, Placement | undefined>();

const toVec = ([x, y, z]: Triple): Vec3 => vec(x, y, z);
const toQuat = ([x = 0, y = 0, z = 0, w = 1]: number[]): Quat => ({ x, y, z, w });

function parse(typePath: string): Placement | undefined {
  const entry = source[typePath];
  if (!entry) return undefined;
  const { size = {}, noSnapOn = [], clearance, connections = [], ...rest } = entry;
  return {
    ...rest,
    size,
    noSnapOn,
    connections: connections.map(({ at, rotation, ...point }) => ({
      ...point,
      position: toVec(at),
      rotation: toQuat(rotation),
    })),
    ...(clearance && {
      clearance: clearance.map(({ min, max, at, rotation, scale, excludeForSnapping = false, ...box }) => ({
        ...box,
        excludeForSnapping,
        min: toVec(min),
        max: toVec(max),
        translation: toVec(at),
        rotation: toQuat(rotation),
        scale: toVec(scale),
      })),
    }),
  };
}

export function placementOf(typePath: string): Placement | undefined {
  if (!cache.has(typePath)) cache.set(typePath, parse(typePath));
  return cache.get(typePath);
}

/** The catalog's data comes from the player's own game, so it wins over the copy here. */
export const clearanceOf = (typePath: string, catalog: PartCatalog): ClearanceBox[] | undefined =>
  catalog.get(typePath)?.clearance ?? placementOf(typePath)?.clearance;

export const connectionsOf = (typePath: string, catalog: PartCatalog): ConnectionPoint[] =>
  catalog.get(typePath)?.connections ?? placementOf(typePath)?.connections ?? [];

export function connectionOf(typePath: string, name: string, catalog: PartCatalog): ConnectionPoint | undefined {
  // Unreal ignores case in names, and saved ones differ: the merger's "InPut3" is saved as "Input3".
  const wanted = name.toLowerCase();
  return connectionsOf(typePath, catalog).find((point) => point.name.toLowerCase() === wanted);
}

/** Their hologram has `mAllowGranularRotation`: with Ctrl, they turn in finer steps. */
export const isGranular = (typePath: string): boolean =>
  /\.Build_(StandaloneWidgetSign_\w+|ConveyorCeilingAttachment|SnowDispenser|WreathDecor)_C$/.test(typePath);
/** `mFineTuneRotationStep` of foundations, in degrees. That the others have the same is a guess. */
export const FINE_TURN = 5;
