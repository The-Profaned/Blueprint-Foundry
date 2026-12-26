import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { catalog, items } from '../../src/catalog';
import { classOf, factsOf, fuelsOf, readDescriptions } from './facts';

const typeOf = (name: string) => catalog.all().find((part) => part.name === name)!.typePath;
const facts = (name: string) => Object.fromEntries(factsOf(typeOf(name)).map(({ name: fact, value }) => [fact, value]));

it('says what a part does, in the units a player knows', () => {
  expect(facts('Conveyor Belt Mk.1')).toEqual({ Speed: '60 items a minute', Longest: '56 m' });
  expect(facts('Pipeline Mk.1')).toMatchObject({ Flow: '300 m³ a minute' });
  expect(facts('Constructor')).toEqual({ 'Power use': '4 MW', Size: expect.stringMatching(/^8 × 10 × /) });
  expect(facts('Pipeline Pump Mk.2')).toMatchObject({ 'Power use': '8 MW', 'Head lift': '50 m' });
  expect(facts('Storage Container')).toMatchObject({ Slots: '24' });
  expect(facts('Power Pole Mk.2')).toMatchObject({ 'Power lines': '7' });
  expect(facts('Alien Power Augmenter')).toMatchObject({ 'Power made': '500 MW', 'Adds to the grid': '10%' });
});

it('knows what generators burn, at any clock speed', () => {
  // These are the numbers on the wiki.
  expect(fuelsOf(typeOf('Coal-Powered Generator'))[0]).toMatchObject({ name: 'Coal', perMinute: 15, water: 45 });
  const nuclear = fuelsOf(typeOf('Nuclear Power Plant'), 50)[0];
  expect(nuclear).toMatchObject({ name: 'Uranium Fuel Rod', perMinute: 0.1, water: 120, waste: { name: 'Uranium Waste', perMinute: 5 } });
  expect(fuelsOf(typeOf('Fuel-Powered Generator'))[0]).toMatchObject({ name: 'Fuel', perMinute: 20 });
  expect(fuelsOf(typeOf('Constructor'))).toEqual([]);
  const known = new Set(items.map(({ path }) => path));
  for (const { typePath } of catalog.all()) for (const { item, waste } of fuelsOf(typePath)) expect([...known]).toEqual(expect.arrayContaining(waste ? [item, waste.item] : [item]));
});

it("reads the game's descriptions, and does without them", async () => {
  const folder = await mkdtemp(join(tmpdir(), 'facts-'));
  const docs = join(folder, 'CommunityResources', 'Docs');
  await mkdir(docs, { recursive: true });
  const text = JSON.stringify([{ Classes: [{ ClassName: 'Build_X_C', mDescription: 'Holds\u202f5.\r\nTwo.' }, { ClassName: 'Desc_X_C', mDescription: 'No' }] }]);
  await writeFile(join(docs, 'en-US.json'), Buffer.from(`\ufeff${text}`, 'utf16le'));
  expect(await readDescriptions(async () => folder)).toEqual(new Map([[classOf('/Game/A/Build_X.Build_X_C'), 'Holds 5.\nTwo.']]));
  await rm(folder, { recursive: true });
  expect(await readDescriptions(async () => folder)).toEqual(new Map());
  expect(await readDescriptions(async () => undefined)).toEqual(new Map());
});
