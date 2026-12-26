import type { Blueprint, SaveEntity } from '../blueprint/types';
import { colorSlotFor, type SwatchGroup } from '../blueprint/parts';
import { swatchPath, SWATCHES } from '../blueprint/swatches';
import { isPart } from './operations';

// A part refers to one of the world's colour swatches. The blueprint doesn't hold the colours
// themselves, so what a swatch looks like depends on the world the blueprint is built in.

/** The swatch a part is painted with, as a class path. */
export const swatchOf = (part: SaveEntity): string | undefined =>
  part.properties.mCustomizationData?.value?.properties?.SwatchDesc?.value?.pathName || undefined;

/** The finish on top of its colours, as a class path. */
export const finishOf = (part: SaveEntity): string | undefined =>
  part.properties.mCustomizationData?.value?.properties?.PaintFinishDesc?.value?.pathName || undefined;

/** This swatch keeps its colours on each part, which painting doesn't write yet. */
const needsOwnColors = (swatch: string) => swatch.includes('SwatchDesc_Custom.');

/** The swatches in use. */
export function swatchesIn(blueprint: Blueprint): string[] {
  const found = new Set(blueprint.objects.filter(isPart).map(swatchOf));
  return [...found].filter((swatch): swatch is string => swatch !== undefined && !needsOwnColors(swatch));
}

/** The game stores a metal finish as the swatch and again as the finish. */
const isFinish = (swatch: string) => swatch.includes('PaintFinishDesc_');

export function swatchName(swatch: string): string {
  const known = SWATCHES.find(({ id }) => id === swatch);
  if (known) return known.name;
  const finish = /PaintFinishDesc_([^.]+)\./.exec(swatch)?.[1];
  if (finish) return `${finish.replaceAll('_', ' ')} finish`;
  const name = /SwatchDesc_([^.]+)\./.exec(swatch)?.[1] ?? swatch;
  return name;
}

/** The game's files let nobody paint signs and power lines, although it saves a swatch for them too. */
export const takesPaint = (typePath: string): boolean => !/\/(SignDigital|PowerLine)\//.test(typePath);

/** What new parts of each group get in a new world, from the game's own list (mSwatchGroupDatum). */
export const FIRST_SWATCHES: Readonly<Record<SwatchGroup, string>> = {
  factory: swatchPath('Slot0'),
  foundation: swatchPath('Slot16'),
  concreteFoundation: swatchPath('Concrete'),
  coatedFoundation: swatchPath('Concrete'),
  concreteWall: swatchPath('Concrete'),
  pipe: swatchPath('Slot17'),
};

/** The part names its swatch by number too, and the two always agree in the game's files. */
function setSlot(part: SaveEntity, swatch: string): void {
  const slot = colorSlotFor(part.typePath, swatch);
  if (slot) part.properties.mColorSlot = slot;
  else delete part.properties.mColorSlot;
}

/** The part with the paint of another one, colors of its own included. */
export function withPaintOf(from: SaveEntity, part: SaveEntity): SaveEntity {
  const swatch = swatchOf(from);
  if (!swatch) return part;
  const painted = structuredClone(part);
  painted.properties.mCustomizationData = structuredClone(from.properties.mCustomizationData);
  setSlot(painted, swatch);
  return painted;
}

/** The part with a swatch. Returns the same part if it has no paint to change. */
export function withSwatch(part: SaveEntity, swatch: string): SaveEntity {
  const now = swatchOf(part);
  if (now === undefined || now === swatch || !takesPaint(part.typePath)) return part;
  const painted = structuredClone(part);
  const { properties } = painted.properties.mCustomizationData.value;
  properties.SwatchDesc.value.pathName = swatch;
  // Colours and a finish kept on the part belong to the swatch it had.
  delete properties.OverrideColorData;
  delete properties.PaintFinishDesc;
  if (isFinish(swatch))
    properties.PaintFinishDesc = { ...structuredClone(properties.SwatchDesc), name: 'PaintFinishDesc' };
  setSlot(painted, swatch);
  return painted;
}

/** Gives a part a swatch. Returns the same blueprint if the part has no paint to change. */
export function paintPart(blueprint: Blueprint, id: string, swatch: string): Blueprint {
  const part = blueprint.objects.find((object) => object.instanceName === id);
  if (!part || !isPart(part)) return blueprint;
  const painted = withSwatch(part, swatch);
  return painted === part ? blueprint : { ...blueprint, objects: blueprint.objects.map((object) => (object === part ? painted : object)) };
}
