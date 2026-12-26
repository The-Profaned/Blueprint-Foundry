import type { PlacedPart, PlacementIssue } from './types';

const isFinite = (numbers: object): boolean => Object.values(numbers).every(Number.isFinite);

/** True when a position, curve or height isn't a real number, so nothing else can be checked. */
export const isBroken = ({ transform, spline = [], liftTop, length }: PlacedPart): boolean =>
  !(
    [transform, ...(liftTop ? [liftTop] : [])].every((t) => isFinite(t.translation) && isFinite(t.rotation)) &&
    spline.every((point) => Object.values(point).every(isFinite)) &&
    Number.isFinite(length ?? 0)
  );

export const checkSound = (part: PlacedPart): PlacementIssue[] =>
  isBroken(part) ? [{ partId: part.id, severity: 'error', message: "This part's position or shape is broken." }] : [];
