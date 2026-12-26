import { Color as ThreeColor } from 'three';
import type { Color } from '../blueprint/settings';

// The game saves colours in linear light. The browser's colour picker works in sRGB.

export const toHex = ({ r, g, b }: Color): string => `#${new ThreeColor().setRGB(r, g, b).getHexString()}`;

export function fromHex(hex: string): Omit<Color, 'a'> {
  const { r, g, b } = new ThreeColor(hex);
  return { r, g, b };
}
