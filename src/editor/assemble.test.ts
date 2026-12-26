import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { SaveEntity } from '../blueprint/types';
import type { PartDef } from '../catalog';
import { assemblePart } from './assemble';
import { readLocalModels, type LocalModel, type LocalPart } from './localModels';
import { buildGeometry } from './shapes';

const steel = new THREE.MeshStandardMaterial();
const glass = new THREE.MeshStandardMaterial({ transparent: true });

/** A made-up piece from one height to another. */
function piece(low: number, high: number, material: THREE.Material = steel): LocalModel {
  const geometry = new THREE.BoxGeometry(50, 50, high - low).translate(0, 0, (low + high) / 2);
  geometry.clearGroups();
  geometry.addGroup(0, geometry.getIndex()!.count, 0);
  return { geometry, materials: [material] };
}
const local = (part: Partial<LocalPart>): LocalPart => ({ sizes: [], pieces: {}, numbers: {}, ...part });
const part = (properties: object) =>
  ({
    typePath: 'part',
    transform: { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } },
    properties,
    components: [],
  }) as unknown as SaveEntity;
const lift = (z: number) =>
  part({
    mTopTransform: {
      value: { properties: { Translation: { value: { x: 0, y: 0, z } }, Rotation: { value: { x: 0, y: 0, z: 1, w: 0 } } } },
    },
  });

function heights({ geometry }: LocalModel): [low: number, high: number][] {
  const position = geometry.getAttribute('position');
  const boxes: [number, number][] = [];
  // Every made-up piece is a box of 24 corners.
  for (let first = 0; first < position.count; first += 24) {
    const levels = Array.from({ length: 24 }, (_, i) => position.getZ(first + i));
    boxes.push([Math.min(...levels), Math.max(...levels)]);
  }
  return boxes.sort((a, b) => a[0] - b[0]);
}

describe('assemblePart', () => {
  const pieces = {
    mBottomMesh: piece(0, 200),
    mTopMesh: piece(-100, 0, glass),
    mMidMesh: piece(0, 200),
    mHalfMidMesh: piece(0, 100),
  };

  it('keeps each material once, so glass stays see-through', () => {
    const { geometry, materials } = assemblePart(lift(900), local({ pieces }))!.build();
    expect(materials).toEqual([steel, glass]);
    expect(geometry.groups).toHaveLength(2);
    expect(geometry.groups[1]).toMatchObject({ count: 36, materialIndex: 1 });
  });

  it('picks the pole of the saved height, and the shortest without one', () => {
    const sizes = [100, 300, 500].map((height) => ({ height, model: piece(0, height) }));
    const pole = local({ model: sizes[0]!.model, sizes });
    expect(assemblePart(part({ mHeight: { value: 300 } }), pole)!.build()).toBe(sizes[1]!.model);
    expect(assemblePart(part({}), pole)!.build()).toBe(sizes[0]!.model);
  });

  it('builds ladders and elevators to their height', () => {
    const ladder = local({ pieces: { mLadderSegmentMesh: piece(0, 200) } });
    expect(heights(assemblePart(part({ mNumSegments: { value: 3 } }), ladder)!.build())).toHaveLength(3);
    const elevator = local({
      pieces: { ...pieces, mHeightSegment4m: piece(0, 400), mHeightSegment1m: piece(0, 100) },
    });
    const boxes = heights(assemblePart(part({ mHeight: { value: 900 } }), elevator)!.build());
    expect(boxes).toEqual(expect.arrayContaining([[0, 400], [400, 800], [800, 900]]));
  });

  it.each([['Beam', 1300, 1], ['Beam_Shelf', 1300, 13], ['Beam_Shelf', 250, 3]])('makes a %s of %i cm from its model', (type, length, count) => {
    const stretch = piece(0, 100);
    stretch.geometry.rotateY(Math.PI / 2);
    const { geometry } = assemblePart({ ...part({ mLength: { value: length } }), typePath: type }, local({ model: stretch }))!.build();
    expect(geometry.getAttribute('position').count).toBe(24 * count);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.max.x).toBeCloseTo(length);
  });

  it('runs a floor hole through the whole floor, with a cap on each face', () => {
    // Lies along X in its file, as the pipe's does, and is turned upright.
    const along = piece(0, 100);
    along.geometry.rotateY(Math.PI / 2);
    const hole = local({
      pieces: { mCapMesh: piece(-2, 50), mMidMesh: along },
      numbers: { mMidMeshLength: 100, 'mMidMeshRotation.Pitch': 90 },
    });
    const boxes = heights(assemblePart(part({ mSnappedBuildingThickness: { value: 200 } }), hole)!.build());
    expect(boxes.map((box) => box.map((level) => Math.round(level) + 0))).toEqual([[-147, -95], [-100, 0], [0, 100], [95, 147]]);
  });
});

const point = (x: number, y: number, z: number) => ({ value: { x, y, z } });
const curve = (...points: [at: number[], way: number[]][]) =>
  part({
    mSplineData: {
      values: points.map(([at, way]) => ({
        properties: { Location: point(...(at as [number, number, number])), ArriveTangent: point(...(way as [number, number, number])), LeaveTangent: point(...(way as [number, number, number])) },
      })),
    },
  });

/** 1 m long and 10 cm wide, with cuts to bend at. */
function tube(from = 0): LocalModel {
  const geometry = new THREE.BoxGeometry(100, 10, 10, 10).translate(from + 50, 0, 0);
  geometry.clearGroups();
  geometry.addGroup(0, geometry.getIndex()!.count, 0);
  return { geometry, materials: [steel] };
}
const boundsOf = ({ geometry }: LocalModel) => {
  geometry.computeBoundingBox();
  return geometry.boundingBox!;
};
const each = tube().geometry.getAttribute('position').count;

