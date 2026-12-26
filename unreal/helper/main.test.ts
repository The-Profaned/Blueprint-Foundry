import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { deflateSync, inflateSync } from 'node:zlib';
import { build } from 'vite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { madeUpSave } from './madeUpSave';

// Each test starts several programs, which takes long on a busy PC.
vi.setConfig({ testTimeout: 60_000 });

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');
const NAME = '2-3 Balancer';

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-helper-main-'));
  await build({ configFile: join(import.meta.dirname, 'vite.config.ts'), logLevel: 'silent', build: { outDir: join(root, 'dist') } });
  for (const end of ['sbp', 'sbpcfg']) await copyFile(join(FIXTURES, `${NAME}.${end}`), join(root, `${NAME}.${end}`));
}, 60_000);
afterAll(() => rm(root, { recursive: true }));

/** Runs the helper as Unreal does, and gives everything it printed. */
async function run(requests: object[], closesEarly = false): Promise<string> {
  const helper = spawn(process.execPath, [join(root, 'dist', 'helper.mjs')], {
    env: { ...process.env, DESIGNER_DATA: join(root, 'data'), DESIGNER_GAME: root },
  });
  let printed = '';
  helper.stdout.on('data', (data) => (printed += data));
  helper.stderr.on('data', (data) => (printed += data));
  const closed = new Promise((done) => helper.on('close', done));
  helper.stdin.end(requests.map((request) => `${JSON.stringify(request)}\n`).join(''));
  if (closesEarly) helper.stdout.destroy();
  expect(await closed).toBe(0);
  return printed;
}
const open = () => ({ do: 'open', path: join(root, `${NAME}.sbp`) });
const move = { do: 'move', by: [100, 0, 0] };

it('prints one line for each request, also when something goes wrong', async () => {
  const printed = await run([{ do: 'open', path: join(root, 'None.sbp') }, { do: 'undo' }, {}]);
  expect(printed.trim().split('\n').map((line) => JSON.parse(line).is)).toEqual(['failed', 'failed', 'failed']);
  expect(JSON.parse(printed.trim().split('\n')[0]!)).toMatchObject({ to: 'open', path: join(root, 'None.sbp') });
  expect(await readFile(join(root, 'data', 'helper.log'), 'utf8')).toContain('ENOENT');
});

it('finishes a save after Unreal has closed', async () => {
  await run([open(), move, move, move, { do: 'save', path: join(root, 'Late.sbp') }], true);
  expect(await readdir(root)).toEqual(expect.arrayContaining(['Late.sbp', 'Late.sbpcfg']));
  expect(await readdir(join(root, 'data'))).not.toContain('recovery');
});

it('brings back unsaved changes after Unreal has closed, unless they are not wanted', async () => {
  const again = async () => JSON.parse(await run([{ do: 'recover' }])).is;
  await run([open(), move], true);
  expect(await again()).toBe('opened');
  await run([open(), move, { do: 'forget' }], true);
  // Closing right after bringing it back leaves it as tried.
  await again();
  expect(await again()).toBe('nothing');
});

it('gives unsaved work to only one of two programs that start together', async () => {
  await run([open(), move], true);
  const answers = await Promise.all([run([{ do: 'recover' }]), run([{ do: 'recover' }])]);
  expect(answers.map((answer) => JSON.parse(answer).is).sort(), answers.map((answer) => answer.slice(0, 600)).join('')).toEqual(['nothing', 'opened']);
});

/** A save whose list says that it has two billion categories. It is packed well, so only reading it shows the damage. */
function endless(world: string): Uint8Array {
  const save = Buffer.from(madeUpSave(world, { 'Power/Coal': ['Plant'] }));
  const piece = save.indexOf(Buffer.from([0xc1, 0x83, 0x2a, 0x9e]));
  const body = inflateSync(save.subarray(piece + 49));
  // The count stands before the length of the first name.
  body.writeInt32LE(2_000_000_000, body.indexOf('CategoryName') - 8);
  const packed = deflateSync(body);
  const start = save.subarray(0, piece + 49);
  for (const at of [17, 33]) start.writeInt32LE(packed.length, piece + at);
  return Buffer.concat([start, packed]);
}

it.runIf(process.platform === 'win32')('reads the saves in another program, and goes on when one of them is too much for that', async () => {
  const game = join(root, 'worlds', 'blueprints');
  for (const folder of ['blueprints/Good', 'blueprints/Endless', '111']) await mkdir(join(root, 'worlds', folder), { recursive: true });
  await writeFile(join(root, 'worlds', '111', 'good.sav'), madeUpSave('Good', { 'Power/Coal': ['Plant'] }));
  await writeFile(join(root, 'worlds', '111', 'endless.sav'), endless('Endless'));
  const data = join(root, 'worlds', 'data');
  const helper = spawn(process.execPath, [join(root, 'dist', 'helper.mjs')], { env: { ...process.env, DESIGNER_DATA: data, DESIGNER_GAME: game, DESIGNER_GAME_PROGRAM: 'no such program' } });
  const lines = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  let slowest = 0;
  const ask = async () => {
    const from = performance.now();
    helper.stdin.write('{"do":"worlds"}\n');
    const reply = JSON.parse((await lines.next()).value!);
    slowest = Math.max(slowest, performance.now() - from);
    return reply;
  };
  expect(await ask()).toMatchObject({ is: 'worlds', reading: true });
  await vi.waitFor(async () => expect((await ask()).reading).toBeUndefined(), { timeout: 50_000, interval: 50 });
  const { worlds } = await ask();
  expect(worlds.map(({ name, categories }: any) => [name, categories.map((each: any) => each.name)])).toEqual(expect.arrayContaining([['Good', ['Power']], ['Endless', []]]));
  expect(slowest).toBeLessThan(1500);
  expect(await readFile(join(data, 'helper.log'), 'utf8')).toContain('out of memory');
  const closed = new Promise((done) => helper.on('close', done));
  helper.stdin.end();
  expect(await closed).toBe(0);
});

it('ends at once when Unreal closes, also in the middle of reading a save', async () => {
  const home = join(root, 'closing');
  for (const folder of ['blueprints/Endless', '111']) await mkdir(join(home, folder), { recursive: true });
  await writeFile(join(home, '111', 'endless.sav'), endless('Endless'));
  const env = { ...process.env, DESIGNER_DATA: join(home, 'data'), DESIGNER_GAME: join(home, 'blueprints'), DESIGNER_GAME_PROGRAM: 'no such program' };
  const helper = spawn(process.execPath, [join(root, 'dist', 'helper.mjs')], { env });
  helper.stdin.write('{"do":"worlds"}\n');
  await new Promise((done) => helper.stdout.once('data', done));
  // It first asks Windows about the game, and is busy with the save for seconds after that.
  await new Promise((done) => setTimeout(done, 1500));
  const from = performance.now();
  helper.stdin.end();
  expect(await new Promise((done) => helper.on('close', done))).toBe(0);
  expect(performance.now() - from).toBeLessThan(1000);
});
