import { expect, it } from 'vitest';
import type { SaveEntity } from '../../src/blueprint/types';
import { signOf } from './signs';

const string = (value: string) => ({ type: 'StrProperty', value });
const color = (r: number, g: number, b: number) => ({ type: 'StructProperty', value: { r, g, b, a: 1 } });
const part = (name: string, properties: object) =>
  ({ typePath: `/Game/FactoryGame/Buildable/Factory/SignDigital/${name}.${name}_C`, properties }) as unknown as SaveEntity;

it('reads what a sign shows', () => {
  const sign = signOf(part('Build_StandaloneWidgetSign_Square_Tiny', {
    mSoftActivePrefabLayout: { value: { pathName: '/Game/Signs/BPW_Sign1x1_0', instanceName: 'BPW_Sign1x1_0_C', subPathString: 0 } },
    mPrefabTextElementSaveData: { values: [{ properties: { ElementName: string('Name'), Text: string('Iron') } }, { properties: { ElementName: string('Other_Text'), Text: string('') } }] },
    mPrefabIconElementSaveData: { values: [{ properties: { ElementName: string('{BG}Background'), IconID: { value: 369 } } }] },
    mForegroundColor: color(0, 8, 10),
    mEmissive: { value: 3 },
  }));
  expect(sign).toEqual({
    layout: 'BPW_Sign1x1_0_C',
    texts: { Name: 'Iron', Other_Text: '' },
    icons: { '{BG}Background': 369 },
    foreground: [0, 8, 10, 1],
    glow: 3,
  });
});

it('leaves a new sign to its defaults, and other parts alone', () => {
  expect(signOf(part('Build_StandaloneWidgetSign_Medium', {}))).toEqual({ texts: {}, icons: {} });
  expect(signOf(part('Build_Wall_8x4_01', {}))).toBeUndefined();
});
