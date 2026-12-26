import { expect, it } from 'vitest';
import { createBlueprint } from '../blueprint/create';
import { newPart } from '../blueprint/parts';
import { layoutsOf } from '../blueprint/signs';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { readSign, setSign } from './signs';

const path = (name: string) => `/Game/FactoryGame/Buildable/Factory/SignDigital/Build_StandaloneWidgetSign_${name}.Build_StandaloneWidgetSign_${name}_C`;
const build = (...typePaths: string[]): Blueprint => ({
  ...createBlueprint('Signs', 1),
  objects: typePaths.map((typePath, i) => ({ ...newPart(typePath)!.part, instanceName: `sign${i}` })),
});
const properties = (blueprint: Blueprint, at = 0) => (blueprint.objects[at] as SaveEntity).properties as Record<string, any>;
const ORANGE = [0.783538, 0.291771, 0.057805, 1].map(Math.fround);

it('gives a new sign what the game puts on it', () => {
  const large = build(path('Large'));
  expect(readSign(large.objects[0] as SaveEntity)).toEqual({
    layout: 'BPW_Sign2x1_2_C', texts: { Name: 'Set Text Here…', Other_0: 'Other Text', Other_1: '10' },
    icons: { Icon: 194, Other_Icon: 332, '{BG}Background': 369 },
    foreground: ORANGE, background: [0, 0, 0, 1], auxiliary: [0.030613, 0.030613, 0.03125, 1].map(Math.fround), glow: 1, gloss: 0,
  });
  expect(Object.keys(properties(large))).toEqual([
    'mSoftActivePrefabLayout', 'mPrefabTextElementSaveData', 'mPrefabIconElementSaveData', 'mForegroundColor', 'mBackgroundColor',
    'mAuxilaryColor', 'BuiltBy', 'mCustomizationData', 'mBuiltWithRecipe',
  ]);
  // Label signs have no third color.
  expect(properties(build(path('Small'))).mAuxilaryColor).toBeUndefined();
});

it('changes what was asked and keeps the rest', () => {
  const old = build(path('SmallWide'), path('SmallWide'));
  const { blueprint, ids } = setSign(old, new Set(['sign0']), {
    layout: 'BPW_Sign4x1_4_C', texts: { Label: 'B\n2' }, icons: { Icon: 200 }, background: [0, 8, 10, 1], glow: 3, gloss: 1,
  });
  expect(ids).toEqual(['sign0']);
  expect(blueprint.objects[1]).toBe(old.objects[1]);
  expect(readSign(blueprint.objects[0] as SaveEntity)).toEqual({
    layout: 'BPW_Sign4x1_4_C', texts: { Name: 'Set Text Here…', Label: 'B\n2' }, icons: { Icon: 200, Other_Icon: 332 },
    foreground: ORANGE, background: [0, 8, 10, 1], auxiliary: [0, 0, 0, 0], glow: 3, gloss: 1,
  });
  const now = properties(blueprint);
  expect(now.mSoftActivePrefabLayout.value).toEqual({
    pathName: '/Game/FactoryGame/Interface/UI/InGame/Signs/SignLayouts/BPW_Sign4x1_4', instanceName: 'BPW_Sign4x1_4_C', subPathString: 0,
  });
  expect(Object.keys(now).slice(5, 9)).toEqual(['mEmissive', 'mGlossiness', 'mLastEditedBy', 'BuiltBy']);

  // Back at their defaults, the game leaves the numbers out.
  const back = properties(setSign(blueprint, new Set(['sign0']), { glow: 1, gloss: 0 }).blueprint);
  expect(Object.keys(back).slice(3, 6)).toEqual(['mForegroundColor', 'mBackgroundColor', 'mLastEditedBy']);
});

it('leaves out what a sign has no place for, and other parts alone', () => {
  const old = build(path('Square'), '/Game/FactoryGame/Buildable/Building/Wall/Build_Wall_8x4_01.Build_Wall_8x4_01_C');
  const all = new Set(['sign0', 'sign1']);
  // This layout, label and second icon belong to other signs.
  expect(setSign(old, all, { layout: 'BPW_Sign4x1_4_C', texts: { Label: 'B' }, icons: { Other_Icon: 1 }, glow: 1 }).blueprint).toBe(old);
  expect(setSign(old, all, { glow: 9 }).ids).toEqual(['sign0']);
  expect(layoutsOf(path('Square'))).toHaveLength(4);
  expect(layoutsOf('/Game/FactoryGame/Buildable/Building/Wall/Build_Wall_8x4_01.Build_Wall_8x4_01_C')).toBeUndefined();
});

it('moves the layout of an older file to where the game keeps it now', () => {
  const old = build(path('Square'));
  const { mSoftActivePrefabLayout, mGlossiness, ...rest } = properties(old);
  const layout = { type: 'ObjectProperty', name: 'mActivePrefabLayout', value: { levelName: '', pathName: '/Game/X/BPW_Sign1x1_2.BPW_Sign1x1_2_C' } };
  const file = { ...old, objects: [{ ...old.objects[0]!, properties: { mActivePrefabLayout: layout, ...rest } } as unknown as SaveEntity] };
  const now = properties(setSign(file, new Set(['sign0']), { gloss: 1 }).blueprint);
  expect(now.mActivePrefabLayout).toBeUndefined();
  expect(now.mSoftActivePrefabLayout.value.instanceName).toBe('BPW_Sign1x1_2_C');
});
