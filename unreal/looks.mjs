// Takes a picture of parts beside the game's own icons, to compare them by eye. Usage:
// node unreal/looks.mjs [part name ...], such as Build_ConstructorMk1. Without names it takes parts until every material is seen.
// node unreal/looks.mjs --items shows what parts cost.
// node unreal/looks.mjs --signs shows every layout and background a sign can have, and --signs=<file> a list of {part, ...sign}.
// Needs the export from docs/look-and-feel.md, and the C++ built. The pictures hold the game's art, so they stay in unreal/Saved.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const engine = process.env.UE_ROOT ?? `${homedir()}/Epic Games/UE_5.9`;
const models = /^LooksFolder=(.+)$/m.exec(readFileSync(here('Config/DefaultGame.ini'), 'utf8'))[1].trim();
const { parts, meshes } = JSON.parse(readFileSync(`${models}/parts.json`, 'utf8'));
const items = existsSync(`${models}/items.json`) ? JSON.parse(readFileSync(`${models}/items.json`, 'utf8')).parts : {};
const seen = new Set();
/** Whether a part wears a material that no part before it did. */
const isNew = ({ draws }) => {
  const worn = (draws ?? []).flatMap(({ mesh, materials }) => (meshes[mesh]?.slots ?? []).map((own, slot) => materials?.[slot] ?? own));
  const before = seen.size;
  for (const material of worn) if (material) seen.add(material);
  return seen.size > before;
};
const asked = process.argv.slice(2).find((arg) => arg.startsWith('--signs'));
const options = process.argv.slice(2).filter((arg) => arg.startsWith('-') && arg !== asked && arg !== '--items');
/** One sign for each layout and each background, with words and colors that tell its pieces apart. */
function sampleSigns() {
  const { types, layouts, icons } = JSON.parse(readFileSync(`${models}/signs.json`, 'utf8'));
  const partFor = (size) => Object.keys(types).find((type) => String(types[type].size) === String(size) && !type.includes('Tiny')).split('.')[1].slice(0, -2);
  const look = { foreground: [1, 0.6, 0.1, 1], background: [0.02, 0.05, 0.12, 1], auxiliary: [0.05, 0.15, 0.35, 1] };
  const texts = { Name: 'Iron Plate Hall', Label: 'Hall 2', Other_Text: 'Other', Other_0: 'North', Other_1: '10' };
  const backgrounds = Object.keys(icons).filter((id) => icons[id].numbers || /BG_/.test(icons[id].texture ?? ''));
  return [
    ...Object.keys(layouts).map((layout) => ({ part: partFor(layouts[layout].size), ...look, layout, texts, icons: { Icon: 194, Other_Icon: 332, '{BG}Background': 364 } })),
    ...backgrounds.map((id) => ({ part: 'Build_StandaloneWidgetSign_Medium', ...look, texts, icons: { Icon: 194, Other_Icon: 332, '{BG}Background': +id } })),
  ];
}
const signs = asked && (asked.includes('=') ? JSON.parse(readFileSync(asked.split('=')[1], 'utf8')) : sampleSigns());
const names = signs?.map(({ part }) => part) ?? process.argv.slice(2).filter((arg) => !arg.startsWith('-'));
const types = process.argv.includes('--items') ? Object.keys(items) : names.length
  ? names.flatMap((name) => {
      const type = Object.keys(parts).find((path) => path.endsWith(`.${name}_C`));
      if (!type) console.log(`No part is called ${name}`);
      return type ?? [];
    })
  : Object.keys(parts).filter((type) => isNew(parts[type]));

const folder = here('Saved/Looks');
mkdirSync(folder, { recursive: true });
writeFileSync(`${folder}/parts.txt`, types.join('\n'));
rmSync(`${folder}/signs.txt`, { force: true });
if (signs) writeFileSync(`${folder}/signs.txt`, signs.map((sign) => JSON.stringify(sign)).join('\n'));
console.log(`${types.length} parts`);
const run = spawnSync(
  `${engine}/Engine/Binaries/Win64/UnrealEditor.exe`,
  [here('BlueprintDesigner.uproject'), '-game', '-RenderOffscreen', '-ResX=512', '-ResY=512', '-ForceRes', '-nosplash', '-nosound', '-unattended', '-Multiprocess',
    `-Looks=${folder}`, `-LooksModels=${models}`, `-abslog=${folder}/run.log`, ...options],
  { timeout: 600_000, stdio: 'ignore' },
);
console.log(readFileSync(`${folder}/run.log`, 'utf8').split('\n').filter((line) => /LogDesigner|LogGameModels|Fatal|Assertion|: Error:|Failed to compile|\.hlsl|error X/.test(line)).join('\n'));
const cells = types.map((type, i) => {
  const name = type.split('.').pop();
  return `<figure><img src="${i}.png"><img src="file:///${models}/${(parts[type] ?? items[type]).icon}"><figcaption>${signs?.[i].layout ?? name} ${signs?.[i].icons?.['{BG}Background'] ?? ''}</figcaption></figure>`;
});
writeFileSync(`${folder}/index.html`, `<style>body{background:#777;margin:8px;font:14px sans-serif}figure{display:inline-block;margin:4px}img{width:290px;height:290px;object-fit:contain;background:#999}</style>${cells.join('')}`);
console.log(`Ours is on the left: ${folder}\\index.html`);
process.exit(run.status ?? 1);
