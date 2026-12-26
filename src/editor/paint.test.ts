import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { colorSlotFor } from '../blueprint/parts';
import { swatchPath, SWATCHES } from '../blueprint/swatches';
import { paintPart, swatchesIn, swatchName, swatchOf, takesPaint } from './paint';

const open = (name: string) => {
  const bytes = (extension: string) =>
    new Uint8Array(readFileSync(`${import.meta.dirname}/../blueprint/fixtures/${name}.${extension}`));
  return blueprintIO.read({ name, sbp: bytes('sbp'), sbpcfg: bytes('sbpcfg') });
};
const NAMES = ['2-3 Balancer', 'Refinery pair', 'Smelter row', 'Hypertube row', 'Beam frame'];

it('paints every painted part with every known swatch, and the file reads back the same', () => {
  const blueprints = NAMES.map(open);
  const swatches = SWATCHES.map(({ id }) => id);
  // The samples show that the game spells them the same.
  expect(swatches).toEqual(expect.arrayContaining(blueprints.flatMap(swatchesIn)));
  for (const blueprint of blueprints) {
    for (const swatch of swatches) {
      const paintable = (part: SaveEntity) => swatchOf(part) && takesPaint(part.typePath);
      const ids = getParts(blueprint).filter(paintable).map((part) => part.instanceName);
      const painted = ids.reduce((result, id) => paintPart(result, id, swatch), blueprint);
      const saved = blueprintIO.read(blueprintIO.write(painted));
      const parts = getParts(saved).filter(paintable);
      expect(parts).toHaveLength(ids.length);
      expect(parts.every((part) => swatchOf(part) === swatch)).toBe(true);
    }
  }
});

it('writes and removes finishes exactly as the game does', () => {
  const blueprints = readdirSync(`${import.meta.dirname}/../blueprint/fixtures`)
    .filter((file) => file.endsWith('.sbp'))
    .map((file) => open(file.slice(0, -4)));
  const paintOf = (blueprint: Blueprint, id: string) =>
    getParts(blueprint).find((part) => part.instanceName === id)!.properties.mCustomizationData;
  // Every painted part in the samples must already have the slot we would write for it.
  for (const part of blueprints.flatMap((blueprint) => getParts(blueprint)))
    if (swatchOf(part)) expect(part.properties.mColorSlot, part.typePath).toEqual(colorSlotFor(part.typePath, swatchOf(part)!));
  const pick = (test: (swatch: string) => boolean) => {
    for (const blueprint of blueprints)
      for (const part of getParts(blueprint)) {
        const swatch = swatchOf(part);
        if (swatch && test(swatch)) return { blueprint, id: part.instanceName, swatch };
      }
    throw new Error('No such part in the samples');
  };
  const finish = pick((swatch) => swatch.includes('PaintFinishDesc_Copper'));
  const plain = pick((swatch) => swatch.includes('SwatchDesc_Slot0.'));
  const toFinish = paintPart(plain.blueprint, plain.id, finish.swatch);
  expect(paintOf(toFinish, plain.id)).toEqual(paintOf(finish.blueprint, finish.id));
  const toPlain = paintPart(finish.blueprint, finish.id, plain.swatch);
  expect(paintOf(toPlain, finish.id)).toEqual(paintOf(plain.blueprint, plain.id));
});

it('leaves the original alone, and does nothing when there is nothing to change', () => {
  const blueprint = open('Smelter row');
  const part = getParts(blueprint).find(swatchOf)!;
  const before = swatchOf(part);
  expect(paintPart(blueprint, part.instanceName, before!)).toBe(blueprint);
  expect(paintPart(blueprint, 'nothing', 'x')).toBe(blueprint);
  paintPart(blueprint, part.instanceName, 'x');
  expect(swatchOf(part)).toBe(before);
});

it('leaves signs and power lines alone, like the game', () => {
  const lines = NAMES.map(open).flatMap((blueprint) => getParts(blueprint).filter((part) => !takesPaint(part.typePath)).map((part) => ({ blueprint, id: part.instanceName })));
  expect(lines).not.toHaveLength(0);
  for (const { blueprint, id } of lines) expect(paintPart(blueprint, id, swatchPath('Slot3'))).toBe(blueprint);
});

it('names swatches', () => {
  expect(swatchName(swatchPath('Slot3'))).toBe('Swatch 3');
  // The game's text for Slot18 is "Swatch 16", and its ID is 24, because 18 is concrete.
  expect(swatchName(swatchPath('Slot18'))).toBe('Swatch 16');
  expect(colorSlotFor('', swatchPath('Slot18'))).toMatchObject({ value: { value: 24 } });
  expect(swatchName('/a/PaintFinishDesc_Copper.PaintFinishDesc_Copper_C')).toBe('Copper finish');
  expect(swatchName('/a/SwatchDesc_Concrete.SwatchDesc_Concrete_C')).toBe('Concrete');
});
