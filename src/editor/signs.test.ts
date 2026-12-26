import { expect, it } from 'vitest';
import { rotate } from './math';
import { hangs, signLaidFlat, signOnPole, signPoleOf } from './signs';

const sign = (name: string) => `/Game/FactoryGame/Buildable/Factory/SignDigital/Build_StandaloneWidgetSign_${name}.Build_StandaloneWidgetSign_${name}_C`;
const at = (x: number, y: number, z: number, rotation: { x: number; y: number; z: number; w: number }) =>
  ({ translation: { x, y, z }, rotation, scale3d: { x: 1, y: 1, z: 1 } });

it('hangs signs from their poles as the game saved them', () => {
  // Two display signs and a portrait one from saved worlds, moved to the origin.
  for (const [name, turned, height, offset, facing] of [
    ['Medium', { x: 1, y: 0, z: 0, w: 0 }, 100, [0, 11, -100], { x: 0, y: 0, z: 0, w: 1 }],
    ['Medium', { x: 0, y: 1, z: 0, w: 0 }, 100, [0, -11, -100], { x: 0, y: 0, z: 1, w: 0 }],
    ['Portrait', { x: 0, y: -1, z: 0, w: 0 }, 200, [0, -15, -200], { x: 0, y: 0, z: 1, w: 0 }],
  ] as const) {
    const pole = at(0, 0, 0, turned);
    expect(hangs(pole)).toBe(true);
    const { translation: { x, y, z }, rotation } = signOnPole(signPoleOf(sign(name))!, pole, height);
    [x, y, z].forEach((value, i) => expect(value).toBeCloseTo(offset[i]!, 3));
    const dot = rotation.x * facing.x + rotation.y * facing.y + rotation.z * facing.z + rotation.w * facing.w;
    expect(Math.abs(dot)).toBeCloseTo(1, 6);
  }
});

it('lays a sign on its back', () => {
  const flat = signLaidFlat(sign('Medium'), at(100, 200, 0, { x: 0, y: 0, z: 0, w: 1 }));
  expect(rotate(flat.rotation, { x: 0, y: 1, z: 0 }).z).toBeCloseTo(1, 6);
  expect(flat.translation.z).toBeGreaterThan(0);
});
