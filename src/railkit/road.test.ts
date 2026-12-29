import { expect, it } from 'vitest';
import { createBlueprint } from '../blueprint/create';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import { withUpdatedHeader } from '../blueprint/costs';
import { toLocal, yaw } from '../editor/math';
import { addPart, moveParts, nameSource, removeParts } from '../editor/operations';
import { settle } from '../editor/settle';
import { checkFiles } from '../filecheck/check';
import { vec } from '../rules/geometry';
import { KitMaker } from './kit';
import { templates } from './straights';

function road(across = 2) {
  const empty = createBlueprint('Road Straight', 2);
  const next = nameSource(empty);
  let b = empty;
  const put = (type: string, x: number, y: number, z: number, angle = 0) => {
    const template = templates.find(t => t.typePath.endsWith(`.Build_${type}_C`))!;
    b = addPart(b, template, { translation: vec(x, y, z), rotation: yaw(angle), scale3d: vec(1, 1, 1) }, next).blueprint;
  };
  for (let x = -1600; x <= 1600; x += 800) {
    for (let i = 0; i < across; i++) put('Foundation_Asphalt_8x1', x, 800 * (i - (across - 1) / 2), 50);
    for (const side of [-1, 1]) put('Fence_01', x, side * (400 * across - 10), 100, side * 90);
  }
  return settle(empty, b);
}

it.each([false, true])('makes a complete road kit without rail hardware (one-way %s)', oneWay => {
  const source = road();
  const before = structuredClone(source);
  const kit = new KitMaker(source, templates, { oneWay }).all();
  expect(kit.straight).toEqual({ tracks: 0, width: oneWay ? 800 : 1600, length: 4000 });
  expect(kit.pieces).toHaveLength(130);
  for (const { id, blueprint } of kit.pieces) {
    expect(blueprint, id).toBeDefined();
    const files = blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint!)));
    expect(checkFiles(files), id).toEqual([]);
    const parts = getParts(blueprintIO.read(files));
    expect(parts.some(p => /Railroad|Railway/.test(p.typePath)), id).toBe(false);
    expect(parts.some(p => /Asphalt/.test(p.typePath)), id).toBe(true);
    if (id === 'straight-long') {
      expect(parts.filter(p => /Asphalt/.test(p.typePath))).toHaveLength(oneWay ? 5 : 10);
      const fences = parts.filter(p => /Fence/.test(p.typePath));
      expect(fences).toHaveLength(10);
      expect(new Set(fences.map(p => p.transform.translation.y))).toEqual(new Set(oneWay ? [-390, 390] : [-790, 790]));
    }
    if (id === 'hill-up') expect(parts.some(p => /Ramp_Asphalt/.test(p.typePath))).toBe(true);
    if (id === 'bend-right-45' || id === 'bend-left-45') {
      const floors = parts.filter(p => /Asphalt/.test(p.typePath));
      const sign = id === 'bend-left-45' ? -1 : 1;
      const radius = 700 / (1 - Math.SQRT1_2);
      // Sample each vehicle path between the centers of the entry and exit edges.
      for (const offset of oneWay ? [0] : [-400, 400]) for (let i = 0; i <= 80; i++) {
        const a = Math.PI / 4 * i / 80;
        const point = vec(-2000 + (radius - sign * offset) * Math.sin(a), sign * radius * (1 - Math.cos(a)) + offset * Math.cos(a), 100);
        expect(floors.some(p => {
          const local = toLocal(p.transform, point);
          return Math.abs(local.x) <= 401 && Math.abs(local.y) <= 401 && Math.abs(local.z - 50) < 5;
        }), `${id} lane ${offset}, sample ${i}`).toBe(true);
      }
    }
  }
  expect(source).toEqual(before);
});

it.each([1, 2, 3, 4])('keeps whole lanes on a rotated road %i foundations across', across => {
  const b = road(across);
  const ids = new Set(getParts(b).map(p => p.instanceName));
  const turned = moveParts(b, ids, { pivot: vec(0, 0, 0), rotation: yaw(90), translation: vec(250, 0, 0) }).blueprint;
  const full = new KitMaker(turned, templates);
  expect(full.kit.straight.width).toBe(across * 800);
  const narrow = new KitMaker(turned, templates, { oneWay: true });
  expect(narrow.kit.straight.width).toBe(across === 4 ? 1600 : 800);
  const parts = getParts(narrow.piece('straight-long').blueprint!);
  expect(parts.filter(p => /Asphalt/.test(p.typePath))).toHaveLength(across === 4 ? 10 : 5);
});

it('rejects a gap in the deck instead of repeating it through a kit', () => {
  const source = road();
  const missing = getParts(source).find(p => p.transform.translation.x === 0 && /Asphalt/.test(p.typePath))!;
  expect(() => new KitMaker(removeParts(source, new Set([missing.instanceName])), templates)).toThrow('without gaps');
});
