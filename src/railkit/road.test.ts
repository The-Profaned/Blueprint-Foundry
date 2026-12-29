import { expect, it } from 'vitest';
import { createBlueprint } from '../blueprint/create';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import { withUpdatedHeader } from '../blueprint/costs';
import { toLocal, toWorld, yaw } from '../editor/math';
import { boxAround } from '../../unreal/helper/stamp';
import { catalog } from '../catalog';
import { addWire } from '../editor/connect';
import { freeConnectors } from '../editor/connectors';
import { addPart, isPart, moveParts, nameSource, removeParts } from '../editor/operations';
import { swatchOf, withSwatch } from '../editor/paint';
import { settle } from '../editor/settle';
import { checkFiles } from '../filecheck/check';
import { vec } from '../rules/geometry';
import { KitMaker } from './kit';
import { templates } from './straights';

function road(across = 2, material = 'Asphalt') {
  const empty = createBlueprint('Road Straight', 2);
  const next = nameSource(empty);
  let b = empty;
  const put = (type: string, x: number, y: number, z: number, angle = 0) => {
    const template = templates.find(t => t.typePath.endsWith(`.Build_${type}_C`))!;
    b = addPart(b, template, { translation: vec(x, y, z), rotation: yaw(angle), scale3d: vec(1, 1, 1) }, next).blueprint;
  };
  for (let x = -1600; x <= 1600; x += 800) {
    for (let i = 0; i < across; i++) put(`Foundation_${material}_8x1`, x, 800 * (i - (across - 1) / 2), 50);
    for (const side of [-1, 1]) put('Fence_01', x, side * (400 * across - 10), 100, side * 90);
  }
  return settle(empty, b);
}

it.each([false, true])('makes a complete road kit without rail hardware (one-way %s)', oneWay => {
  const source = road();
  const before = structuredClone(source);
  const kit = new KitMaker(source, templates, { oneWay }).all();
  expect(kit.straight).toEqual({ tracks: 0, width: oneWay ? 800 : 1600, length: 4000 });
  expect(kit.pieces).toHaveLength(oneWay ? 130 : 134);
  for (const { id, blueprint } of kit.pieces) {
    expect(blueprint, id).toBeDefined();
    const files = blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint!)));
    expect(checkFiles(files), id).toEqual([]);
    const saved = blueprintIO.read(files);
    const parts = getParts(saved);
    const box = boxAround(saved, new Set(parts.map(p => p.instanceName)), catalog);
    const pads = parts.filter(p => p.typePath.includes('QuarterPipeMiddle') && p.transform.translation.z === 50);
    const start = pads.find(p => toWorld(p.transform, vec(200, 0, 0)).x < p.transform.translation.x - 199.9);
    expect(start, id).toBeDefined();
    expect(start!.transform.translation.x - 200, id).toBeCloseTo(box.min.x, 1);
    expect(parts.some(p => /Railroad|Railway/.test(p.typePath)), id).toBe(false);
    expect(parts.some(p => /Asphalt/.test(p.typePath)), id).toBe(true);
    if (id === 'straight-long') {
      expect(parts.filter(p => /Foundation_Asphalt/.test(p.typePath))).toHaveLength(oneWay ? 5 : 10);
      expect(pads).toHaveLength(2);
      const remade = new KitMaker(saved, templates).piece('straight-long').blueprint!;
      expect(getParts(remade)).toHaveLength(parts.length);
      const fences = parts.filter(p => /Fence/.test(p.typePath));
      expect(fences).toHaveLength(10);
      expect(new Set(fences.map(p => p.transform.translation.y))).toEqual(new Set(oneWay ? [-390, 390] : [-790, 790]));
    }
    if (id === 'hill-up') expect(parts.some(p => /Ramp_Asphalt/.test(p.typePath))).toBe(true);
    if (id === 'bend-right-45' || id === 'bend-left-45') {
      const floors = parts.filter(p => /Asphalt/.test(p.typePath) && p.transform.translation.z > 100);
      const end = toWorld(pads[1]!.transform, vec(200, 0, 0));
      const sign = id === 'bend-left-45' ? -1 : 1;
      const radius = 700 / (1 - Math.SQRT1_2);
      const x = end.x - radius * Math.SQRT1_2;
      // Check the drivable width, including the joint between lanes.
      const edge = kit.straight.width / 2 - 80;
      const fences = parts.filter(p => /Fence/.test(p.typePath));
      for (let offset = -edge; offset <= edge; offset += 40) for (let i = 0; i <= 80; i++) {
        const a = Math.PI / 4 * i / 80;
        const point = vec(x + (radius - sign * offset) * Math.sin(a), sign * radius * (1 - Math.cos(a)) + offset * Math.cos(a), 200);
        expect(floors.some(p => {
          const local = toLocal(p.transform, point);
          return Math.abs(local.x) <= 201 && Math.abs(local.y) <= 401 && Math.abs(local.z - 50) < 5;
        }), `${id} lane ${offset}, sample ${i}`).toBe(true);
        expect(fences.some(p => {
          const local = toLocal(p.transform, point);
          return Math.abs(local.x) < 20 && Math.abs(local.y) < 400;
        })).toBe(false);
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
  expect(parts.filter(p => /Foundation_Asphalt/.test(p.typePath))).toHaveLength(across === 4 ? 10 : 5);
});

