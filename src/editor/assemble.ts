import * as THREE from 'three';
import type { SaveEntity, Transform, Vec3 } from '../blueprint/types';
import type { LocalModel, LocalPart } from './localModels';
import { arrangePart, type Bend, type Piece } from './pieces';

// Puts parts of varying size together from the models in the person's folder.

export interface Assembly {
  /** Parts with the same key look the same. Without one, the model is this part's alone. */
  key?: string;
  build(): LocalModel;
}

const vector = ({ x, y, z }: Vec3) => new THREE.Vector3(x, y, z);

function toMatrix({ translation, rotation: { x, y, z, w }, scale3d }: Transform): THREE.Matrix4 {
  return new THREE.Matrix4().compose(vector(translation), new THREE.Quaternion(x, y, z, w).normalize(), vector(scale3d));
}

/** How far a model reaches along X. */
function lengthOf({ geometry }: LocalModel): number {
  geometry.computeBoundingBox();
  return geometry.boundingBox!.max.x;
}

/** Lays a model along a bend as Unreal's spline mesh does: from its low end to its high end along X. */
export function bent({ geometry, materials }: LocalModel, { from, leave, to, arrive, up }: Bend): LocalModel {
  const result = geometry.clone();
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const [start, first, end, last, sky] = [vector(from), vector(leave), vector(to), vector(arrive), vector(up)];
  const [position, normal] = [result.getAttribute('position'), result.getAttribute('normal')];
  const [point, ahead, turned] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Matrix4()];
  for (let i = 0; i < position.count; i++) {
    const t = (position.getX(i) - min.x) / (max.x - min.x);
    const [t2, t3] = [t * t, t * t * t];
    ahead.set(0, 0, 0)
      .addScaledVector(start, 6 * t2 - 6 * t).addScaledVector(first, 3 * t2 - 4 * t + 1)
      .addScaledVector(end, 6 * t - 6 * t2).addScaledVector(last, 3 * t2 - 2 * t).normalize();
    const side = sky.clone().cross(ahead).normalize();
    turned.makeBasis(ahead, side, ahead.clone().cross(side));
    point.set(0, position.getY(i), position.getZ(i)).applyMatrix4(turned)
      .addScaledVector(start, 2 * t3 - 3 * t2 + 1).addScaledVector(first, t3 - 2 * t2 + t)
      .addScaledVector(end, 3 * t2 - 2 * t3).addScaledVector(last, t3 - t2);
    position.setXYZ(i, point.x, point.y, point.z);
    point.fromBufferAttribute(normal, i).applyMatrix4(turned);
    normal.setXYZ(i, point.x, point.y, point.z);
  }
  result.boundingBox = result.boundingSphere = null;
  return { geometry: result, materials };
}

/** Joins pieces into one model that has each material once. */
function joinPieces(pieces: readonly Piece<LocalModel>[]): LocalModel {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const byMaterial = new Map<THREE.Material, number[]>();
  const vector = new THREE.Vector3();
  for (const piece of pieces) {
    const at = 'at' in piece ? toMatrix(piece.at) : new THREE.Matrix4();
    const { geometry, materials } = 'at' in piece ? piece.model : bent(piece.model, piece.bend);
    const first = positions.length / 3;
    const [position, normal, uv] = ['position', 'normal', 'uv'].map((name) => geometry.getAttribute(name)!);
    const turn = new THREE.Matrix3().getNormalMatrix(at);
    for (let i = 0; i < position!.count; i++) {
      vector.fromBufferAttribute(position!, i).applyMatrix4(at);
      positions.push(vector.x, vector.y, vector.z);
      vector.fromBufferAttribute(normal!, i).applyNormalMatrix(turn);
      normals.push(vector.x, vector.y, vector.z);
      uvs.push(uv!.getX(i), uv!.getY(i));
    }
    const index = geometry.getIndex()!;
    for (const { start, count, materialIndex } of geometry.groups) {
      const material = materials[materialIndex ?? 0]!;
      const corners = byMaterial.get(material) ?? [];
      byMaterial.set(material, corners);
      for (let i = start; i < start + count; i++) corners.push(first + index.getX(i));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const indices: number[] = [];
  [...byMaterial.values()].forEach((corners, i) => {
    geometry.addGroup(indices.length, corners.length, i);
    for (const corner of corners) indices.push(corner);
  });
  geometry.setIndex(indices);
  return { geometry, materials: [...byMaterial.keys()] };
}

/** The part at its real size, or undefined if the folder has nothing that fits it. */
export function assemblePart(part: SaveEntity, local: LocalPart): Assembly | undefined {
  const arrangement = arrangePart(part, local, lengthOf);
  if (!arrangement) return undefined;
  const { key, pieces } = arrangement;
  return {
    ...(key !== undefined && { key }),
    build() {
      const list = pieces();
      // A part that is one model as it is can share that model.
      if (list.length === 1 && 'at' in list[0]! && toMatrix(list[0].at).equals(new THREE.Matrix4())) return list[0].model;
      return joinPieces(list);
    },
  };
}
