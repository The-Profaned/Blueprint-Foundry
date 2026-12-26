// Draws blueprints as plain blocks with our own shapes. No art from the game is used.
// Parts come in the game's own space: centimetres, X ahead, Y to the right, Z up.
import * as THREE from 'three';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
/** A colour of the page as the browser works it out, as its light and dark ones are written in one. */
const css = (name) => {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = `var(${name})`;
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
};
const box = (x0, x1, y0, y1, z0, z1) => new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);

/** Joins plain geometries into one. */
function merge(list) {
  const position = [], normal = [];
  for (const one of list) {
    const flat = one.index ? one.toNonIndexed() : one;
    for (const value of flat.attributes.position.array) position.push(value);
    for (const value of flat.attributes.normal.array) normal.push(value);
  }
  const all = new THREE.BufferGeometry();
  all.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  all.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  return all;
}

/** Our own drawing of a part: what it is made of, each with a paint. */
function drawingOf({ k, shape }, length) {
  if (shape?.kind === 'beam') {
    const l = length ?? 100;
    if (k === 'Beam_H') return [['steel', merge([box(0, l, -50, 50, 34, 50), box(0, l, -50, 50, -50, -34), box(0, l, -8, 8, -34, 34)])]];
    return [['steel', box(0, l, -30, 30, -30, 30)]];
  }
  if (shape?.kind === 'ramp') {
    const { min, max } = shape.bounds, g = box(min.x, max.x, min.y, max.y, min.z, max.z).toNonIndexed(), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getX(i) > 0 && p.getZ(i) > 0) p.setZ(i, min.z + shape.lowEdge);
    g.computeVertexNormals();
    return [['floor', g]];
  }
  if (/^Conveyor(Lift)/.test(k)) return [['steel', box(-90, 90, -90, 90, Math.min(0, length) - 40, Math.max(0, length) + 40)]];
  if (/Signal$/.test(k)) {
    const y = 440;
    return [
      ['steel', merge([box(-16, 16, y - 16, y + 16, -50, 900), box(-45, 45, y - 45, y + 45, -50, 40)])],
      ['dark', box(-38, 38, y - 75, y + 75, 860, 1090)],
      ['signal', merge([box(-46, 46, y - 48, y + 48, 990, 1070), ...(/Path/.test(k) ? [box(-46, 46, y - 48, y + 48, 880, 960)] : [])])],
    ];
  }
  if (k === 'RailroadSwitchControl') return [['steel', box(-216, -184, 380, 412, -40, 300)], ['dark', box(-250, -150, 350, 440, 220, 420)]];
  if (/^PowerPole/.test(k)) return [['steel', merge([box(-14, 14, -14, 14, -50, 700), box(-55, 55, -10, 10, 640, 665)])], ['dark', box(-34, 34, -34, 34, 690, 750)]];
  if (/^Fence/.test(k)) {
    const rise = k.startsWith('FenceRamp') ? (k.endsWith('_L') ? 1 : -1) * 200 : 0;
    const at = (y) => (rise ? ((y * Math.sign(rise)) / 800 + 0.5) * 200 : 0);
    const posts = [-392, -200, 0, 200, 392].map((y) => box(-7, 7, y - 7, y + 7, at(y), at(y) + 100));
    const rail = (z) => {
      const g = box(-6, 6, -400, 400, z - 6, z + 6), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + at(p.getY(i)));
      g.computeVertexNormals();
      return g;
    };
    return [['steel', merge([...posts, rail(96), rail(52)])]];
  }
  if (k === 'SmelterMk1') return [
    ['machine', merge([box(-215, 215, -290, 190, 0, 330), box(-150, 150, -230, 130, 330, 520)])],
    ['steel', merge([box(-70, 70, -190, -50, 520, 850), box(60, 120, 40, 100, 520, 700)])],
    ['dark', merge([box(-95, 95, -300, -270, 60, 270), box(-95, 95, 170, 200, 60, 270)])],
    ['glow', box(-216, 216, -60, 40, 120, 210)],
  ];
  if (k === 'OilRefinery') return [
    ['machine', merge([box(-500, 500, -1000, 1000, 0, 420), box(-430, 60, -760, 300, 420, 1150)])],
    ['steel', merge([new THREE.CylinderGeometry(210, 210, 2300, 16).rotateX(Math.PI / 2).translate(240, 560, 1570), new THREE.CylinderGeometry(120, 120, 2600, 14).rotateX(Math.PI / 2).translate(-240, 700, 1720), new THREE.CylinderGeometry(150, 150, 1200, 14).rotateX(Math.PI / 2).translate(270, -420, 1020)])],
    ['dark', merge([box(150, 330, -1012, -990, 60, 250), box(-330, -150, -1012, -990, 60, 250), box(-100, 100, 990, 1014, 60, 250)])],
    ['glow', box(-435, 65, -300, -140, 640, 760)],
  ];
  if (k === 'ConstructorMk1') return [
    ['machine', merge([box(-390, 390, -480, 450, 0, 260), box(-390, -200, -400, 380, 260, 640), box(200, 390, -400, 380, 260, 640)])],
    ['steel', merge([box(-200, 200, -120, 120, 560, 700), box(-70, 70, -70, 70, 380, 560)])],
    ['dark', merge([box(-95, 95, -496, -470, 60, 250), box(-95, 95, 440, 465, 60, 250)])],
  ];
  if (/^StorageContainer/.test(k)) return [
    ['machine', box(-240, 240, -500, 500, 15, 440)],
    ['steel', merge([-380, -130, 130, 380].flatMap((y) => [box(-249, 249, y - 14, y + 14, 15, 450)]))],
    ['dark', merge([box(-95, 95, -512, -495, 60, 250), box(-95, 95, 495, 514, 60, 250)])],
  ];
  if (/^ConveyorAttachment/.test(k)) return [['machine', box(-150, 150, -150, 150, -100, 70)], ['dark', merge([box(-200, 200, -80, 80, -60, 40), box(-80, 80, -200, 200, -60, 40)])], ['steel', box(-100, 100, -100, 100, 70, 110)]];
  const { min, max } = shape?.bounds ?? { min: { x: -50, y: -50, z: -50 }, max: { x: 50, y: 50, z: 50 } };
  const paint = /Foundation|QuarterPipe|Catwalk/.test(k) ? 'floor' : /Pillar/.test(k) ? 'steel' : 'machine';
  return [[paint, box(min.x, max.x, min.y, max.y, min.z, max.z)]];
}

