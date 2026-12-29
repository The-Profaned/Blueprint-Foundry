import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withUpdatedHeader } from '../blueprint/costs';
import { createBlueprint } from '../blueprint/create';
import { withDesigner } from '../blueprint/designers';
import { getIcon } from '../blueprint/icons';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import { getSettings, withSettings } from '../blueprint/settings';
import type { Blueprint, Quat, SaveEntity, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { freeConnectors, onwardLinks, trackEnds } from '../editor/connectors';
import { changeMaterial } from '../editor/materials';
import { multiply, toLocal, toWorld, yaw } from '../editor/math';
import { addPart, isPart, moveParts, nameSource, removeParts } from '../editor/operations';
import { swatchOf, withSwatch } from '../editor/paint';
import { checkFiles } from '../filecheck/check';
import { designerSize, limits, onSlope, rules, toPlacedParts, type PlacedPart } from '../rules';
import { isSwitchControl, isTrack } from '../rules/families';
import { clearanceBoxes } from '../rules/clearance';
import { limits as boundsOf, distance, measureSpline, rotate, vec } from '../rules/geometry';
import { GROUPS, KitMaker, TURNS, type Kit, type Piece } from './kit';
import { boxAround } from '../../unreal/helper/stamp';
import { endsTo, lineUp, madeStraight, middleOf, templates } from './straights';

const folder = join(import.meta.dirname, '../blueprint/fixtures');
const sample = (name: string): Blueprint =>
  blueprintIO.read({ name, sbp: readFileSync(join(folder, `${name}.sbp`)), sbpcfg: readFileSync(join(folder, `${name}.sbpcfg`)) });

const straights = {
  // Saved in the game: two tracks on sleepers over beams.
  'Double rail': () => sample('Double rail'),
  'the same in the Mk.3': () => sample('Double rail'),
  'two tracks over a road': () => madeStraight({ tracks: 2, mark: 2, isPlain: true, isOverRoad: true }),
  'one track with railings, a signal and poles': () => madeStraight(),
  'two tracks with railings, signals and poles': () => madeStraight({ tracks: 2 }),
  'one track on plain foundations in the Mk.1': () => madeStraight({ mark: 1, isPlain: true }),
};
type Name = keyof typeof straights;
const names = Object.keys(straights) as Name[];
const kits = new Map<Name, Kit>();
const kitOf = (name: Name): Kit => {
  if (!kits.has(name)) kits.set(name, new KitMaker(straights[name](), templates, name === 'the same in the Mk.3' ? { mark: 3 } : {}).all());
  return kits.get(name)!;
};
const piece = (kit: Kit, id: string): Piece & { blueprint: Blueprint } => {
  const found = kit.pieces.find((one) => one.id === id)!;
  return { ...found, blueprint: found.blueprint! };
};
const tracksOf = (blueprint: Blueprint): PlacedPart[] => toPlacedParts(blueprint).filter(({ typePath }) => isTrack(typePath));
const WORLD = vec(1e6, 1e6, 1e6);

describe('a single-track kit from a dual straight', () => {
  it('keeps one set of sleepers, beams and pads and lines up with the dual exit', () => {
    const source = sample('Double rail');
    const dual = new KitMaker(source, templates);
    const single = new KitMaker(source, templates, { singleTrack: true });
    const kit = single.all();
    expect(kit.straight).toEqual({ tracks: 1, length: 4000, width: 600 });
    expect(kit.pieces).toHaveLength(130);
    expect(kit.pieces.filter(p => !p.blueprint || p.id.startsWith('single-'))).toEqual([]);
    const straight = piece(kit, 'straight-long').blueprint;
    const fromLong = new KitMaker(dual.piece('straight-long').blueprint!, templates, { singleTrack: true });
    for (const bp of [straight, fromLong.piece('straight-long').blueprint!]) {
      const parts = getParts(bp);
      expect(parts).toHaveLength(25);
      expect(parts.filter(p => /Pillar_Small_Metal/.test(p.typePath))).toHaveLength(20);
      expect(parts.filter(p => /Beam_H/.test(p.typePath))).toHaveLength(2);
      expect(parts.filter(p => /QuarterPipeMiddle/.test(p.typePath))).toHaveLength(2);
      expect(tracksOf(bp)).toHaveLength(1);
    }
    const route = lineUp([
      { blueprint: dual.piece('single-exit-right-45').blueprint!, out: 45 },
      { blueprint: piece(kit, 'bend-left-45').blueprint, out: -45 },
      { blueprint: straight },
    ]);
    expect(freeConnectors(route, 'rail')).toHaveLength(5);
    expect(endsTo(route, 0).map(e => Math.round(e.position.y)).sort((a, b) => a - b)).toEqual([-600, 600, 2000]);
    expect(endsTo(route, 0).every(e => e.position.z === 200)).toBe(true);
    expect(getParts(source)).toHaveLength(46);
  });

  it('follows the local right side of a rotated, offset, segmented track on foundations', () => {
    const source = madeStraight({ tracks: 2 });
    const ids = new Set(getParts(source).map(p => p.instanceName));
    const turned = moveParts(source, ids, { pivot: vec(0, 0, 0), rotation: yaw(90), translation: vec(700, 0, 0) }).blueprint;
    const kit = new KitMaker(turned, templates, { singleTrack: true });
    const bp = kit.piece('straight-long').blueprint!;
    expect(freeConnectors(bp, 'rail')).toHaveLength(2);
    expect(tracksOf(bp)).toHaveLength(2);
    expect(getParts(bp).filter(p => /Foundation_8x1/.test(p.typePath))).toHaveLength(6);
    expect(getParts(bp).filter(p => /BlockSignal/.test(p.typePath))).toHaveLength(1);
    expect(getParts(bp).filter(p => /PowerPole|PowerLine/.test(p.typePath))).toHaveLength(0);
    expect(() => new KitMaker(bp, templates, { singleTrack: true })).toThrow('two tracks side by side');
  });
});

describe.each(names)('a kit from %s', (name) => {
  it('has every piece', () => {
    const { pieces, notes } = kitOf(name);
    expect(new Set(pieces.map(({ group }) => group))).toEqual(new Set(GROUPS));
    // Short, long, up, down, and starts and ends of hills both ways: eight of each turn to each side.
    // Designs without a floor to snap to have their straight once more.
    const isSnapping = /Double rail|the same|road/.test(name);
    const singles = kitOf(name).straight.tracks === 2 ? 4 : 0;
    expect(pieces.filter(({ id }) => id.startsWith('single-'))).toHaveLength(singles);
    expect(pieces).toHaveLength((isSnapping ? 2 : 1) + 16 * TURNS.length + 2 + 6 + 4 + 2 + singles);
    expect(new Set(pieces.map(({ id }) => id)).size).toBe(pieces.length);
    expect(kitOf(name).notes.join(' ')).not.toContain('in the same place');
    expect(pieces.filter(({ state }) => state === 'impossible')).toEqual([]);
    for (const { state, message, blueprint } of pieces) expect([Boolean(message), Boolean(blueprint)]).toEqual([state !== 'ready', state !== 'impossible']);
    expect(notes.length).toBeLessThanOrEqual(isSnapping ? 2 : 1);
  });

  it('makes files the game takes, inside the designer and by its rules', () => {
    for (const { id, blueprint } of kitOf(name).pieces) {
      if (!blueprint) continue;
      const files = blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint)));
      expect(checkFiles(files), id).toEqual([]);
      const all = toPlacedParts(blueprint);
      // What goes down from a half foundation reaches under the designer's floor, as tried in the game. Nothing else does.
      const depth = Math.min(0, ...all.map(({ transform }) => transform.translation.z));
      if (!/down/.test(id)) expect(depth, id).toBe(0);
      // A turn of 90 degrees may reach out beside the designer a little, so that it starts in the middle.
      const beside = /turn-(left|right)-90/.exec(id)?.[1];
      const size = designerSize(blueprint.header.designerDimension!);
      const ends = Math.max(...freeConnectors(blueprint, 'rail').map(({ position }) => Math.abs(position.y))) - size.y / 2;
      expect(ends, id).toBeLessThanOrEqual(beside ? 400.1 : 10);
      const aside = Math.max(0, ends) * (beside === 'left' ? 1 : -1);
      const by = (at: Vec3): Vec3 => ({ x: at.x, y: at.y + aside, z: at.z - depth });
      const parts = all.map((part) => ({ ...part, transform: { ...part.transform, translation: by(part.transform.translation) } }));
      expect(rules.check(parts, { parts, catalog, designerSize: size }).map(({ message }) => message), id).toEqual([]);
    }
  });

  it('keeps tracks long, flat and wide enough', () => {
    for (const { id, blueprint } of kitOf(name).pieces)
      for (const { spline } of blueprint ? tracksOf(blueprint) : []) {
        const { length, steepest, minRadius } = measureSpline(spline!);
        expect(length, id).toBeGreaterThanOrEqual(limits.RAIL_MIN_LENGTH - 0.5);
        expect(length, id).toBeLessThanOrEqual(limits.RAIL_MAX_LENGTH);
        // What trains can climb is a chain of 2 m ramps. Only in a turn on a hill, the inner track is a little steeper than the middle.
        expect(steepest, id).toBeLessThanOrEqual(/^hill-(up|down)-(left|right)/.test(id) ? 15 : 14.05);
        expect(minRadius, id).toBeGreaterThanOrEqual(1695);
      }
  });

  it('turns and climbs by what each name says', () => {
    const kit = kitOf(name);
    const outs = (id: string): number[] =>
      endsAway(piece(kit, id).blueprint).map(({ facing }) => Math.round((Math.atan2(facing.y, facing.x) * 180) / Math.PI));
    const all = (angles: number[]) => angles.flatMap((angle) => Array<number>(kit.straight.tracks).fill(angle)).sort((a, b) => a - b);
    for (const angle of TURNS)
      for (const [side, way] of [['left', -1], ['right', 1]] as const) {
        expect(outs(`turn-${side}-${angle}-short`)).toEqual(all([way * angle]));
        expect(outs(`turn-${side}-${angle}-long`)).toEqual(all([2 * way * angle]));
        for (const rise of ['hill-up', 'hill-down', 'hill-up-start', 'hill-up-end', 'hill-down-start', 'hill-down-end'])
          expect(outs(`${rise}-${side}-${angle}`)).toEqual(all([way * angle]));
      }
    const climbOf = (id: string): number[] => endsAway(piece(kit, id).blueprint).map(({ facing }) => (Math.asin(facing.z) * 180) / Math.PI);
    for (const [id, climb] of [
      ['hill-up-start', kit.slope], ['hill-up', kit.slope], ['hill-up-end', 0], ['hill-down', -kit.slope], ['hill-down-start', -kit.slope],
      ['hill-up-start-left-15', kit.slope], ['hill-down-end-right-5', 0],
    ] as const)
      for (const found of climbOf(id)) expect(Math.abs(found - climb), id).toBeLessThan(0.1);
  });

  it('joins a turn, a hill, a sloped turn, a split and a merger end to end', () => {
    const kit = kitOf(name);
    const straight = straights[name]();
    const start = withDesigner({ ...straight, objects: straight.objects }, kit.mark);
    const of = (id: string, out = 0) => ({ blueprint: piece(kit, id).blueprint, out });
    const chain = [
      { blueprint: start }, of('turn-left-10-short', -10), of('turn-right-5-long', 10), of('straight-short'), of('hill-up-start'), of('hill-up'), of('hill-up-right-15', 15),
      of('hill-up-left-3', -3), of('hill-up-end-left-10', -10), of('hill-down-start-right-4', 4), of('hill-down-left-5', -5),
      of('hill-down'), of('hill-down-end'), of('split-right'), of('merge-left'), { blueprint: start },
    ];
    const all = lineUp(chain);
    // Open are the two ends of the line, and those of the branches.
    expect(freeConnectors(all, 'rail')).toHaveLength(4 * kit.straight.tracks);
    const parts = toPlacedParts(all);
    const tracks = parts.filter(({ typePath }) => isTrack(typePath) || isSwitchControl(typePath));
    expect(rules.check(tracks, { parts: tracks, catalog, designerSize: WORLD }).filter(({ severity }) => severity === 'error')).toEqual([]);
  });

  it('ends its hills on half metres, where the game can nudge the next piece to', () => {
    const kit = kitOf(name);
    for (const id of ['up-start', 'up', 'up-end', 'down-start', 'down', 'down-end'].map((what) => `hill-${what}`)) {
      const { blueprint } = piece(kit, id);
      const [from, to] = [endsTo(blueprint, 180), endsAway(blueprint)].map((ends) => [...ends].sort((a, b) => a.position.y - b.position.y)[0]!.position);
      for (const axis of ['x', 'y', 'z'] as const) {
        const steps = (to![axis] - from![axis]) / limits.FINE_GRID;
        expect(Math.abs(steps - Math.round(steps)), `${id} ${axis}`).toBeLessThan(0.002);
      }
    }
  });

  it('has something to snap to at every open end, at the same place for all of one slope, unless its floor does', () => {
    const { pieces } = kitOf(name);
    const heights = new Map<number, Set<number>>();
    for (const { id, group, blueprint } of pieces) {
      if (!blueprint || group === 'Junctions') continue;
      const parts = toPlacedParts(blueprint);
      const halves = parts.filter(({ typePath }) => typePath.includes('QuarterPipeMiddle_'));
      if (!/Double rail|the same|road/.test(name)) {
        expect(halves).toEqual([]);
        continue;
      }
      const ends = freeConnectors(blueprint, 'rail');
      // The middle of its outer side is between the tracks, and it faces the way they do. The floors have such parts too, but higher up.
      const near = halves.map(({ transform }) => ({
        transform,
        own: ends.filter((end) => {
          const { x, y } = toLocal(transform, end.position);
          // Farther back where the next piece leans out over the end.
          const lean = Math.max(0, Math.abs(x) - 200) / 100;
          return Math.abs(lean - Math.round(lean)) < 0.01 && lean < 7.1 && Math.abs(y) < 700 && Math.abs(toLocal({ ...transform, translation: vec(0, 0, 0) }, end.facing).y) < 1e-3;
        }),
      })).filter(({ own }) => own.length > 0);
      const anchors = near.filter((one) => !near.some((other) => other.transform.translation.z < one.transform.translation.z - 1 && other.own.some((end) => one.own.includes(end))));
      for (const { transform, own } of anchors) {
        const branch = id.startsWith('single-') && Math.abs(own[0]!.facing.y) > 0.5;
        expect(own, id).toHaveLength(branch ? 1 : 2);
        if (branch) expect(Math.abs(toLocal(transform, own[0]!.position).y)).toBeLessThan(0.1);
        expect(Math.abs(rotate(transform.rotation, vec(0, 0, 1)).z), id).toBeGreaterThan(0.99999);
        const slope = Math.round((Math.asin(Math.abs(own[0]!.facing.z)) * 180) / Math.PI);
        heights.set(slope, (heights.get(slope) ?? new Set()).add(Math.round((own[0]!.position.z - transform.translation.z) * 10) / 10));
      }
      expect(anchors.flatMap(({ own }) => own.map((end) => end.id)).sort(), id).toEqual(ends.map((end) => end.id).sort());
      // The game holds a blueprint by the designer's floor, so its start stands on that. What goes down reaches under it.
      const start = anchors.reduce((first, one) => (one.transform.translation.x < first.transform.translation.x ? one : first));
      expect(Math.abs(start.transform.translation.z - 50), id).toBeLessThan(0.1);
      // Parts that overlap may be a few centimeters lower than the lowest one.
      const lowest = Math.min(...anchors.map(({ transform }) => transform.translation.z - 50));
      expect(Math.min(...parts.flatMap((part) => clearanceBoxes(part, catalog).map(({ box }) => boundsOf(box).min.z))), id).toBeGreaterThan(lowest - 5);
    }
    for (const found of heights.values()) expect(found.size).toBe(1);
  });

  it('lands at the end of another piece without a nudge along the tracks, by the box that the game puts around it', () => {
    if (!/Double rail|the same|road/.test(name)) return;
    const { pieces } = kitOf(name);
    /** By the slope at the start: where the box begins. */
    const leans = new Map<number, Set<number>>();
    for (const { id, group, blueprint } of pieces) {
      // A branch can reach so far ahead that there is no room for as much behind.
      if (!blueprint || /Junctions|Splits|Mergers/.test(group)) continue;
      const starts = endsTo(blueprint, 180);
      const { x, y } = middleOf(starts);
      const { min } = boxAround(blueprint, new Set(blueprint.objects.map(({ instanceName }) => instanceName)), catalog);
      const slope = Math.round((Math.asin(starts[0]!.facing.z) * 180) / Math.PI);
      leans.set(slope, (leans.get(slope) ?? new Set()).add(Math.round((min.x - x) * 10) / 10 + 0));
      // Seen from the middle of the box, it stands on the 1 m grid of what is pointed at.
      if (name === 'two tracks over a road') expect(Math.abs(y / 100 - Math.round(y / 100)), id).toBeLessThan(0.001);
    }
    for (const [slope, found] of leans) expect([...found], `${slope}`).toEqual([slope <= 0 ? 0 : expect.any(Number)]);
    if (name === 'two tracks over a road') expect([...leans.keys()].sort((a, b) => a - b).map((slope) => [slope, ...leans.get(slope)!])).toEqual([[-14, 0], [0, 0], [14, -200]]);
  });

  it('has something to snap to at every end of a junction, and lands by itself against a line by its foot or by any side of a crossing', () => {
    const kit = kitOf(name);
    // The foot is on the right.
    for (const [id, ways] of [['t-junction', [90]], ['crossing', [0, 90, 180, -90]]] as const) {
      const { blueprint } = piece(kit, id);
      const low = toPlacedParts(blueprint).filter(({ typePath, transform }) => typePath.includes('QuarterPipeMiddle_') && transform.translation.z < 51);
      expect(low).toHaveLength(/Double rail|the same|road/.test(name) ? (id === 'crossing' ? 4 : 3) : 0);
      const { min, max } = boxAround(blueprint, new Set(blueprint.objects.map(({ instanceName }) => instanceName)), catalog);
      const [x, y] = [(min.x + max.x) / 2, (min.y + max.y) / 2];
      for (const way of ways) {
        const end = middleOf(endsTo(blueprint, way));
        for (const { transform: { translation: at } } of low.filter((one) => distance(one.transform.translation, end) < 1500)) expect(distance({ ...at, z: 0 }, { ...end, z: 0 })).toBeCloseTo(200, 0);
        // The box ends right there, and its middle is right behind that.
        expect(Math.abs(way % 180 ? (way > 0 ? max.y : min.y) - end.y : (way ? min.x : max.x) - end.x), `${id} ${way}`).toBeLessThan(0.5);
        expect(Math.abs(way % 180 ? x - end.x : y - end.y), `${id} ${way}`).toBeLessThan(0.5);
      }
    }
  });

  it('puts a switch where tracks part, with the branches from left to right', () => {
    const kit = kitOf(name);
    const { tracks } = kit.straight;
    for (const [id, ways] of [['split-left', [2]], ['split-right', [2]], ['merge-left', [2]], ['t-junction', [2, 2, 2]], ['crossing', [3, 3, 3, 3]]] as const) {
      const { blueprint } = kit.pieces.find((one) => one.id === id)!;
      if (!blueprint) continue;
      const ends = new Map(trackEnds(blueprint).map((end) => [end.id, end]));
      const joints = blueprint.objects.flatMap(({ instanceName, properties }) => {
        const next: string[] = (properties.mConnectedComponents?.values ?? []).map(({ pathName }: { pathName: string }) => pathName);
        return next.length > 1 ? [{ end: ends.get(instanceName)!, next: next.map((one) => ends.get(one)!) }] : [];
      });
      expect(joints.map(({ next }) => next.length).sort(), id).toEqual(ways.flatMap((count) => Array<number>(tracks).fill(count)).sort());
      expect(getParts(blueprint).filter(({ typePath }) => isSwitchControl(typePath)), id).toHaveLength(ways.length * tracks);
    }
  });

  it('has a whole T junction and a whole crossing, where trains get from every side to every other', () => {
    const kit = kitOf(name);
    for (const [id, count] of [['t-junction', 3], ['crossing', 4]] as const) {
      const { blueprint } = piece(kit, id);
      const open = freeConnectors(blueprint, 'rail');
      const [back, front] = [180, 0].map((way) => middleOf(endsTo(blueprint, way))) as [Vec3, Vec3];
      const centre = { x: (back.x + front.x) / 2, y: back.y };
      const headingOf = ({ facing }: (typeof open)[number]) => Math.round((Math.atan2(facing.y, facing.x) * 180) / Math.PI);
      /** How far an end is to the right of the middle of its side, seen on the way out. */
      const aside = ({ position, facing }: (typeof open)[number]) => facing.x * (position.y - centre.y) - facing.y * (position.x - centre.x);
      expect(open).toHaveLength(count * kit.straight.tracks);
      const next = onwardLinks(blueprint);
      const across = (end: string) => end.replace(/[01]$/, (digit) => String(1 - Number(digit)));
      for (const from of open) {
        const seen = new Set<string>();
        const go = (end: string): void => {
          if (seen.has(end)) return;
          seen.add(end);
          for (const on of next(across(end))) go(on);
        };
        go(from.id);
        const outs = open.filter((end) => end !== from && seen.has(across(end.id)));
        expect(outs).toHaveLength(count - 1);
        // Once to each other side, and there on the track for the same direction, whichever side the trains drive on.
        expect(new Set([from, ...outs].map(headingOf)).size).toBe(count);
        for (const out of outs) expect(aside(out)).toBeCloseTo(-aside(from), 0);
      }
    }
  });

  it('says how large a designer would have to be for a junction', () => {
    for (const id of ['t-junction', 'crossing']) {
      const { blueprint } = piece(kitOf(name), id);
      const { x, y, z } = blueprint.header.designerDimension!;
      const { min, max } = boxAround(blueprint, new Set(blueprint.objects.map(({ instanceName }) => instanceName)), catalog);
      expect([y, z]).toEqual([x, x]);
      // No more foundations than it takes, and more than any designer has.
      expect(x).toBe(Math.max(...[max.x - min.x, max.y - min.y].map((long) => Math.ceil(long / 800))));
      expect(x).toBeGreaterThan(6);
    }
  });

  it('keeps both through routes and connects the single arm only to the right-hand track', () => {
    const kit = kitOf(name);
    if (kit.straight.tracks !== 2) return;
    for (const action of ['exit', 'merge']) for (const angle of [45, 90]) {
      const id = `single-${action}-right-${angle}`;
      const { blueprint } = piece(kit, id);
      const bp = blueprintIO.read(blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint))));
      expect(getParts(bp).filter(p => isSwitchControl(p.typePath)), id).toHaveLength(1);
      const ports = freeConnectors(bp, 'rail');
      expect(ports, id).toHaveLength(5);
      const pair = (direction: number) => endsTo(bp, direction).sort((a, b) => a.position.y - b.position.y);
      const [back, front] = [pair(180), pair(0)];
      const [branch] = endsTo(bp, action === 'exit' ? angle : 180 - angle);
      expect(branch!.position.y, id).toBeGreaterThan(back[1]!.position.y);
      const next = onwardLinks(bp);
      function reachable(start: string): string[] {
        const end = start.replace(/[01]$/, n => String(1 - Number(n)));
        return next(end).length ? next(end).flatMap(reachable) : [end];
      }
      expect(reachable(back[0]!.id), id).toEqual([front[0]!.id]);
      const destinations = [front[1]!.id];
      if (action === 'exit') destinations.push(branch!.id);
      else expect(reachable(branch!.id), id).toEqual(destinations);
      expect(reachable(back[1]!.id).sort(), id).toEqual(destinations.sort());
    }
  });

  it('has a merger where a track comes in from the side it is named by', () => {
    const { blueprint } = piece(kitOf(name), 'merge-left');
    // Coming from the left is going to the right.
    const [side] = freeConnectors(blueprint, 'rail').filter(({ facing }) => Math.abs(facing.y) > 0.4);
    expect(side!.facing.y).toBeLessThan(0);
    expect(endsTo(blueprint, 0)).toHaveLength(kitOf(name).straight.tracks);
  });

  it('leaves no gap in the floor and the same edges at both ends', () => {
    for (const { id, blueprint } of kitOf(name).pieces) {
      if (!blueprint || /split|merge|single-exit|^t-|crossing/.test(id)) continue;
      const floors = getParts(blueprint).filter(({ typePath }) => /Foundation_8x1|Ramp_8x2_01/.test(typePath));
      for (const floor of floors) {
        for (const end of [-1, 1]) {
          // Just past where its top ends. Where a hill starts there is a step, as the first one is level.
          const past = topAt(floor, end * (isRamp(floor) ? 400 : 400 + 4));
          const isEnd = freeConnectors(blueprint, 'rail').some(({ position }) => Math.hypot(position.x - past.x, position.y - past.y) < 460);
          const meets = floors.some((other) => other !== floor && over(other, past) > -60 && over(other, past) < 40);
          expect(isEnd || meets, `${id} ${floor.instanceName}`).toBe(true);
        }
      }
    }
  });
});

