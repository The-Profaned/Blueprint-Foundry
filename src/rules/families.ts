import { placementOf } from './placement';

/** Short class name, for example Build_Foundation_8x1_01_C. */
export const className = (typePath: string): string => typePath.slice(typePath.lastIndexOf('.') + 1);

const named = (pattern: RegExp) => (typePath: string): boolean => pattern.test(className(typePath));

export const isBelt = named(/^Build_ConveyorBelt/);
export const isLift = named(/^Build_ConveyorLift(?!Hole)/);
export const isPipe = named(/^Build_Pipeline(MK2|_)/i);
export const isHypertube = named(/^Build_PipeHyper_C$/);
export const isTrack = named(/^Build_RailroadTrack/);
export const isSwitchControl = named(/^Build_RailroadSwitchControl_C$/);
export const isFloorHole = named(/^Build_FoundationPassthrough_/);
export const isWire = named(/^Build_(PowerLine|XmassLightsLine)/);

/** Never allowed in a Blueprint Designer, whatever its size. */
export const isForbiddenInDesigner = named(
  /^Build_(TradingPost|HubTerminal|SpaceElevator|MinerMk|MinerMK|WaterPump|OilPump|FrackingSmasher|FrackingExtractor|GeneratorGeoThermal|BlueprintDesigner)/,
);

/** Parts that join the same way. */
export type Family =
  | 'foundation'
  | 'wall'
  | 'cornerWall'
  | 'walkway'
  | 'stairs'
  | 'pillar'
  | 'beam'
  | 'stackable'
  | 'beltAttachment'
  | 'wallMount'
  | 'ladder'
  | 'elevator'
  | 'elevatorStop'
  | 'ceilingLight'
  | 'platform'
  | 'bufferStop'
  | 'signal';

const HOLOGRAMS: Record<string, Family> = {
  FGFoundationHologram: 'foundation',
  FGRampHologram: 'foundation',
  FGWallHologram: 'wall',
  FGFenceHologram: 'wall',
  FGCornerWallHologram: 'cornerWall',
  FGWalkwayHologram: 'walkway',
  FGStairHologram: 'stairs',
  FGPillarHologram: 'pillar',
  FGBeamHologram: 'beam',
  FGStackablePoleHologram: 'stackable',
  FGStackableShelfHologram: 'stackable',
  FGStackableStorageHologram: 'stackable',
  FGConveyorAttachmentHologram: 'beltAttachment',
  FGLadderHologram: 'ladder',
  FGElevatorHologram: 'elevator',
  FGElevatorFloorStopHologram: 'elevatorStop',
  FGCeilingLightHologram: 'ceilingLight',
  FGTrainStationHologram: 'platform',
  FGRailroadAttachmentHologram: 'bufferStop',
  FGRailroadSignalHologram: 'signal',
};

export function familyOf(typePath: string): Family | undefined {
  const placement = placementOf(typePath);
  if (placement?.onWalls) return 'wallMount';
  // The files don't name the hologram of fluid buffers, FGPipeReservoirHologram. They stack like storage containers.
  if (placement?.native === 'FGBuildablePipeReservoir') return 'stackable';
  return HOLOGRAMS[placement?.hologram ?? ''];
}

export const isBeam = (typePath: string): boolean => familyOf(typePath) === 'beam';
export const isFoundation = (typePath: string): boolean => familyOf(typePath) === 'foundation';

/** May cross the edge of the designer: foundations, walls, pillars, beams, walkways, belts and most poles. */
export const mayCrossEdge = (typePath: string): boolean => placementOf(typePath)?.edge ?? false;