/** Sweeps [aside, up] outlines along points. */
function sweep(points, outlines) {
  const position = [], n = points.length / 3;
  const at = (i) => new THREE.Vector3(points[i * 3], points[i * 3 + 1], points[i * 3 + 2]);
  const rings = [];
  for (let i = 0; i < n; i++) {
    const ahead = at(Math.min(i + 1, n - 1)).sub(at(Math.max(i - 1, 0))).normalize();
    const side = new THREE.Vector3(-ahead.y, ahead.x, 0);
    if (side.lengthSq() < 1e-4) side.set(0, 1, 0);
    side.normalize();
    rings.push([at(i), side, ahead.clone().cross(side)]);
  }
  for (const outline of outlines) {
    const corner = ([c, s, u], [a, z]) => c.clone().addScaledVector(s, a).addScaledVector(u, z);
    const quad = (a, b, c, d) => { for (const v of [a, b, c, b, d, c]) position.push(v.x, v.y, v.z); };
    for (let i = 0; i + 1 < n; i++) for (let k = 0; k < outline.length; k++) {
      const next = outline[(k + 1) % outline.length];
      quad(corner(rings[i], outline[k]), corner(rings[i], next), corner(rings[i + 1], outline[k]), corner(rings[i + 1], next));
    }
    if (outline.length === 4) {
      const [a, b, c, d] = outline.map((o) => corner(rings[0], o)), [e, f, g, h] = outline.map((o) => corner(rings[n - 1], o));
      quad(b, a, c, d); quad(e, f, h, g);
    }
  }
  const all = new THREE.BufferGeometry();
  all.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  all.computeVertexNormals();
  return all;
}
const slab = (a0, a1, z0, z1) => [[a0, z0], [a1, z0], [a1, z1], [a0, z1]];
const lineOf = (k) => {
  if (k === 'RailroadTrack') return [['bed', [slab(-150, 150, 20, 95)]], ['rail', [slab(-92, -68, 95, 135), slab(68, 92, 95, 135)]]];
  if (/^ConveyorBelt/.test(k)) return [[/Mk5/.test(k) ? 'fast' : 'belt', [slab(-78, 78, -16, 0)]], ['steel', [slab(-92, -78, -24, 12), slab(78, 92, -24, 12)]]];
  const round = Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * 65, Math.sin((i * Math.PI) / 4) * 65]);
  return [['pipe', [round]]];
};

