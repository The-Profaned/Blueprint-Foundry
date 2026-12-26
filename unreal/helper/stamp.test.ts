import { copyFile, mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { catalog } from '../../src/catalog';
import { checkFiles } from '../../src/filecheck/check';
import { solidOf } from '../../src/rules';
import { Session, type Reply, type Request } from './session';

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');
let root: string;
let session: Session;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-stamp-'));
  await mkdir(join(root, 'w'));
  for (const file of await readdir(FIXTURES)) await copyFile(join(FIXTURES, file), join(root, 'w', file));
  session = new Session(join(root, 'backups'));
});
afterEach(() => rm(root, { recursive: true }));

async function ask<K extends Reply['is']>(is: K, request: Request): Promise<Extract<Reply, { is: K }>> {
  const reply = await session.handle(request);
  expect(reply.is).toBe(is);
  return reply as Extract<Reply, { is: K }>;
}
const file = (name: string) => join(root, 'w', `${name}.sbp`);

it('places a saved blueprint in a new one, twice, and saves a sound file', async () => {
  await ask('opened', { do: 'new', mark: 3 });
  const held = await ask('held', { do: 'hold', path: file('2-3 Balancer') });
  expect(held).toMatchObject({ name: '2-3 Balancer', parts: expect.any(Number) });
  expect(held.cost.length).toBeGreaterThan(0);

  const first = await ask('carried', { do: 'stamp', turns: 0, point: [-1200, -1200, 0] });
  expect(first.state).not.toBe('blocked');
  expect(first.ghosts).toHaveLength(held.parts);
  const built = await ask('changed', { do: 'build' });
  expect(built.removed).toEqual([]);
  // Exactly what was shown.
  expect(built.added.map(({ at }) => at)).toEqual(first.ghosts!.map(({ at }) => at));
  expect(Math.min(...built.added.map(({ at }) => at[2]!))).toBeGreaterThanOrEqual(-1);

  const second = await ask('carried', { do: 'stamp', turns: 1, point: [1200, 1200, 0] });
  const more = await ask('changed', { do: 'build' });
  expect(more.added).toHaveLength(held.parts);
  expect(new Set([...built.added, ...more.added].map(({ id }) => id)).size).toBe(2 * held.parts);
  expect(second.shapes).toBeDefined();

  const path = join(root, 'w', 'result.sbp');
  await ask('saved', { do: 'save', path });
  const [sbp, sbpcfg] = await Promise.all([readFile(path), readFile(`${path}cfg`)]);
  expect(checkFiles({ name: 'result', sbp, sbpcfg })).toEqual([]);
  await ask('changed', { do: 'undo' });
  expect((await ask('changed', { do: 'undo' })).removed).toHaveLength(held.parts);
});

it("isn't built where it doesn't fit, and not from a larger designer", async () => {
  await ask('opened', { do: 'new', mark: 1 });
  await expect(session.handle({ do: 'stamp', turns: 0, point: [0, 0, 0] })).rejects.toThrow('No blueprint is in hand.');
  await ask('held', { do: 'hold', path: file('2-3 Balancer') });
  expect((await ask('carried', { do: 'stamp', turns: 0, point: [9000, 0, 0] })).state).toBe('blocked');
  await expect(session.handle({ do: 'build' })).rejects.toThrow("doesn't fit");
  await ask('carried', { do: 'stamp', turns: 0, point: [0, 0, 0] });
  await ask('changed', { do: 'build' });
  // It would stand in itself.
  expect((await ask('carried', { do: 'stamp', turns: 0, point: [0, 0, 0] })).state).toBe('blocked');

  const big = join(root, 'w', 'big.sbp');
  await ask('about', { do: 'settings', mark: 3 });
  await ask('saved', { do: 'save', path: big });
  await ask('opened', { do: 'new', mark: 1 });
  await expect(session.handle({ do: 'hold', path: big })).rejects.toThrow('larger designer');
});

it.each(['Foundation_8x1_01', 'Foundation_Frame_01'])('stands on top of a %s, also when the shape that was hit lies lower', async (name) => {
  await ask('opened', { do: 'new', mark: 3 });
  const type = catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;
  const above = { origin: [0, 0, 900], direction: [0, 0, -1], heading: 0, point: [0, 0, 0] };
  await ask('hands', { do: 'hands', aim: above, action: { type: 'choose', item: { kind: 'part', typePath: type } } });
  const { change } = await ask('hands', { do: 'hands', aim: above, action: { type: 'primary' } });
  const { id, at: [, , middle = 0] } = change!.added[0]!;
  const top = middle + solidOf(type)!.max.z;
  await ask('held', { do: 'hold', path: file('2-3 Balancer') });
  const stands = async (z: number) => (await ask('carried', { do: 'stamp', turns: 0, point: [100, 100, z], part: id, normal: [0, 0, 1] })).move;
  const plain = await stands(top);
  for (const deeper of [0.6, 5, 40]) expect(await stands(top - deeper)).toEqual(plain);
});
