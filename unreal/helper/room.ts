import type { Blueprint } from '../../src/blueprint/types';

/** How wide the open area of area.ts is, in foundations. The low hills around the designer begin inside of it, but stay under its ground for most of the way. */
export const AREA = 150;

/** The open area. No designer is as large. */
export const isArea = ({ header }: Blueprint): boolean => (header.designerDimension?.x ?? 0) >= AREA;
