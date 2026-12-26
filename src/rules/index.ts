import { checkOverlaps } from './clearance';
import { checkDesigner } from './designer';
import { checkLogistics } from './logistics';
import { missingAt, rotationStep, snap } from './snap';
import { checkSound, isBroken } from './sound';
import type { PlacementRules } from './types';

export { designerSize } from './designer';
export { toPlacedParts } from './fromBlueprint';
export { aside } from './aside';
export { guide, guideEnd, type Guide } from './guides';
export * as limits from './limits';
export { clearanceOf, connectionOf, placementOf, type Placement } from './placement';
export { isLiftAttachment, versionFor } from './onLift';
export { cutLine, lineSpot, nearestOn, rollOnLine, type LineSpot } from './onLine';
export { marksFor, type Mark, type Marks } from './marks';
export { outlines, type Outline } from './outlines';
export { floorThickness, onSlope, restHeight, solidOf, stackHeight } from './joins';
export type * from './types';

/** The game's building rules. docs/building-rules.md lists each one with its source. */
export const rules: PlacementRules = {
  rotationStep,
  snap,
  missingAt,
  check: (parts, context) => {
    const sound = parts.filter((part) => !isBroken(part));
    return [
      ...parts.flatMap(checkSound),
      ...sound.flatMap((part) => checkDesigner(part, context)),
      ...checkOverlaps(sound, context),
      ...checkLogistics(sound, context),
    ];
  },
};
