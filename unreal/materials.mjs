// Makes Content/Materials again from the .hlsl files in unreal/Materials. Usage: node unreal/materials.mjs
// It doesn't compile them, so run looks.mjs afterwards: that one tells what is wrong with them.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const engine = process.env.UE_ROOT ?? `${homedir()}/Epic Games/UE_5.9`;
const run = spawnSync(
  `${engine}/Engine/Binaries/Win64/UnrealEditor-Cmd.exe`,
  [here('BlueprintDesigner.uproject'), '-run=pythonscript', `-script=${here('Materials/make.py')}`,
    '-EnablePlugins=PythonScriptPlugin,EditorScriptingUtilities', '-unattended', '-nosplash', '-Multiprocess'],
  { encoding: 'utf8', timeout: 600_000, maxBuffer: 1 << 28 },
);
const told = run.stdout.split('\n').filter((line) => /LogPython|error|Error:/.test(line) && !/start-up script|_unittest_runner/.test(line));
console.log(told.join('\n') || run.stderr);
process.exit(run.status === 0 && !told.some((line) => /Error/.test(line)) ? 0 : 1);
