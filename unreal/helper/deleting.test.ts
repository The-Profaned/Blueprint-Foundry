import { copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Session, type Reply, type Request } from './session';

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');
let root: string;
let world: string;
let session: Session;
beforeEach(async () => {
  vi.spyOn(console, 'error').mockReturnValue();
  root = await mkdtemp(join(tmpdir(), 'unreal-deleting-'));
  world = join(root, 'game', 'My world');
  await mkdir(world, { recursive: true });
  await mkdir(join(root, 'bin'));
  for (const name of ['mine', 'other']) for (const end of ['sbp', 'sbpcfg']) await copyFile(join(FIXTURES, `2-3 Balancer.${end}`), join(world, `${name}.${end}`));
  session = new Session(join(root, 'data', 'backups'), join(root, 'game'));
});
afterEach(() => {
  vi.restoreAllMocks();
  return rm(root, { recursive: true });
});

async function ask<K extends Reply['is']>(is: K, request: Request): Promise<Extract<Reply, { is: K }>> {
  const reply = await session.handle(request);
  expect(reply.is).toBe(is);
  return reply as Extract<Reply, { is: K }>;
}
const mine = () => join(world, 'mine.sbp');
const files = () => readdir(world).then((names) => names.sort());
const ALL = ['mine.sbp', 'mine.sbpcfg', 'other.sbp', 'other.sbpcfg'];

/** Does what Unreal does, with a folder for the Recycle Bin. */
async function remove(path: string): Promise<string> {
  const reply = await ask('deleting', { do: 'delete', path });
  for (const file of reply.files) await rename(file, join(root, 'bin', file.split(/[\\/]/).pop()!));
  return (await ask('deleted', { do: 'deleted', path: reply.path, isInBin: true })).message;
}

it('names the two files of a blueprint, and deletes nothing itself', async () => {
  expect(await ask('deleting', { do: 'delete', path: mine() })).toEqual({ is: 'deleting', path: mine(), files: [mine(), `${mine()}cfg`] });
  expect(await files()).toEqual(ALL);
});

it('takes no path that is not one of the blueprints in the game\'s folder', async () => {
  for (const name of ['outside', 'game/loose']) for (const end of ['sbp', 'sbpcfg']) await copyFile(mine(), join(root, `${name}.${end}`));
  await writeFile(join(world, 'half.sbp'), 'x');
  const wrong = [
    join(root, 'outside.sbp'), join(root, 'game', 'loose.sbp'), join(world, 'half.sbp'), join(world, 'gone.sbp'), `${world}/../../outside.sbp`,
    `${mine()}cfg`, world, '', 'mine.sbp',
  ];
  for (const path of wrong) await expect(session.handle({ do: 'delete', path }), path).rejects.toThrow('nothing was deleted');
  await expect(session.handle({ do: 'deleted', path: mine(), isInBin: false })).rejects.toThrow('Nothing was being deleted');
});

it('tells names apart that Windows tells apart', async () => {
  // The sign for Kelvin, and an s of old prints. In small letters they are k and s.
  const names = ['Kiln', '\u212Ailn', 'Press', 'Pre\u017F\u017F'];
  for (const name of names) for (const end of ['sbp', 'sbpcfg']) await copyFile(join(world, `mine.${end}`), join(world, `${name}.${end}`));
  for (const name of names) {
    const path = join(world, `${name}.sbp`);
    expect(await ask('deleting', { do: 'delete', path })).toMatchObject({ path });
  }
  // The open one is still there when the other is gone.
  await ask('opened', { do: 'open', path: join(world, 'Kiln.sbp') });
  expect(await remove(join(world, '\u212Ailn.sbp'))).toBe('Moved "\u212Ailn" to the Recycle Bin.');
  expect(await ask('about', { do: 'about' })).toMatchObject({ isChanged: false });
});

