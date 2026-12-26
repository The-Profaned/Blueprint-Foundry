import { enumProperty } from '../blueprint/parts';
import type { Blueprint, SaveComponent, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { NO_ROTATION, subtract } from './math';
import { addPart, setWires, type PartTemplate } from './operations';
import type { RoutePoint } from './routes';
import { towerWires } from './towers';

// Adds new belts, pipes, rails, lifts and power lines, joined to the connectors they end on.
// All data the route doesn't decide is copied from a real part of the same kind.

export interface LineResult {
  blueprint: Blueprint;
  id: string;
}

/** Gives the new part its name, instead of the next free one in the blueprint. */
type NewName = (oldName: string) => string;

const upright = (translation: Vec3, rotation = NO_ROTATION): Transform => ({
  translation,
  rotation,
  scale3d: { x: 1, y: 1, z: 1 },
});

export const reference = (pathName: string) => ({ levelName: 'Persistent_Level', pathName });
const objectType = { name: 'ObjectProperty', children: [] };

/** Replaces one object in the blueprint with an edited copy. */
export function edit(blueprint: Blueprint, name: string, change: (object: SaveEntity | SaveComponent) => void): Blueprint {
  return {
    ...blueprint,
    objects: blueprint.objects.map((object) => {
      if (object.instanceName !== name) return object;
      const copy = structuredClone(object);
      change(copy);
      return copy;
    }),
  };
}

/** Joins two belt, pipe, hypertube or rail connectors to each other. */
export function join(blueprint: Blueprint, a: string, b: string): Blueprint {
  const link = (other: string) => (object: SaveEntity | SaveComponent) => {
    const { properties } = object;
    if (object.typePath.endsWith('FGRailroadTrackConnectionComponent')) {
      properties.mConnectedComponents = {
        type: 'ArrayProperty',
        name: 'mConnectedComponents',
        propertyTagType: { name: 'ArrayProperty', children: [objectType] },
        ...properties.mConnectedComponents,
        values: [...(properties.mConnectedComponents?.values ?? []), reference(other)],
      };
    } else {
      properties.mConnectedComponent = {
        type: 'ObjectProperty',
        name: 'mConnectedComponent',
        propertyTagType: objectType,
        ...properties.mConnectedComponent,
        value: reference(other),
      };
    }
  };
  return edit(edit(blueprint, a, link(b)), b, link(a));
}

/** The part's own connector for one end: ConveyorAny0, PipelineConnection1 and so on. */
export function endOf(blueprint: Blueprint, id: string, end: 0 | 1): string {
  const part = blueprint.objects.find((object) => object.instanceName === id) as SaveEntity;
  const found = part.components.find(({ pathName }) => new RegExp(`(ConveyorAny|Connection)${end}$`).test(pathName));
  if (!found) throw new Error(`${part.typePath} has no end ${end}`);
  return found.pathName;
}

/** The connectors the two ends attach to. A missing one leaves that end loose. */
export type Joins = readonly [string | undefined, string | undefined];

function joinEnds(blueprint: Blueprint, id: string, joins: Joins): Blueprint {
  joins.forEach((other, end) => {
    if (other) blueprint = join(blueprint, endOf(blueprint, id, end as 0 | 1), other);
  });
  return blueprint;
}

/** Adds a belt, pipe, hypertube or rail along a route given in blueprint space. */
export function addSpline(
  blueprint: Blueprint,
  template: PartTemplate,
  route: RoutePoint[],
  joins: Joins,
  newName?: NewName,
): LineResult {
  const origin = route[0]!.location;
  const added = addPart(blueprint, template, upright(origin), newName);
  const id = added.ids[0]!;
  const shaped = edit(added.blueprint, id, ({ properties }) => {
    const pattern = properties.mSplineData.values[0];
    properties.mSplineData.values = route.map(({ location, arriveTangent, leaveTangent }) => {
      const value = structuredClone(pattern);
      value.properties.Location.value = subtract(location, origin);
      value.properties.ArriveTangent.value = { ...arriveTangent };
      value.properties.LeaveTangent.value = { ...leaveTangent };
      return value;
    });
  });
  return { blueprint: joinEnds(shaped, id, joins), id };
}

/** Adds a lift. `top` is its other end, relative to `place`. */
export function addLift(
  blueprint: Blueprint,
  template: PartTemplate,
  place: Transform,
  top: Pick<Transform, 'translation' | 'rotation'>,
  joins: Joins,
  newName?: NewName,
): LineResult {
  const added = addPart(blueprint, template, place, newName);
  const id = added.ids[0]!;
  const shaped = edit(added.blueprint, id, ({ properties }) => {
    const saved = properties.mTopTransform.value.properties;
    saved.Translation.value = { ...top.translation };
    saved.Rotation.value = { ...top.rotation };
    delete properties.mIsReversed;
  });
  return { blueprint: joinEnds(shaped, id, joins), id };
}

/**
 * A lift that ends in the middle of a splitter or merger has no head there, so that end is marked as empty. Otherwise the
 * game draws one inside the splitter. `end` is the lift's connection there: a lift saved in reverse has the second at its origin.
 */
export const withoutHead = (blueprint: Blueprint, lift: string, end: 0 | 1): Blueprint =>
  edit(blueprint, lift, ({ properties }) => {
    const name = (end === 1) !== Boolean(properties.mIsReversed?.value) ? 'mOutputMeshDisplayMode' : 'mInputMeshDisplayMode';
    properties[name] = enumProperty(name, 'EFGBuildableConveyorLiftMeshDisplayMode', 'MDM_Empty');
  });

export interface WireEnd {
  id: string;
  position: Vec3;
}

/** Adds a power line between two power connectors. */
export function addWire(
  blueprint: Blueprint,
  template: PartTemplate,
  from: WireEnd,
  to: WireEnd,
  newName?: NewName,
): LineResult {
  const added = addPart(blueprint, template, upright(to.position), newName);
  const id = added.ids[0]!;
  let result = edit(added.blueprint, id, (wire) => {
    Object.assign(wire.specialProperties, { source: reference(from.id), target: reference(to.id) });
    setWires(wire as SaveEntity, towerWires(blueprint, from.id, to.id) ?? [[from.position, to.position]]);
  });
  for (const end of [from, to]) {
    result = edit(result, end.id, ({ properties }) => {
      const kept = (properties.mWires?.values ?? []).filter((ref: any) => ref.pathName);
      properties.mWires = {
        type: 'ArrayProperty',
        name: 'mWires',
        propertyTagType: { name: 'ArrayProperty', children: [objectType] },
        ...properties.mWires,
        values: [...kept, reference(id)],
      };
    });
  }
  return { blueprint: result, id };
}