const PAINTS = { floor: '--m-floor', steel: '--m-steel', machine: '--m-machine', dark: '--m-dark', bed: '--m-bed', rail: '--m-rail', belt: '--m-belt', fast: '--accent', pipe: '--m-pipe', signal: '--accent', glow: '--accent', train: '--accent', wagon: '--m-machine' };

export class View {
  constructor(canvas, { fov = 32, grid = 800, onFrame } = {}) {
    Object.assign(this, { canvas, onFrame, dirty: true, az: -0.9, el: 0.6, dist: 120, target: new THREE.Vector3(), visible: false });
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(fov, 1, 1, 4000);
    this.sky = new THREE.HemisphereLight(0xffffff, 0x3a5fd0, 1.7);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.normalBias = 0.12;
    // From the game's space to the page's: metres, and Y up. That also turns left into right, as the game's space is left-handed.
    this.scene.fog = new THREE.Fog(0xffffff, 1, 2);
    this.root = new THREE.Group();
    this.root.matrixAutoUpdate = false;
    this.root.matrix.set(0.01, 0, 0, 0, 0, 0, 0.01, 0, 0, 0.01, 0, 0, 0, 0, 0, 1);
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.3 }));
    this.ground.receiveShadow = true;
    this.ground.position.y = -0.08;
    this.grid = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true, opacity: 0.2 }));
    this.gridStep = grid / 100;
    this.scene.add(this.sky, this.sun, this.sun.target, this.root, this.ground, this.grid);
    this.solid = new THREE.Group();
    this.extra = new THREE.Group();
    this.root.add(this.solid, this.extra);
    this.paints = {};
    for (const name of Object.keys(PAINTS)) this.paints[name] = new THREE.MeshLambertMaterial({ side: name === 'pipe' ? THREE.DoubleSide : THREE.FrontSide });
    for (const name of ['signal', 'glow']) this.paints[name].emissiveIntensity = 0.7;
    this.ink = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.55 });
    this.wire = new THREE.LineBasicMaterial();
    this.paint();
    this.drags();
    this.sizes = new ResizeObserver(() => this.wake());
    this.sizes.observe(canvas);
    this.sight = new IntersectionObserver(([one]) => { this.visible = one.isIntersecting; if (this.visible) this.wake(); });
    this.sight.observe(canvas);
  }

  paint() {
    for (const [name, value] of Object.entries(PAINTS)) {
      this.paints[name].color.set(css(value));
      if (name === 'signal' || name === 'glow') this.paints[name].emissive.set(css(value));
    }
    this.ink.color.set(css('--m-ink'));
    this.wire.color.set(css('--m-ink'));
    this.grid.material.color.set(css('--m-grid'));
    this.scene.fog.color.set(css('--scene'));
    this.wake();
  }

  /** Draws the next frame, and goes on while something moves. */
  wake() {
    this.dirty = true;
    if (!this.waiting && this.visible) this.waiting = requestAnimationFrame((now) => this.frame(now));
  }
  frame(now) {
    this.waiting = 0;
    const dt = Math.min(0.05, (now - (this.last ?? now)) / 1000);
    this.last = now;
    const moves = this.onFrame?.(dt) || this.glide(dt);
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (w && h) {
      const size = this.renderer.getSize(new THREE.Vector2());
      if (size.x !== w || size.y !== h) {
        this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h;
      }
      const flat = Math.cos(this.el) * this.dist;
      this.camera.position.set(this.target.x + Math.cos(this.az) * flat, this.target.y + Math.sin(this.el) * this.dist, this.target.z + Math.sin(this.az) * flat);
      this.camera.lookAt(this.target);
      Object.assign(this.scene.fog, { near: this.dist * 1.1, far: this.dist * 2.3 + 40 });
      // The picture can stand aside of the middle, to leave room for words.
      const [ox, oy] = this.offset?.(w, h) ?? [0, 0];
      this.camera.setViewOffset(w, h, ox, oy, w, h);
      this.camera.updateProjectionMatrix();
      this.renderer.render(this.scene, this.camera);
      this.after?.();
    }
    this.dirty = false;
    if (moves && this.visible) this.wake();
  }
  glide(dt) {
    if (!this.goal) return false;
    const by = calm.matches ? 1 : 1 - Math.exp(-dt * 6 || 0);
    this.target.lerp(this.goal.target, by);
    this.dist += (this.goal.dist - this.dist) * by;
    if (this.target.distanceTo(this.goal.target) < 0.05 && Math.abs(this.dist - this.goal.dist) < 0.05) this.goal = undefined;
    return true;
  }

  drags() {
    const { canvas } = this, fingers = new Map();
    let gap;
    canvas.addEventListener('pointerdown', (e) => { fingers.set(e.pointerId, [e.clientX, e.clientY, 0]); if (e.pointerType !== 'mouse' || e.button === 0) canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      const before = fingers.get(e.pointerId);
      if (!before) return this.onHover?.(e);
      const [dx, dy] = [e.clientX - before[0], e.clientY - before[1]];
      fingers.set(e.pointerId, [e.clientX, e.clientY, before[2] + Math.abs(dx) + Math.abs(dy)]);
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()], now = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (gap) this.zoom(gap / now);
        gap = now;
      } else this.turn(dx * 0.006, dy * 0.005);
    });
    const up = (e) => {
      const one = fingers.get(e.pointerId);
      fingers.delete(e.pointerId);
      gap = undefined;
      if (one && one[2] < 6 && e.type === 'pointerup') this.onPick?.(e);
    };
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', up);
    // The page keeps the plain wheel for scrolling.
    canvas.addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.004)); } }, { passive: false });
    canvas.addEventListener('keydown', (e) => {
      const by = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.08], ArrowDown: [0, -0.08] }[e.key];
      if (e.key === '+' || e.key === '=') this.zoom(0.85);
      else if (e.key === '-') this.zoom(1.18);
      else if (by && !this.onKey?.(e)) this.turn(...by);
      else if (!by) return;
      e.preventDefault();
    });
  }
  turn(az, el) {
    this.az += az;
    this.el = Math.min(1.5, Math.max(0.08, this.el + el));
    this.wake();
  }
  zoom(by) {
    this.goal = undefined;
    this.dist = Math.min(900, Math.max(12, this.dist * by));
    this.wake();
  }

  /** Builds everything that stands still. `placed` are lists of parts, each with where it goes. */
  show(placed, types, { fit = true, margin = 1.12, glide = false } = {}) {
    for (const one of [...this.solid.children]) { this.solid.remove(one); one.geometry.dispose(); one.dispose?.(); }
    const blocks = new Map(), lines = new Map(), wires = [];
    const bounds = new THREE.Box3(), seen = [];
    for (const { parts, turn = 0, at = [0, 0, 0] } of placed) {
      const move = new THREE.Matrix4().makeRotationZ(turn).setPosition(...at);
      for (const part of parts) {
        const type = types[part[0]];
        if (Array.isArray(part[1])) {
          const points = [], v = new THREE.Vector3();
          for (const list of type.k === 'PowerLine' ? part[1] : [part[1]]) {
            const own = [];
            for (let i = 0; i < list.length; i += 3) { v.set(list[i], list[i + 1], list[i + 2]).applyMatrix4(move); own.push(v.x, v.y, v.z); bounds.expandByPoint(v); seen.push(new THREE.Vector3(v.x / 100, v.z / 100, v.y / 100)); }
            if (type.k !== 'PowerLine') { points.push(...own); continue; }
            for (let i = 0; i < 10; i++) for (const t of [i / 10, (i + 1) / 10])
              wires.push(own[0] + (own[3] - own[0]) * t, own[1] + (own[4] - own[1]) * t, own[2] + (own[5] - own[2]) * t - 190 * t * (1 - t));
          }
          if (points.length) for (const [paint, outlines] of lineOf(type.k)) lines.set(paint, [...(lines.get(paint) ?? []), sweep(points, outlines)]);
        } else {
          const [, x, y, z, qx, qy, qz, qw, length] = part, key = `${part[0]}|${length ?? ''}`;
          const matrix = move.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(qx, qy, qz, qw).normalize(), new THREE.Vector3(1, 1, 1)));
          if (!blocks.has(key)) {
            const drawing = drawingOf(type, length), hull = new THREE.Box3();
            for (const [, geometry] of drawing) { geometry.computeBoundingBox(); hull.union(geometry.boundingBox); }
            blocks.set(key, { drawing, at: [], corners: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(...['x', 'y', 'z'].map((axis, k) => ((i >> k) & 1 ? hull.max : hull.min)[axis]))) });
          }
          const block = blocks.get(key);
          block.at.push(matrix);
          for (const corner of block.corners) {
            const v = corner.clone().applyMatrix4(matrix);
            bounds.expandByPoint(v);
            seen.push(new THREE.Vector3(v.x / 100, v.z / 100, v.y / 100));
          }
        }
      }
    }
    const ink = [], v = new THREE.Vector3();
    const add = (mesh) => { mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; this.solid.add(mesh); };
    for (const { drawing, at } of blocks.values())
      for (const [paint, geometry] of drawing) {
        const mesh = new THREE.InstancedMesh(geometry, this.paints[paint], at.length);
        at.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
        add(mesh);
        const edges = new THREE.EdgesGeometry(geometry, 25).attributes.position;
        for (const matrix of at) for (let i = 0; i < edges.count; i++) { v.fromBufferAttribute(edges, i).applyMatrix4(matrix); ink.push(v.x, v.y, v.z); }
      }
    for (const [paint, list] of lines) add(new THREE.Mesh(merge(list), this.paints[paint]));
    for (const [list, material] of [[ink, this.ink], [wires, this.wire]]) {
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
      const segments = new THREE.LineSegments(geometry, material);
      segments.frustumCulled = false;
      this.solid.add(segments);
    }
    const every = Math.ceil(seen.length / 4000);
    this.points = seen.filter((_, i) => i % every === 0);
    this.frameOn(bounds, { fit, margin, glide });
  }

  /** The outline of a designer's floor, `half` as wide in metres. */
  edge(half) {
    const list = [-half, -half, half, -half, half, -half, half, half, half, half, -half, half, -half, half, -half, -half].map((v) => v * 100);
    const points = [];
    for (let i = 0; i < list.length; i += 2) points.push(list[i], list[i + 1], 2);
    this.extra.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), new THREE.LineBasicMaterial({ color: 0xffffff })));
  }

  /** Lights, ground and camera for what is there, given in the game's space. */
  static point(...at) { return new THREE.Vector3(...at); }
  static span(from, to) { return new THREE.Box3(new THREE.Vector3(...from), new THREE.Vector3(...to)); }
  frameOn(bounds, { fit, margin, glide }) {
    const middle = bounds.getCenter(new THREE.Vector3()), size = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.01);
    const center = new THREE.Vector3(middle.x / 100, middle.z / 100, middle.y / 100);
    const reach = Math.hypot(size.x, size.y, size.z) / 2 + 12;
    this.sun.position.copy(center).add(new THREE.Vector3(-0.55, 1, 0.45).multiplyScalar(reach * 2));
    this.sun.target.position.copy(center);
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 5 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.renderer.shadowMap.needsUpdate = true;
    const step = this.gridStep, far = Math.ceil((reach * 5) / step) * step, cx = Math.round(center.x / step) * step, cz = Math.round(center.z / step) * step, list = [];
    // In short pieces, as very long lines are drawn with gaps.
    const cut = far / 12;
    for (let at = -far; at <= far; at += step) for (let k = -12; k < 12; k++)
      list.push(cx + at, 0, cz + k * cut, cx + at, 0, cz + (k + 1) * cut, cx + k * cut, 0, cz + at, cx + (k + 1) * cut, 0, cz + at);
    this.grid.geometry.dispose();
    this.grid.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list, 3));
    this.reach = Math.hypot(size.x, size.y) / 2 + 6;
    this.center = center;
    if (fit) this.fit({ margin, glide });
    this.wake();
  }
  /** Turns to nothing new, but goes as near as it can with everything in sight. */
  fit({ margin = this.margin ?? 1.1, glide = true } = {}) {
    if (!this.points?.length) return;
    this.margin = margin;
    const { clientWidth: w, clientHeight: h } = this.canvas, eye = this.camera.clone();
    eye.clearViewOffset();
    eye.aspect = (w || 1) / (h || 1);
    const { room = [1, 1] } = this, way = new THREE.Vector3(Math.cos(this.az) * Math.cos(this.el), Math.sin(this.el), Math.sin(this.az) * Math.cos(this.el));
    const target = this.center.clone(), v = new THREE.Vector3();
    let dist = this.reach * 4;
    for (let i = 0; i < 12; i++) {
      eye.position.copy(target).addScaledVector(way, dist);
      eye.lookAt(target);
      eye.updateMatrixWorld();
      eye.updateProjectionMatrix();
      let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (const point of this.points) { v.copy(point).project(eye); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      const half = Math.tan((eye.fov * Math.PI) / 360) * dist;
      target.addScaledVector(v.setFromMatrixColumn(eye.matrixWorld, 0), ((x0 + x1) / 2) * half * eye.aspect);
      target.addScaledVector(v.setFromMatrixColumn(eye.matrixWorld, 1), ((y0 + y1) / 2) * half);
      dist = Math.max(22, dist * (0.3 + 0.7 * Math.max((x1 - x0) / 2 / room[0], (y1 - y0) / 2 / room[1]) * margin));
    }
    if (glide && !calm.matches) this.goal = { target, dist };
    else { this.goal = undefined; this.target.copy(target); this.dist = dist; }
    this.wake();
  }

  /** Where a place in the game's space is on the canvas. */
  screen(x, y, z) {
    const v = new THREE.Vector3(x / 100, z / 100, y / 100).project(this.camera);
    return [((v.x + 1) / 2) * this.canvas.clientWidth, ((1 - v.y) / 2) * this.canvas.clientHeight, v.z < 1];
  }
  /** Where the pointer meets a level this high, in the game's space. */
  floorAt(event, height = 0) {
    const area = this.canvas.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((event.clientX - area.left) / area.width) * 2 - 1, 1 - ((event.clientY - area.top) / area.height) * 2), this.camera);
    const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height / 100), new THREE.Vector3());
    return hit && [hit.x * 100, hit.z * 100];
  }
}

