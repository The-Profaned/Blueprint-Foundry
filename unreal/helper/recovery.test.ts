import { statSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type * as Patience from '../../desktop/patience';
import { getParts } from '../../src/blueprint/io';
import { Session } from './session';

const patience = vi.hoisted(() => ({ fail: false, then: (_file: string): void => {} }));
vi.mock('../../desktop/patience', async (original) => {
  const real = await original<typeof Patience>();
  const renamePatientlySync = (from: string, to: string) => {
    if (patience.fail) throw Object.assign(new Error('held'), { code: 'EBUSY' });
    real.renamePatientlySync(from, to);
    patience.then(to);
  };
  return { ...real, renamePatientlySync };
});

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');
let root: string;
const start = () => new Session(join(root, 'data', 'backups'));
const left = () => readdir(join(root, 'data', 'recovery')).catch(() => []);
beforeEach(async () => {
  Object.assign(patience, { fail: false, then: () => {} });
  root = await mkdtemp(join(tmpdir(), 'unreal-recovery-'));
  for (const end of ['sbp', 'sbpcfg']) await copyFile(join(FIXTURES, `2-3 Balancer.${end}`), join(root, `mine.${end}`));
});
afterEach(() => {
  vi.useRealTimers();
  return rm(root, { recursive: true });
});

/** Takes a part away, and ends the program without saving. */
async function leaveWork(): Promise<string[]> {
  const session = start();
  await session.handle({ do: 'open', path: join(root, 'mine.sbp') });
  await session.handle({ do: 'remove', ids: [getParts(session.blueprint)[0]!.instanceName] });
  const names = getParts(session.blueprint).map((part) => part.instanceName);
  session.close();
  return names;
}

it('brings back unsaved work, still unsaved', async () => {
  const names = await leaveWork();
  const session = start();
  const reply = await session.handle({ do: 'recover' });
  expect(reply).toMatchObject({ is: 'opened', name: 'mine', path: join(root, 'mine.sbp'), isChanged: true, message: 'Brought back your unsaved changes to "mine".' });
  expect(getParts(session.blueprint).map((part) => part.instanceName)).toEqual(names);
});

const namesIn = (session: Session) => getParts(session.blueprint).map((part) => part.instanceName).sort();

it('brings back the parts of a blueprint that was cleared', async () => {
  const session = start();
  await session.handle({ do: 'open', path: join(root, 'mine.sbp') });
  await session.handle({ do: 'remove', ids: [namesIn(session)[0]!] });
  const names = namesIn(session);
  await session.handle({ do: 'clear' });
  // Changing the empty one doesn't change what is worth keeping.
  await session.handle({ do: 'settings', description: 'Empty' });
  session.close();
  const next = start();
  expect(await next.handle({ do: 'recover' })).toMatchObject({ is: 'opened', name: 'mine', isChanged: true });
  expect(namesIn(next)).toEqual(names);
});

it('keeps a copy of unsaved parts that are cleared, also when others take their place', async () => {
  const backups = join(root, 'data', 'backups');
  const copies = async () => (await readdir(backups, { recursive: true }).catch(() => [])).filter((file) => file.endsWith('.sbp'));
  const session = start();
  await session.handle({ do: 'open', path: join(root, 'mine.sbp') });
  // These are still in their file.
  await session.handle({ do: 'clear' });
  expect(await copies()).toEqual([]);
  await session.handle({ do: 'undo' });
  await session.handle({ do: 'remove', ids: [namesIn(session)[0]!] });
  const names = namesIn(session);
  await session.handle({ do: 'clear' });
  const [copy, ...others] = await copies();
  expect(others).toEqual([]);
  await session.handle({ do: 'open', path: join(backups, copy!) });
  expect(namesIn(session)).toEqual(names);
});

it('removes nothing when no copy can be kept', async () => {
  vi.spyOn(console, 'error').mockReturnValue();
  await mkdir(join(root, 'data'), { recursive: true });
  await writeFile(join(root, 'data', 'backups'), 'in the way');
  await leaveWork();
  const session = start();
  await session.handle({ do: 'recover' });
  const names = namesIn(session);
  await expect(session.handle({ do: 'clear' })).rejects.toThrow("weren't removed");
  expect(namesIn(session)).toEqual(names);
  vi.restoreAllMocks();
});

it('has nothing to bring back after saving, or after opening something else instead', async () => {
  await leaveWork();
  const session = start();
  await session.handle({ do: 'recover' });
  await session.handle({ do: 'save', path: join(root, 'copy.sbp') });
  expect(await left()).toEqual([]);
  await leaveWork();
  const other = start();
  await other.handle({ do: 'recover' });
  await other.handle({ do: 'forget' });
  await other.handle({ do: 'open', path: join(root, 'mine.sbp') });
  expect(await left()).toEqual([]);
  expect(await start().handle({ do: 'recover' })).toEqual({ is: 'nothing' });
});

it('does not bring back twice what may have stopped the program, but keeps it', async () => {
  await leaveWork();
  const first = start();
  await first.handle({ do: 'recover' });
  first.close();
  expect(await start().handle({ do: 'recover' })).toMatchObject({ is: 'nothing', message: expect.stringContaining('are kept in') });
  expect((await left()).filter((file) => file.endsWith('.sbp'))).toHaveLength(1);
  expect(await start().handle({ do: 'recover' })).toEqual({ is: 'nothing' });
});

/** Gives the note that was left behind the number of another program. */
async function giveTo(pid: number): Promise<string> {
  const folder = join(root, 'data', 'recovery');
  const [note] = (await left()).filter((file) => file.endsWith('.json')) as [string];
  const given = join(folder, note.replace(/^\d+/, `${pid}`));
  await rename(join(folder, note), given);
  return given;
}

it('leaves the work of a program that still runs alone, but not when only its number is in use again', async () => {
  await leaveWork();
  const note = await giveTo(process.ppid);
  expect(await start().handle({ do: 'recover' })).toEqual({ is: 'nothing' });
  await utimes(note, new Date(), new Date(Date.now() - 3_600_000));
  expect(await start().handle({ do: 'recover' })).toMatchObject({ is: 'opened', name: 'mine' });
});

it('takes over from a program that ended while it took the work, but not from one that still does', async () => {
  await leaveWork();
  const note = await giveTo(999_999_999);
  await writeFile(`${note}.claim`, `${process.ppid}`);
  expect(await start().handle({ do: 'recover' })).toEqual({ is: 'nothing' });
  // One ended before it wrote its number, and two after that.
  await writeFile(`${note}.claim`, '');
  expect(await start().handle({ do: 'recover' })).toEqual({ is: 'nothing' });
  await utimes(`${note}.claim`, 0, 0);
  for (const end of [1, 2]) await writeFile(`${note}.claim${end}`, '999999998');
  expect(await start().handle({ do: 'recover' })).toMatchObject({ is: 'opened', name: 'mine' });
  expect((await left()).filter((file) => file.includes('claim'))).toEqual([]);
});

it('makes old work look in use from the moment it is taken, so that no other program takes it too', async () => {
  await leaveWork();
  const note = await giveTo(999_999_999);
  await utimes(note, 0, 0);
  const ages: number[] = [];
  patience.then = (file) => void ages.push(Date.now() - statSync(file).mtimeMs);
  await start().handle({ do: 'recover' });
  expect(ages.length).toBeGreaterThan(0);
  expect(Math.max(...ages)).toBeLessThan(60_000);
});

it('says when the work is there, but something holds it', async () => {
  await leaveWork();
  const note = await giveTo(999_999_999);
  const session = start();
  patience.fail = true;
  expect(await session.handle({ do: 'recover' })).toMatchObject({ is: 'nothing', message: expect.stringContaining('"mine" can\'t be opened now') });
  patience.fail = false;
  expect(await left()).toContain(basename(note));
  expect(await start().handle({ do: 'recover' })).toMatchObject({ is: 'opened', name: 'mine' });
});

it('tries again to keep what could not be written', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const session = start();
  await session.handle({ do: 'open', path: join(root, 'mine.sbp') });
  patience.fail = true;
  await session.handle({ do: 'move', by: [100, 0, 0] });
  vi.advanceTimersByTime(60_000);
  expect((await left()).filter((file) => /sbp|\.json$/.test(file))).toEqual([]);
  patience.fail = false;
  session.close();
  expect(await start().handle({ do: 'recover' })).toMatchObject({ is: 'opened', name: 'mine' });
});