/** The open ends that a train leaves by, when it comes in at the start. */
const endsAway = (blueprint: Blueprint) => {
  const starts = new Set(endsTo(blueprint, 180).map(({ id }) => id));
  return freeConnectors(blueprint, 'rail').filter(({ id }) => !starts.has(id)).sort((a, b) => Math.atan2(a.facing.y, a.facing.x) - Math.atan2(b.facing.y, b.facing.x));
};
const isRamp = ({ typePath }: SaveEntity): boolean => /Ramp_8x2_01/.test(typePath);
/** On top of a foundation or a 2 m ramp, along its own X. Ramps climb towards their back. */
const topAt = (floor: SaveEntity, x: number) => toWorld(floor.transform, vec(x, 0, isRamp(floor) ? -x / 4 : 50));
/** How far a point is above the top of a floor, straight off it. Infinity beside it. */
const over = (floor: SaveEntity, point: Vec3): number => {
  const { x, y, z } = toLocal(floor.transform, point);
  return Math.abs(x) < 406 && Math.abs(y) < 401 ? z - (isRamp(floor) ? -x / 4 : 50) : Infinity;
};

it('makes even hills of ramps, and the last bit of a hill start too, in the material and paint of the foundations', () => {
  for (const [type, ramp] of [['Foundation_8x1_01', 'Ramp_8x2_01'], ['Foundation_ConcretePolished_8x2_2', 'Ramp_Polished_8x2'], ['Foundation_Asphalt_8x4', 'Ramp_Asphalt_8x2']] as const) {
    const plain = madeStraight({ isPlain: true });
    const template = templates.find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;
    const straight = getParts(plain).filter(({ typePath }) => /Foundation/.test(typePath)).reduce((all, { instanceName }) => changeMaterial(all, instanceName, template), plain);
    const swatch = '/Game/FactoryGame/Buildable/-Shared/Customization/Swatches/SwatchDesc_Slot3.SwatchDesc_Slot3_C';
    const maker = new KitMaker({ ...straight, objects: straight.objects.map((object) => (isPart(object) ? withSwatch(object, swatch) : object)) }, templates);
    for (const id of ['hill-up', 'hill-down', 'hill-up-left-15', 'hill-down-right-2', 'hill-up-start', 'hill-down-end', 'turn-left-5-short']) {
      const { blueprint } = maker.piece(id);
      const floors = getParts(blueprint!).filter(({ typePath }) => /Foundation|Ramp/.test(typePath));
      const ramps = floors.filter(({ typePath }) => typePath.endsWith(`.Build_${ramp}_C`));
      expect(ramps, id).toHaveLength(/turn/.test(id) ? 0 : /start|end/.test(id) ? 1 : floors.length);
      if (id === 'hill-up') expect(ramps).toHaveLength(6);
      for (const one of floors) expect(swatchOf(one)).toBe(swatch);
      for (const { transform: { rotation } } of ramps) expect(Math.hypot(rotation.x, rotation.y)).toBeLessThan(1e-9);
      if (type !== 'Foundation_8x1_01' || !/^hill-(up|down)$/.test(id)) continue;
      // The tracks lie on them from end to end.
      for (const { position } of freeConnectors(blueprint!, 'rail'))
        expect(ramps.some((one) => Math.abs(over(one, position)) < 0.1)).toBe(true);
    }
  }
});

