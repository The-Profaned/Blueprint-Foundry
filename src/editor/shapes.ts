import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SaveEntity, Vec3 } from '../blueprint/types';
import type { LocalBox, PartDef } from '../catalog';
import { familyOf, isFloorHole } from '../rules/families';
import { ELEVATOR_HALF_WIDTH } from '../rules/limits';
import { splinePosition } from '../rules/geometry';
import type { SplinePoint } from '../rules/types';
import { distance, toLocal } from './math';
import { allWirePoints } from './operations';

// Builds each part's geometry in the part's own space, in the game's units (cm, Z up).

const UNKNOWN: LocalBox = { min: { x: -50, y: -50, z: -50 }, max: { x: 50, y: 50, z: 50 } };

const vector = ({ x, y, z }: Vec3) => new THREE.Vector3(x, y, z);

function boxGeometry({ min, max }: LocalBox): THREE.BufferGeometry {
  return new THREE.BoxGeometry(max.x - min.x, max.y - min.y, max.z - min.z).translate(
    (min.x + max.x) / 2,
    (min.y + max.y) / 2,
    (min.z + max.z) / 2,
  );
}

function cylinderGeometry({ min, max }: LocalBox): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(0.5, 0.5, 1, 24)
    .rotateX(Math.PI / 2)
    .scale(max.x - min.x, max.y - min.y, max.z - min.z)
    .translate((min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2);
}

/** A box whose top slopes down to `lowEdge` at the +X end. */
function rampGeometry(bounds: LocalBox, lowEdge: number): THREE.BufferGeometry {
  const geometry = boxGeometry(bounds);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    if (position.getX(i) > bounds.min.x + 1 && position.getZ(i) > bounds.min.z + 1)
      position.setZ(i, bounds.min.z + lowEdge);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** The points of a part's curve, as it was saved. */
export function splinePoints(part: SaveEntity): SplinePoint[] {
  const values: any[] = part.properties.mSplineData?.values ?? [];
  return values.map(({ properties }) => ({
    location: properties.Location.value,
    arriveTangent: properties.ArriveTangent.value,
    leaveTangent: properties.LeaveTangent.value,
  }));
}

/** Points along the part's curve: a cubic Hermite spline, as the game stores it. */
function sampleSpline(part: SaveEntity): THREE.Vector3[] {
  const points = splinePoints(part);
  const samples = points.slice(0, 1).map(({ location }) => vector(location));
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const steps = THREE.MathUtils.clamp(Math.ceil(distance(a.location, b.location) / 50), 4, 48);
    for (let step = 1; step <= steps; step++) samples.push(vector(splinePosition(a, b, step / steps)));
  }
  return samples;
}

/** Sweeps a closed outline of [sideways, up] points along a path. */
function sweep(path: THREE.Vector3[], outline: [number, number][]): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  const side = new THREE.Vector3(0, 1, 0);
  path.forEach((point, i) => {
    const forward = path[Math.min(i + 1, path.length - 1)]!.clone().sub(path[Math.max(i - 1, 0)]!).normalize();
    const flat = new THREE.Vector3(0, 0, 1).cross(forward);
    // On a vertical stretch there is no level sideways direction, so carry on with the last one.
    if (flat.lengthSq() > 1e-4) side.copy(flat);
    else side.addScaledVector(forward, -side.dot(forward));
    side.normalize();
    const up = forward.clone().cross(side);
    for (const [across, above] of outline) {
      const corner = point.clone().addScaledVector(side, across).addScaledVector(up, above);
      positions.push(corner.x, corner.y, corner.z);
    }
  });
  const n = outline.length;
  for (let ring = 0; ring + 1 < path.length; ring++) {
    for (let k = 0; k < n; k++) {
      const [a, b] = [ring * n + k, ring * n + ((k + 1) % n)];
      indices.push(a, b, a + n, b, b + n, a + n);
    }
  }
  const last = (path.length - 1) * n;
  for (let k = 1; k + 1 < n; k++) indices.push(0, k + 1, k, last, last + k, last + k + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  // Separate faces, so that a belt's edges stay sharp.
  const faceted = geometry.toNonIndexed();
  faceted.computeVertexNormals();
  return faceted;
}

const rectangle = (width: number, height: number): [number, number][] => [
  [-width / 2, -height / 2],
  [width / 2, -height / 2],
  [width / 2, height / 2],
  [-width / 2, height / 2],
];
const circle = (diameter: number, sides = 12): [number, number][] =>
  Array.from({ length: sides }, (_, i) => {
    const angle = (i / sides) * Math.PI * 2;
    return [(Math.cos(angle) * diameter) / 2, (Math.sin(angle) * diameter) / 2];
  });

