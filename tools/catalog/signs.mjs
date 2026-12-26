// Usage: node tools/catalog/signs.mjs <folder> <signs.json>, from the repository's folder.
// The folder has the game's packages as CUE4Parse writes them, one <name>.json each, and text-en.json, which is the
// text table AllStringTables.locres. signs.json is the one for drawing signs, see unreal/README.md.
// Writes src/blueprint/signs.json: what each kind of sign can show, and what a new one starts with.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const [folder, drawn] = process.argv.slice(2);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const texts = read(`${folder}/text-en.json`);
const defaults = (name) => read(`${folder}/${name}.json`).find((entry) => entry.Name === `Default__${name}_C`).Properties;
/** One that the game leaves out is all zero. */
const color = ({ R, G, B, A } = { R: 0, G: 0, B: 0, A: 0 }) => [R, G, B, A];
const { layouts, icons } = read(drawn);
const iconOf = new Map(Object.entries(icons).map(([id, { texture }]) => [texture?.split('.').pop(), +id]).reverse());

const parts = {}, kinds = {}, shown = {};
for (const file of readdirSync(folder)) {
  const name = /^Build_StandaloneWidgetSign_(\w+)\.json$/.exec(file)?.[1];
  if (!name) continue;
  const type = /'(.*)_C'/.exec(defaults(`Build_StandaloneWidgetSign_${name}`).mSignTypeDescriptor.ObjectName)[1];
  parts[name] = type.replace('SignTypeDesc_', '');
  const sign = defaults(type);
  kinds[parts[name]] = {
    layouts: sign.mPrefabArray.map(({ AssetPathName }) => AssetPathName.split('.').pop().replace(/_C$/, '')),
    texts: Object.fromEntries(sign.mTextElementLocTextMap.map(({ Key, Value }) => [Key, texts[Value.TableId.split('.').pop()][Value.Key]])),
    icons: Object.fromEntries(sign.mIconElementNameMap.map(({ Key, Value }) => [Key, iconOf.get(/'(.*)'/.exec(Value.ObjectName)[1])])),
    foreground: color(sign.mDefaultForegroundColor), background: color(sign.mDefaultBackgroundColor), auxiliary: color(sign.mDefaultAuxiliaryColor),
  };
}
/** Only what the kind of sign has and the layout gives a place. */
const used = (map, has) => Object.keys(has).filter((key) => map[key]);
for (const { layouts: names, texts, icons } of Object.values(kinds))
  for (const name of names) shown[name] = { texts: used(layouts[`${name}_C`].texts, texts), icons: used(layouts[`${name}_C`].images, icons) };
const lines = (of) => `{\n${Object.entries(of).map(([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(',\n')}\n }`;
writeFileSync('src/blueprint/signs.json', `{\n "parts": ${lines(parts)},\n "kinds": ${lines(kinds)},\n "layouts": ${lines(shown)}\n}\n`);
console.log(Object.keys(parts).length, 'signs,', Object.keys(kinds).length, 'kinds,', Object.keys(shown).length, 'layouts');
