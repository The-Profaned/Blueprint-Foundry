import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blueprintIO } from '../blueprint/io';
import { checkFiles } from './check';

const FIXTURES = join(import.meta.dirname, '../blueprint/fixtures');
const samples = readdirSync(FIXTURES).filter((file) => file.endsWith('.sbp')).map((file) => file.slice(0, -4));
const load = (name: string) => {
  const [sbp, sbpcfg] = ['sbp', 'sbpcfg'].map((ending) => readFileSync(join(FIXTURES, `${name}.${ending}`))) as [Buffer, Buffer];
  return { name, sbp, sbpcfg };
};

/** What the checker says after this change to a saved blueprint. */
function broken(name: string, change: (objects: any[], blueprint: any) => void): string {
  const blueprint: any = blueprintIO.read(load(name));
  change(blueprint.objects, blueprint);
  return checkFiles(blueprintIO.write(blueprint)).join('\n');
}
const REFINERIES = 'Refinery pair';
const first = (objects: any[], text: string) => objects.find(({ typePath }) => typePath.includes(text));
const joined = (objects: any[]) => objects.find(({ properties }) => properties.mConnectedComponent?.value.pathName);

describe('checkFiles', () => {
  it.each(samples)('finds nothing in %s', (name) => expect(checkFiles(load(name))).toEqual([]));

  it.each<[string, (objects: any[], blueprint: any) => void, RegExp]>([
    ['one-sided joints', (all) => { joined(all).properties.mConnectedComponent.value = { levelName: '', pathName: '' }; }, /doesn't name it back/],
    ['names of nothing', (all) => { joined(all).properties.mConnectedComponent.value.pathName += '9'; }, /isn't in the file/],
    ['parts that moved out of their joints', (all) => { first(all, 'OilRefinery').transform.translation.x += 50; }, /cm from/],
    ['two of one name', (all) => { const [a, b] = all; b.instanceName = a.instanceName; }, /same name/],
    ['missing components', (all) => { first(all, 'OilRefinery').components.pop(); }, /lacks the component/],
    ['properties of other classes', (all) => { first(all, 'Belt').properties.mHeight = { ...first(all, 'PowerLine').properties.mCachedLength, name: 'mHeight' }; }, /never saves mHeight/],
    ['properties of another type', (all) => { first(all, 'OilRefinery').properties.mPendingPotential.propertyTagType.name = 'DoubleProperty'; }, /DoubleProperty|can't be read/],
    ['defaults', (all) => { first(all, 'OilRefinery').properties.mPendingPotential.value = 1; }, /leaves out/],
    ['speeds without their shards', (all) => { first(all, 'OilRefinery').properties.mPendingPotential.value = 2.5; }, /power shards/],
    ['recipes of other machines', (all) => { first(all, 'OilRefinery').properties.mCurrentRecipe.value.pathName = '/Game/FactoryGame/Recipes/Smelter/Recipe_IngotIron.Recipe_IngotIron_C'; }, /can't make/],
    ['the wrong recipes in the header', (_, { header }) => { header.recipeReferences.pop(); }, /lacks the recipe/],
    ['wires that a connection lacks', (all) => { all.find(({ properties }) => properties.mWires).properties.mWires.values = []; }, /doesn't name its wire/],
    ['wires of another length', (all) => { first(all, 'PowerLine').properties.mCachedLength.value += 9; }, /unlike its ends/],
    ['another order', (all) => { all.push(all.shift()); }, /order/],
  ])('notices %s', (_, change, problem) => expect(broken(REFINERIES, change)).toMatch(problem));
});