/** How far a wire hangs down in the middle, in cm, however long it is. The game's own shader says so. */
export const WIRE_DROP = 48;

/** Points along each hanging wire of a connection, in its own space. */
const wirePaths = (part: SaveEntity): THREE.Vector3[][] =>
  allWirePoints(part).map(([from, to]) =>
    Array.from({ length: 13 }, (_, i) => {
      const t = i / 12;
      const world = vector(from).lerp(vector(to), t);
      world.z -= WIRE_DROP * 4 * t * (1 - t);
      return vector(toLocal(part.transform, world));
    }),
  );

function wireGeometry(part: SaveEntity): THREE.BufferGeometry {
  const wires = wirePaths(part).map((path) => sweep(path, circle(8, 5)));
  return wires.length > 0 ? mergeGeometries(wires) : boxGeometry(UNKNOWN);
}

function liftGeometry(part: SaveEntity): THREE.BufferGeometry {
  const top: Vec3 = part.properties.mTopTransform.value.properties.Translation?.value ?? { x: 0, y: 0, z: 0 };
  return boxGeometry({
    min: { x: -100, y: -100, z: Math.min(0, top.z) - 50 },
    max: { x: 100, y: 100, z: Math.max(0, top.z) + 50 },
  });
}

/** A signal with its post on the left of the track, for trains that go the way it faces. */
export const isLeftHanded = (part: SaveEntity): boolean => part.properties.mIsLeftHanded?.value === true;

/** How thick the floor around a floor hole is. The usual foundation stands in while a new hole has none. */
export const holeThickness = (part: SaveEntity): number => part.properties.mSnappedBuildingThickness?.value ?? 400;

export function buildGeometry(part: SaveEntity, definition: PartDef | undefined): THREE.BufferGeometry {
  if (part.properties.mTopTransform) return liftGeometry(part);
  if (isFloorHole(part.typePath)) {
    // Stands out a little on both sides, so that it can be seen and clicked.
    const reach = holeThickness(part) / 2 + 10;
    return cylinderGeometry({ min: { x: -100, y: -100, z: -reach }, max: { x: 100, y: 100, z: reach } });
  }
  if (familyOf(part.typePath) === 'elevator' && part.properties.mHeight) {
    const half = ELEVATOR_HALF_WIDTH;
    return boxGeometry({ min: { x: -half, y: -half, z: 0 }, max: { x: half, y: half, z: part.properties.mHeight.value } });
  }
  const shape = definition?.shape;
  if (shape?.kind === 'wire') return wireGeometry(part);
  if (shape?.kind === 'spline' || part.properties.mSplineData) {
    const path = sampleSpline(part);
    if (path.length < 2) return boxGeometry(UNKNOWN);
    const { profile, width, height } =
      shape?.kind === 'spline' ? shape : { profile: 'pipe', width: 100, height: 100 };
    return sweep(path, profile === 'pipe' ? circle(width) : rectangle(width, height));
  }
  if (shape?.kind === 'beam') {
    const length: number = part.properties.mLength?.value ?? 100;
    const { width, height } = shape;
    return boxGeometry({
      min: { x: 0, y: -width / 2, z: -height / 2 },
      max: { x: length, y: width / 2, z: height / 2 },
    });
  }
  // The catalog knows no size for a few parts. They still have to be seen and clicked.
  if (shape?.kind === 'box') {
    const { min, max } = shape.bounds.max.x > shape.bounds.min.x ? shape.bounds : UNKNOWN;
    // Poles are measured at their first height.
    const [first] = definition?.variations ?? [];
    const taller = first ? (part.properties.mHeight?.value ?? first.height) - first.height : 0;
    if (isLeftHanded(part)) return boxGeometry({ min: { ...min, y: -max.y }, max: { ...max, y: -min.y } });
    return boxGeometry({ min, max: { ...max, z: max.z + taller } });
  }
  if (shape?.kind === 'cylinder') return cylinderGeometry(shape.bounds);
  if (shape?.kind === 'ramp') return rampGeometry(shape.bounds, shape.lowEdge);
  return boxGeometry(UNKNOWN);
}

/** Parts with the same key look the same, so they can share one geometry. */
export function geometryKey(part: SaveEntity): string | undefined {
  if (part.properties.mSplineData || part.properties.mTopTransform || part.properties.mWireInstances) return undefined;
  const length: number = part.properties.mLength?.value ?? part.properties.mSnappedBuildingThickness?.value ?? 0;
  // Beams of odd lengths are rare, except while one is being drawn.
  const height: number = part.properties.mHeight?.value ?? 0;
  return length % 100 === 0 ? `${part.typePath}|${length}|${height}${isLeftHanded(part) ? '|left' : ''}` : undefined;
}