it('puts the sloped railings of the game beside the ramps, with their feet on them', () => {
  const maker = new KitMaker(madeStraight(), templates);
  for (const id of ['hill-up', 'hill-down']) {
    const parts = getParts(maker.piece(id).blueprint!);
    expect(parts.some(({ typePath }) => /Fence_01/.test(typePath))).toBe(false);
    const railings = parts.filter(({ typePath }) => /FenceRamp_8x2_[LR]/.test(typePath));
    expect(railings).toHaveLength(12);
    const placed = toPlacedParts(maker.piece(id).blueprint!);
    for (const { typePath, transform } of railings) {
      // Where our building tool puts the one that this was made of, on the same ramp.
      const back = /_L\./.test(typePath) ? 0 : 180;
      const level = { typePath: templates.find((one) => one.typePath.endsWith('.Build_Fence_01_C'))!.typePath, transform: { ...transform, rotation: multiply(transform.rotation, yaw(back)) } };
      const host = placed.find((one) => /Ramp_8x2_01/.test(one.typePath) && Math.hypot(one.transform.translation.x - transform.translation.x, one.transform.translation.y - transform.translation.y) < 401)!;
      const side = toLocal(host.transform, transform.translation);
      expect(side.z).toBeCloseTo(-100, 1);
      const beside = { ...level, transform: { ...level.transform, translation: toWorld(host.transform, vec(0, Math.sign(side.y) * 400, -100)) } };
      const own = onSlope(beside, [host])!;
      expect(own.typePath).toBe(typePath);
      expect(Math.abs(dotOf(own.transform.rotation, transform.rotation))).toBeCloseTo(1, 6);
    }
  }
});
const dotOf = (a: Quat, b: Quat) => a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;

