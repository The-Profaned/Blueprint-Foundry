import { changeClass, tierFamilyOf } from '../augment/tiers';
import type { EditResult } from '../augment/result';
import type { Blueprint } from '../blueprint/types';
import { catalog } from '../catalog';
import { isWire } from '../rules/families';
import { removeParts } from './operations';

/** Lines of the same family can take each other's place: every mark of a belt, clean pipes and others, power lines and lights. */
const lineFamily = (typePath: string): string | undefined =>
  isWire(typePath) ? 'wire' : tierFamilyOf(typePath)?.id.replace('clean-', '');

/** Whether this line can be changed into another by pointing at it. */
export const hasMarks = (typePath: string): boolean => lineFamily(typePath) !== undefined;

/** A saved pipe names its flow indicator, which is a part of its own. */
function withoutIndicator(blueprint: Blueprint, pipe: string | undefined): Blueprint {
  const indicator = blueprint.objects.find(({ instanceName }) => instanceName === pipe)?.properties.mFlowIndicator?.value?.pathName;
  if (indicator === undefined) return blueprint;
  const { objects, ...rest } = removeParts(blueprint, new Set([indicator]));
  return {
    ...rest,
    objects: objects.map((object) => {
      if (object.instanceName !== pipe) return object;
      const { mFlowIndicator: _, ...properties } = object.properties;
      return { ...object, properties };
    }),
  };
}

/** Swaps a placed line for the one in hand (TryUpgrade). Undefined unless it is another one of the same family. */
export function upgradeLine(blueprint: Blueprint, typePath: string, partId: string | undefined): EditResult | undefined {
  const family = lineFamily(typePath);
  const placed = blueprint.objects.find(({ instanceName }) => instanceName === partId);
  if (!family || !placed || placed.typePath === typePath || lineFamily(placed.typePath) !== family) return undefined;
  const { name, recipePath } = catalog.get(typePath)!;
  if (recipePath === undefined) return undefined;
  const result = changeClass(blueprint, new Set([placed.instanceName]), { typePath, recipePath }, name);
  return tierFamilyOf(typePath)?.id === 'clean-pipe' ? { ...result, blueprint: withoutIndicator(result.blueprint, result.ids[0]) } : result;
}
