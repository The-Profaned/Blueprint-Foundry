import type { Vec3 } from '../blueprint/types';
import flips from './data/flips.json';

/** A plane through a part, in its own space, that the part looks the same on both sides of. */
export interface LocalFlip {
  /** Unit vector across the plane. */
  normal: Vec3;
}

const DIAGONAL = Math.SQRT1_2;
const NORMALS: Record<string, Vec3> = {
  x: { x: 1, y: 0, z: 0 },
  y: { x: 0, y: 1, z: 0 },
  // Swaps x and y, and swaps them with both signs reversed. Corner ramps and corner walls need these.
  d: { x: DIAGONAL, y: -DIAGONAL, z: 0 },
  a: { x: DIAGONAL, y: DIAGONAL, z: 0 },
};

/**
 * One letter per plane, worked out from the installed game (1.2.5): the part's connections and
 * outer box match, or for parts without connections, its model does. A corner in a patterned
 * material uses the diagonal that its model matches best. Signs only match across x, because they have a front.
 */
const saved: Record<string, string> = flips;

/** They stand on one side of a track, and are mirrored with it. A signal then has its post on the other side, which mirror.ts sets. */
const ON_TRACKS = /\.Build_Railroad(BlockSignal|PathSignal|SwitchControl)_C$/;

/** The planes a part can be flipped across, best first. Undefined means it hasn't been worked out. */
export const flipsOf = (typePath: string): LocalFlip[] | undefined =>
  ON_TRACKS.test(typePath) ? [{ normal: NORMALS.y! }] : saved[typePath] === undefined ? undefined : [...saved[typePath]].map((letter) => ({ normal: NORMALS[letter]! }));

/** Parts the game has in a left and a right version, and the plane that turns one into the other. */
const pairs: [left: string, right: string, plane: string][] = [
  ['Stair/Build_Stairs_Left_01.Build_Stairs_Left_01_C', 'Stair/Build_Stairs_Right_01.Build_Stairs_Right_01_C', 'x'],
  ...['8x1', '8x2', '8x4'].map((size): [string, string, string] => [
    `Fence/Build_FenceRamp_${size}_L.Build_FenceRamp_${size}_L_C`,
    `Fence/Build_FenceRamp_${size}_R.Build_FenceRamp_${size}_R_C`,
    // Both climb towards +Y, with their thick side at +X on the left one and at -X on the right one.
    'x',
  ]),
];
const twins = new Map(
  pairs.flatMap(([left, right, plane]) => {
    const [a, b] = [`/Game/FactoryGame/Buildable/Building/${left}`, `/Game/FactoryGame/Buildable/Building/${right}`];
    const flip = { normal: NORMALS[plane]! };
    return [[a, { typePath: b, flip }] as const, [b, { typePath: a, flip }] as const];
  }),
);

/** The part that is this one's mirror image, for parts sold as a left and right pair. */
export const twinOf = (typePath: string): { typePath: string; flip: LocalFlip } | undefined => twins.get(typePath);
