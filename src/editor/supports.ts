import type { Blueprint, Quat, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { catalog, type ConnectionPoint } from '../catalog';
import { rules, type RulesContext } from '../rules';
import { faceAt } from '../rules/attach';
import { familyOf } from '../rules/families';
import { conjugate } from '../rules/geometry';
import { isSloped, solidOf } from '../rules/joins';
import { placementOf } from '../rules/placement';
import { isLevelAt, isLevelBelow } from '../rules/snap';
import { markOf, TIER_FAMILIES, tierFamilyOf } from '../augment/tiers';
import type { DrawAim, DrawKind } from './drawing';
import { add, distance, multiply, NO_ROTATION, rotate, toLocal } from './math';
import { isPart, type PartTemplate } from './operations';

// The poles and wall fittings that the game puts up under the loose ends of a line.

type Surface = 'floor' | 'wall' | 'ceiling';

const FACTORY = '/Game/FactoryGame/Buildable/Factory/';
const POLES = ['pole', 'outlet', 'double-outlet'];
const path = (folder: string, name: string) => `${FACTORY}${folder}/Build_${name}.Build_${name}_C`;

/** What each hologram builds (mDefaultConveyorPoleRecipe and the like). Pipes have none for ceilings, where their wall support fits. */
const SUPPORTS: Partial<Record<DrawKind, Record<Surface, string>>> = {
  belt: {
    floor: path('ConveyorPole', 'ConveyorPole'),
    wall: path('ConveyorPoleWall', 'ConveyorPoleWall'),
    ceiling: path('ConveyorPoleWall', 'ConveyorCeilingAttachment'),
  },
  pipe: {
    floor: path('PipelineSupport', 'PipelineSupport'),
    wall: path('PipelineSupportWall', 'PipelineSupportWall'),
    ceiling: path('PipelineSupportWall', 'PipelineSupportWall'),
  },
  hyper: {
    floor: path('PipeHyperSupport', 'PipeHyperSupport'),
    wall: path('HyperTubeWallSupport', 'HyperTubeWallSupport'),
    ceiling: path('HyperTubeWallSupport', 'HyperTubeWallSupport'),
  },
  power: {
    floor: path('PowerPoleMk1', 'PowerPoleMk1'),
    wall: path('PowerPoleWall', 'PowerPoleWall'),
    ceiling: path('PowerPoleWall', 'PowerPoleWall'),
  },
};

/** A pole at the end of a power line is of the same mark as the pole or outlet that the line comes from, and an outlet is as double. */
function powerSupport(surface: Surface, first: SaveEntity | undefined): string {
  const family = first && tierFamilyOf(first.typePath);
  const mark = family && POLES.includes(family.id) ? markOf(first.typePath)! : 1;
  const wanted = surface === 'floor' ? 'pole' : family?.id === 'double-outlet' ? 'double-outlet' : 'outlet';
  return TIER_FAMILIES.find(({ id }) => id === wanted)!.tiers.find((tier) => tier.mark === mark)!.typePath;
}

/** A support for a loose end, before the line has decided which way it faces. */
export interface Stand {
  /** Missing when the support already stands there. */
  template?: PartTemplate;
  at: Transform;
  /** Points out of the surface. */
  out: Vec3;
  /** Whether it turns to face along the line. Otherwise the line runs the way the support faces. */
  follows: boolean;
  /** Where the line is held, in the support's own space. */
  point: ConnectionPoint;
  /** Heights it comes in. Empty for those that come in one size. */
  heights: number[];
  height: number;
}

const X: Vec3 = { x: 1, y: 0, z: 0 };
const UP: Vec3 = { x: 0, y: 0, z: 1 };
const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const NO_SCALE = { x: 1, y: 1, z: 1 };

function around(axis: Vec3, degrees: number): Quat {
  const half = (degrees * Math.PI) / 360;
  const sin = Math.sin(half);
  return { x: axis.x * sin, y: axis.y * sin, z: axis.z * sin, w: Math.cos(half) };
}

export const heightsOf = (typePath: string): number[] => catalog.get(typePath)?.variations?.map(({ height }) => height) ?? [];

const pointsOf = (typePath: string, kind: DrawKind): ConnectionPoint[] =>
  catalog.get(typePath)?.connections?.filter((point) => point.kind === kind && !point.hidden && (kind === 'power' || point.snapOnly)) ?? [];
const pointOf = (typePath: string, kind: DrawKind): ConnectionPoint | undefined => pointsOf(typePath, kind)[0];

/** How near the middle of a hole in a wall the pointer has to be. The holes are 2 m apart. */
const HOLE_REACH = 100;

/** The hole that is pointed at in a wall that has some of its own. Elsewhere it is still a wall. */
function holeIn(wall: SaveEntity, kind: DrawKind, at: Vec3): ConnectionPoint | undefined {
  const local = toLocal(wall.transform, at);
  const away = ({ position: { y, z } }: ConnectionPoint) => Math.hypot(local.y - y, local.z - z);
  return pointsOf(wall.typePath, kind).filter((point) => away(point) < HOLE_REACH).sort((a, b) => away(a) - away(b))[0];
}

/** The way out of the surface that is pointed at, which faces `normal` when that is known. Undefined where nothing can be put up. */
export function surfaceAt(point: Vec3, partId: string | undefined, context: RulesContext, normal?: Vec3): Vec3 | undefined {
  const host = context.parts.find(({ id }) => id === partId);
  const family = host && familyOf(host.typePath);
  const solid = host && solidOf(host.typePath, host.length);
  const local = host && toLocal(host.transform, point);
  if (!host || !local || !solid || !family || !['foundation', 'wall', 'pillar', 'beam'].includes(family)) {
    // The upright sides of a machine are too steep to stand on.
    const shape = host && catalog.get(host.typePath)?.shape;
    if (!local || shape?.kind !== 'box' || local.z > shape.bounds.max.z - 1) return UP;
    const { min, max } = shape.bounds;
    const inside = Math.min(local.x - min.x, max.x - local.x, local.y - min.y, max.y - local.y);
    return Math.abs(inside) < 1 ? undefined : UP;
  }
  const { min, max } = solid;
  const DOWN: Vec3 = { x: 0, y: 0, z: -1 };
  const up = normal && rotate(conjugate(host.transform.rotation), normal).z;
  const sides = { min: { ...min, z: -Infinity }, max: { ...max, z: Infinity } };
  let out: Vec3;
  if (family === 'pillar' || family === 'beam') out = faceAt(local, solid);
  else if (family === 'foundation' && up !== undefined) {
    // No pole stands under a slope or curve. Whether something hangs from one isn't known.
    if (up < -0.7 && !isLevelAt(host, solid, local, up)) return undefined;
    out = Math.abs(up) <= 0.7 ? faceAt(local, sides) : up > 0 ? UP : DOWN;
  } else if (isSloped(host.typePath)) {
    const isSide = Math.min(max.x - Math.abs(local.x), max.y - Math.abs(local.y)) < 1;
    out = isSide ? faceAt(local, sides) : local.z < min.z + 1 && isLevelBelow(host.typePath) ? DOWN : UP;
  } else if (local.z > max.z - 1) out = UP;
  else if (family === 'wall') {
    // Where fittings would go on a leaning wall isn't known.
    if (placementOf(host.typePath)?.size.angularDepth) return undefined;
    out = { x: local.x < 0 ? -1 : 1, y: 0, z: 0 };
  } else out = local.z < min.z + 1 ? DOWN : faceAt(local, sides);
  return rotate(host.transform.rotation, out);
}

/** A support that already stands where the pointer is, or would be put up a second time. */
function standing(blueprint: Blueprint, kind: DrawKind, typePath: string, at: Vec3, partId?: string): Stand | undefined {
  if (kind === 'power') return undefined;
  const held = (part: SaveEntity) => (familyOf(part.typePath) === 'wall' ? holeIn(part, kind, at) : pointOf(part.typePath, kind));
  const isHeld = (part: SaveEntity) =>
    part.instanceName === partId ? held(part) : part.typePath === typePath && distance(part.transform.translation, at) < 1;
  const part = blueprint.objects.find((object): object is SaveEntity => isPart(object) && Boolean(isHeld(object)));
  if (!part) return undefined;
  const [shortest] = heightsOf(part.typePath);
  return {
    at: part.transform,
    out: UP,
    follows: false,
    point: held(part)!,
    heights: shortest === undefined ? [] : [part.properties.mHeight?.value ?? shortest],
    height: 0,
  };
}

/** What holds up a loose end where the pointer is. Undefined when nothing can. `first` is what a power line comes from. */
export function findStand(
  kind: DrawKind,
  templates: readonly PartTemplate[],
  blueprint: Blueprint,
  { point, partId, normal: faces }: DrawAim,
  context: RulesContext,
  first?: SaveEntity,
): Stand | undefined {
  const normal = point && surfaceAt(point, partId, context, faces);
  const known = SUPPORTS[kind];
  if (!point || !known) return undefined;
  const held = partId !== undefined && standing(blueprint, kind, '', point, partId);
  if (held) return held;
  if (!normal) return undefined;

  const surface = normal.z > 0.7 ? 'floor' : normal.z < -0.7 ? 'ceiling' : 'wall';
  const typePath = kind === 'power' ? powerSupport(surface, first) : known[surface];
  const template = templates.find((candidate) => candidate.typePath === typePath);
  const end = pointOf(typePath, kind);
  if (!template || !end) return undefined;
  // Heights settle on whole centimetres, because pointer hits carry rounding noise.
  const target = surface === 'floor' ? { ...point, z: Math.round(point.z) } : point;
  const wanted = { translation: target, rotation: NO_ROTATION, scale3d: NO_SCALE };
  const hit = { point: target, ...(partId !== undefined && { partId }) };
  const at = rules.snap({ id: '', typePath, transform: wanted }, { ...context, fine: false, hit });
  const axis = surface === 'floor' || placementOf(typePath)?.facing === 'z' ? UP : X;
  if (dot(rotate(at.rotation, axis), normal) < 0.99) return undefined;
  const same = standing(blueprint, kind, typePath, at.translation);
  if (same) return same;
  return { template, at, out: normal, follows: surface !== 'wall', point: end, heights: heightsOf(typePath), height: 0 };
}

/** Where the line's end goes. */
export function endOn({ at, point, heights, height }: Stand): Vec3 {
  const local = heights.length ? { x: 0, y: 0, z: heights[height]! } : point.position;
  return add(at.translation, rotate(at.rotation, local));
}

/** The height that is closest to where the pointer is (GetBestPoleVariationForHeight). */
export function raised(stand: Stand, pointed: number): Stand {
  const wanted = pointed - stand.at.translation.z;
  const off = stand.heights.map((height) => Math.abs(height - wanted));
  return { ...stand, height: off.indexOf(Math.min(...off)) };
}

export interface Facing {
  /** The support's own rotation. */
  rotation: Quat;
  /** Which way the line runs there. */
  heading: Vec3;
}

/** Turns a support for a line that goes `toward`. `turns` are steps of the wheel, a quarter turn each when the line has to be `isSquare`. */
export function faceLine(stand: Stand, toward: Vec3, turns: number, isSquare = false): Facing {
  const step = stand.follows ? 45 : rules.rotationStep(stand.template?.typePath ?? '');
  // Halfway round, a support holds the line the same way again.
  const count = stand.follows ? 8 : stand.template && step === 45 ? 4 : 1;
  const ways = Array.from({ length: count }, (_, i): Facing => {
    const rotation = multiply(around(stand.out, i * 45), stand.at.rotation);
    return { rotation, heading: rotate(multiply(rotation, stand.point.rotation), X) };
  });
  if (stand.follows) {
    const quarter = Math.PI / 2;
    const ahead = Math.atan2(toward.y, toward.x);
    const angle = isSquare ? ahead + turns * quarter : Math.round(ahead / quarter) * quarter + (turns * quarter) / 2;
    const wanted = { x: Math.cos(angle), y: Math.sin(angle), z: 0 };
    return ways.reduce((best, way) => (dot(way.heading, wanted) > dot(best.heading, wanted) + 1e-6 ? way : best));
  }
  const { rotation, heading } = ways[((turns % count) + count) % count]!;
  const isFlipped = Math.abs(Math.floor(turns / count)) % 2 === 1;
  const isBack = dot(heading, toward) < -1e-6 !== isFlipped;
  return { rotation, heading: isBack ? { x: -heading.x, y: -heading.y, z: -heading.z } : heading };
}

/** AFGBuildablePole's own mHeight, which the game leaves out of the file. */
const DEFAULT_HEIGHT = 100;

/** The support as it is saved, at its chosen height. */
export const supportPart = ({ template, heights, height }: Stand): PartTemplate | undefined =>
  template && heights.length > 0 ? atHeight(template, heights, height) : template;

/** The pole at one of its heights. */
export function atHeight(template: PartTemplate, heights: readonly number[], height: number): PartTemplate {
  const { mHeight: _, mSelectedPoleVersion: __, ...rest } = template.part.properties;
  const saved = (type: string, name: string, value: number) => ({
    [name]: { type, name, propertyTagType: { name: type, children: [] }, value },
  });
  const properties = {
    ...(heights[height] !== DEFAULT_HEIGHT && saved('FloatProperty', 'mHeight', heights[height]!)),
    ...(height > 0 && saved('Int8Property', 'mSelectedPoleVersion', height)),
    ...rest,
  };
  return { ...template, part: { ...template.part, properties } as SaveEntity };
}
