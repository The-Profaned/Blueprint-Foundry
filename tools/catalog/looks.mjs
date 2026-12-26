// Usage: node tools/catalog/looks.mjs <folder>, from the repository's folder.
// The folder has the game's packages as CUE4Parse writes them, one <name>.json each, and text-en.json, which is
// the text table AllStringTables.locres. Writes src/editor/materialSets.json and unreal/helper/recipeGroups.json,
// and brings the names in src/catalog/data/categories.json up to date.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const [folder] = process.argv.slice(2);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const texts = read(`${folder}/text-en.json`);
const defaults = (name) => read(`${folder}/${name}.json`).find((entry) => entry.Name === `Default__${name}_C`)?.Properties ?? {};
const nameOf = ({ mDisplayName: { TableId, Key } }) => texts[TableId.split('.').pop()][Key];
const lastWord = (path) => path.split('.').pop();

// The materials a player can choose, in the order of the game's menus.
const KINDS = [
  ['Foundation_Default', 'Foundation_Concrete', 'Foundation_GripMetal', 'Foundation_PolishedConcrete', 'Foundation_Asphalt'],
  ['Wall_Orange', 'Wall_Concrete', 'Wall_Steel'],
  ['Roof_Ficsit', 'Roof_Tar', 'Roof_Metal', 'Roof_Glass'],
];
const buildables = read('src/blueprint/buildables.json');
const partOf = new Map(Object.entries(buildables).map(([part, { recipe }]) => [recipe && lastWord(recipe), part]));

const sets = KINDS.flatMap((kind) => {
  // Each material says which recipe stands in for a part in another material. A part of its own isn't in its list.
  const materials = kind.map((asset) => {
    const properties = defaults(`MaterialDesc_${asset}`);
    const from = new Map(
      properties.mBuildableMap.map(({ Key, Value }) => [/'(.*)'/.exec(Key)[1], partOf.get(/'(.*)'/.exec(Value.ObjectName)[1])]),
    );
    return { name: nameOf(properties), from, own: new Set(from.values()) };
  });
  return [...materials[0].own].map((part) =>
    Object.fromEntries(materials.flatMap(({ name, from, own }) => {
      const same = own.has(part) ? part : from.get(part);
      return same ? [[name, same]] : [];
    })),
  );
});
const parts = sets.flatMap(Object.values);
if (new Set(parts).size !== parts.length) throw new Error('A part is in two sets');
writeFileSync('src/editor/materialSets.json', `[\n${sets.map((set) => JSON.stringify(set)).join(',\n')}\n]\n`);

const CATEGORIES = 'src/catalog/data/categories.json';
const categories = read(CATEGORIES).map((category) => {
  const file = lastWord(category.path).replace(/_C$/, '');
  return existsSync(`${folder}/${file}.json`) ? { ...category, name: nameOf(defaults(file)) ?? category.name } : category;
});
writeFileSync(CATEGORIES, `[\n${categories.map((category) => JSON.stringify(category)).join(',\n')}\n]\n`);

// What a machine can make, in the groups and the order of the game: a recipe is with what it makes first,
// unless it says otherwise.
const categoryOf = (item) => {
  const base = read(`${folder}/${item}.json`).find(({ Super }) => Super)?.Super.ObjectName;
  return defaults(item).mCategory ?? categoryOf(/'(.*)_C'/.exec(base)[1]);
};
const groups = new Map();
for (const { path, name, producedIn, products } of read('src/catalog/data/recipes.json')) {
  if (producedIn.length === 0) continue;
  const recipe = defaults(lastWord(path).replace(/_C$/, ''));
  const group = recipe.mOverriddenCategory ?? categoryOf(lastWord(products[0].itemPath).replace(/_C$/, ''));
  const key = /'(.*)_C'/.exec(group.ObjectName)[1];
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push({ path, name, order: recipe.mManufacturingMenuPriority ?? 0 });
}
const sorted = [...groups].map(([key, recipes]) => ({ name: nameOf(defaults(key)), order: defaults(key).mMenuPriority ?? 0, recipes }));
for (const list of [sorted, ...sorted.map(({ recipes }) => recipes)]) list.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
const recipeGroups = sorted.map(({ name, recipes }) => JSON.stringify({ name, recipes: recipes.map(({ path }) => path) }));
writeFileSync('unreal/helper/recipeGroups.json', `[\n${recipeGroups.join(',\n')}\n]\n`);
console.log(sorted.length, 'groups of recipes,', sets.length, 'sets,', parts.length, 'parts,', categories.length, 'categories');