describe('parts along a curve', () => {
  it('repeats the model along a belt, stretched to fit', () => {
    const model = assemblePart(curve([[0, 0, 0], [440, 0, 0]], [[440, 0, 0], [440, 0, 0]]), local({ model: tube() }))!.build();
    expect(model.geometry.getAttribute('position').count).toBe(4 * each);
    const { min, max } = boundsOf(model);
    expect([min.x, max.x, max.y, max.z].map((value) => Math.round(value))).toEqual([0, 440, 5, 5]);
  });

  it('follows a quarter bend at an even width', () => {
    const reach = 4 * Math.tan(Math.PI / 8) * 200;
    const model = assemblePart(curve([[0, 0, 0], [reach, 0, 0]], [[200, 200, 0], [0, reach, 0]]), local({ model: tube() }))!.build();
    const position = model.geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const out = Math.hypot(position.getX(i), position.getY(i) - 200);
      expect(Math.abs(Math.abs(out - 200) - 5)).toBeLessThan(0.5);
    }
  });

  it.each([
    ['straight up', curve([[0, 0, 0], [0, 0, 300]], [[0, 0, 300], [0, 0, 300]])],
    ['level and then up', curve([[0, 0, 0], [331, 0, 0]], [[200, 0, 200], [0, 0, 331]], [[200, 0, 500], [0, 0, 300]])],
    ['up and then level', curve([[0, 0, 0], [0, 0, 331]], [[200, 0, 200], [331, 0, 0]])],
  ])('keeps the thickness of a pipe that goes %s', (_, pipe) => {
    const position = assemblePart(pipe, local({ model: tube() }))!.build().geometry.getAttribute('position');
    const [a, b] = [new THREE.Vector3(), new THREE.Vector3()];
    // The box's last corners are its two ends, four to each.
    for (let first = 0; first < position.count; first += each) {
      const end = Array.from({ length: each }, (_, i) => i).filter((i) => Math.abs(tube().geometry.getAttribute('position').getX(i) - 100) < 0.01);
      const across = Math.max(...end.flatMap((i) => end.map((k) => a.fromBufferAttribute(position, first + i).distanceTo(b.fromBufferAttribute(position, first + k)))));
      expect(across).toBeCloseTo(Math.hypot(10, 10), 1);
    }
  });

  it('hangs one wire from end to end', () => {
    const wire = part({
      mWireInstances: { values: [{ properties: { CachedRelativeLocations: [point(0, 0, 0), point(600, 0, 0)] } }] },
    });
    const { min, max } = boundsOf(assemblePart(wire, local({ pieces: { mWireMesh: tube(-50) } }))!.build());
    expect(min.x).toBeCloseTo(0, -1);
    expect(max.x).toBeCloseTo(600, -1);
    // The game's wires all hang 48 cm. The model is 5 cm thick on each side.
    expect(min.z).toBeGreaterThan(-55);
    expect(min.z).toBeLessThan(-51);
  });

  it('hangs both wires between two power towers, also as a plain shape', () => {
    const side = (y: number) => ({ properties: { CachedRelativeLocations: [point(0, y, 0), point(600, y, 0)] } });
    const wire = part({ mWireInstances: { values: [side(0), side(1220)] } });
    const model = assemblePart(wire, local({ pieces: { mWireMesh: tube(-50) } }))!.build().geometry;
    const plain = buildGeometry(wire, { shape: { kind: 'wire' } } as PartDef);
    for (const geometry of [model, plain]) {
      geometry.computeBoundingBox();
      expect(geometry.boundingBox!.min.y).toBeCloseTo(0, -1.2);
      expect(geometry.boundingBox!.max.y).toBeCloseTo(1220, -1.2);
    }
  });
});

/** A binary glTF file with one triangle, drawn with see-through glass. */
function glassFile(): Uint8Array<ArrayBuffer> {
  const corners = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const description = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ alphaMode: 'BLEND', doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 0.3] } }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    bufferViews: [{ buffer: 0, byteLength: corners.byteLength }],
    buffers: [{ byteLength: corners.byteLength }],
  });
  const text = new TextEncoder().encode(description.padEnd(Math.ceil(description.length / 4) * 4));
  const file = new Uint8Array(28 + text.length + corners.byteLength);
  const header = new Uint32Array([0x46546c67, 2, file.length, text.length, 0x4e4f534a]);
  file.set(new Uint8Array(header.buffer));
  file.set(text, 20);
  file.set(new Uint8Array(new Uint32Array([corners.byteLength, 0x004e4942]).buffer), 20 + text.length);
  file.set(new Uint8Array(corners.buffer), 28 + text.length);
  return file;
}

it('reads the sizes and pieces of a models folder', async () => {
  const list = {
    pole: { model: 'a.glb', sizes: [{ height: 100, model: 'a.glb' }, { height: 300, model: 'missing.glb' }] },
    lift: { pieces: { mMidMesh: 'a.glb' }, numbers: { mMeshHeight: 200 } },
  };
  const { models, failed } = await readLocalModels(async (path) => {
    if (path === 'parts.json') return new TextEncoder().encode(JSON.stringify(list));
    return path === 'a.glb' ? glassFile() : undefined;
  });
  expect(failed).toEqual(['missing.glb']);
  expect(models.get('pole')!.sizes.map(({ height }) => height)).toEqual([100]);
  expect(models.get('lift')!.pieces.mMidMesh!.materials[0]).toMatchObject({
    transparent: true,
    opacity: 0.3,
    side: THREE.DoubleSide,
  });
});
