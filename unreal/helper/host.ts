import type { Note } from '../../src/augment';
import type { Blueprint, SaveEntity } from '../../src/blueprint/types';
import type { ItemAmount } from '../../src/catalog';
import type { PartLibrary } from '../../src/editor/library';
import type { Foot } from '../../src/editor/feet';
import type { RulesContext } from '../../src/rules';
import type { Sign } from './signs';

/** Numbers in the order Unreal's own vectors and quaternions take them. */
export interface Placed {
  id: string;
  type: string;
  /** Which entry of `shapes` is the part's plain shape. The pointer hits it, and it is drawn when there are no pieces. */
  shape: string;
  at: number[];
  /** The models that make up the part, in its own space. Missing when the models folder has none for it. */
  pieces?: PlacedPiece[];
  /** Class path of the swatch or metal finish it is painted with. Missing for parts without paint. */
  swatch?: string;
  /** Class path of the finish on top of the swatch's colors. Missing for plain paint. */
  finish?: string;
  /** What it shows, for a sign. */
  sign?: Sign;
  /** Names that the game writes on it. `at` is x, y and z in the part's own space and the way it faces in degrees, `size` is in cm. */
  labels?: { text: string; at: number[]; size: number[] }[];
  /**
   * The buttons in an elevator's cabin. `at` is a place and a rotation in the part's own space, `icon` is -1 without one, in `color`.
   * Each goes to a `stop`, which is at a `height` in cm and has a `name`.
   */
  buttons?: { at: number[]; light: number[]; icon: number; color: number[]; stop?: string; height?: number; name?: string }[];
  /** Up to three numbers that its materials show: the priorities of a merger's inputs, how far a door is open in cm and whether it is locked, or the arrow of a railway switch. */
  state?: number[];
  /** Its door is always closed, so that stops the player too. */
  solid?: true;
  /** How fast a belt moves what is on it, in cm/s. */
  speed?: number;
  /** The feet of a machine under which the ground isn't level with it: the number of each, and how far above the machine the ground is there. */
  feet?: Foot[];
  /** Pitch, yaw and roll in degrees of the piece whose angle the player sets, such as a floodlight's lamp. */
  turn?: number[];
}

/** `model` is a file in the models folder. It stands `at` a place, or its length along X follows a `bend`. */
export type PlacedPiece = { model: string } & (
  /** `places` are all where it can stand, best first, when something may be in its way. */
  | { at: number[]; places?: number[][] }
  /** Start, its tangent, end, its tangent, up: what a spline mesh takes. */
  | { bend: number[] }
);

/** Corners of triangles as x, y, z in cm, in the part's own space. */
export type Shapes = Record<string, number[]>;

/** What changed. Unreal draws exactly this and keeps no blueprint of its own. */
export interface Change {
  added: Placed[];
  removed: string[];
  /** Each shape is sent once. */
  shapes: Shapes;
}

export interface Status {
  canUndo: boolean;
  canRedo: boolean;
  /** True when there is something to save. */
  isChanged: boolean;
}

/** What an edit can tell the player besides the change itself. */
export interface Told {
  /** The parts to have selected now. Missing means that the selection stays. */
  selected?: string[];
  /** What was done, or '' if nothing was. */
  done?: string;
  notes?: Note[];
  /** What to show the player for a moment. */
  message?: string;
  /** Mirroring stopped at some parts, and could go ahead without them. */
  canSkip?: boolean;
}

export type Changed = { is: 'changed' } & Change &
  Status &
  Told & {
    /** The size of the designer in cm, when it isn't what it was. */
    room?: number[];
    /** An undo or redo. The player builds and dismantles nothing then, so there are no effects. */
    isReplay?: true;
    /** What the new parts cost, which the game throws at them, and which tells how long it takes to build them. */
    cost?: ItemAmount[];
  };
/** `path` is empty for a new blueprint. `isArea` is the open area, which can't be saved. `savePath` is where work that was brought back was last saved to. */
export type Opened = { is: 'opened'; name: string; path: string; room: number[]; message?: string; savePath?: string; isArea?: true } & Change & Status;

/**
 * What a file with calls can use. Each file exports a function that takes the host and returns
 * its calls by name, and session.ts lists those functions.
 */
export interface Host {
  /** The open blueprint. Throws if there is none, with a message for the player. */
  readonly blueprint: Blueprint;
  /** What it was last saved as. */
  readonly name: string;
  readonly isOpen: boolean;
  readonly isChanged: boolean;
  readonly library: PartLibrary;
  /** Every part in the open blueprint, as the rules see it, and the size of the designer. */
  context(): RulesContext;
  /** Reads a blueprint without opening it. */
  read(path: string): Promise<Blueprint>;
  /** Names a blueprint that was never saved. Any other gets its name by saving. */
  rename(name: string): void;
  /** Leaves the open blueprint for another one. */
  start(blueprint: Blueprint, path?: string): Opened;
  /**
   * Makes a change that can be undone, and answers with it. The same blueprint adds no step.
   * `from` is what was selected before the edit, for undo to go back to.
   */
  commit(next: Blueprint, told?: Told & { from?: string[] }): Changed;
  /** Runs after the open blueprint became another one: opened, which `isOpened` tells, edited, undone or redone. */
  watch(callback: (isOpened: boolean) => void): void;
  /**
   * How Unreal draws a part, placed or only shown. Its triangles go to `into`, unless Unreal has them already.
   * `blueprint` is the one that the part is in, if that isn't the open one. A lift looks up there what it is joined to.
   */
  placed(part: SaveEntity, into: Shapes, blueprint?: Blueprint): Placed;
}

/** Calls by name. Unreal sends the name as `do`, with the call's other fields beside it. */
export type Calls<Reply> = Record<string, (request: any) => Reply | Promise<Reply>>;
