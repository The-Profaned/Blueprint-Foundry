import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { blueprintIO } from '../blueprint/io';
import { changesSince } from '../blueprint/since';
import type { Blueprint } from '../blueprint/types';
import { catalog } from '../catalog';
import { PartLibrary } from '../editor/library';
import { NO_ROTATION } from '../editor/math';
import { insertBlueprint, moveParts, removeParts } from '../editor/operations';
import { designerSize, toPlacedParts } from '../rules';
import { connectOpen } from './bridge';
import { openConnections } from './connections';

const load = (name: string): Blueprint => {
  const bytes = (extension: string) =>
    new Uint8Array(readFileSync(new URL(`../blueprint/fixtures/${encodeURIComponent(name)}.${extension}`, import.meta.url)));
  return blueprintIO.read({ name, sbp: bytes('sbp'), sbpcfg: bytes('sbpcfg') });
};
/** A new blueprint with the same parts, which nothing is known about. */
const afresh = (blueprint: Blueprint): Blueprint => ({ ...blueprint });

it.each([
  ['Double rail', { x: 4000, y: 0, z: 0 }],
  ['Smelter row', { x: 0, y: 3200, z: 0 }],
  ['Double rail', { x: 5400, y: 0, z: 0 }],
])('gives the same answers when it is told what "%s" was put in, %o away', (name, translation) => {
  const base = load(name);
  const both = insertBlueprint(base, base);
  const ids = new Set(both.ids);
  const { blueprint } = moveParts(both.blueprint, ids, { pivot: { x: 0, y: 0, z: 0 }, translation, rotation: NO_ROTATION });
  const library = new PartLibrary();
  library.learnSamples();
  library.learn(base);
  const context = { parts: toPlacedParts(base), catalog, designerSize: designerSize({ x: 100, y: 100, z: 100 }) };
  const connect = (from?: Blueprint) => connectOpen(afresh(blueprint), ids, library.all(blueprint), context, [], from);
  const [slow, quick] = [connect(), connect(base)];
  expect(slow.pairs.length).toBeGreaterThan(0);
  expect(quick).toEqual(slow);
  expect(openConnections(quick.blueprint, base)).toEqual(openConnections(slow.blueprint));
  expect(toPlacedParts(afresh(quick.blueprint), base)).toEqual(toPlacedParts(afresh(slow.blueprint)));
});

it('looks at everything when parts of the other blueprint are gone', () => {
  const base = load('2-3 Balancer');
  const some = removeParts(base, new Set([toPlacedParts(base)[0]!.id]));
  expect(changesSince(base, some)).toBeUndefined();
  expect(openConnections(some, base)).toEqual(openConnections(some));
});
