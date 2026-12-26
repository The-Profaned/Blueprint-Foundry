import { expect, it } from 'vitest';
import { setOptions } from '../../src/augment';
import { createBlueprint } from '../../src/blueprint/create';
import { getParts } from '../../src/blueprint/io';
import type { Blueprint, Vec3 } from '../../src/blueprint/types';
import { addSpline, addWire } from '../../src/editor/connect';
import { freeConnectors, type Connector } from '../../src/editor/connectors';
import { PartLibrary } from '../../src/editor/library';
import { NO_ROTATION } from '../../src/editor/math';
import { placePart } from '../../src/editor/onLine';
import { addPart } from '../../src/editor/operations';
import { routeRail } from '../../src/editor/routes';
import { settle } from '../../src/editor/settle';
import { readingsOf } from './readings';

const library = new PartLibrary();
library.learnSamples();
const empty = createBlueprint('Numbers', 3);
const template = (name: string) => library.all(empty).find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!;
const at = (x: number, y = 0, z = 0): Vec3 => ({ x, y, z });
const spot = (translation: Vec3) => ({ translation, rotation: NO_ROTATION, scale3d: at(1, 1, 1) });

/** These parts in a row, and the id of each. */
function row(...names: string[]): { blueprint: Blueprint; ids: string[] } {
  return names.reduce<{ blueprint: Blueprint; ids: string[] }>(({ blueprint, ids }, name, i) => {
    const added = addPart(blueprint, template(name), spot(at(i * 800 - 1600)));
    return { blueprint: added.blueprint, ids: [...ids, added.ids[0]!] };
  }, { blueprint: empty, ids: [] });
}
function wire(blueprint: Blueprint, a: string, b: string, from = /./, to = /./): Blueprint {
  const free = freeConnectors(blueprint, 'power');
  const on = (id: string, name: RegExp): Connector => free.find((one) => one.partId === id && name.test(one.id.slice(id.length)))!;
  return addWire(blueprint, template('PowerLine'), on(a, from), on(b, to)).blueprint;
}
const shown = (blueprint: Blueprint, id: string) => {
  const readings = readingsOf(blueprint, getParts(blueprint).find(({ instanceName }) => instanceName === id)!);
  return { note: readings?.note, ...Object.fromEntries((readings?.groups ?? []).map(({ title, rows }) => [title, Object.fromEntries(rows.map(({ name, value }) => [name, value]))])) } as Record<string, any>;
};

it('counts what is on the power grid of a pole, through switches that are on', () => {
  const { blueprint: loose, ids: [pole = '', machine = '', sw = '', generator = '', augmenter = ''] } = row('PowerPoleMk1', 'ConstructorMk1', 'PowerSwitch', 'GeneratorCoal', 'AlienPowerBuilding');
  expect(shown(loose, pole)).toMatchObject({ 'Power lines': { 'In use': '0 of 4 lines' }, 'Power grid': { Connected: 'No' } });
  expect(shown(setOptions(loose, new Set([sw]), { isOn: true }).blueprint, sw)).toMatchObject({ 'Power grid A': { Connected: 'No' }, 'Power grid B': { Connected: 'No' } });
  const wired = wire(wire(wire(loose, pole, machine), pole, sw, /./, /Connection1$/), sw, generator, /Connection2$/);
  const own = { 'Used now': '0 MW', 'Used with everything running': '4 MW', 'Made now': '0 MW' };
  expect(shown(wired, pole)).toMatchObject({ 'Power lines': { 'In use': '2 of 4 lines' }, 'Power grid': { ...own, 'Made with every generator running': '0 MW' } });
  expect(shown(wired, sw)).toMatchObject({ 'Power grid A': own, 'Power grid B': { 'Used with everything running': '0 MW', 'Made with every generator running': '75 MW' } });
  const { blueprint: on } = setOptions(wired, new Set([sw]), { isOn: true });
  expect(shown(on, pole)['Power grid']).toMatchObject({ ...own, 'Made with every generator running': '75 MW' });
  expect(shown(on, sw)['Power grid A']).toEqual(shown(on, sw)['Power grid B']);
  // It makes 500 MW, and adds a tenth to all of it.
  const boosted = wire(on, pole, augmenter);
  expect(shown(boosted, pole)['Power grid']['Made with every generator running']).toBe('632.5 MW');
  expect(shown(boosted, augmenter)).toMatchObject({ 'What it adds': { 'By itself': '500 MW', 'To the whole grid': '10%' }, note: expect.stringContaining('Matrix') });
});

it('goes through a blueprint as often for a big power grid as for a small one', () => {
  const searches = (count: number) => {
    const { blueprint, ids } = row(...Array<string>(count).fill('PowerPoleMk1'), ...Array<string>(count).fill('ConstructorMk1'));
    const wired = ids.slice(1, count).reduce((all, pole, i) => wire(all, ids[i]!, pole), ids.slice(count).reduce((all, machine, i) => wire(all, ids[i]!, machine), blueprint));
    let times = 0;
    const watched: Blueprint = { ...wired, get objects() { times++; return wired.objects; } };
    expect(shown(watched, ids[0]!)['Power grid']['Used with everything running']).toBe(`${count * 4} MW`);
    return times;
  };
  expect(searches(20)).toBe(searches(2));
});