it('finds work beside a damaged note', async () => {
  await leaveWork();
  for (const [file, text] of [['1.json', '\0\0\0'], ['2-ab.json', 'null'], ['3.json', '{}']] as const)
    await writeFile(join(root, 'data', 'recovery', file), text);
  expect(await start().handle({ do: 'recover' })).toMatchObject({ is: 'opened', name: 'mine' });
});

it('brings back what is open now, not what an undo took back', async () => {
  const names = await leaveWork();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const session = start();
  await session.handle({ do: 'recover' });
  await session.handle({ do: 'remove', ids: [names[0]!] });
  vi.advanceTimersByTime(60_000);
  await session.handle({ do: 'undo' });
  session.close();
  const next = start();
  await next.handle({ do: 'recover' });
  expect(getParts(next.blueprint).map((part) => part.instanceName)).toEqual(names);
});

it('keeps work again that was not wanted, when it stays open after all', async () => {
  await leaveWork();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const session = start();
  await session.handle({ do: 'recover' });
  await session.handle({ do: 'forget' });
  await expect(session.handle({ do: 'open', path: join(root, 'gone.sbp') })).rejects.toThrow();
  expect(await left()).toEqual([]);
  vi.advanceTimersByTime(60_000);
  expect(await start().handle({ do: 'recover' })).toMatchObject({ is: 'opened', name: 'mine' });
});

it('never throws away work that another blueprint replaced without a question', async () => {
  await leaveWork();
  const session = start();
  await session.handle({ do: 'recover' });
  await session.handle({ do: 'open', path: join(root, 'mine.sbp') });
  session.close();
  expect(await start().handle({ do: 'recover' })).toMatchObject({ is: 'opened', isChanged: true });
});

it('says where the work was saved to before', async () => {
  const session = start();
  const own = join(root, 'my own.sbp');
  const { added } = (await session.handle({ do: 'open', path: join(root, 'mine.sbp') })) as { added: { id: string }[] };
  await session.handle({ do: 'save', path: own });
  await session.handle({ do: 'remove', ids: [added[0]!.id] });
  session.close();
  expect(await start().handle({ do: 'recover' })).toMatchObject({ is: 'opened', name: 'my own', path: own, savePath: own });
  await rm(join(root, 'data'), { recursive: true });
  await leaveWork();
  expect(await start().handle({ do: 'recover' })).not.toHaveProperty('savePath');
});
