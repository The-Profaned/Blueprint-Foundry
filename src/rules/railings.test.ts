import { describe, expect, it } from 'vitest';
import type { Transform, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { lineOf } from '../feel';
import { add, rotate, vec, yawOf, yawQuat } from './geometry';
import { onSlope, rules, type PlacedPart } from './index';
import placements from './placement.json';

const path = (name: string): string => Object.keys(placements).find((key) => key.endsWith(`.Build_${name}_C`))!;
const at = (translation: Vec3, yaw = 0): Transform => ({ translation, rotation: yawQuat(yaw), scale3d: vec(1, 1, 1) });
const place = (name: string, transform: Transform, id = name): PlacedPart => ({ id, typePath: path(name), transform });
const contextOf = (parts: PlacedPart[], point?: Vec3) => ({ parts, catalog, designerSize: vec(4000, 4000, 4000), ...(point && { hit: { point } }) });

/** What a railing pointed at a place on a part becomes. `yaw` is how the wheel has turned it. */
function railing(name: string, host: PlacedPart, local: Vec3, yaw = 0) {
  const point = add(host.transform.translation, rotate(host.transform.rotation, local));
  const own = { id: '', typePath: path(name), transform: at(point, yaw) };
  const transform = rules.snap(own, contextOf([host], point));
  const { typePath, transform: made } = onSlope({ typePath: own.typePath, transform }, [host]) ?? { typePath: own.typePath, transform };
  const { translation: { x, y, z }, rotation } = made;
  return [typePath.replace(/^.*\.Build_|_C$/g, ''), ...[x, y, z, (yawOf(rotation) + 360) % 360].map((value) => Math.round(value) + 0)];
}

describe('railings on ramps', () => {
  // The top of this ramp is at 200 at its back, -400 along x, and at 0 at its front.
  const ramp = place('Ramp_8x2_01', at(vec(0, 0, 100)));

  it.each([
    ['Fence_01', 90, 'FenceRamp_8x2_L'],
    ['Fence_01', 270, 'FenceRamp_8x2_R'],
    ['Railing_01', 90, 'SM_RailingRamp_8x2_01'],
    ['Railing_01', 270, 'SM_RailingRamp_8x2_01'],
  ])('%s turned to %i° at the sloping side is %s', (name, yaw, made) => {
    expect(railing(name, ramp, vec(100, 390, 0), yaw)).toEqual([made, 0, 400, 0, 90]);
  });

  it('mirrors them on the other side, so that the front of a fence is still outside', () => {
    expect(railing('Fence_01', ramp, vec(100, -390, 0), 270)).toEqual(['FenceRamp_8x2_R', 0, -400, 0, 90]);
  });

  it('always has the high end at the high end of the ramp, however the ramp is turned', () => {
    for (const yaw of [0, 90, 180, 270]) {
      for (const side of [-1, 1]) {
        const turned = place('Stair_Concrete_8x4', at(vec(0, 0, 200), yaw));
        const [name, x = 0, y = 0, z = 0, turn] = railing('Railing_01', turned, vec(0, side * 390, 0)) as [string, ...number[]];
        expect(name).toBe('SM_RailingRamp_8x4_01');
        const highEnd = add(vec(x, y, z + 400), rotate(yawQuat(turn!), vec(0, 400, 0)));
        const corner = add(turned.transform.translation, rotate(yawQuat(yaw), vec(-400, side * 400, 200)));
        for (const axis of ['x', 'y', 'z'] as const) expect(highEnd[axis]).toBeCloseTo(corner[axis]);
      }
    }
  });

  it('stays level at the ends of a ramp, on corners, on flat floors and for other fences', () => {
    expect(railing('Railing_01', ramp, vec(-395, 190, 95), 180)).toEqual(['Railing_01', -400, 200, 200, 180]);
    expect(railing('Fence_01', place('Ramp_UpCorner_8x2_01', at(vec(0, 0, 100))), vec(0, 390, 0), 90)[0]).toBe('Fence_01');
    expect(railing('Fence_01', place('Foundation_8x2_01', at(vec(0, 0, 100))), vec(0, 390, 95), 90)).toEqual(['Fence_01', 0, 400, 200, 90]);
    expect(railing('ChainLinkFence', ramp, vec(100, 390, 0), 90)[0]).toBe('ChainLinkFence');
  });

  it('is on the upside of upside down ramps, which is level', () => {
    expect(railing('Fence_01', place('RampInverted_8x2_01', at(vec(0, 0, 100))), vec(100, 390, 95), 90)).toEqual(['Fence_01', 0, 400, 200, 90]);
  });

  it('goes on climbing in a row, and level from its high end', () => {
    const own = place('FenceRamp_8x2_L', at(vec(0, 400, 0), 90));
    const ray = { origin: vec(-1200, 1400, 1400), direction: vec(0, -1000, -1000) };
    const row = lineOf(catalog.get(own.typePath)!, own.transform, ray, 5000, 1);
    expect(row.map(({ translation: { x, y, z } }) => [x, y, z].map(Math.round))).toEqual([[0, 400, 0], [-800, 400, 200]]);
    expect(railing('Fence_01', own, vec(0, 395, 250), 90)).toEqual(['Fence_01', -800, 400, 200, 90]);
  });

  it('costs what the level one does', () => {
    expect(catalog.get(path('FenceRamp_8x4_R'))).toMatchObject({ cost: catalog.get(path('Fence_01'))!.cost, recipePath: catalog.get(path('Fence_01'))!.recipePath });
    expect(catalog.all().some(({ typePath }) => typePath.includes('Ramp_8x') && typePath.includes('/Fence/'))).toBe(false);
  });
});