/** A see-through part, coloured by whether it fits. */
export class Ghost {
  constructor(view) {
    this.view = view;
    this.group = new THREE.Group();
    this.fill = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.45, depthWrite: false });
    this.edge = new THREE.LineBasicMaterial();
    view.extra.add(this.group);
  }
  set(type) {
    this.group.clear();
    for (const [, geometry] of drawingOf(type)) this.group.add(new THREE.Mesh(geometry, this.fill), new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25), this.edge));
  }
  put(x, y, z, turn, color) {
    this.group.position.set(x, y, z);
    this.group.rotation.z = (turn * Math.PI) / 180;
    this.fill.color.set(color);
    this.edge.color.set(color);
    this.view.wake();
  }
}

/** Arrows at the ends of a line where the next piece can go. */
export class Marks {
  constructor(view) {
    this.group = new THREE.Group();
    view.extra.add(this.group);
    this.shape = new THREE.ExtrudeGeometry(new THREE.Shape([[-250, -420], [420, 0], [-250, 420], [-60, 0]].map(([x, y]) => new THREE.Vector2(x, y))), { depth: 60, bevelEnabled: false });
    this.on = new THREE.MeshBasicMaterial();
    this.off = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55 });
  }
  set(ends, active) {
    this.on.color.set(css('--accent'));
    this.off.color.set(css('--m-floor'));
    this.group.clear();
    ends.forEach((end, i) => {
      const mesh = new THREE.Mesh(this.shape, i === active ? this.on : this.off);
      mesh.position.set(end.x + Math.cos(end.a) * 750, end.y + Math.sin(end.a) * 750, end.z + 60);
      mesh.rotation.z = end.a;
      mesh.scale.setScalar(i === active ? 1.35 : 0.9);
      this.group.add(mesh);
    });
  }
}

