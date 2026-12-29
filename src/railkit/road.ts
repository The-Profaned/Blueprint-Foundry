import type { Blueprint } from '../blueprint/types';
import { translationOnly } from '../editor/math';
import { isPart, moveParts, removeParts } from '../editor/operations';
import { limits, solidOf, type PlacedPart } from '../rules';
import { familyOf } from '../rules/families';
import { rotate, vec, yawQuat } from '../rules/geometry';

const TILE = limits.TILE;
const near = (a: number, b: number) => Math.abs(a - b) < 2;

/** Measure a level deck in its own coordinate system. The longer edge is the
 * direction of travel. A square uses the first foundation's local X axis. */
export function roadDeck(blueprint: Blueprint, parts: PlacedPart[], oneWay: boolean) {
  const tiles = parts.flatMap(({ typePath, transform }) => {
    if (familyOf(typePath) !== 'foundation' || /Ramp|Corner|QuarterPipe|Stair/.test(typePath)) return [];
    const box = solidOf(typePath);
    if (!box || !near(box.max.x - box.min.x, TILE) || !near(box.max.y - box.min.y, TILE)) return [];
    const { rotation, translation } = transform;
    if (rotate(rotation, vec(0, 0, 1)).z < 0.99999) return [];
    const forward = rotate(rotation, vec(1, 0, 0));
    return [{ at: translation, top: translation.z + box.max.z, depth: box.max.z - box.min.z, angle: Math.atan2(forward.y, forward.x) }];
  });
  if (tiles.length < 2 || parts.some(p => p.spline || ['signal', 'platform', 'bufferStop'].includes(familyOf(p.typePath) ?? '')))
    throw new Error('There is no railway or straight road here. Build a level road at least two full foundations long.');
  const top = Math.max(...tiles.map(t => t.top));
  const deck = tiles.filter(t => near(t.top, top));
  const measure = (angle: number) => {
    const heading = Math.cos(angle) + Math.sin(angle) > 1e-6 ? angle : angle + Math.PI;
    const back = yawQuat(-heading * 180 / Math.PI);
    const local = deck.map(t => rotate(back, t.at));
    const xs = local.map(p => p.x), ys = local.map(p => p.y);
    const first = Math.min(...xs) - TILE / 2, left = Math.min(...ys) - TILE / 2;
    const length = Math.max(...xs) + TILE / 2 - first, width = Math.max(...ys) + TILE / 2 - left;
    return { heading, back, local, first, left, length, width };
  };
  const angle = deck[0]!.angle;
  const initial = measure(angle);
  const { heading, back, local, first, left, length, width } =
    initial.width > initial.length + 2 ? measure(angle + Math.PI / 2) : initial;
  const grid = (v: number) => near(v, Math.round(v / TILE) * TILE);
  const across = Math.round(width / TILE);
  if (length < 2 * TILE - 2 || deck.length !== across * Math.round(length / TILE) ||
      deck.some(t => Math.abs(Math.sin(2 * (t.angle - heading))) > 0.001) ||
      local.some(p => !grid(p.x - first - TILE / 2) || !grid(p.y - left - TILE / 2)) ||
      new Set(local.map(p => Math.floor((p.x - first) / TILE) + ',' + Math.floor((p.y - left) / TILE))).size !== deck.length)
    throw new Error('There is no railway or continuous road here. Use a level rectangle of 8 m foundations, at least two long, without gaps.');

  const middle = left + width / 2;
  // Use the same datum for both widths even with mixed materials. Strip
  // only the two centered snap pads of a previously generated straight.
  const pad = -Math.ceil((Math.max(...deck.map(t => t.depth)) - 2) / limits.GRID) * limits.GRID - limits.GRID;
  const ends = [first + 200, first + length - 200].map(x => parts.find(p => {
    if (!p.typePath.includes('Build_QuarterPipeMiddle_')) return false;
    const at = rotate(back, p.transform.translation);
    return near(at.x, x) && near(at.y, middle) && near(at.z, top + pad + 50);
  }));
  if (ends[0] && ends[1]) {
    const ids = new Set([ends[0].id, ends[1].id]);
    blueprint = removeParts(blueprint, ids);
    parts = parts.filter(p => !ids.has(p.id));
  }
  const laneWidth = oneWay ? Math.max(1, Math.floor(across / 2)) * TILE : width;
  const cut = width - laneWidth;
  if (cut > 2) {
    // Keep the right-hand lanes and bring the far curb, lights and railings
    // across to the new left edge. A median doesn't belong on a one-way road.
    const drop = new Set<string>(), curb = new Set<string>(), supports = new Set<string>();
    for (const part of parts) {
      if (part.wire) continue;
      const y = rotate(back, part.transform.translation).y - left;
      const family = familyOf(part.typePath);
      if (near(y, width / 2) && (family === 'pillar' || family === 'beam') && part.transform.translation.z < top)
        supports.add(part.id);
      else if (y < TILE / 4 && family !== 'foundation') curb.add(part.id);
      else if (y <= cut + 2) drop.add(part.id);
    }
    const shift = (by: number) => translationOnly(rotate(yawQuat(heading * 180 / Math.PI), vec(0, by, 0)));
    let kept = removeParts(blueprint, drop);
    if (curb.size) kept = moveParts(kept, curb, shift(cut)).blueprint;
    if (supports.size) kept = moveParts(kept, supports, shift(cut / 2)).blueprint;
    const ids = new Set(kept.objects.filter(isPart).map(p => p.instanceName));
    blueprint = moveParts(kept, ids, shift(-cut / 2)).blueprint;
  }
  return { blueprint, heading, first, middle, length, top, width: laneWidth, pad };
}
