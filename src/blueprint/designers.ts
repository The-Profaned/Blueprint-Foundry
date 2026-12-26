import type { Blueprint } from './types';

export type DesignerMark = 1 | 2 | 3;

export interface Designer {
  mark: DesignerMark;
  name: string;
  /** Inside size along each axis, in 8 m foundations, as the blueprint header stores it. */
  foundations: number;
}

/** Sizes are mDimensions in the game's Build_BlueprintDesigner classes. */
export const DESIGNERS: readonly Designer[] = [
  { mark: 1, name: 'Blueprint Designer Mk.1', foundations: 4 },
  { mark: 2, name: 'Blueprint Designer Mk.2', foundations: 5 },
  { mark: 3, name: 'Blueprint Designer Mk.3', foundations: 6 },
];

export function designerByMark(mark: DesignerMark): Designer {
  return DESIGNERS.find((designer) => designer.mark === mark)!;
}

/** The smallest designer that holds the blueprint, or undefined if none does. */
export function designerOf(blueprint: Blueprint): Designer | undefined {
  // Blueprints from before the header had a size were all made in the Mk.1.
  const { x, y, z } = blueprint.header.designerDimension ?? { x: 4, y: 4, z: 4 };
  const needed = Math.max(x, y, z);
  return DESIGNERS.find(({ foundations }) => foundations >= needed);
}

/** Moves the blueprint to another designer. Parts keep their places, so a smaller one may not hold them. */
export function withDesigner(blueprint: Blueprint, mark: DesignerMark): Blueprint {
  const { foundations } = designerByMark(mark);
  const designerDimension = { x: foundations, y: foundations, z: foundations };
  return { ...blueprint, header: { ...blueprint.header, designerDimension } };
}
