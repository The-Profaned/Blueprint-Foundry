import type { Blueprint, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import type { RulesContext } from '../rules';
import { mounted } from '../rules/attach';
import { familyOf } from '../rules/families';
import { GRID } from '../rules/limits';
import { add, multiply, rotate, toLocal, yaw, yawOf } from './math';
import type { PartTemplate } from './operations';
import { surfaceAt } from './supports';

// On a floor or under a ceiling the game builds a sign on a pole, unless Ctrl lays it flat. The pole is a part of
// its own that belongs to the sign, and both come down with it.

export interface SignPole {
  typePath: string;
  /** How far the sign is in front of its pole (mPoleOffset). */
  out: number;
  /** How thick the pole is (mPoleScale). */
  scale: number;
}

const pole = (name: string, out: number, scale: number): SignPole => ({
  typePath: `/Game/FactoryGame/Buildable/Factory/SignPole/Build_SignPole_${name}.Build_SignPole_${name}_C`, out, scale,
});

/** Each sign's own mPoleOffset and mPoleScale, and mDefaultSignSupportRecipe of its hologram. */
const POLES: Record<string, SignPole> = {
  Huge: pole('Huge', 25, 2),
  Large: pole('Large', 38, 1),
  Medium: pole('Medium', 11, 0.5),
  Portrait: pole('Portrait', 15, 1),
  Small: pole('Small', 11, 0.5),
  SmallWide: pole('Small', 11, 0.5),
  SmallVeryWide: pole('Small', 11, 0.5),
  Square: pole('Medium', 15, 1),
  Square_Small: pole('Medium', 11, 0.5),
  Square_Tiny: pole('Small', 11, 0.5),
};

export const signPoleOf = (typePath: string): SignPole | undefined =>
  POLES[/\.Build_StandaloneWidgetSign_(\w+)_C$/.exec(typePath)?.[1] ?? ''];

const NO_SCALE = { x: 1, y: 1, z: 1 };
const UPSIDE_DOWN = { x: 1, y: 0, z: 0, w: 0 };

/**
 * Where a sign's pole would stand or hang, on the 1 m grid of the floor or ceiling pointed at. Undefined elsewhere.
 * shortcut: only the designer's floor and foundations count, because where signs go on machines without a place for them isn't known.
 */
export function poleSpot(point: Vec3, partId: string | undefined, turn: number, context: RulesContext, normal?: Vec3): Transform | undefined {
  const host = context.parts.find(({ id }) => id === partId);
  if (host && familyOf(host.typePath) !== 'foundation') return undefined;
  const { z = 0 } = surfaceAt(point, partId, context, normal) ?? {};
  if (Math.abs(z) < 0.99) return undefined;
  const base = host?.transform ?? { translation: { x: 0, y: 0, z: 0 }, rotation: yaw(0), scale3d: NO_SCALE };
  const local = toLocal(base, point);
  const spot = { x: Math.round(local.x / GRID) * GRID, y: Math.round(local.y / GRID) * GRID, z: local.z };
  const upright = yaw(yawOf(base.rotation) + turn);
  return {
    translation: add(base.translation, rotate(base.rotation, spot)),
    rotation: z < 0 ? multiply(upright, UPSIDE_DOWN) : upright,
    scale3d: NO_SCALE,
  };
}

export const hangs = (at: Transform): boolean => rotate(at.rotation, { x: 0, y: 0, z: 1 }).z < 0;

/** The sign at the end of its pole, always upright. */
export function signOnPole({ out }: SignPole, at: Transform, height: number): Transform {
  const rotation = hangs(at) ? multiply(at.rotation, UPSIDE_DOWN) : at.rotation;
  const away = rotate(rotation, { x: 0, y: out, z: hangs(at) ? -height : height });
  return { ...at, translation: add(at.translation, away), rotation };
}

/**
 * The sign with its back on the floor or ceiling, where its pole would be.
 * shortcut: how deep it sits is a guess, until someone lays a sign down in the game and saves it.
 */
export function signLaidFlat(typePath: string, at: Transform): Transform {
  const shape = catalog.get(typePath)?.shape;
  const back = shape && 'bounds' in shape ? -shape.bounds.min.y : 0;
  const up = hangs(at) ? -1 : 1;
  const upright = hangs(at) ? multiply(at.rotation, UPSIDE_DOWN) : at.rotation;
  return {
    ...at,
    translation: { ...at.translation, z: at.translation.z + up * back },
    rotation: multiply(upright, mounted('y', { x: 0, y: 0, z: up })),
  };
}

/** The pole as thick as this sign has it. */
export function thickened(template: PartTemplate, { scale }: SignPole): PartTemplate {
  const name = 'mPoleScale';
  const saved = {
    type: 'StructProperty', name, flags: 8, value: { x: scale, y: scale },
    propertyTagType: { name: 'StructProperty', children: [{ name: 'Vector2D', children: [{ name: '/Script/CoreUObject', children: [] }] }] },
  };
  return { ...template, part: { ...template.part, properties: { ...template.part.properties, [name]: saved } } as SaveEntity };
}

/** Makes the pole the sign's own, so that the game takes both down together. */
export function ownPole(blueprint: Blueprint, sign: string, poleId: string): Blueprint {
  const mSignPoles = {
    type: 'ArrayProperty', name: 'mSignPoles',
    propertyTagType: { name: 'ArrayProperty', children: [{ name: 'ObjectProperty', children: [] }] },
    values: [{ levelName: 'Persistent_Level', pathName: poleId }],
  };
  const objects = blueprint.objects.map((object) =>
    object.instanceName === sign ? { ...object, properties: { ...object.properties, mSignPoles } } : object);
  return { ...blueprint, objects } as Blueprint;
}
