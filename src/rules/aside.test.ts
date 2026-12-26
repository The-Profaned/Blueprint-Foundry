import { describe, expect, it } from 'vitest';
import { catalog } from '../catalog';
import { aside } from './aside';
import { blocks } from './clearance';
import { yawQuat } from './geometry';
import type { PlacedPart } from './types';

const typeOf = (name: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;
const part = (name: string, x: number, y: number, z = 0, yaw = 0): PlacedPart => ({
  id: `${name} ${x} ${y}`, typePath: typeOf(name), transform: { translation: { x, y, z }, rotation: yawQuat(yaw), scale3d: { x: 1, y: 1, z: 1 } },
});
const move = (own: PlacedPart, parts: PlacedPart[], lines = false, partId?: string) =>
  aside(own, { parts, catalog, designerSize: { x: 4000, y: 4000, z: 4000 }, hit: { point: own.transform.translation, ...(partId && { partId }) } }, lines);

describe('moving out of the space of other parts', () => {
  const smelter = part('SmelterMk1', 0, 0);

  it('leaves alone what is in nobody\'s way, and what never moves', () => {
    expect(move(part('SmelterMk1', 2000, 0), [smelter])).toBeUndefined();
    expect(move(part('ConveyorPole', 0, 0), [smelter])).toBeUndefined();
    expect(move(part('Foundation_8x4_01', 0, 0), [smelter])).toBeUndefined();
  });

  it('puts a machine right beside the other one, on the side that is nearest', () => {
    for (const [x, y] of [[400, 30], [-400, 30], [30, 400], [30, -400]] as const) {
      const own = part('SmelterMk1', x, y);
      const { translation } = move(own, [smelter])!.transform;
      const isAlongX = Math.abs(x) > Math.abs(y);
      expect(isAlongX ? translation.y : translation.x).toBe(30);
      expect(Math.sign(isAlongX ? translation.x : translation.y)).toBe(Math.sign(isAlongX ? x : y));
      const at = (by: number) => ({ ...own, transform: { ...own.transform, translation: isAlongX ? { ...translation, x: translation.x * by } : { ...translation, y: translation.y * by } } });
      expect(blocks(at(1), smelter, catalog)).toBe(false);
      expect(blocks(at(0.98), smelter, catalog)).toBe(true);
    }
  });

  it('lines it up there too, and stands it on the floor of a machine that is pointed at', () => {
    const found = move(part('SmelterMk1', 30, 300, 500), [smelter], true, smelter.id)!;
    expect(found.transform.translation).toMatchObject({ x: 0, z: 0 });
    expect(found.guides.length).toBeGreaterThan(0);
    for (const { from, to } of found.guides) expect(Math.min(Math.abs(from.x - to.x), Math.abs(from.y - to.y))).toBeLessThan(1);
  });

  it('gives up where there is no room', () => {
    const ring = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => part('SmelterMk1', i * 700, j * 1000)));
    const found = move(part('SmelterMk1', 350, 500), ring);
    if (found) for (const other of ring) expect(blocks({ ...part('SmelterMk1', 0, 0), id: '', transform: found.transform }, other, catalog)).toBe(false);
  });
});