it('makes the whole kit again, with what was changed in the straight', () => {
  const straight = madeStraight();
  const fences = getParts(straight).filter(({ typePath }) => /Fence_01/.test(typePath)).map(({ instanceName }) => instanceName);
  const count = (blueprint: Blueprint | undefined) => getParts(blueprint!).filter(({ typePath }) => /Fence_01|FenceRamp/.test(typePath)).length;
  const bare = new KitMaker(removeParts(straight, new Set(fences)), templates);
  for (const id of ['turn-left-5-short', 'hill-up', 'crossing']) {
    expect(count(new KitMaker(straight, templates).piece(id).blueprint)).toBeGreaterThan(0);
    expect(count(bare.piece(id).blueprint)).toBe(0);
  }
});

it('ties the poles on all sides of a junction together', () => {
  for (const tracks of [1, 2])
    for (const id of ['t-junction', 'crossing']) {
      const { blueprint } = new KitMaker(madeStraight({ tracks }), templates).piece(id);
      const poles = getParts(blueprint!).filter(({ typePath }) => /PowerPole/.test(typePath)).map(({ instanceName }) => instanceName);
      const wires = blueprint!.objects.flatMap(({ specialProperties: special }) => (special.type === 'PowerLineSpecialProperties' ? [[special.source, special.target].map(({ pathName }) => pathName.slice(0, pathName.lastIndexOf('.')))] : []));
      expect(poles.length).toBeGreaterThan(3);
      const tied = new Set([poles[0]!]);
      for (let size = 0; size < tied.size;) {
        size = tied.size;
        for (const ends of wires) if (ends.some((end) => tied.has(end))) for (const end of ends) tied.add(end);
      }
      expect([...tied].sort(), `${id} ${tracks}`).toEqual([...poles].sort());
      expect(wires).toHaveLength(poles.length - 1);
    }
});

