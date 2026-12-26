import { expect, it } from 'vitest';
import { getParts, blueprintIO, inGameOrder } from '../blueprint/io';
import { createBlueprint } from '../blueprint/create';
import { withUpdatedHeader } from '../blueprint/costs';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { catalog } from '../catalog';
import { checkFiles } from '../filecheck/check';
import { wirePoints, allWirePoints, addPart, duplicateParts, moveParts, removeParts, withOwn } from './operations';
import { rules, toPlacedParts } from '../rules';
import { addWire } from './connect';
import { freeConnectors } from './connectors';
import { PartLibrary } from './library';
import { distance, translationOnly, yaw } from './math';
import { settle } from './settle';

const library = new PartLibrary();
library.learnSamples();
const empty = createBlueprint('Trains', 3);
const template = (name: string) => library.all(empty).find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!;
const place = (blueprint: Blueprint, name: string, x: number, y: number, turn = 0) => {
  const added = addPart(blueprint, template(name), { translation: { x, y, z: 100 }, rotation: yaw(turn), scale3d: { x: 1, y: 1, z: 1 } });
  return { blueprint: settle(blueprint, added.blueprint), id: added.ids[0]! };
};
const problems = (blueprint: Blueprint) => checkFiles(blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint))));
const tracks = (blueprint: Blueprint) => getParts(blueprint).filter(({ typePath }) => typePath.includes('TrackIntegrated'));
const get = (blueprint: Blueprint, id: string) => blueprint.objects.find(({ instanceName }) => instanceName === id)!;
const neighbor = (blueprint: Blueprint, id: string, end: number): string | undefined => get(blueprint, `${id}.PlatformConnection${end}`).properties.mConnectedTo?.value.pathName;
const around = (degrees: number, x = 0) => ({ pivot: { x: 0, y: 0, z: 0 }, rotation: yaw(degrees), translation: { x, y: 0, z: 0 } });

it('gives a station its track, which goes along and is never turned', () => {
  const { blueprint, id } = place(empty, 'TrainStation', 0, 0, 90);
  const [track] = tracks(blueprint) as [SaveEntity];
  expect(get(blueprint, id).properties.mRailroadTrack.value.pathName).toBe(track.instanceName);
  expect(track.transform.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 });
  expect(track.transform.translation.y).toBeCloseTo(800);
  expect(track.properties.mSplineData.values[1].properties.Location.value.y).toBeCloseTo(-1600);
  expect(track.properties.mSplineData.values[1].properties.LeaveTangent.value.y).toBeCloseTo(-1200);
  expect(problems(blueprint)).toEqual([]);

  for (const ids of [withOwn(blueprint, new Set([id])), new Set([id])]) {
    const turned = settle(blueprint, moveParts(blueprint, ids, around(45, 300)).blueprint);
    expect(tracks(turned)).toHaveLength(1);
    expect(problems(turned)).toEqual([]);
    const copied = settle(blueprint, duplicateParts(blueprint, ids, around(90, 4000)).blueprint);
    expect(tracks(copied)).toHaveLength(2);
    expect(problems(copied)).toEqual([]);
  }
  // The track stands for its station.
  expect(withOwn(blueprint, new Set([track.instanceName]))).toEqual(new Set([id, track.instanceName]));
  for (const one of [id, track.instanceName]) expect(getParts(removeParts(blueprint, new Set([one])))).toEqual([]);
});

it('joins platforms that stand end to end, and takes them apart', () => {
  const first = place(empty, 'TrainStation', 0, 0);
  const second = place(first.blueprint, 'TrainDockingStation', 1600, 0, 180);
  const both = second.blueprint;
  expect(neighbor(both, first.id, 0)).toBe(`${second.id}.PlatformConnection0`);
  expect(neighbor(both, second.id, 0)).toBe(`${first.id}.PlatformConnection0`);
  expect(neighbor(both, first.id, 1)).toBeUndefined();
  expect(freeConnectors(both, 'rail')).toHaveLength(2);
  expect(problems(both)).toEqual([]);

  const apart = settle(both, moveParts(both, withOwn(both, new Set([second.id])), translationOnly({ x: 0, y: 500, z: 0 })).blueprint);
  expect(neighbor(apart, first.id, 0)).toBeUndefined();
  expect(freeConnectors(apart, 'rail')).toHaveLength(4);
  expect(problems(apart)).toEqual([]);
  const back = settle(apart, moveParts(apart, withOwn(apart, new Set([second.id])), translationOnly({ x: 0, y: -500, z: 0 })).blueprint);
  expect(freeConnectors(back, 'rail')).toHaveLength(2);
  expect(problems(back)).toEqual([]);
  const alone = settle(both, removeParts(both, new Set([second.id])));
  expect(neighbor(alone, first.id, 0)).toBeUndefined();
  expect(problems(alone)).toEqual([]);
});