/** A train that drives on the right, follows whatever track it is on, and picks its way at a switch. */
export class Train {
  constructor(view, cars = 4) {
    this.view = view;
    this.group = new THREE.Group();
    view.extra.add(this.group);
    const { paints } = view;
    this.cars = Array.from({ length: cars }, (_, i) => {
      const car = new THREE.Group();
      const add = (paint, geometry) => {
        car.add(new THREE.Mesh(geometry, paints[paint]), new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 25), view.ink));
      };
      add('dark', merge([box(-700, 700, -130, 130, 150, 220)]));
      if (i === 0) {
        add('train', merge([box(-720, 380, -170, 170, 220, 560), box(-600, -250, -170, 170, 560, 640)]));
        const nose = box(380, 760, -170, 170, 220, 560), p = nose.attributes.position;
        for (let k = 0; k < p.count; k++) if (p.getX(k) > 600 && p.getZ(k) > 400) p.setXYZ(k, 560, p.getY(k), 520);
        nose.computeVertexNormals();
        add('train', nose);
        add('wagon', box(-725, 385, -174, 174, 300, 345));
      } else add('wagon', merge([box(-690, 690, -165, 165, 220, 540)]));
      car.visible = false;
      this.group.add(car);
      return car;
    });
  }
  /** `tracks` are lists of x, y and z. */
  on(tracks, ends, entry) {
    this.entry = entry;
    this.tracks = tracks.map((points) => {
      const at = [];
      for (let i = 0; i < points.length; i += 3) at.push([points[i], points[i + 1], points[i + 2]]);
      return at;
    });
    this.ends = ends;
    this.path = undefined;
    if (this.tracks.length) this.start();
  }
  tips() {
    return this.tracks.flatMap((at, track) => [[at, false], [[...at].reverse(), true]].map(([points, back]) => ({ track, back, points })));
  }
  /** In at an open end, on the right-hand track of it. */
  start(from) {
    const tips = this.tips(), near = (a, b, most) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < most;
    const inTo = (end) => {
      const inward = [-Math.cos(end.a), -Math.sin(end.a)], right = [-inward[1], inward[0]];
      return tips.find(({ points: [p, q] }) => near(p, [end.x, end.y, end.z], 1000)
        && (q[0] - p[0]) * inward[0] + (q[1] - p[1]) * inward[1] > 0 && (p[0] - end.x) * right[0] + (p[1] - end.y) * right[1] > 0);
    };
    const inside = this.ends.map(inTo);
    const last = from && this.ends.findIndex((end) => near(from, [end.x, end.y, end.z], 1000));
    // A line that closes in itself has no end to come in by.
    const tip = inside[last] ?? inside.filter(Boolean)[Math.floor(Math.random() * inside.length)] ?? inside.find(Boolean) ?? inTo(this.entry) ?? tips[0];
    this.path = [];
    this.far = [];
    this.go = 0;
    this.closed = undefined;
    this.take(tip);
    this.look();
  }
  take({ points }) {
    for (const point of points) {
      const last = this.path.at(-1);
      const gap = last ? Math.hypot(point[0] - last[0], point[1] - last[1], point[2] - last[2]) : 0;
      if (last && gap < 1) continue;
      this.path.push(point);
      this.far.push((this.far.at(-1) ?? 0) + gap);
    }
  }
  /** Takes the next piece of track, or finds that there is none. */
  look() {
    while (this.closed === undefined && this.far.at(-1) < this.go + 4000) {
      const [before, end] = this.path.slice(-2);
      const next = this.tips().filter(({ points: [p, q] }) => Math.hypot(p[0] - end[0], p[1] - end[1], p[2] - end[2]) < 40
        && (q[0] - p[0]) * (end[0] - before[0]) + (q[1] - p[1]) * (end[1] - before[1]) > 0.9 * Math.hypot(q[0] - p[0], q[1] - p[1]) * Math.hypot(end[0] - before[0], end[1] - before[1]));
      if (next.length) this.take(next[Math.floor(Math.random() * next.length)]);
      else this.closed = this.far.at(-1);
    }
  }
  at(far) {
    let i = this.far.findIndex((one) => one >= far);
    if (i < 1) i = 1;
    const [a, b] = [this.path[i - 1], this.path[i]], t = (far - this.far[i - 1]) / (this.far[i] - this.far[i - 1] || 1);
    return a.map((value, k) => value + (b[k] - value) * t);
  }
  step(dt) {
    if (!this.path) return false;
    this.go += dt * 2600;
    this.look();
    const long = 1560;
    let shown = 0;
    this.cars.forEach((car, i) => {
      const middle = this.go - i * long, [from, to] = [middle - 560, middle + 560];
      car.visible = from > 0 && to < (this.closed ?? Infinity);
      if (!car.visible) return;
      shown++;
      const [a, b] = [this.at(from), this.at(to)];
      car.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      car.rotation.order = 'ZYX';
      car.rotation.set(0, -Math.atan2(b[2] - a[2], Math.hypot(b[0] - a[0], b[1] - a[1])), Math.atan2(b[1] - a[1], b[0] - a[0]));
    });
    if (this.closed !== undefined && !shown && this.go > this.closed) this.start(this.path.at(-1));
    // What is far behind isn't needed any more.
    const old = this.far.findIndex((one) => one > this.go - 12000);
    if (old > 40) { this.path.splice(0, old - 1); this.far.splice(0, old - 1); }
    return true;
  }
}