it('carries power along railways between train stations, and to the platforms beside them', () => {
  /** These in a line with a gap before the last one, where a railway can go, and a pole that is wired to that last one. */
  const line = (names: string[], isJoined: boolean) => {
    const put = (blueprint: Blueprint, name: string, x: number, y = 0) => settle(blueprint, addPart(blueprint, template(name), spot(at(x, y))).blueprint);
    const platforms = names.reduce((blueprint, name, i) => put(blueprint, name, (i - names.length + 1) * 1600 + (i === names.length - 1 ? 2400 : 800)), empty);
    const all = put(platforms, 'PowerPoleMk1', 2400, 1500);
    const [station, pole] = getParts(all).filter(({ typePath }) => /TrainStation|PowerPole/.test(typePath)).slice(-2).map(({ instanceName }) => instanceName);
    const wired = wire(all, pole!, station!);
    const [from, to] = [0, 1600].map((x) => freeConnectors(wired, 'rail').find(({ position }) => Math.abs(position.x - x) < 1)!);
    const track = () => addSpline(wired, template('RailroadTrack'), routeRail({ position: from!.position, heading: at(1) }, { position: to!.position, heading: at(1) }), [from!.id, to!.id]).blueprint;
    return shown(isJoined ? settle(wired, track()) : wired, pole!)['Power grid']['Used with everything running'];
  };
  expect(line(['TrainStation', 'TrainDockingStation', 'TrainStation'], false)).toBe('50 MW');
  expect(line(['TrainStation', 'TrainDockingStation', 'TrainStation'], true)).toBe('150 MW');
  // Without a station beside it, a freight platform has no power.
  expect(line(['TrainDockingStation', 'TrainStation'], true)).toBe('50 MW');
});

it('says how much tanks, pipes, pumps and power storages hold and let through', () => {
  const { blueprint, ids: [tank = '', pump = '', storage = '', tower = '', constructor = ''] } = row('PipeStorageTank', 'PipelinePumpMk2', 'PowerStorageMk1', 'PowerTower', 'ConstructorMk1');
  expect(shown(blueprint, tank)).toMatchObject({ Stored: { Fluid: 'None', Amount: '0 of 400 m³' }, Flow: { Difference: '0 m³ a minute' } });
  expect(shown(blueprint, pump)).toMatchObject({ Now: { Flow: '0 of 600 m³ a minute', 'Head lift': '0 of 50 m', 'Head lift at most': '55 m' }, note: expect.stringContaining('no power') });
  expect(shown(blueprint, storage)).toMatchObject({ Stored: { Charge: '0 of 100 MWh', 'Charging with': '0 of 100 MW' } });
  expect(shown(blueprint, tower)['Power lines']).toEqual({ 'At the foot': '0 of 4 lines', 'At the top': '0 of 3 lines' });
  expect(readingsOf(blueprint, getParts(blueprint).find(({ instanceName }) => instanceName === constructor)!)).toBeUndefined();
  const pipe = addSpline(empty, template('Pipeline'), [0, 1000].map((x) => ({ location: at(x), arriveTangent: at(1000), leaveTangent: at(1000) })), [undefined, undefined]);
  expect(shown(pipe.blueprint, pipe.id)['In this pipe']).toEqual({ Fluid: 'None', Amount: '0 of 13.27 m³', Flow: '0 of 300 m³ a minute' });
});

it('tells what signals show, and why one can\'t work', () => {
  const track = (blueprint: Blueprint, from: Vec3, to: Vec3) => settle(blueprint, addSpline(blueprint, template('RailroadTrack'), routeRail({ position: from, heading: at(1) }, { position: to, heading: at(1) }), [undefined, undefined]).blueprint);
  const signals = (blueprint: Blueprint) => getParts(blueprint).filter(({ typePath }) => typePath.includes('Signal_')).map(({ instanceName }) => shown(blueprint, instanceName));
  const put = (blueprint: Blueprint, name: string, x: number) => settle(blueprint, placePart(blueprint, template(name), spot(at(x))).blueprint);
  const line = track(empty, at(-3000), at(3000));
  const single = put(line, 'RailroadBlockSignal', -1500);
  expect(signals(single)[0]!.note).toMatch(/No signal leads out/);
  expect(signals(put(single, 'RailroadBlockSignal', 1500))[0]).toEqual({ note: undefined, 'Without a train': { 'It shows': 'Go, the block behind it is free' } });
  const path = put(line, 'RailroadPathSignal', -1500);
  expect(signals(path)[0]!.note).toMatch(/No signal leads out/);
  const [first, second] = signals(put(path, 'RailroadBlockSignal', 1500));
  expect(first!['Without a train']['It shows']).toBe('Stop, until a train asks for a way through');
  expect(second!.note).toMatch(/No signal leads out/);
  // At the end of a track there is nothing behind it.
  expect(signals(settle(line, addPart(line, template('RailroadBlockSignal'), spot(at(3000))).blueprint))[0]!.note).toMatch(/no railway/);
});
