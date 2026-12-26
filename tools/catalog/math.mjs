// Vector and rotation helpers in the game's coordinates (cm, Z up, left-handed).
export const vec = (v, fallback = 0) => ({
  x: v?.X ?? v?.x ?? fallback, y: v?.Y ?? v?.y ?? fallback, z: v?.Z ?? v?.z ?? fallback,
});
export const quat = (q) => ({ x: q?.X ?? 0, y: q?.Y ?? 0, z: q?.Z ?? 0, w: q?.W ?? 1 });
export const IDENTITY = {
  translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 },
};

/** Unreal's FRotator::Quaternion. */
export function rotator(r) {
  const half = Math.PI / 360;
  const [p, y, o] = [(r?.Pitch ?? 0) * half, (r?.Yaw ?? 0) * half, (r?.Roll ?? 0) * half];
  const [sp, cp, sy, cy, sr, cr] = [Math.sin(p), Math.cos(p), Math.sin(y), Math.cos(y), Math.sin(o), Math.cos(o)];
  return {
    x: cr * sp * sy - sr * cp * cy,
    y: -cr * sp * cy - sr * cp * sy,
    z: cr * cp * sy - sr * sp * cy,
    w: cr * cp * cy + sr * sp * sy,
  };
}

const multiply = (a, b) => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
  y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});

function rotate(q, v) {
  const t = { x: 2 * (q.y * v.z - q.z * v.y), y: 2 * (q.z * v.x - q.x * v.z), z: 2 * (q.x * v.y - q.y * v.x) };
  return {
    x: v.x + q.w * t.x + q.y * t.z - q.z * t.y,
    y: v.y + q.w * t.y + q.z * t.x - q.x * t.z,
    z: v.z + q.w * t.z + q.x * t.y - q.y * t.x,
  };
}

const scaleBy = (v, s) => ({ x: v.x * s.x, y: v.y * s.y, z: v.z * s.z });
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

/** The transform of a child in the space its parent sits in. */
export const compose = (parent, child) => ({
  translation: add(parent.translation, rotate(parent.rotation, scaleBy(child.translation, parent.scale))),
  rotation: multiply(parent.rotation, child.rotation),
  scale: scaleBy(parent.scale, child.scale),
});

/** The axis-aligned box around a box after a transform. */
export function transformBox(box, t) {
  const corners = [];
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z])
        corners.push(add(t.translation, rotate(t.rotation, scaleBy({ x, y, z }, t.scale))));
  return corners.map((c) => ({ min: c, max: c })).reduce(unionBox);
}

const pick = (f, a, b) => ({ x: f(a.x, b.x), y: f(a.y, b.y), z: f(a.z, b.z) });
export const unionBox = (a, b) => ({ min: pick(Math.min, a.min, b.min), max: pick(Math.max, a.max, b.max) });

const to = (n, digits) => {
  const r = Number(n.toFixed(digits));
  return r === 0 ? 0 : r; // no -0
};
export const round = (o, digits) => Object.fromEntries(Object.entries(o).map(([k, n]) => [k, to(n, digits)]));
export const roundVec = (v, digits = 3) => round(v, digits);
