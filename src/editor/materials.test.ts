import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import { catalog } from '../catalog';
import sets from './materialSets.json';
import { PartLibrary } from './library';
import { changeMaterial, hasMaterial, inMaterial, MATERIALS } from './materials';
import { setOptions } from '../augment';
import { addPart, recipesOf } from './operations';
import { translationOnly } from './math';
import { swatchOf } from './paint';

const folder = `${import.meta.dirname}/../blueprint/fixtures`;
const bytes = (file: string) => new Uint8Array(readFileSync(`${folder}/${file}`));
const samples = readdirSync(folder)
  .filter((file) => file.endsWith('.sbp'))
  .map((file) => blueprintIO.read({ name: file.slice(0, -4), sbp: bytes(file), sbpcfg: bytes(`${file}cfg`) }));

it('knows only parts from the catalog, each in one set', () => {
  const paths = sets.flatMap((set) => Object.values(set) as string[]);
  expect(new Set(paths).size).toBe(paths.length);
  for (const path of paths) expect(catalog.get(path), path).toBeDefined();
});

it('has every wall, ramp and roof, also the ones that are named in another way', () => {
  const name = (typePath: string | undefined) => typePath?.split('.').pop();
  const find = (end: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.${end}`))!.typePath;
  expect(name(inMaterial(find('Build_InvertedRamp_Concrete_8x1_C'), 'FICSIT Foundation'))).toBe('Build_RampInverted_8x1_C');
  expect(name(inMaterial(find('Build_Wall_Window_8x4_01_C'), 'Steel Wall'))).toBe('Build_SteelWall_8x4_Window_01_C');
  expect(name(inMaterial(find('Build_Roof_Tar_01_C'), 'Glass Roof'))).toBe('Build_Roof_Window_01_C');
  // A wall can't be given the material of a foundation, even one of the same name.
  expect(inMaterial(find('Build_Wall_8x4_01_C'), 'Concrete Foundation')).toBeUndefined();
});

const ASPHALT = 'Asphalt Foundation';
it('changes the part and its recipe, and keeps its place and paint through a save', () => {
  const blueprint = samples.find((sample) => getParts(sample).some((part) => inMaterial(part.typePath, ASPHALT)))!;
  const library = new PartLibrary();
  library.learn(blueprint);
  const old = getParts(blueprint).find((part) => inMaterial(part.typePath, ASPHALT))!;
  const typePath = inMaterial(old.typePath, ASPHALT)!;
  const template = library.all(blueprint).find((candidate) => candidate.typePath === typePath)!;
  const changed = changeMaterial(blueprint, old.instanceName, template);

  const saved = blueprintIO.read(blueprintIO.write(changed));
  expect(getParts(saved)).toHaveLength(getParts(blueprint).length);
  expect(getParts(saved).some((part) => part.instanceName === old.instanceName)).toBe(false);
  const part = getParts(saved).find((candidate) => candidate.typePath === typePath)!;
  expect(part.transform).toEqual(old.transform);
  expect(swatchOf(part)).toBe(swatchOf(old));
  expect(recipesOf(part)).toEqual([catalog.get(typePath)!.recipePath]);
  expect(saved.header.recipeReferences.map(({ pathName }) => pathName)).toContain(recipesOf(part)[0]);
  expect(hasMaterial(typePath, ASPHALT)).toBe(true);
  expect(inMaterial(typePath, ASPHALT)).toBeUndefined();
  expect(MATERIALS).toContain(ASPHALT);
});

it('keeps a door open or closed', () => {
  const library = new PartLibrary();
  const templates = library.all(samples[0]!);
  const find = (name: string) => templates.find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!;
  const place = { ...translationOnly({ x: 0, y: 0, z: 0 }), scale3d: { x: 1, y: 1, z: 1 } };
  const { blueprint, ids } = addPart(samples[0]!, find('Wall_Door_8x4_01'), place);
  const open = setOptions(blueprint, new Set(ids), { door: 2 }).blueprint;
  const steel = getParts(changeMaterial(open, ids[0]!, find('Wall_Door_8x4_01_Steel'))).at(-1)!;
  expect(steel.properties).toMatchObject({ mDoorState: { value: { value: 'EDoorState::DS_Open' } }, mDoorConfiguration: { value: { value: 'EDoorConfiguration::DC_Open' } } });
});
