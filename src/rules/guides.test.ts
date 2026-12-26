import { describe, expect, it } from 'vitest';
import { catalog } from '../catalog';
import { yawQuat } from './geometry';
import { guide, reachOf } from './guides';
import { versionFor } from './onLift';
import type { PlacedPart } from './types';

const typeOf = (name: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;
const part = (name: string, x: number, y: number, more: Partial<PlacedPart> = {}): PlacedPart => ({
  id: name, typePath: typeOf(name), transform: { translation: { x, y, z: 0 }, rotation: yawQuat(0), scale3d: { x: 1, y: 1, z: 1 } }, ...more,
});
const around = (...parts: PlacedPart[]) => ({ parts, catalog, designerSize: { x: 4000, y: 4000, z: 4000 } });
/** The part in hand on the 1 m grid, with the pointer a little off it. */
const hold = (name: string, x: number, y: number, ...parts: PlacedPart[]) =>
  guide(part(name, Math.round(x / 100) * 100, Math.round(y / 100) * 100), { x, y, z: 0 }, around(...parts));

describe('guidelines', () => {
  it('reach 2 m up close and 4 m from far away', () => {
    expect([0, 500, 1250, 2000, 9000].map(reachOf)).toEqual([200, 200, 300, 400, 400]);
  });

  it('line up the middles, off the grid, and leave the other direction on it', () => {
    const { transform, guides } = hold('StorageContainerMk1', 1210, 120, part('PowerPoleMk1', 0, 33))!;
    expect(transform.translation).toEqual({ x: 1200, y: 33, z: 0 });
    expect(guides).toEqual([{ kind: 'center', from: { x: 1200, y: 33, z: 0 }, to: { x: 0, y: 33, z: 0 } }]);
  });

  it('line up a connection with a free one that faces it, before middles', () => {
    const { guides } = hold('ConstructorMk1', 1000, 60, part('ConstructorMk1', 1033, 1500))!;
    const [line] = guides.filter(({ kind }) => kind !== 'center');
    expect(line).toBeDefined();
    expect(line!.from.x).toBeCloseTo(line!.to.x);
  });

  it('do not go through a machine to a connection, but do go past belts', () => {
    const connections = (...between: PlacedPart[]) =>
      hold('ConstructorMk1', 1000, 60, part('ConstructorMk1', 1033, 3000), ...between)!.guides.filter(({ kind }) => kind !== 'center');
    expect(connections()).toHaveLength(1);
    // Turned sideways, its own connections face neither of the two.
    const across = (name: string) => {
      const other = part(name, 1000, 1500);
      other.transform.rotation = yawQuat(90);
      return { ...other, id: 'between' };
    };
    for (const name of ['ConstructorMk1', 'Wall_8x4_01']) expect(connections(across(name))).toEqual([]);
    expect(connections(across('ConveyorBeltMk1'))).toHaveLength(1);
  });

  it('line up with foundations and walls, but with a machine first when one is near', () => {
    const floor = part('Foundation_8x1_01', 1033, 0);
    floor.transform.translation.z = -50;
    const wall = part('Wall_8x4_01', 1033, 0);
    for (const tile of [floor, wall]) {
      expect(hold('StorageContainerMk1', 1110, 700, tile)!.transform.translation.x).toBe(1033);
      expect(hold('StorageContainerMk1', 1110, 700, tile, part('PowerPoleMk1', 1190, 1500))!.transform.translation.x).toBe(1190);
      expect(hold('StorageContainerMk1', 1110, 700, tile, part('PowerPoleMk1', 1190, 3500))!.transform.translation.x).toBe(1033);
    }
  });

  it('line up with a splitter, which is 1 m up, also when the floor is hit a hair too low', () => {
    const splitter = part('ConveyorAttachmentSplitter', 0, 0);
    splitter.transform.translation.z = 100;
    const held = part('AssemblerMk1', 100, 2000);
    held.transform.translation.z = -1e-6;
    expect(guide(held, { x: 130, y: 2000, z: 0 }, around(splitter))!.transform.translation.x).toBeCloseTo(200);
  });

  it('do nothing for what is too far aside, on another level, or built in tiles', () => {
    expect(hold('StorageContainerMk1', 0, 0, part('PowerPoleMk1', 1000, 1000))!.guides).toEqual([]);
    const above = part('PowerPoleMk1', 1000, 33);
    above.transform.translation.z = 800;
    expect(hold('StorageContainerMk1', 0, 0, above)!.guides).toEqual([]);
    expect(hold('Foundation_8x1_01', 0, 0, part('PowerPoleMk1', 1000, 33))).toBeUndefined();
  });

  it('even out the height of a splitter on a lift with a connection nearby', () => {
    const lift = { ...part('ConveyorLiftMk1', 0, 0), liftTop: { translation: { x: 0, y: 0, z: 1200 }, rotation: yawQuat(0), scale3d: { x: 1, y: 1, z: 1 } } };
    const splitter = part('ConveyorAttachmentSplitter', 0, 0);
    splitter.typePath = versionFor(splitter.typePath, true);
    splitter.transform.translation.z = 700;
    const other = part('ConveyorAttachmentMerger', 900, 0);
    other.transform.translation.z = 630;
    const context = { ...around(lift, other), hit: { point: { x: 40, y: 0, z: 700 }, partId: lift.id } };
    const { transform, guides } = guide(splitter, { x: 40, y: 0, z: 700 }, context)!;
    expect(transform.translation).toEqual({ x: 0, y: 0, z: 630 });
    expect(guides).toHaveLength(1);
    expect(guides[0]!.from.z).toBeCloseTo(guides[0]!.to.z);
    // Too far up, and too near the end of the lift for it to be cut there.
    for (const z of [1100, 60]) {
      other.transform.translation.z = z;
      splitter.transform.translation.z = z + (z > 500 ? -450 : 200);
      expect(guide(splitter, { x: 40, y: 0, z }, context)).toBeUndefined();
    }
  });
});
