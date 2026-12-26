import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { Blueprint, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { hologramMaterial, setHologramState, type Flight, type HologramState, type Ray } from '../feel';
import { moveTransform, yaw, type RigidMove } from './math';
import type { Connector } from './connectors';
import type { DrawAim } from './drawing';
import { assemblePart } from './assemble';
import { looksLike } from './pieces';
import type { LocalPart } from './localModels';
import { partCategory } from './names';
import { isPart, isWire } from './operations';
import { buildGeometry, geometryKey } from './shapes';

const COLORS: Record<string, number> = {
  Foundations: 0x8b9299,
  Architecture: 0xa89f91,
  Production: 0xc08a9e,
  Logistics: 0x5b8fc7,
  Transport: 0x9a7fc4,
  Power: 0x58b08a,
};
const OTHER_COLOR = 0x9aa3ad;
const SELECTED = 0xffd24a;
const PROBLEM = 0xe5484d;

interface Shape {
  geometry: THREE.BufferGeometry;
  edges: THREE.BufferGeometry;
  /** The model's own materials, one for each group of the geometry. */
  materials?: THREE.Material[];
}
interface Drawn {
  part: SaveEntity;
  mesh: THREE.Mesh;
  shape: Shape;
  shared: boolean;
}

/** How far away the game lets you build and dismantle, in metres. */
export const BUILD_REACH = 100;
/** How near a connector the pointer must be to pick it, in pixels. */
const CONNECTOR_REACH = 22;
/** How far from the middle a click on the floor still counts, in metres. */
const FLOOR_REACH = 60;
const FLOOR = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

export type GizmoMode = 'translate' | 'rotate';

export interface ViewEvents {
  /** A click on a part, or on nothing. */
  pick(id: string | undefined, additive: boolean): void;
  /** The gizmo is being dragged. Turns are in degrees around the vertical axis. */
  drag(offset: Vec3, turn: number): void;
  drop(): void;
  /** The pointer is over this point while a part is being placed. `normal` is the way the surface of a part faces there. */
  hover(point: Vec3 | undefined, partId: string | undefined, ctrl: boolean, normal?: Vec3): void;
  place(): void;
}

/**
 * Draws the blueprint. Parts sit in a group that maps the game's space (cm, Z up, left-handed)
 * to three.js (m, Y up, right-handed), so each keeps the game's own position and rotation.
 */
export class BlueprintView {
  private renderer = new THREE.WebGLRenderer({ antialias: true });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1000);
  private world = new THREE.Group();
  private designer = new THREE.Group();
  private orbit: OrbitControls;
  private gizmo: TransformControls;
  private pivot = new THREE.Object3D();
  private pivotStart = new THREE.Vector3();
  private drawn = new Map<string, Drawn>();
  private shapes = new Map<string, Shape>();
  private materials = new Map<string, THREE.MeshStandardMaterial>();
  private edgeMaterial = new THREE.LineBasicMaterial({ color: 0x11161c, transparent: true, opacity: 0.55 });
  private selection: ReadonlySet<string> = new Set();
  private problems: ReadonlySet<string> = new Set();
  private ghost: THREE.Mesh | undefined;
  private ownsGhost = false;
  /** The line the ghost shows, if it isn't a whole part. */
  private line: SaveEntity | undefined;
  private pointer = new THREE.Vector2();
  private connectors: Connector[] = [];
  private markers = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({ color: 0x7fe3c4, size: 12, sizeAttenuation: false, depthTest: false, transparent: true }),
  );
  private models: ReadonlyMap<string, LocalPart> = new Map();
  private hologram = hologramMaterial('valid');
  private flight: Flight | undefined;
  private onFrame: ((dt: number) => void) | undefined;
  private frameRequested = false;

  constructor(
    private container: HTMLElement,
    private events: ViewEvents,
  ) {
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    container.append(this.renderer.domElement);
    this.scene.background = new THREE.Color(0x1b2027);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x5a626c, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(30, 60, 20);
    this.scene.add(sun);

    this.world.matrixAutoUpdate = false;
    this.world.matrix.set(0.01, 0, 0, 0, 0, 0, 0.01, 0, 0, 0.01, 0, 0, 0, 0, 0, 1);
    this.scene.add(this.world, this.designer, this.pivot);
    this.markers.visible = false;
    this.markers.frustumCulled = false;
    this.markers.renderOrder = 1;
    this.world.add(this.markers);

    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    // Stay above the floor.
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.02;
    this.orbit.addEventListener('change', () => this.requestRender());

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.scene.add(this.gizmo.getHelper());
    this.gizmo.addEventListener('change', () => this.requestRender());
    this.gizmo.addEventListener('dragging-changed', ({ value }) => {
      this.orbit.enabled = !value;
      if (value) this.pivotStart.copy(this.pivot.position);
      else events.drop();
    });
    this.gizmo.addEventListener('objectChange', () => {
      const offset = this.pivot.position.clone().sub(this.pivotStart);
      const turn = new THREE.Euler().setFromQuaternion(this.pivot.quaternion, 'YXZ').y;
      // Swapping two axes mirrors space, so a turn changes direction.
      events.drag(toGame(offset), -THREE.MathUtils.radToDeg(turn));
    });

    this.listenToPointer();
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** Flies from where the camera is, calling `onFrame` before each frame. Without it, orbits again. */
  setFlying(onFrame: ((dt: number) => void) | undefined): void {
    this.onFrame = onFrame;
    this.orbit.enabled = !onFrame;
    if (!onFrame) {
      this.flight = undefined;
      const ahead = this.camera.getWorldDirection(new THREE.Vector3());
      this.orbit.target.copy(this.camera.position).addScaledVector(ahead, 15);
      this.orbit.update();
      return;
    }
    const { x, y, z } = toGame(this.camera.getWorldDirection(new THREE.Vector3()));
    this.flight = {
      position: toGame(this.camera.position),
      velocity: { x: 0, y: 0, z: 0 },
      yaw: THREE.MathUtils.radToDeg(Math.atan2(y, x)),
      pitch: THREE.MathUtils.radToDeg(Math.atan2(z, Math.hypot(x, y))),
    };
    let last = performance.now();
    let lastError = '';
    const step = (now: number) => {
      if (this.onFrame !== onFrame) return;
      // A tab in the background comes back with a long gap, which shouldn't become a leap.
      try {
        onFrame(Math.min(0.1, Math.max(0, now - last) / 1000));
      } catch (error) {
        // One part that can't be shown shouldn't freeze everything, saving included.
        if (`${error}` !== lastError) console.error(error);
        lastError = `${error}`;
      }
      last = now;
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  steer(change: (flight: Flight) => Flight): void {
    if (!this.flight) return;
    this.flight = change(this.flight);
    const yaw = THREE.MathUtils.degToRad(this.flight.yaw);
    const pitch = THREE.MathUtils.degToRad(this.flight.pitch);
    this.camera.position.copy(fromGame(this.flight.position));
    this.camera.lookAt(
      this.camera.position.x + Math.cos(yaw) * Math.cos(pitch),
      this.camera.position.y + Math.sin(pitch),
      this.camera.position.z + Math.sin(yaw) * Math.cos(pitch),
    );
  }

  /** What the middle of the screen points at, within building reach. */
  aim(): { part?: SaveEntity; point?: Vec3; normal?: Vec3; heading: number; ray: Ray } {
    this.camera.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    ray.far = BUILD_REACH;
    const hit = this.hit(ray);
    const point = hit?.point ?? ray.ray.intersectPlane(FLOOR, new THREE.Vector3());
    return {
      heading: this.flight?.yaw ?? 0,
      ray: { origin: toGame(ray.ray.origin), direction: toDirection(ray.ray.direction) },
      ...(hit && { part: this.drawn.get(hit.object.userData.id)?.part, normal: facing(hit, ray) }),
      ...(point && point.distanceTo(this.camera.position) <= BUILD_REACH && { point: toGame(point) }),
    };
  }

  private listenToPointer(): void {
    const canvas = this.renderer.domElement;
    let pressed: { x: number; y: number } | undefined;
    canvas.addEventListener('pointerdown', (event) => {
      pressed = event.button === 0 && !this.gizmo.axis && !this.flight ? { x: event.clientX, y: event.clientY } : undefined;
    });
    canvas.addEventListener('pointerup', (event) => {
      const isClick = pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 4;
      pressed = undefined;
      if (!isClick) return;
      if (this.ghost || this.markers.visible) this.events.place();
      else this.events.pick(this.partAt(event), event.ctrlKey || event.metaKey || event.shiftKey);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!(this.ghost || this.markers.visible) || this.flight) return;
      this.pointer.copy(this.pointerAt(event));
      const { point, partId, normal } = this.surfaceAt(event);
      this.events.hover(point, partId, event.ctrlKey, normal);
    });
  }

  private pointerAt(event: PointerEvent): THREE.Vector2 {
    const box = this.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      1 - ((event.clientY - box.top) / box.height) * 2,
    );
  }

  private rayAt(event: PointerEvent): THREE.Raycaster {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(this.pointerAt(event), this.camera);
    return ray;
  }

  /** Marks the connectors that can be clicked. Undefined when nothing is being drawn. */
  showConnectors(connectors: Connector[] | undefined): void {
    if (this.markers.visible ? connectors === this.connectors : !connectors) return;
    this.markers.visible = connectors !== undefined;
    this.connectors = connectors ?? [];
    this.markers.geometry.dispose();
    this.markers.geometry = new THREE.BufferGeometry().setFromPoints(
      this.connectors.map(({ position: { x, y, z } }) => new THREE.Vector3(x, y, z)),
    );
    this.requestRender();
  }

  /** What the pointer, or the middle of the screen in flight, means for the line being drawn. */
  drawAim(hit: Pick<DrawAim, 'point' | 'partId' | 'normal' | 'fine'>): DrawAim {
    this.camera.updateMatrixWorld();
    const pointer = this.flight ? new THREE.Vector2(0, 0) : this.pointer;
    const { clientWidth, clientHeight } = this.container;
    let nearest = CONNECTOR_REACH;
    let connector: Connector | undefined;
    for (const candidate of this.connectors) {
      const at = fromGame(candidate.position).project(this.camera);
      if (at.z > 1) continue;
      const pixels = Math.hypot(((at.x - pointer.x) * clientWidth) / 2, ((at.y - pointer.y) * clientHeight) / 2);
      if (pixels < nearest) [nearest, connector] = [pixels, candidate];
    }
    const ray = new THREE.Raycaster();
    ray.setFromCamera(pointer, this.camera);
    return {
      connector,
      point: hit.point,
      partId: hit.partId,
      normal: hit.normal,
      fine: hit.fine ?? false,
      ray: { origin: toGame(ray.ray.origin), direction: toDirection(ray.ray.direction) },
      heightOver: (column) => {
        const foot = fromGame({ ...column, z: -10_000 });
        const on = new THREE.Vector3();
        ray.ray.distanceSqToSegment(foot, foot.clone().setY(100), undefined, on);
        return on.y * 100;
      },
    };
  }

  /** Shows a line where it would be built, with the supports that come along, or nothing. */
  showLine(part: SaveEntity | undefined, state: HologramState = 'valid', also: readonly SaveEntity[] = []): void {
    if (part === this.line) return;
    this.showGhost(undefined);
    this.line = part;
    if (!part) return;
    const { shape, shared } = this.shapeOf(part);
    this.ghost = new THREE.Mesh(ungrouped(shape.geometry), this.hologram);
    this.ownsGhost = !shared;
    if (!shared) shape.edges.dispose();
    this.world.add(this.ghost);
    this.moveGhost([part.transform], state);
    const toGhost = this.ghost.matrix.clone().invert();
    for (const support of also) {
      const mesh = new THREE.Mesh(ungrouped(this.shapeOf(support).shape.geometry), this.hologram);
      applyTransform(mesh, support.transform);
      mesh.updateMatrix();
      mesh.applyMatrix4(toGhost);
      this.ghost.add(mesh);
    }
  }

  private hit(ray: THREE.Raycaster): THREE.Intersection | undefined {
    this.scene.updateMatrixWorld();
    return ray.intersectObjects([...this.drawn.values()].map(({ mesh }) => mesh), false)[0];
  }

  private partAt(event: PointerEvent): string | undefined {
    return this.hit(this.rayAt(event))?.object.userData.id;
  }

  private surfaceAt(event: PointerEvent): { point?: Vec3; partId?: string; normal?: Vec3 } {
    const ray = this.rayAt(event);
    const hit = this.hit(ray);
    const point = hit?.point ?? ray.ray.intersectPlane(FLOOR, new THREE.Vector3());
    // Near the horizon the floor is kilometres away.
    if (!point || Math.max(Math.abs(point.x), Math.abs(point.z)) >= FLOOR_REACH) return {};
    return { point: toGame(point), ...(hit && { partId: hit.object.userData.id as string, normal: facing(hit, ray) }) };
  }

  private shapeOf(part: SaveEntity): { shape: Shape; shared: boolean } {
    const local = this.models.get(looksLike(part.typePath));
    const assembly = local && assemblePart(part, local);
    const key = assembly ? assembly.key && `model|${assembly.key}` : geometryKey(part);
    const known = key === undefined ? undefined : this.shapes.get(key);
    if (known) return { shape: known, shared: true };
    const model = assembly?.build();
    const geometry = model?.geometry ?? buildGeometry(part, catalog.get(part.typePath));
    // Real models are readable without drawn edges, which would be slow to work out.
    const edges = model ? new THREE.BufferGeometry() : new THREE.EdgesGeometry(geometry, 35);
    const shape: Shape = { geometry, edges, ...(model && { materials: model.materials }) };
    if (key !== undefined) this.shapes.set(key, shape);
    return { shape, shared: key !== undefined };
  }

  private material(category: string, state: 'normal' | 'selected' | 'problem') {
    const key = `${category}|${state}`;
    let material = this.materials.get(key);
    if (!material) {
      const color = { normal: COLORS[category] ?? OTHER_COLOR, selected: SELECTED, problem: PROBLEM }[state];
      material = new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.05 });
      // Push faces back a little so that edges and touching parts stay readable.
      Object.assign(material, { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      this.materials.set(key, material);
    }
    return material;
  }

  /** Draws the blueprint, rebuilding only the parts that changed. */
  show(blueprint: Blueprint): void {
    const present = new Set<string>();
    for (const part of blueprint.objects) {
      if (!isPart(part)) continue;
      const id = part.instanceName;
      present.add(id);
      const old = this.drawn.get(id);
      if (old?.part === part) {
        applyTransform(old.mesh, part.transform);
        continue;
      }
      if (old) this.erase(id);
      const { shape, shared } = this.shapeOf(part);
      const mesh = new THREE.Mesh(shape.geometry);
      mesh.add(new THREE.LineSegments(shape.edges, this.edgeMaterial));
      mesh.userData.id = id;
      applyTransform(mesh, part.transform);
      this.world.add(mesh);
      this.drawn.set(id, { part, mesh, shape, shared });
    }
    for (const id of [...this.drawn.keys()]) if (!present.has(id)) this.erase(id);
    this.paint();
    this.showDesigner(designerSize(blueprint));
  }

  /** Draws these parts with real models. Parts without one, such as belts and pipes, stay as they are. */
  useModels(models: ReadonlyMap<string, LocalPart>): void {
    this.models = models;
    for (const id of [...this.drawn.keys()]) this.erase(id);
    // Shapes from a folder chosen before would otherwise stay in use.
    for (const [key, { geometry, edges }] of this.shapes) {
      geometry.dispose();
      edges.dispose();
      this.shapes.delete(key);
    }
  }

  private erase(id: string): void {
    const { mesh, shape, shared } = this.drawn.get(id)!;
    this.world.remove(mesh);
    if (!shared) {
      shape.geometry.dispose();
      shape.edges.dispose();
    }
    this.drawn.delete(id);
  }

  mark(selection: ReadonlySet<string>, problems: ReadonlySet<string>): void {
    this.selection = selection;
    this.problems = problems;
    this.paint();
  }

  private paint(): void {
    for (const [id, { part, mesh, shape }] of this.drawn) {
      const state = this.selection.has(id) ? 'selected' : this.problems.has(id) ? 'problem' : 'normal';
      const plain = this.material(partCategory(part.typePath), state);
      // A mesh whose geometry has groups needs one material for each.
      mesh.material = shape.materials ? (state === 'normal' ? shape.materials : shape.materials.map(() => plain)) : plain;
    }
    this.requestRender();
  }

  private showDesigner(size: Vec3): void {
    const key = `${size.x},${size.y},${size.z}`;
    if (this.designer.userData.key === key) return;
    this.designer.userData.key = key;
    this.designer.clear();
    const [x, y, z] = [size.x / 100, size.z / 100, size.y / 100];
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(x, y, z).translate(0, y / 2, 0)),
      new THREE.LineBasicMaterial({ color: 0x4d9de0, transparent: true, opacity: 0.6 }),
    );
    const metres = new THREE.GridHelper(x, x, 0x39424d, 0x2a313a);
    const foundations = new THREE.GridHelper(x, x / 8, 0x5a6673, 0x5a6673);
    metres.position.y = -0.02;
    foundations.position.y = -0.01;
    this.designer.add(outline, metres, foundations);
  }

  /** Shows parts where a move would put them, without changing the blueprint. */
  preview(ids: ReadonlySet<string>, move: RigidMove): void {
    for (const id of ids) {
      const drawn = this.drawn.get(id);
      if (drawn && !isWire(drawn.part)) applyTransform(drawn.mesh, moveTransform(move, drawn.part.transform));
    }
    this.requestRender();
  }

  /** Puts the handle back where the drag began and lets go of it. */
  cancelDrag(): void {
    this.gizmo.reset();
    this.gizmo.axis = null;
    this.gizmo.dragging = false;
  }

  showGizmo(at: Vec3 | undefined, mode: GizmoMode): void {
    if (!at) {
      this.gizmo.detach();
    } else {
      this.pivot.position.copy(fromGame(at));
      this.pivot.quaternion.identity();
      this.gizmo.setMode(mode);
      // Parts turn around the vertical axis only, as in the game.
      this.gizmo.showX = this.gizmo.showZ = mode === 'translate';
      this.gizmo.showE = false;
      this.gizmo.attach(this.pivot);
    }
    this.requestRender();
  }

  showGhost(part: SaveEntity | undefined, state: HologramState = 'valid'): void {
    if (this.ghost) this.world.remove(this.ghost);
    // Most lines have a shape of their own, which is of no more use.
    if (this.ownsGhost) this.ghost?.geometry.dispose();
    this.ownsGhost = false;
    this.ghost = this.line = undefined;
    if (part) {
      this.ghost = new THREE.Mesh(ungrouped(this.shapeOf(part).shape.geometry), this.hologram);
      setHologramState(this.hologram, state);
      this.ghost.visible = false;
      this.world.add(this.ghost);
    }
    this.requestRender();
  }

  hideGhost(): void {
    if (this.ghost) this.ghost.visible = false;
  }

  /** Shows the ghost in each of these places. */
  moveGhost(places: readonly Transform[], state: HologramState): void {
    const { ghost } = this;
    const [first] = places;
    if (!ghost || !first) return;
    setHologramState(this.hologram, state);
    ghost.visible = true;
    applyTransform(ghost, first);
    while (ghost.children.length > places.length - 1) ghost.remove(ghost.children.at(-1)!);
    while (ghost.children.length < places.length - 1) ghost.add(new THREE.Mesh(ghost.geometry, this.hologram));
    ghost.updateMatrix();
    const toGhost = ghost.matrix.clone().invert();
    ghost.children.forEach((copy, i) => {
      applyTransform(copy, places[i + 1]!);
      copy.updateMatrix();
      copy.applyMatrix4(toGhost);
    });
    this.requestRender();
  }

  /** Puts the camera where the whole designer, or the given parts, are in view. */
  frame(size: Vec3, ids?: ReadonlySet<string>): void {
    this.scene.updateMatrixWorld();
    const box = new THREE.Box3();
    for (const id of ids ?? this.drawn.keys()) {
      const drawn = this.drawn.get(id);
      if (drawn) box.expandByObject(drawn.mesh);
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(-8, 0, -8), new THREE.Vector3(8, 8, 8));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const reach = Math.max(sphere.radius, 3) / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2));
    this.orbit.target.copy(sphere.center);
    this.camera.position
      .set(0.75, 0.6, 0.9)
      .normalize()
      .multiplyScalar(Math.min(reach, (size.x / 100) * 4))
      .add(sphere.center);
    this.orbit.update();
    this.requestRender();
  }

  /** The game axis that points most nearly to the right, or away, on screen. */
  screenAxis(direction: 'right' | 'away'): Vec3 {
    const look = this.camera.getWorldDirection(new THREE.Vector3());
    const flat = direction === 'away' ? look : new THREE.Vector3(-look.z, 0, look.x);
    return Math.abs(flat.x) > Math.abs(flat.z)
      ? { x: Math.sign(flat.x), y: 0, z: 0 }
      : { x: 0, y: Math.sign(flat.z), z: 0 };
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.requestRender();
  }

  private requestRender(): void {
    if (this.frameRequested) return;
    this.frameRequested = true;
    requestAnimationFrame(() => {
      this.frameRequested = false;
      this.renderer.render(this.scene, this.camera);
    });
  }
}

