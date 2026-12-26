import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PartLibrary } from '../editor/library';
import { createBlueprint } from './create';
import { blueprintIO, getParts } from './io';
import { newPart, newPartTypes } from './parts';
import type { Blueprint, SaveEntity } from './types';

const fixtures = new URL('./fixtures/', import.meta.url);
const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), fixtures)));
const samples = readdirSync(fixtures)
  .filter((file) => file.endsWith('.sbp'))
  .map((file) => blueprintIO.read({ name: file, sbp: bytes(file), sbpcfg: bytes(`${file}cfg`) }));

/** One part of each kind that the game saved, except the drawn kinds. */
const saved = new Map<string, { blueprint: Blueprint; part: SaveEntity }>();
for (const blueprint of samples)
  for (const part of getParts(blueprint))
    if (newPart(part.typePath) && !saved.has(part.typePath)) saved.set(part.typePath, { blueprint, part });

/** Property name to how it is tagged in the file, without its value. */
const tags = (object: object) =>
  Object.fromEntries(
    Object.entries((object as { properties: Record<string, { type: string; propertyTagType: object; flags?: number }> }).properties).map(
      ([name, { type, propertyTagType, flags }]) => [name, { type, propertyTagType, flags }],
    ),
  );
const shortName = (typePath: string) => typePath.split('.').pop()!;

describe('new parts', () => {
  it('covers every kind in the samples except the drawn ones', () => {
    const missing = new Set(samples.flatMap(getParts).map((part) => shortName(part.typePath)).filter((name) => ![...saved.keys()].some((path) => shortName(path) === name)));
    expect([...missing].filter((name) => !/Belt|Lift|Pipeline(MK2|_C)|PipeHyper_C|RailroadTrack|PowerLine/.test(name))).toEqual([]);
    expect(saved.size).toBeGreaterThan(25);
  });

  it.each([...saved.keys()].map((path) => [shortName(path), path]))('saves %s the way the game does', (_, path) => {
    const { blueprint, part } = saved.get(path)!;
    const made = newPart(path)!;
    const parts = new Map(blueprint.objects.map((object) => [object.instanceName, object]));

    expect(made.part.flags).toBe(part.flags);
    expect(made.part.properties['mBuiltWithRecipe']).toEqual(part.properties['mBuiltWithRecipe']);
    const { mColorSlot: _color, ...madeTags } = tags(made.part);
    expect(tags(part)).toMatchObject(madeTags);

    const describeAll = (names: string[], find: (name: string) => (typeof made.components)[number]) =>
      names.map((name) => { const { typePath, flags, trailingData } = find(name); return { name: name.split('.').pop(), typePath, flags, trailingData }; })
        .sort((a, b) => (a.name! < b.name! ? -1 : 1));
    const own = new Map(made.components.map((component) => [component.instanceName, component]));
    expect(describeAll(made.part.components.map((c) => c.pathName), (name) => own.get(name)!)).toEqual(
      describeAll(part.components.map((c) => c.pathName), (name) => parts.get(name) as never),
    );

    if (!path.includes('Refinery') && !path.includes('Smelter')) return;
    for (const component of made.components.filter(({ typePath }) => typePath.endsWith('FGInventoryComponent'))) {
      const real = parts.get(part.instanceName + component.instanceName.slice(made.part.instanceName.length))!;
      expect(tags(component)).toEqual(tags(real));
      const slots = (object: object) => (object as { properties: Record<string, { values: unknown[] }> }).properties['mInventoryStacks']!.values.length;
      expect(slots(component), component.instanceName).toBe(slots(real));
    }
  });

  it('stands a machine with its feet on the floor, also when it is copied from one that stood higher', () => {
    const library = new PartLibrary();
    library.learnSamples();
    const feetOf = (components: { typePath: string; properties: Record<string, any> }[]) =>
      components.find(({ typePath }) => typePath.endsWith('.FGFactoryLegsComponent'))!.properties.mCachedFeetOffset;
    const refinery = [...saved.keys()].find((path) => path.includes('Refinery'))!;
    const offsets = (feet: { values: { properties: any }[] }) => feet.values.map(({ properties }) => [properties.FeetIndex.value.value, properties.OffsetZ.value]);
    const high = samples.flatMap(({ objects }) => objects).filter(({ instanceName, typePath }) => typePath.endsWith('.FGFactoryLegsComponent') && instanceName.includes('Refinery'));
    expect(high.some((legs) => offsets(feetOf([legs])).some(([, z]) => z < -100))).toBe(true);
    expect(offsets(feetOf(library.get(refinery)!.components))).toEqual([1, 2, 3, 4, 5, 6].map((foot) => [foot, 0]));
    expect(feetOf(newPart(refinery)!.components)).toEqual(feetOf(library.get(refinery)!.components));
  });

  it('writes and reads back every kind in one blueprint', () => {
    const blueprint = createBlueprint('Everything', 3);
    const made = newPartTypes().map((path) => newPart(path)!);
    blueprint.objects = [...made.map(({ part }) => part), ...made.flatMap(({ components }) => components)];
    const reloaded = blueprintIO.read(blueprintIO.write(blueprint));
    expect(reloaded.objects).toEqual(blueprint.objects);
    expect(getParts(reloaded).length).toBeGreaterThan(500);
  });

  it('starts a part without its own swatch with the one of its group', () => {
    const start = (name: string) => {
      const { mCustomizationData, mColorSlot } = newPart(newPartTypes().find((path) => shortName(path) === name)!)!.part.properties as never as {
        mCustomizationData: { value: { properties: { SwatchDesc: { value: { pathName: string } } } } };
        mColorSlot?: { value: { value: number } };
      };
      return [shortName(mCustomizationData.value.properties.SwatchDesc.value.pathName), mColorSlot?.value.value];
    };
    expect(start('Build_Beam_Concrete_C')).toEqual(['SwatchDesc_Concrete_C', 18]);
    expect(start('Build_Roof_Tar_InCorner_01_C')).toEqual(['SwatchDesc_Slot16_C', undefined]);
    expect(start('Build_Roof_A_01_C')).toEqual(['SwatchDesc_Slot16_C', 16]);
    expect(start('Build_Roof_Orange_01_C')).toEqual(['SwatchDesc_Slot0_C', undefined]);
    // As the samples have them.
    expect(start('Build_Foundation_Frame_01_C')).toEqual(['SwatchDesc_Slot16_C', 16]);
    expect(start('Build_FoundationGlass_01_C')).toEqual(['SwatchDesc_Slot16_C', 16]);
    expect(start('Build_Beam_H_C')).toEqual(['SwatchDesc_Slot0_C', 0]);
    expect(start('Build_Pillar_Small_Metal_C')).toEqual(['SwatchDesc_Slot0_C', undefined]);
  });

  it('returns nothing for unknown and drawn kinds, and fresh data each time', () => {
    expect(newPart('/Game/Mod/Build_Thing.Build_Thing_C')).toBeUndefined();
    expect(newPartTypes().filter((path) => /ConveyorBeltMk|Build_Pipeline\.|PowerLine/.test(path))).toEqual([]);
    const path = [...saved.keys()][0]!;
    newPart(path)!.part.transform.translation.x = 5;
    expect(newPart(path)!.part.transform.translation.x).toBe(0);
  });
});
