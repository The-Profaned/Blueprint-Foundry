import type { SaveComponent, SaveEntity } from '../blueprint/types';
import type { Find } from './pieces';
import type { PartTemplate } from './operations';

/** The number of a foot of a machine, and how far above the machine the ground under it is, in cm. Below is negative. */
export type Foot = [number: number, ground: number];

const LEGS = /\.(FG)?FactoryLegs$/;

/** The feet that don't stand level with their machine. */
export function feetOf(part: SaveEntity, find?: Find): Foot[] {
  const legs = part.components.find(({ pathName }) => LEGS.test(pathName));
  const saved = legs && (find?.(legs.pathName) as SaveComponent | undefined)?.properties.mCachedFeetOffset;
  return (saved?.values ?? [])
    .map(({ properties: foot }: any): Foot => [foot.FeetIndex.value.value, foot.OffsetZ.value])
    .filter(([, ground]: Foot) => ground !== 0);
}

/** The game measures the ground once, when it builds the machine. Feet that aren't listed stay as they are. */
export function withFeet(template: PartTemplate, feet: readonly Foot[]): PartTemplate {
  const grounds = new Map(feet);
  const lower = (component: SaveComponent): SaveComponent => {
    if (!LEGS.test(component.instanceName) || !component.properties.mCachedFeetOffset) return component;
    const properties = structuredClone(component.properties);
    for (const { properties: foot } of properties.mCachedFeetOffset.values)
      foot.OffsetZ.value = grounds.get(foot.FeetIndex.value.value) ?? foot.OffsetZ.value;
    return { ...component, properties };
  };
  return { ...template, components: template.components.map(lower) };
}
