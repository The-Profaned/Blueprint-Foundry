import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint } from '../blueprint/types';
import { catalog } from '../catalog';
import { toPlacedParts, type RulesContext } from '../rules';
import { LineDrawer, type DrawAim } from './drawing';
import { PartLibrary } from './library';

const folder = new URL('../blueprint/fixtures/', import.meta.url);
const load = (name: string) => {
  const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
  return blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });
};
const names = readdirSync(folder).filter((file) => file.endsWith('.sbp')).map((file) => file.slice(0, -4));
const samples = names.map(load);
const library = new PartLibrary();
samples.forEach((sample) => library.learn(sample));
const drawer = (type: string) =>
  LineDrawer.for(library.all().find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!, library.all())!;
const context = (blueprint: Blueprint): RulesContext => ({
  parts: toPlacedParts(blueprint), catalog, designerSize: { x: 4000, y: 4000, z: 4000 },
});
const pointAt = (partId: string): DrawAim => ({
  point: { x: 0, y: 0, z: 100 }, partId, heightOver: () => 0,
  ray: { origin: { x: 0, y: 0, z: 1000 }, direction: { x: 0, y: 0, z: -1 } },
});

/** No sample has a plain pipe, so this one is drawn. */
const piped = (() => {
  const line = drawer('Pipeline');
  let [blueprint] = samples as [Blueprint];
  for (const x of [-1000, -1000, 0, 0]) {
    const aim = { ...pointAt(''), point: { x, y: 0, z: 3000 }, heightOver: () => 3000 };
    blueprint = line.click(blueprint, aim, context(blueprint)).blueprint ?? blueprint;
  }
  return blueprintIO.read(blueprintIO.write(blueprint));
})();

it.each([
  [/ConveyorBeltMk[1-5]_C$/, 'ConveyorBeltMk6'],
  [/ConveyorLiftMk[1-5]_C$/, 'ConveyorLiftMk6'],
  [/Build_Pipeline_C$/, 'PipelineMK2'],
  [/Build_Pipeline_C$/, 'PipelineMK2_NoIndicator'],
  [/Build_PipelineMK2_NoIndicator_C$/, 'PipelineMK2'],
])('changes the mark of a placed %s with one click', (known, mark) => {
  const isOld = (typePath: string) => known.test(typePath);
  const blueprint = [...samples, piped].find((sample) => getParts(sample).some(({ typePath }) => isOld(typePath)))!;
  const old = getParts(blueprint).find(({ typePath }) => isOld(typePath))!;
  const line = drawer(mark);
  const aim = pointAt(old.instanceName);

  const { part, replaces, issues } = line.preview(blueprint, aim, context(blueprint));
  expect(replaces).toBe(old.instanceName);
  expect(part?.typePath).toBe(line.template.typePath);
  expect(issues).toEqual([]);

  const { blueprint: changed, message } = line.click(blueprint, aim, context(blueprint));
  expect(message).toBeUndefined();
  expect(line.isStarted).toBe(false);
  const saved = blueprintIO.read(blueprintIO.write(changed!));
  expect(getParts(saved)).toHaveLength(getParts(blueprint).length);
  const now = getParts(saved).filter(({ typePath }) => typePath === line.template.typePath)
    .find(({ transform }) => JSON.stringify(transform) === JSON.stringify(old.transform))!;
  const { mBuiltWithRecipe: before, ...shape } = old.properties;
  const { mBuiltWithRecipe: after, ...kept } = now.properties;
  expect(after.value.pathName).not.toBe(before.value.pathName);
  expect(kept.mSplineData).toEqual(shape.mSplineData);
  expect(kept.mTopTransform).toEqual(shape.mTopTransform);
  expect(kept.mCustomizationData).toEqual(shape.mCustomizationData);
});

it('starts a line as usual on a belt of the same mark', () => {
  const blueprint = [...samples, piped].find((sample) => getParts(sample).some(({ typePath }) => /ConveyorBeltMk\d_C$/.test(typePath)))!;
  const belt = getParts(blueprint).find(({ typePath }) => /ConveyorBeltMk\d_C$/.test(typePath))!;
  const line = drawer(belt.typePath.match(/Build_(\w+)_C$/)![1]!);
  expect(line.click(blueprint, pointAt(belt.instanceName), context(blueprint)).blueprint).toBeUndefined();
  expect(line.isStarted).toBe(true);
});

it('takes the flow indicator away from a pipe that becomes one without', () => {
  const [pipe, support] = ['Pipeline', 'PipelineSupport'].map((type) => getParts(piped).find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!);
  // Any other part can stand in for the indicator, which no sample has.
  const mFlowIndicator = { type: 'ObjectProperty', name: 'mFlowIndicator', value: { levelName: 'Persistent_Level', pathName: support!.instanceName } };
  const blueprint = { ...piped, objects: piped.objects.map((object) =>
    object === pipe ? { ...object, properties: { ...object.properties, mFlowIndicator } } as typeof object : object) };
  const line = drawer('PipelineMK2_NoIndicator');
  const { blueprint: changed } = line.click(blueprint, pointAt(pipe!.instanceName), context(blueprint));
  expect(getParts(changed!)).toHaveLength(getParts(piped).length - 1);
  expect(JSON.stringify(changed!.objects)).not.toContain('mFlowIndicator');
});
