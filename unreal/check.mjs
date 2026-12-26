// Builds the Unreal version, then plays through placing, dismantling and saving on copies of the
// sample blueprints, without opening a window. Usage: node unreal/check.mjs [--app <packaged BlueprintDesigner.exe>] [sample name ...]
// With --app it tries that program instead of building one. That writes no log.
// Pictures, logs and copies go to unreal/Saved/Check/<sample>.
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const engine = process.env.UE_ROOT ?? `${homedir()}/Epic Games/UE_5.9`;
const project = here('BlueprintDesigner.uproject');
const args = process.argv.slice(2);
const app = args[0] === '--app' ? args.splice(0, 2)[1] : undefined;
const names = args.length > 0 ? args : ['2-3 Balancer'];

if (!app && !existsSync(here('helper/dist/helper.mjs'))) throw new Error('Run this first: npm run build:unreal-helper');
const build = !app && spawnSync(
  `"${engine}/Engine/Build/BatchFiles/Build.bat" BlueprintDesignerEditor Win64 Development -Project="${project}" -WaitMutex`,
  { shell: true, encoding: 'utf8' },
);
if (build && build.status !== 0) {
  console.log(build.stdout.split('\n').filter((line) => /error|Result/i.test(line)).join('\n') || build.stdout + build.stderr);
  process.exit(1);
}

async function check(name) {
  const folder = here(`Saved/Check/${name}`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const ends = ['sbp', 'sbpcfg'];
  for (const end of ends) cpSync(here(`../src/blueprint/fixtures/${name}.${end}`), `${folder}/${name}.${end}`);
  const run = spawn(
    app ?? `${engine}/Engine/Binaries/Win64/UnrealEditor.exe`,
    [...(app ? [] : [project, '-game']), '-RenderOffscreen', '-ResX=1600', '-ResY=900', '-nosplash', '-nosound', '-unattended',
      // Without this, Unreal starts its build tool first, and that waits for every other build on this PC.
      '-Multiprocess',
      `-Blueprint=${folder}/${name}.sbp`, `-Check=${folder}`, `-abslog=${folder}/run.log`],
    // Leaves the person's own hotbar and blueprints alone.
    { timeout: 300_000, stdio: 'ignore', env: { ...process.env, DESIGNER_DATA: `${folder}/data`, DESIGNER_GAME: `${folder}/game` } },
  );
  const status = await new Promise((done) => run.on('close', done).on('error', done));
  const log = existsSync(`${folder}/run.log`) ? readFileSync(`${folder}/run.log`, 'utf8') : '';
  const same = ends.every((end) => {
    const copy = `${folder}/${name} (edited).${end}`;
    return existsSync(copy) && readFileSync(copy).equals(readFileSync(`${folder}/${name}.${end}`));
  });
  // The engine ends with 0 also when the check asks for 1.
  const result = existsSync(`${folder}/result.txt`) ? readFileSync(`${folder}/result.txt`, 'utf8') : 'ended early';
  const passed = result === 'passed' && status === 0 && same;
  console.log(log.split('\n').filter((line) => /LogDesigner|Fatal|Assertion/.test(line)).join('\n'));
  console.log(`${passed ? 'Passed' : 'FAILED'}: ${name}, check ${result}, exit ${status}, saved file ${same ? 'identical' : 'different or missing'}. See ${folder}`);
  return passed;
}

// Two at a time, because each takes a few GB of memory.
const waiting = [...names];
const results = [];
const work = async () => {
  for (let name; (name = waiting.shift()); ) results.push(await check(name));
};
await Promise.all([work(), work()]);
process.exit(results.every(Boolean) ? 0 : 1);