it('says which pieces are others turned round, only where the straight looks the same both ways', () => {
  const twins = (kit: Kit) => Object.fromEntries(kit.pieces.flatMap(({ id, same: other }) => (other ? [[id, other]] : [])));
  expect(twins(kitOf('one track on plain foundations in the Mk.1'))).toMatchObject({ 'hill-down': 'hill-up', 'hill-down-left-5': 'hill-up-right-5', 'hill-down-start-left-5': 'hill-up-end-right-5', 'merge-left': 'split-right' });
  // Its poles stand on one side.
  expect(twins(kitOf('one track with railings, a signal and poles'))).toEqual({});
});

it('makes gentler hills and other turns when asked', () => {
  const maker = new KitMaker(madeStraight(), templates, { slope: 10, turns: [0.5, 7.5, 30] });
  const { kit, ids } = maker;
  expect(kit.slope).toBeGreaterThan(9);
  expect(kit.slope).toBeLessThanOrEqual(10);
  for (const id of ['turn-left-0.5-short', 'turn-left-7.5-long', 'hill-up-right-30']) expect(maker.piece(id).state).toBe('ready');
  expect(ids).not.toContain('turn-left-5-short');
  for (const slope of [0, 14.2, NaN]) expect(() => new KitMaker(madeStraight(), templates, { slope })).toThrow('Hills can climb');
  expect(() => new KitMaker(madeStraight(), templates, { turns: [0] })).toThrow('Turns can be');
});

