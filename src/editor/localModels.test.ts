import * as THREE from 'three';
import { expect, it } from 'vitest';
import { toLocalModel } from './localModels';

it("turns a glTF scene into the part's own space, facing outwards", () => {
  const box = new THREE.Mesh(new THREE.BoxGeometry(2, 3, 4), new THREE.MeshStandardMaterial());
  box.position.set(1, 1.5, 2);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.1), new THREE.MeshStandardMaterial());
  const root = new THREE.Group().add(box, knob);

  const { geometry, materials } = toLocalModel(root);
  expect(materials).toHaveLength(2);
  expect(geometry.groups).toHaveLength(2);
  geometry.computeBoundingBox();
  expect(geometry.boundingBox!.max.x).toBeCloseTo(200);
  expect(geometry.boundingBox!.max.y).toBeCloseTo(400);
  expect(geometry.boundingBox!.max.z).toBeCloseTo(300);

  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  const corner = (i: number) => new THREE.Vector3().fromBufferAttribute(position, index.getX(i));
  const [a, b, c] = [corner(0), corner(1), corner(2)];
  const facing = b.sub(a).cross(c.sub(a)).normalize();
  const normal = new THREE.Vector3().fromBufferAttribute(geometry.getAttribute('normal'), index.getX(0));
  expect(facing.dot(normal)).toBeCloseTo(1);
});
