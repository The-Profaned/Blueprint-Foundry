import type { Transform, Vec3 } from '../blueprint/types';
import type { PartCatalog } from '../catalog/types';

/** One point of a belt or pipe, in the part's own space, as in mSplineData. */
export interface SplinePoint {
  location: Vec3;
  arriveTangent: Vec3;
  leaveTangent: Vec3;
}

/** A named connection on a placed part. */
export interface ConnectionRef {
  partId: string;
  connection: string;
}

export interface PlacedPart {
  /** The entity's instanceName, so that saved connections can refer to it. */
  id: string;
  typePath: string;
  transform: Transform;
  /** Belts and pipes. */
  spline?: SplinePoint[];
  /** Beams: mLength. They run from their origin along +X. */
  length?: number;
  /** Ladders and elevators, from their origin up. */
  height?: number;
  /** Conveyor lifts: mTopTransform, relative to the lift's own transform. */
  liftTop?: Transform;
  /** Conveyor lifts from older saves: items go in at the far end. */
  liftReversed?: true;
  /** Lifts and pipes: which ends are in a floor hole. 0 is the input of a lift and the first point of a pipe. */
  holeEnds?: readonly (0 | 1)[];
  /** Power lines: the two connections the wire joins. */
  wire?: readonly [ConnectionRef, ConnectionRef];
  /** Belt and pipe connections made by this part's own connection points. */
  links?: readonly { own: string; to: ConnectionRef }[];
}

/** What the pointer is over, when the editor knows it. */
export interface PointerHit {
  point: Vec3;
  /** The part under the pointer. Missing means the designer's own floor. */
  partId?: string;
  /** The way the surface faces there. */
  normal?: Vec3;
}

export interface RulesContext {
  /** Every part in the blueprint, except the ones being placed or moved. */
  parts: readonly PlacedPart[];
  catalog: PartCatalog;
  /** Inside size of the designer in cm, for example 3200 x 3200 x 3200 for Mk.1. */
  designerSize: Vec3;
  hit?: PointerHit;
  /** True while Ctrl is held: half-metre steps, as the game's nudge has. */
  fine?: boolean;
}

export interface PlacementIssue {
  partId: string;
  /** error: the game refuses it. warning: the game allows it, or the rule isn't certain. */
  severity: 'error' | 'warning';
  message: string;
}

/** What some parts have to be built on. */
export type Need = 'wall' | 'ceiling' | 'building' | 'track' | 'platform' | 'elevator' | 'level';

export interface PlacementRules {
  /** Rotation step in degrees for this part, as the game's scroll wheel turns it. */
  rotationStep(typePath: string, fine?: boolean): number;
  /** Where the game would put the part, given where the pointer wants it. */
  snap(part: PlacedPart, context: RulesContext): Transform;
  /** What isn't there where the pointer is, for a part that can't be built without it. */
  missingAt(part: PlacedPart, context: RulesContext): Need | undefined;
  /** Everything about these parts that the game would refuse or warn about. */
  check(parts: readonly PlacedPart[], context: RulesContext): PlacementIssue[];
}