it('says when a signal ends up at the end of a piece, where the next one could have one too', () => {
  for (const tracks of [2, 1]) {
    // The signals are 16 m from either end.
    const maker = new KitMaker(madeStraight({ tracks, mark: 1 }), templates, { turns: [5] });
    const { blueprint, message } = maker.piece('turn-left-5-short');
    const signals = toPlacedParts(blueprint!).filter(({ typePath }) => typePath.includes('RailroadBlockSignal'));
    const ends = freeConnectors(blueprint!, 'rail').map(({ position }) => position);
    expect(signals).toHaveLength(tracks);
    for (const { transform: { translation } } of signals) expect(Math.min(...ends.map((end) => distance(end, translation)))).toBeLessThan(5);
    expect(message).toBe("A signal stands at its end, so that end can't go against another one with a signal.");
    expect(maker.piece('hill-up').message ?? '').not.toContain('A signal stands');
  }
});

it('gives each kind of piece an icon and a color, unless the straight has its own', () => {
  const lookIn = (kit: Kit, id: string) => {
    const { iconId, color } = getSettings(piece(kit, id).blueprint);
    return { icon: getIcon(iconId)!.name, color };
  };
  const kit = kitOf('Double rail');
  const icons = {
    'turn-left-5-short': 'Arrows Road Turn Left', 'turn-right-90': 'Arrows Road Turn Right', 'hill-up-start': 'Arrows Up', 'hill-down': 'Arrows Down',
    'hill-up-left-5': 'Arrows Up Left', 'hill-down-end-right-15': 'Arrows Down Right', 'split-left': 'Conveyor Splitter',
    'merge-right': 'Conveyor Merger', 't-junction': 'Catwalk T-Junction', crossing: 'Stop X',
  };
  expect(Object.fromEntries(Object.keys(icons).map((id) => [id, lookIn(kit, id).icon]))).toEqual(icons);
  // One color for all of a group, except that a T junction isn't like a crossing.
  const colors = new Map(kit.pieces.filter(({ blueprint }) => blueprint).map(({ id, group }) => [`${group} ${id.startsWith('t-')}`, JSON.stringify(lookIn(kit, id).color)]));
  for (const { id, group, blueprint } of kit.pieces) if (blueprint) expect(JSON.stringify(lookIn(kit, id).color)).toBe(colors.get(`${group} ${id.startsWith('t-')}`));
  expect(new Set(colors.values()).size).toBe(colors.size);

  for (const own of [{ iconId: 98 }, { color: { r: 1, g: 0, b: 0, a: 1 } }]) {
    const straight = withSettings(madeStraight(), own);
    expect(getSettings(new KitMaker(straight, templates).piece('hill-up').blueprint!)).toMatchObject({ iconId: getSettings(straight).iconId, color: getSettings(straight).color });
  }
});