it('keeps two deletions apart that are asked for close together', async () => {
  const other = join(world, 'other.sbp');
  await ask('deleting', { do: 'delete', path: mine() });
  await ask('deleting', { do: 'delete', path: other });
  // Windows took one file of the first, and both of the second.
  for (const file of [mine(), other, `${other}cfg`]) await rm(file);
  await expect(session.handle({ do: 'deleted', path: mine(), isInBin: false })).rejects.toThrow('"mine" wasn\'t deleted');
  expect((await ask('deleted', { do: 'deleted', path: other, isInBin: true })).message).toBe('Moved "other" to the Recycle Bin.');
  expect(await files()).toEqual(['mine.sbp', 'mine.sbpcfg']);
});

it('takes a deleted blueprint off the list, and leaves the open one alone', async () => {
  await ask('opened', { do: 'open', path: mine() });
  expect(await remove(join(world, 'other.sbp'))).toBe('Moved "other" to the Recycle Bin.');
  const { worlds } = await ask('worlds', { do: 'worlds' });
  expect(worlds[0]!.blueprints.map(({ name }) => name)).toEqual(['mine']);
  expect(await ask('about', { do: 'about' })).toMatchObject({ isChanged: false });
});

it('keeps the open blueprint as unsaved work, which can be saved to the same file again', async () => {
  await ask('opened', { do: 'open', path: join(world, 'other.sbp') });
  await ask('saved', { do: 'save', path: mine(), replace: true });
  const before = await readFile(mine());
  expect(await remove(mine().toUpperCase())).toContain('still open');
  expect(await ask('about', { do: 'about' })).toMatchObject({ name: 'mine', isChanged: true });
  await ask('saved', { do: 'save', path: mine(), replace: true });
  expect(await readFile(mine())).toEqual(before);
  expect(await ask('about', { do: 'about' })).toMatchObject({ isChanged: false });
});

it('brings the open blueprint back at the next start after its file was deleted', async () => {
  await ask('opened', { do: 'open', path: mine() });
  await remove(mine());
  session.close();
  expect(await new Session(join(root, 'data', 'backups'), join(root, 'game')).handle({ do: 'recover' })).toMatchObject({ is: 'opened', name: 'mine', isChanged: true });
});

it('asks before it replaces another file that took the name', async () => {
  await ask('opened', { do: 'open', path: join(world, 'other.sbp') });
  await ask('saved', { do: 'save', path: mine(), replace: true });
  await remove(mine());
  await writeFile(mine(), 'made by the game');
  await utimes(mine(), new Date(), new Date(Date.now() + 5000));
  await ask('exists', { do: 'save', path: mine(), replace: true });
  expect(await readFile(mine(), 'utf8')).toBe('made by the game');
});

it.each([[[]], [['sbp']], [['sbpcfg']], [['sbp', 'sbpcfg']]])('puts back what is gone when the Recycle Bin did not take both: %s', async (gone) => {
  await ask('opened', { do: 'open', path: mine() });
  const look = async () => Promise.all([mine(), `${mine()}cfg`].map(async (path) => [await readFile(path), (await stat(path)).mtime]));
  const before = await look();
  await ask('deleting', { do: 'delete', path: mine() });
  for (const end of gone) await rm(join(world, `mine.${end}`));
  await expect(session.handle({ do: 'deleted', path: mine(), isInBin: false })).rejects.toThrow('"mine" wasn\'t deleted');
  expect(await look()).toEqual(before);
  expect(await files()).toEqual(ALL);
  expect(await ask('about', { do: 'about' })).toMatchObject({ isChanged: false });
});

it('says so when a file can not be put back, and keeps the open blueprint as unsaved work', async () => {
  await ask('opened', { do: 'open', path: mine() });
  await ask('deleting', { do: 'delete', path: mine() });
  await rename(world, join(root, 'moved'));
  await expect(session.handle({ do: 'deleted', path: mine(), isInBin: false })).rejects.toThrow("couldn't be put back");
  expect(await ask('about', { do: 'about' })).toMatchObject({ isChanged: true });
});
