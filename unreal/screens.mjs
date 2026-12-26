// Plays the scripts in unreal/checks through the screens, on a copy of a sample blueprint and without a window.
// Build first, for example with node unreal/check.mjs. 
// Usage: node unreal/screens.mjs [--app <packaged BlueprintDesigner.exe>] [--size <width>x<height>] [script name ...]
// Pictures, logs and copies go to unreal/Saved/Check/screens/<script>.
// Without names, all of them but deleting, which moves its own files to the Recycle Bin.
// At a line "reopen" the program starts again, without a blueprint, on the files that the part before it left.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const engine = process.env.UE_ROOT ?? `${homedir()}/Epic Games/UE_5.9`;
const sample = '2-3 Balancer';
const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args.splice(args.indexOf(name), 2)[1] : undefined);
const app = option('--app');
const [width, height] = (option('--size') ?? '1920x1080').split('x');
const scripts = args.length > 0 ? args : readdirSync(here('checks')).filter((file) => file.endsWith('.txt')).map((file) => file.replace('.txt', '')).filter((script) => script !== 'deleting');

async function play(script) {
  const folder = here(`Saved/Check/screens/${script}`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (const end of ['sbp', 'sbpcfg']) cpSync(here(`../src/blueprint/fixtures/${sample}.${end}`), `${folder}/${sample}.${end}`);
  // Stands in for the game's folder, so that no check can reach the person's blueprints.
  cpSync(here('../src/blueprint/fixtures'), `${folder}/game/Test World`, { recursive: true });
  // From before the designer refused such names.
  if (script === 'files') for (const end of ['sbp', 'sbpcfg']) cpSync(here(`../src/blueprint/fixtures/2Belt Platform.${end}`), `${folder}/game/Test World/An old 'name'.${end}`);
  // A made-up save of that world, from unreal/helper/madeUpSave.ts.
  if (script.startsWith('game-')) cpSync(here('checks/game-categories.sav'), `${folder}/saves/Test World.sav`);
  // As update 18 left it, so without the settings that came later.
  if (script === 'settings') cpSync(here('checks/settings-of-update-18.ini'), `${folder}/settings.ini`);
  let before = '';
  for (const steps of readFileSync(here(`checks/${script}.txt`), 'utf8').split(/^reopen$/m)) {
    // The empty lines keep the line numbers right.
    writeFileSync(`${folder}/steps.txt`, before.replace(/[^\n]/g, '') + steps);
    if (!(await start(script, folder, before === ''))) return false;
    before += steps;
  }
  return true;
}

async function start(script, folder, isFirst) {
  // What counts as the game. Node always runs, as the helper needs it. In that check, the game is closed before the second start.
  const game = script === 'game-running' && isFirst ? 'node' : 'no such program';
  for (const file of ['result.txt', 'run.log']) rmSync(`${folder}/${file}`, { force: true });
  const run = spawn(
    app ?? `${engine}/Engine/Binaries/Win64/UnrealEditor.exe`,
    [...(app ? [] : [here('BlueprintDesigner.uproject'), '-game']), '-RenderOffscreen', `-ResX=${width}`, `-ResY=${height}`, '-nosplash', '-nosound', '-unattended',
      '-Multiprocess', ...(isFirst ? [`-Blueprint=${folder}/${sample}.sbp`] : []), `-ScreensCheck=${folder}/steps.txt`,
      // The other checks have the usual settings, and save none.
      ...(script === 'settings' ? ['-MultiprocessSaveConfig', `-GameUserSettingsINI=${folder}/settings.ini`] : []), `-abslog=${folder}/run.log`],
    { timeout: 300_000, stdio: 'ignore', env: { ...process.env, DESIGNER_DATA: `${folder}/data`, DESIGNER_GAME: `${folder}/game`, DESIGNER_GAME_PROGRAM: game } },
  );
  const status = await new Promise((done) => run.on('close', done).on('error', done));
  const log = existsSync(`${folder}/run.log`) ? readFileSync(`${folder}/run.log`, 'utf8') : '';
  const lines = log.split('\n').filter((line) => /LogDesignerScreens.*(rror|heck)|Fatal|Assertion|Ensure/.test(line));
  // The engine ends with 0 also when the check asks for 1.
  const result = existsSync(`${folder}/result.txt`) ? readFileSync(`${folder}/result.txt`, 'utf8') : 'ended early';
  const passed = result === 'passed' && status === 0;
  console.log(`${passed ? 'Passed' : 'FAILED'}: ${script}, check ${result}, exit ${status}. See ${folder}\n${lines.join('\n')}`);
  return passed;
}

// Two at a time, because each takes a few GB of memory.
const results = [];
const work = async () => {
  for (let script; (script = scripts.shift()); ) results.push(await play(script));
};
await Promise.all([work(), work()]);
process.exit(results.every(Boolean) ? 0 : 1);
