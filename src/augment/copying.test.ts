import { expect, it } from 'vitest';
import { createBlueprint } from '../blueprint/create';
import { getParts } from '../blueprint/io';
import { newPart } from '../blueprint/parts';
import type { Blueprint } from '../blueprint/types';
import { clockOf, setClock } from './clock';
import { copySettings, pasteSettings } from './copying';
import { recipesFor } from './gameData';
import { optionsOf, setOptions, type PartOptions } from './options';
import { changeRecipe, recipeOf } from './recipes';
import { readSign, setSign } from './signs';
import { RULES, setSplitter, splitterOf } from './splitters';

const build = (...names: string[]): Blueprint => {
  const objects = names.flatMap((name) => {
    const { part, components } = newPart(`/Game/FactoryGame/Buildable/Factory/${name}.${name.split('/').pop()}_C`)!;
    return [part, ...components];
  });
  return { ...createBlueprint('Copies', 1), objects };
};
const idsOf = (blueprint: Blueprint) => getParts(blueprint).map(({ instanceName }) => instanceName);
const at = (blueprint: Blueprint, index: number) => getParts(blueprint)[index]!;
const only = (...ids: string[]) => new Set(ids);

it('copies recipe, clock speed and Somersloops to machines of the same kind', () => {
  const start = build('SmelterMk1/Build_SmelterMk1', 'ConstructorMk1/Build_ConstructorMk1');
  const twin = build('SmelterMk1/Build_SmelterMk1');
  const blueprint = { ...start, objects: [...start.objects, ...JSON.parse(JSON.stringify(twin.objects).replace(/(Build_SmelterMk1_C_)\d+/g, '$1777'))] } as Blueprint;
  const [smelter, constructor, other] = idsOf(blueprint) as [string, string, string];
  const recipe = recipesFor(at(blueprint, 0).typePath)[1]!;
  const set = changeRecipe(setClock(blueprint, only(smelter), { percent: 180.5, sloops: 1 }).blueprint, only(smelter), recipe.path).blueprint;
  const copied = copySettings(set, smelter)!;
  const pasted = pasteSettings(set, only(constructor, other), copied);
  expect(pasted.ids).toEqual([other]);
  expect(recipeOf(at(pasted.blueprint, 2))).toBe(recipe);
  expect(clockOf(pasted.blueprint, other)).toEqual(clockOf(set, smelter));
  expect(at(pasted.blueprint, 1)).toEqual(at(set, 1));
  expect(pasteSettings(pasted.blueprint, only(other), copied)).toMatchObject({ ids: [], blueprint: pasted.blueprint });
});

it.each<[string, string, PartOptions]>([
  ['a light panel to a ceiling light', 'LightsControlPanel/Build_LightsControlPanel,CeilingLight/Build_CeilingLight', { isOn: false, color: 2, intensity: 30, isNightOnly: true }],
  ['a merger to one on a lift', 'CA_MergerPriority/Build_ConveyorAttachmentMergerPriority,CA_MergerLiftPriority/Build_ConveyorAttachmentMergerPriorityLift', { priorities: [2, 1, 0] }],
])('copies %s', (_, names, change) => {
  const blueprint = build(...names.split(','));
  const [from, to] = idsOf(blueprint) as [string, string];
  const set = setOptions(blueprint, only(from), change).blueprint;
  expect(optionsOf(at(pasteSettings(set, only(to), copySettings(set, from)!).blueprint, 1))).toEqual(change);
});

it('copies signs and splitters', () => {
  const one = build('SignDigital/Build_StandaloneWidgetSign_Square', 'CA_SplitterProgrammable/Build_ConveyorAttachmentSplitterProgrammable');
  const [sign, splitter] = idsOf(one) as [string, string];
  const signed = setSign(one, only(sign), { texts: { Name: 'North' }, glow: 0 }).blueprint;
  const set = setSplitter(setSplitter(signed, only(splitter), 0, []).blueprint, only(splitter), 2, [RULES[3].path, RULES[0].path]).blueprint;
  const now = [sign, splitter].reduce((result, id) => pasteSettings(result, only(id), copySettings(set, id)!).blueprint, one);
  expect(readSign(at(now, 0))).toEqual(readSign(at(set, 0)));
  expect(splitterOf(at(now, 1))).toEqual(splitterOf(at(set, 1)));
});

it('copies nothing from parts that the game copies nothing from', () => {
  const blueprint = build('PipeValve/Build_Valve', 'PowerSwitch/Build_PowerSwitch', 'TruckStation/Build_TruckStation', 'StorageContainerMk1/Build_StorageContainerMk1');
  for (const id of idsOf(blueprint)) expect(copySettings(blueprint, id)).toBeUndefined();
});