it.each([false, true])('keeps merge arms behind the main snap face on a 32 m source in Mk.3 (one-way %s)', oneWay => {
  const b = road();
  const short = removeParts(b, new Set(getParts(b).filter(p => p.transform.translation.x > 1500).map(p => p.instanceName)));
  const maker = new KitMaker(short, templates, { mark: 3, oneWay });
  for (const side of ['left', 'right']) {
    const merge = maker.piece('merge-' + side).blueprint!;
    const parts = getParts(merge);
    const bounds = boxAround(merge, new Set(parts.map(p => p.instanceName)), catalog);
    expect(toWorld(parts.at(-2)!.transform, vec(200, 0, 0)).x).toBeCloseTo(bounds.min.x, 1);
  }
});

it('extends a square road to clear a wide one-way arm when the designer has room', () => {
  const b = road(4);
  const square = removeParts(b, new Set(getParts(b).filter(p => p.transform.translation.x > 1500).map(p => p.instanceName)));
  const full = new KitMaker(square, templates, { mark: 3 });
  for (const action of ['exit', 'merge']) {
    const parts = getParts(full.piece(`one-way-${action}-right-45`).blueprint!);
    const end = parts.at(-1)!.transform;
    const through = parts.at(-3)!.transform.translation;
    expect(toWorld(end, vec(200, -800, 0)).y - through.y).toBeGreaterThan(1600);
    expect(toWorld(end, vec(200, 800, 0)).y - through.y).toBeGreaterThan(1600);
  }
});

it('uses short concrete slabs for curves and a single paved square through junctions', () => {
  const maker = new KitMaker(road(2, 'Concrete'), templates);
  const parts = (id: string) => getParts(maker.piece(id).blueprint!);
  const bend = parts('bend-right-45');
  expect(bend.some(p => p.typePath.includes('Foundation_Concrete'))).toBe(false);
  expect(bend.filter(p => p.typePath.includes('QuarterPipeMiddle_Concrete')).length).toBeGreaterThan(2);
  for (const [id, tiles] of [['crossing', 12], ['t-junction', 10]] as const) {
    const deck = parts(id).filter(p => p.typePath.includes('Foundation_Concrete'));
    expect(deck).toHaveLength(tiles);
    expect(new Set(deck.map(p => p.transform.translation.z)).size).toBe(1);
  }
});

it('carries curb markings, paint, wired lights and center supports into the matching lane', () => {
  const source = road();
  const next = nameSource(source);
  const template = (type: string) => templates.find(t => t.typePath.endsWith(`.Build_${type}_C`))!;
  let b = source;
  const put = (type: string, x: number, y: number, z: number, rotation = yaw(0)) => {
    const added = addPart(b, template(type), { translation: vec(x, y, z), rotation, scale3d: vec(1, 1, 1) }, next);
    b = added.blueprint;
    return added.ids[0]!;
  };
  const a = put('StreetLight', -1200, -760, 100), d = put('StreetLight', 1200, -760, 100);
  const plug = (id: string) => freeConnectors(b, 'power').find(p => p.partId === id)!;
  b = addWire(b, template('PowerLine'), plug(a), plug(d), next).blueprint;
  for (const x of [-1400, 0, 1400]) put('Pillar_Small_Concrete', x, 0, -200);
  for (let x = -1800; x < 2000; x += 400) for (const y of [-710, 0, 710])
    put('StandaloneWidgetSign_SmallVeryWide', x, y, 93, { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 });
  b = settle(source, b);
  const swatch = '/Game/FactoryGame/Buildable/-Shared/Customization/Swatches/SwatchDesc_Slot3.SwatchDesc_Slot3_C';
  b = { ...b, objects: b.objects.map(o => isPart(o) && o.typePath.includes('Asphalt') ? withSwatch(o, swatch) : o) };
  const lane = new KitMaker(b, templates, { oneWay: true });
  const straight = getParts(lane.piece('straight-long').blueprint!);
  expect(straight.filter(p => /Sign/.test(p.typePath))).toHaveLength(20);
  expect(straight.filter(p => /Pillar/.test(p.typePath)).map(p => p.transform.translation.y)).toEqual([0, 0, 0]);
  const full = new KitMaker(b, templates);
  for (const piece of [lane.piece('turn-right-90'), full.piece('one-way-exit-right-45'), full.piece('one-way-merge-right-45')]) {
    const parts = getParts(piece.blueprint!);
    expect(parts.filter(p => /StreetLight/.test(p.typePath)).length).toBeGreaterThanOrEqual(2);
    expect(parts.some(p => /PowerLine/.test(p.typePath))).toBe(true);
    const slabs = parts.filter(p => /QuarterPipeMiddle_Asphalt/.test(p.typePath));
    expect(slabs.length).toBeGreaterThan(3);
    for (const slab of slabs) expect(swatchOf(slab)).toBe(swatch);
  }
});

it('rejects a gap in the deck instead of repeating it through a kit', () => {
  const source = road();
  const missing = getParts(source).find(p => p.transform.translation.x === 0 && /Asphalt/.test(p.typePath))!;
  expect(() => new KitMaker(removeParts(source, new Set([missing.instanceName])), templates)).toThrow('without gaps');
});