it('hangs two wires between power towers, and one on anything else', () => {
  const line = template('PowerLine');
  const pole = place(empty, 'PowerPoleMk1', 0, 3000);
  const a = place(pole.blueprint, 'PowerTower', 0, 0);
  for (const [turn, y] of [[0, 0], [180, 0], [90, 0], [30, 500]] as const) {
    const b = place(a.blueprint, 'PowerTowerPlatform', 5000, y, turn);
    const ends = [a.id, b.id].map((id) => freeConnectors(b.blueprint, 'power').find((point) => point.id === `${id}.PowerTowerConnection`)!);
    const { blueprint: wired, id } = addWire(b.blueprint, line, ends[0]!, ends[1]!);
    const [left, right] = allWirePoints(get(wired, id) as SaveEntity);
    // They don't cross, whichever way the towers face.
    expect((left![0].y - right![0].y) * (left![1].y - right![1].y)).toBeGreaterThanOrEqual(-1e-6);
    expect(problems(wired)).toEqual([]);

    const turned = settle(wired, moveParts(wired, new Set([b.id]), { ...around(100), pivot: { x: 5000, y, z: 0 } }).blueprint);
    expect(problems(turned)).toEqual([]);
    const copied = duplicateParts(wired, new Set([a.id, b.id]), translationOnly({ x: 0, y: 8000, z: 0 })).blueprint;
    expect(problems(settle(wired, copied))).toEqual([]);

    const low = freeConnectors(wired, 'power').find((point) => point.id.startsWith(pole.id))!;
    const toPole = addWire(wired, line, ends[0]!, low);
    expect(allWirePoints(get(toPole.blueprint, toPole.id) as SaveEntity)).toHaveLength(1);
    expect(distance(wirePoints(get(toPole.blueprint, toPole.id) as SaveEntity)![0], ends[0]!.position)).toBeLessThan(0.1);
    expect(problems(toPole.blueprint)).toEqual([]);
  }
});

it('puts buffer stops and signals on the end of the platform pointed at', () => {
  const { blueprint, id } = place(empty, 'TrainStation', 0, 0, 90);
  const context = { parts: toPlacedParts(blueprint), catalog, designerSize: { x: 4800, y: 4800, z: 4800 }, hit: { point: { x: 1200, y: 700, z: 900 }, partId: id } };
  for (const name of ['RailroadEndStop', 'RailroadBlockSignal']) {
    const part = { id: '', typePath: template(name).typePath, transform: { translation: context.hit.point, rotation: yaw(0), scale3d: { x: 1, y: 1, z: 1 } } };
    expect(rules.missingAt(part, context)).toBeUndefined();
    const transform = rules.snap(part, context);
    expect(distance(transform.translation, { x: 0, y: name === 'RailroadEndStop' ? 1100 : 800, z: 100 })).toBeLessThan(0.1);
    expect(rules.check([{ ...part, transform }], context)).toEqual([]);
    expect(problems(settle(blueprint, addPart(blueprint, template(name), transform).blueprint))).toEqual([]);
  }
});

it('joins buffer stops to the track they close, and lets go of tracks that are gone', () => {
  const { blueprint, id } = place(empty, 'TrainStation', 0, 0, 90);
  const [{ instanceName: track }] = tracks(blueprint) as [SaveEntity];
  const add = (to: Blueprint, name: string, x: number, y: number) => {
    const context = { parts: toPlacedParts(to), catalog, designerSize: { x: 4800, y: 4800, z: 4800 }, hit: { point: { x, y, z: 900 }, partId: id } };
    const part = { id: '', typePath: template(name).typePath, transform: { translation: context.hit.point, rotation: yaw(0), scale3d: { x: 1, y: 1, z: 1 } } };
    const added = addPart(to, template(name), rules.snap(part, context));
    return { blueprint: settle(to, added.blueprint), id: added.ids[0]! };
  };
  const joints = (of: Blueprint, name: string): string[] =>
    (get(of, name).properties.mConnectedComponents?.values ?? []).map(({ pathName }: { pathName: string }) => pathName).filter(Boolean);

  const stop = add(blueprint, 'RailroadEndStop', 0, 700);
  const second = add(stop.blueprint, 'RailroadEndStop', 0, -700);
  const signal = add(second.blueprint, 'RailroadBlockSignal', 300, 700);
  const both = signal.blueprint;
  const own = `${stop.id}.TrackConnection0`;
  expect(joints(both, own)).toEqual([`${track}.TrackConnection0`]);
  expect(joints(both, `${track}.TrackConnection0`)).toEqual([own]);
  expect(joints(both, `${second.id}.TrackConnection0`)).toEqual([`${track}.TrackConnection1`]);
  expect(freeConnectors(both, 'rail')).toEqual([]);
  expect(problems(both)).toEqual([]);

  // Moved away and back, by itself and by its station.
  for (const ids of [new Set([stop.id]), withOwn(both, new Set([id])), new Set([id])]) {
    const apart = settle(both, moveParts(both, ids, translationOnly({ x: 0, y: 500, z: 0 })).blueprint);
    expect(joints(apart, own)).toEqual([]);
    expect(problems(apart)).toEqual([]);
    const back = settle(apart, moveParts(apart, ids, translationOnly({ x: 0, y: -500, z: 0 })).blueprint);
    expect(joints(back, own)).toEqual([`${track}.TrackConnection0`]);
    expect(problems(back)).toEqual([]);
  }

  const alone = settle(both, removeParts(both, new Set([id])));
  expect(getParts(alone).map(({ instanceName }) => instanceName).sort()).toEqual([stop.id, second.id, signal.id].sort());
  expect(joints(alone, own)).toEqual([]);
  expect(JSON.stringify(alone.objects)).not.toContain(track);
  expect(problems(alone)).toEqual([]);
});
