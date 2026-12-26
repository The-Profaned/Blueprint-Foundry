import type { Quat, Vec3 } from '../blueprint/types';

/** An axis-aligned box in the part's own space, in cm, relative to its origin. */
export interface LocalBox {
  min: Vec3;
  max: Vec3;
}

/**
 * How a part is drawn. Shapes with `bounds` fill them.
 * - box and cylinder: the box around the real model, or the exact size the game snaps by
 *   for foundations and walls. Lifts give their bottom piece, and supports their first height.
 * - ramp: rises towards local -X, from `lowEdge` cm above the bottom to the top.
 * - beam: runs from the origin along local +X for the part's own mLength.
 * - spline: follows the part's own mSplineData; width and height give the cross-section.
 */
export type PartShape =
  | { kind: 'box'; bounds: LocalBox }
  | { kind: 'cylinder'; bounds: LocalBox }
  | { kind: 'ramp'; bounds: LocalBox; lowEdge: number }
  | { kind: 'beam'; width: number; height: number }
  | { kind: 'spline'; profile: 'belt' | 'pipe' | 'track'; width: number; height: number }
  | { kind: 'wire' };

export interface ItemAmount {
  /** Class path, for example /Game/FactoryGame/Resource/Parts/Cement/Desc_Cement.Desc_Cement_C */
  itemPath: string;
  /** Pieces, or cubic metres for a liquid or gas. */
  amount: number;
}

/**
 * One of the game's clearance boxes (mClearanceData), used for overlap checks.
 * min and max are in the box's own frame; translation, rotation and scale place
 * that frame relative to the part's origin.
 */
export interface ClearanceBox {
  type: 'default' | 'soft' | 'blockEverything';
  min: Vec3;
  max: Vec3;
  translation: Vec3;
  rotation: Quat;
  scale: Vec3;
  excludeForSnapping: boolean;
  /** The game's SoftClearanceResponse value, for example SCOR_IgnoreBothSoft. */
  softOverlap?: string;
}

/** A place where a belt, pipe, wire or similar attaches. It faces along +X of its rotation. */
export interface ConnectionPoint {
  /** Component name, exactly as saved in the blueprint. */
  name: string;
  kind: string;
  direction: 'input' | 'output' | 'any';
  position: Vec3;
  rotation: Quat;
  /** Power only: how many wires fit on this point. */
  maxWires?: number;
  /** Power only: takes at least 2 wires once the player has unlocked daisy chaining. */
  daisyChain?: boolean;
  /** Power only: for power tower lines instead of normal ones. */
  powerTower?: boolean;
  /** Power only: where wires visibly attach, if not at `position`. */
  wirePoints?: Vec3[];
  /** Power only: links parts that touch, and takes no wires. */
  hidden?: boolean;
  /** Holds a belt or pipe in place (poles and wall holes) without anything flowing through. */
  snapOnly?: boolean;
  /**
   * An end of a belt, lift, pipe or track. Its real place comes from the built part's own
   * shape, and `position` and `rotation` mean nothing.
   */
  moving?: boolean;
}

/** A component the game saves with a part, for example its power connection. */
export interface PartComponent {
  /** The last piece of the component's instanceName. The game ignores case in it. */
  name: string;
  typePath: string;
}

export interface MeshRef {
  /** The game's own path to the model, for example /Game/A/SM_B.SM_B. */
  path: string;
  translation: Vec3;
  rotation: Quat;
  scale: Vec3;
}

/** Power in MW. */
export interface PartPower {
  use?: number;
  /** Power made, at 100% clock speed. */
  production?: number;
  /** For machines whose use depends on the recipe and changes during a cycle. */
  variable?: { min: number; max: number };
  /** Use grows with clock speed to this power. */
  exponent?: number;
}

export interface MenuCategory {
  path: string;
  name: string;
  /** Lower comes first. */
  priority: number;
}

export type Unconfirmed = 'name' | 'shape' | 'meshBounds' | 'costLength';

export interface PartDef {
  /** Buildable class path, exactly as in SaveEntity.typePath. */
  typePath: string;
  name: string;
  category: string;
  shape: PartShape;
  /** Recipe class path, as stored in mBuiltWithRecipe. */
  recipePath?: string;
  /** Build cost. For spline parts, the cost per `costLength` cm. */
  cost?: ItemAmount[];
  costLength?: number;
  /**
   * True when the game stores the part with no components (foundations, walls).
   * Such a part can be created from its definition alone.
   */
  simple?: boolean;
  /** Missing means unknown; an empty array means the game has none. */
  clearance?: ClearanceBox[];
  /** Missing means unknown; an empty array means the game has none. */
  connections?: ConnectionPoint[];
  /** Every component the game saves with the part. Missing for simple parts. */
  components?: PartComponent[];
  /** The size the game itself records, in cm, for foundations, walls and similar. */
  size?: { width?: number; depth?: number; height?: number };
  power?: PartPower;
  /** Belts and lifts: the game's mSpeed, which is twice the items per minute. */
  speed?: number;
  /** Pipes: cubic metres per second. */
  flowLimit?: number;
  /** Beams and wires: longest length in cm. */
  maxLength?: number;
  /** Place in the build menu, as paths into `categories`. Missing when the menu doesn't offer it. */
  menu?: { category: string; subCategory?: string; priority: number };
  /** The game's own path to the menu picture. */
  icon?: string;
  /** The models that make up the part, placed relative to its origin. */
  meshes?: MeshRef[];
  /** Models repeated along belts, lifts, pipes, tracks and ladders. */
  segments?: {
    mesh?: string;
    bottom?: string;
    middle?: string;
    halfMiddle?: string;
    top?: string;
    ladder?: string;
  };
  /** Poles and supports: the model for each height in cm. */
  variations?: { height: number; mesh?: string }[];
  /** Class path of the game's placement preview. */
  hologram?: string;
  /** The C++ class behind the part, for example FGBuildableManufacturer. */
  nativeClass?: string;
  /**
   * Values that the game's files didn't settle:
   * - name: made from the class name, because no name was found.
   * - shape: from the clearance box or empty, because the part has no fixed model.
   * - meshBounds: one of the models couldn't be measured, so the box may be too small.
   * - costLength: assumed to be the length of one model segment.
   */
  unconfirmed?: Unconfirmed[];
}

export interface Item {
  path: string;
  name: string;
  form?: 'solid' | 'liquid' | 'gas';
  icon?: string;
}

/** A recipe that a machine or the workbench makes. Build costs are on PartDef instead. */
export interface Recipe {
  path: string;
  name: string;
  ingredients: ItemAmount[];
  products: ItemAmount[];
  /** Seconds, at 100% clock speed. */
  duration: number;
  /** Class paths of the machines that can make it. */
  producedIn: string[];
  /** Can also be made by hand, at a craft bench or equipment workshop. */
  byHand?: boolean;
  /** Power range in MW, for machines whose use depends on the recipe. */
  power?: { min: number; max: number };
}

export interface PartCatalog {
  /** Any building that can be in a blueprint, including ones the build menu doesn't offer. */
  get(typePath: string): PartDef | undefined;
  /** The parts in the build menu. */
  all(): readonly PartDef[];
}
