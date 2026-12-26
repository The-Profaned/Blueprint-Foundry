import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import { withUpdatedHeader } from '../blueprint/costs';
import type { Vec3 } from '../blueprint/types';
import { checkFiles } from '../filecheck/check';
import { addWire } from './connect';
import { freeConnectors } from './connectors';
import { insertInWire, placeInWire } from './intoWire';
import { PartLibrary } from './library';
import { yaw, yawOf } from './math';
import { addPart, allWirePoints, removeParts } from './operations';
import { settle } from './settle';

const folder = new URL('../blueprint/fixtures/', import.meta.url);
const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
const sample = blueprintIO.read({ name: 'x', sbp: bytes('Hypertube row.sbp'), sbpcfg: bytes('Hypertube row.sbpcfg') });
const library = new PartLibrary();
library.learn(sample);
const template = (type: string) => library.all().find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;
const empty = removeParts(sample, new Set(getParts(sample).map(({ instanceName }) => instanceName)));
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

/** Two of these, 40 m apart along Y, with a power line between their last connections. */
function pair(type: string) {
  let blueprint = empty;
  for (const y of [-2000, 2000]) blueprint = addPart(blueprint, template(type), { translation: v(0, y, 0), rotation: yaw(90), scale3d: v(1, 1, 1) }).blueprint;
  const points = freeConnectors(blueprint, 'power');
  const [a, b] = getParts(blueprint).map(({ instanceName }) => points.filter(({ partId }) => partId === instanceName).at(-1)!);
  const added = addWire(blueprint, template('PowerLine'), a!, b!);
  return { blueprint: added.blueprint, wire: getParts(added.blueprint).find(({ instanceName }) => instanceName === added.id)! };
}

it.each([['PowerPoleMk1', 'PowerPoleMk2', 1], ['PowerTower', 'PowerTower', 2]])('puts a pole between two of %s', (type, name, wires) => {
  const { blueprint, wire } = pair(type);
  const [[from, to]] = allWirePoints(wire) as [[Vec3, Vec3]];
  expect(allWirePoints(wire)).toHaveLength(wires);
  // The line hangs through where it is pointed at.
  const point = v(from.x, (from.y + 3 * to.y) / 4, from.z - 80);
  const at = placeInWire(blueprint, wire, template(name).typePath, point, 0)!;
  expect(at.translation).toMatchObject({ x: expect.closeTo(0), y: expect.closeTo(1000), z: expect.closeTo(0) });
  expect(Math.abs(yawOf(at.rotation))).toBeCloseTo(90);

  const next = settle(blueprint, insertInWire(blueprint, wire, template(name), at).blueprint);
  const lines = getParts(next).filter(({ typePath }) => typePath === wire.typePath);
  expect(lines).toHaveLength(2);
  for (const line of lines) expect(allWirePoints(line)).toHaveLength(wires);
  expect(checkFiles(blueprintIO.write(inGameOrder(withUpdatedHeader(next))))).toEqual([]);
});

it('goes in no line that is of another kind, or at its very end', () => {
  const { blueprint, wire } = pair('PowerTower');
  const [[from, to]] = allWirePoints(wire) as [[Vec3, Vec3]];
  const middle = v(from.x, (from.y + to.y) / 2, from.z);
  expect(placeInWire(blueprint, wire, template('PowerPoleMk1').typePath, middle, 0)).toBeUndefined();
  expect(placeInWire(blueprint, wire, template('ConveyorPole').typePath, middle, 0)).toBeUndefined();
  expect(placeInWire(blueprint, wire, template('PowerTower').typePath, from, 0)).toBeUndefined();
});
