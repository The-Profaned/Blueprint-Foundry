import { describe, expect, it } from 'vitest';
import { catalog } from '../catalog';
import { yawQuat } from './geometry';
import { outlines } from './outlines';
import type { PlacedPart } from './types';

const part = (name: string, x: number, y: number, yaw = 0): PlacedPart => ({
  id: `${name} ${x} ${y}`,
  typePath: catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath,
  transform: { translation: { x, y, z: 0 }, rotation: yawQuat(yaw), scale3d: { x: 1, y: 1, z: 1 } },
});
const shown = (held: PlacedPart, ...parts: PlacedPart[]) =>
  outlines([held], { parts, catalog, designerSize: { x: 4000, y: 4000, z: 4000 } })
    .map(({ transform: { translation: { x, y } }, blocks }) => [Math.round(x), Math.round(y), blocks]);

describe('clearance boxes', () => {
  it('are one around the hologram and one around each building near it, red where they are in the way', () => {
    const far = part('ConstructorMk1', 6000, 0);
    expect(shown(part('ConstructorMk1', 0, 0), part('ConstructorMk1', 1000, 0), far)).toEqual([[0, 0, false], [1000, 0, false]]);
    expect(shown(part('ConstructorMk1', 0, 0), part('ConstructorMk1', 300, 0), part('ConstructorMk1', -1000, 0)))
      .toEqual([[0, 0, true], [300, 0, true], [-1000, 0, false]]);
  });

  it('span all clearance that parts snap by, and turn with the part', () => {
    const [box] = outlines([part('GeneratorCoal', 0, 0, 90)], { parts: [], catalog, designerSize: { x: 4000, y: 4000, z: 4000 } });
    const { min, max } = catalog.all().find(({ typePath }) => typePath.endsWith('.Build_GeneratorCoal_C'))!.clearance!.find((c) => !c.excludeForSnapping)!;
    expect(box!.transform.rotation).toEqual(yawQuat(90));
    expect(box!.transform.scale3d.z).toBeCloseTo((max.z - min.z) / 100);
  });

  it('leave out foundations, walls and the like, and holograms that the game gives none', () => {
    const constructor = part('ConstructorMk1', 0, 0);
    expect(shown(constructor, part('Foundation_8x1_01', 0, 0), part('Wall_8x4_01', 0, 400), part('Beam', 0, 0))).toEqual([[0, 0, false]]);
    // Its own box is off, but the machine next to it still shows one.
    for (const name of ['Foundation_8x1_01', 'ConveyorAttachmentSplitter', 'PipelineSupport', 'PowerPoleWall'])
      expect([name, shown(part(name, 700, 0), constructor)]).toEqual([name, [[0, 0, false]]]);
  });
});