it('says what is wrong with a straight that it can make nothing of', () => {
  const make = (blueprint: Blueprint) => () => new KitMaker(blueprint, templates);
  expect(make(createBlueprint('Empty', 2))).toThrow('There is no railway');
  expect(make(kitOf('one track on plain foundations in the Mk.1').pieces.find(({ id }) => id === 'turn-left-15-short')!.blueprint!)).toThrow('already bends');
  expect(make(kitOf('one track on plain foundations in the Mk.1').pieces.find(({ id }) => id === 'hill-up')!.blueprint!)).toThrow('climbs');
  expect(make(kitOf('one track on plain foundations in the Mk.1').pieces.find(({ id }) => id === 'split-left')!.blueprint!)).toThrow('switch');
});

it('never changes the straight it is made from', () => {
  const straight = madeStraight({ tracks: 2 });
  const before = structuredClone(straight);
  new KitMaker(straight, templates).all();
  expect(straight).toEqual(before);
});

it("makes the turns that were built by hand in the game from the same straight", () => {
  const maker = new KitMaker(sample('Double rail'), templates);
  // Of the short turns of 5° and 10° to the left, saved in the game: where the middle of the tracks ends, and the lengths of the beams.
  for (const [id, end, lengths] of [
    ['turn-left-5-short', [1509.8, -65.9], [786.2, 742.5, 681.5, 637.8]],
    ['turn-left-10-short', [1414.2, -123.7], [770.8, 683.7, 561.6, 474.5]],
  ] as const) {
    const blueprint = maker.piece(id).blueprint!;
    const [from, to] = [endsTo(blueprint, 180), endsAway(blueprint)].map((ends) => {
      const [a, b] = ends.map(({ position }) => position);
      return { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
    });
    expect(Math.abs(to!.x - from!.x - end[0])).toBeLessThan(3);
    expect(Math.abs(to!.y - from!.y - end[1])).toBeLessThan(3);
    const beams = getParts(blueprint).filter(({ typePath }) => /Beam/.test(typePath)).map(({ properties }): number => properties.mLength.value).sort((a, b) => b - a);
    expect(beams).toHaveLength(12);
    for (const [i, length] of lengths.entries()) expect(Math.abs(beams[i]! - length)).toBeLessThan(4);
    for (const length of beams.slice(4)) expect(length).toBeCloseTo(400, 0);
  }
});

it('has a road without steps where a hill starts and ends', () => {
  const maker = new KitMaker(madeStraight({ tracks: 2, mark: 2, isPlain: true, isOverRoad: true }), templates);
  for (const id of ['up-start', 'up', 'up-end', 'down-start', 'down', 'down-end'].map((what) => `hill-${what}`)) {
    const tops = getParts(maker.piece(id).blueprint!).filter(({ typePath, transform }) => /(Foundation|Ramp|QuarterPipeMiddle)_Asphalt/.test(typePath) && Math.abs(transform.translation.y) < 100).map((tile) => {
      const [low, high] = /Ramp_/.test(tile.typePath) ? [-100, 100] : [50, 50];
      const half = tile.typePath.includes('QuarterPipe') ? 200 : 400;
      const [from, to] = [vec(half, 0, low), vec(-half, 0, high)].map((edge) => toWorld(tile.transform, edge)).sort((a, b) => a.x - b.x) as [Vec3, Vec3];
      return { from, to, at: (x: number) => from.z + ((to.z - from.z) * (x - from.x)) / (to.x - from.x) };
    }).sort((a, b) => a.from.x - b.from.x);
    expect(tops.length, id).toBeGreaterThan(1);
    for (const [i, next] of tops.slice(1).entries()) {
      const tile = tops[i]!;
      // Over a hilltop, a tile reaches a little over the one that it runs into.
      expect(tile.to.z - next.at(tile.to.x), id).toBeLessThan(6);
      expect(next.from.z - tile.at(next.from.x), id).toBeLessThan(6);
    }
  }
});

it('puts one part where the straight has the same at both of its ends', () => {
  const plain = madeStraight({ mark: 1, isPlain: true });
  const at = { rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } };
  const put = (blueprint: Blueprint, type: string, x: number) =>
    addPart(blueprint, templates.find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!, { ...at, translation: { x, y: 0, z: 100 } }, nameSource(blueprint)).blueprint;
  const both = [-1600, 1600].reduce((blueprint, x) => put(put(blueprint, 'PowerPoleMk1', x), 'Fence_01', x), plain);
  const { pieces, notes } = new KitMaker(both, templates).all();
  expect(notes.join(' ')).toMatch(/in the same place.*: (Power Pole Mk\.1, Industrial Railing|Industrial Railing, Power Pole Mk\.1)\./);
  expect(pieces.filter(({ blueprint }) => blueprint).length).toBeGreaterThan(100);
  for (const { id, blueprint } of pieces) {
    if (!blueprint) continue;
    const spots = getParts(blueprint).filter(({ typePath }) => /PowerPole|Fence_01/.test(typePath))
      .map(({ typePath, transform: { translation: { x, y, z } } }) => ({ typePath, spot: vec(x, y, z) }));
    for (const [i, a] of spots.entries())
      expect(spots.slice(i + 1).some((b) => a.typePath === b.typePath && Math.hypot(a.spot.x - b.spot.x, a.spot.y - b.spot.y, a.spot.z - b.spot.z) < 20), id).toBe(false);
  }
});