/** The way the surface that a ray hits faces, always towards the ray. */
function facing({ face, object }: THREE.Intersection, { ray }: THREE.Raycaster): Vec3 {
  const normal = face!.normal.clone().transformDirection(object.matrixWorld);
  return toDirection(normal.dot(ray.direction) > 0 ? normal.negate() : normal);
}

const toDirection = ({ x, y, z }: THREE.Vector3): Vec3 => ({ x, y: z, z: y });
const toGame = ({ x, y, z }: THREE.Vector3): Vec3 => ({ x: x * 100, y: z * 100, z: y * 100 });
const fromGame = ({ x, y, z }: Vec3) => new THREE.Vector3(x / 100, z / 100, y / 100);

/** The same shape, drawn with a single material. */
function ungrouped(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  if (geometry.groups.length === 0) return geometry;
  const whole = new THREE.BufferGeometry();
  whole.setIndex(geometry.getIndex());
  whole.setAttribute('position', geometry.getAttribute('position'));
  whole.setAttribute('normal', geometry.getAttribute('normal'));
  return whole;
}

function applyTransform(mesh: THREE.Object3D, { translation: t, rotation: r, scale3d: s }: Transform): void {
  mesh.position.set(t.x, t.y, t.z);
  mesh.quaternion.set(r.x, r.y, r.z, r.w).normalize();
  mesh.scale.set(s.x, s.y, s.z);
}

/** Inside size of the designer in cm. The file counts it in 8 m foundations. */
export function designerSize(blueprint: Blueprint): Vec3 {
  const { x, y, z } = blueprint.header.designerDimension ?? { x: 4, y: 4, z: 4 };
  return { x: x * 800, y: y * 800, z: z * 800 };
}

export const upright = (translation: Vec3, degrees: number): Transform => ({
  translation,
  rotation: yaw(degrees),
  scale3d: { x: 1, y: 1, z: 1 },
});
