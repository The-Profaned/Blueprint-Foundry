// Makes the Windows program that runs without the Unreal editor, with the helper and Node inside.
// Usage: node unreal/package.mjs <empty or earlier output folder> [--shortcut]
// --shortcut also puts a shortcut on the desktop.
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const engine = process.env.UE_ROOT ?? `${homedir()}/Epic Games/UE_5.9`;
const [target, ...options] = process.argv.slice(2);
if (!target) throw new Error('Say which folder to put the program in.');
const output = resolve(target);
const staged = here('Saved/Package');
// Everything in the folder is replaced, so it must be ours.
if (existsSync(output) && readdirSync(output).length > 0 && !existsSync(join(output, 'BlueprintDesigner.exe')))
  throw new Error(`${output} holds something else. Choose an empty folder.`);

function run(command, options) {
  const { status } = spawnSync(command, { shell: true, stdio: 'inherit', ...options });
  if (status !== 0) process.exit(1);
}
run('npm run build:unreal-helper', { cwd: here('..') });
// Built apart from the packaging, which gives up when another build is running instead of waiting.
for (const kind of ['BlueprintDesignerEditor Win64 Development', 'BlueprintDesigner Win64 Shipping'])
  run(`"${engine}/Engine/Build/BatchFiles/Build.bat" ${kind} -Project="${here('BlueprintDesigner.uproject')}" -WaitMutex`);
rmSync(staged, { recursive: true, force: true });
run(
  `"${engine}/Engine/Build/BatchFiles/RunUAT.bat" BuildCookRun -project="${here('BlueprintDesigner.uproject')}" -platform=Win64` +
    ` -clientconfig=Shipping -cook -stage -pak -archive -archivedirectory="${staged}" -nodebuginfo -noP4 -unattended -utf8output`,
);

const program = join(staged, 'Windows');
const helper = join(program, 'BlueprintDesigner', 'helper');
mkdirSync(join(helper, 'dist'), { recursive: true });
copyFileSync(here('helper/dist/helper.mjs'), join(helper, 'dist', 'helper.mjs'));
copyFileSync(process.execPath, join(helper, 'node.exe'));

const files = readdirSync(program, { recursive: true });
const forbidden = files.filter((file) => /\.(glb|sbp|sbpcfg)$|parts\.json$/i.test(file));
if (forbidden.length > 0) throw new Error(`Files from the game must stay out of the program: ${forbidden.join(', ')}`);

// Copied first, and then swapped: when the program is open, Windows refuses, and the old one stays whole.
const [fresh, old] = [`${output}.new`, `${output}.old`];
for (const folder of [fresh, old]) rmSync(folder, { recursive: true, force: true });
cpSync(program, fresh, { recursive: true });
if (existsSync(output)) {
  try {
    renameSync(output, old);
  } catch {
    rmSync(fresh, { recursive: true, force: true });
    throw new Error(`${output} is in use, so it was left as it is. Close the program and try again.`);
  }
}
try {
  renameSync(fresh, output);
} catch (error) {
  if (existsSync(old)) renameSync(old, output);
  throw error;
}
rmSync(old, { recursive: true, force: true });
console.log(`Made ${join(output, 'BlueprintDesigner.exe')} (${files.length} files and folders).`);

if (options.includes('--shortcut')) {
  const script =
    "$s = New-Object -ComObject WScript.Shell; $l = $s.CreateShortcut((Join-Path $s.SpecialFolders('Desktop') 'Blueprint Designer (Unreal).lnk'));" +
    '$l.TargetPath = Join-Path $env:OUTPUT "BlueprintDesigner.exe"; $l.WorkingDirectory = $env:OUTPUT; $l.Save()';
  const made = spawnSync('powershell', ['-NoProfile', '-Command', script], { stdio: 'inherit', env: { ...process.env, OUTPUT: output } });
  if (made.status !== 0) process.exit(1);
}
