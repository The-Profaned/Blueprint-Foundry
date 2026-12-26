import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { catalog } from '../../src/catalog';
import { checkFiles } from '../../src/filecheck/check';
import { placementOf } from '../../src/rules';
import type { HandsAction, HandsAim, HandsReply } from './hands';
import { Session, type Change, type Placed } from './session';

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');

/** Numbers from 0 to 1 that are the same on every run. */
function numbers(seed: number): () => number {
  return () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
}

/** Clicks around at random with every kind of part, and checks that what is shown is what gets built and saved. */
it.each([['2-3 Balancer', 1], ['Double rail', 2], ['Smelter row', 3]])('survives random building in %s', { timeout: 60_000 }, async (name, seed) => {
  const root = await mkdtemp(join(tmpdir(), 'random-'));
  for (const end of ['sbp', 'sbpcfg']) await copyFile(join(FIXTURES, `${name}.${end}`), join(root, `${name}.${end}`));
  const session = new Session(join(root, 'backups'));
  const random = numbers(seed);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
  const around = (size: number) => (random() - 0.5) * size;
  const types = catalog.all().map(({ typePath }) => typePath);
  const world = new Map<string, Placed>();
  const apply = ({ added, removed }: Pick<Change, 'added' | 'removed'>) => {
    for (const id of removed) expect(world.delete(id)).toBe(true);
    for (const part of added) world.set(part.id, part);
  };
  const open = async (file: string) => ((await session.handle({ do: 'open', path: join(root, `${file}.sbp`) })) as { added: Placed[] }).added;
  const save = async (file: string) => expect(await session.handle({ do: 'save', path: join(root, `${file}.sbp`) })).toMatchObject({ is: 'saved' });
  const step = async (what: 'undo' | 'redo') => {
    const reply = await session.handle({ do: what });
    if (reply.is === 'changed') apply(reply);
    // False at the last one, and when there was none.
    return reply.is === 'changed' && (what === 'undo' ? reply.canUndo : reply.canRedo);
  };
  const hands = async (aim: HandsAim, action?: HandsAction): Promise<HandsReply> => {
    const reply = (await session.handle({ do: 'hands', aim, ...(action && { action }) })) as HandsReply;
    expect(reply.is, JSON.stringify({ reply, action, aim })).toBe('hands');
    if (reply.change) apply(reply.change as Change);
    return reply;
  };
  const point = (): HandsAim => {
    const part = random() < 0.5 && world.size > 0 ? pick([...world.values()]) : undefined;
    const [x = 0, y = 0, z = 0] = part ? part.at : [around(3400), around(3400), 0];
    const at = part ? [x + around(700), y + around(700), z + random() * 300] : [x, y, z];
    const origin = [at[0]! + around(1500), at[1]! + around(1500), at[2]! + 300 + random() * 900];
    const way = at.map((value, i) => value - origin[i]!);
    const length = Math.hypot(...way);
    return { origin, direction: way.map((value) => value / length), point: at, ...(part && { part: part.id }), heading: around(360), fine: random() < 0.15, multi: false };
  };

  apply({ added: await open(name), removed: [] });
  for (let turn = 0; turn < 250; turn++) {
    const kind = random();
    let aim = point();
    if (kind < 0.65) {
      // Often one that can take the place of the part it is pointed at.
      const { hologram } = placementOf(world.get(aim.part ?? '')?.type ?? '') ?? {};
      const alike = hologram && random() < 0.4 ? types.filter((typePath) => placementOf(typePath)?.hologram === hologram) : [];
      if (alike.length > 0) aim = { ...aim, fine: true };
      await hands(aim, { type: 'choose', item: { kind: 'part', typePath: pick(alike.length > 0 ? alike : types) } });
      for (let i = Math.floor(random() * 4); i > 0; i--) await hands(aim, { type: 'nextBuildMode' });
      for (let i = Math.floor(random() * 3); i > 0; i--) await hands(aim, { type: 'rotate', steps: 1 });
      if (random() < 0.2) for (const action of [{ type: 'toggleLock' }, { type: 'nudge', forward: 100, right: 0, up: 50 }] as const) await hands(aim, action);
      // Lines, belts and supports take up to three clicks.
      for (let click = 0; click < 3; click++) {
        const shown = await hands(aim);
        const { change } = await hands(aim, { type: 'primary' });
        if (change) {
          expect(shown.state, shown.issues.join(' ')).not.toBe('blocked');
          const added = change.added as Placed[];
          for (const ghost of shown.ghosts)
            expect(added.some(({ type, at }) => type === ghost.type && at.every((value, i) => Math.abs(value - ghost.at[i]!) < 0.02)), `${ghost.type} at ${ghost.at.join()}`).toBe(true);
          break;
        }
        aim = point();
      }
    } else if (kind < 0.85) {
      await hands(aim, { type: 'dismantle' });
      for (let i = 0; i < 3; i++) await hands({ ...point(), multi: true });
      await hands(point(), { type: 'toggleFilter' });
      await hands(aim, { type: 'primary' });
    } else if (kind < 0.93 && world.size > 0) {
      // Whole parts of the design at once. An elevator stop alone would have no elevator.
      const ids = [...world.values()].filter(({ type }) => random() < 0.2 && !type.includes('ElevatorFloorStop')).map(({ id }) => id);
      const reply = await session.handle(pick([
        { do: 'mirror', ids, axis: pick(['x', 'y']), copy: random() < 0.5, skipBlocked: true },
        { do: 'repeat', ids, step: [0, pick([800, 1600]), 0], count: 1 },
        { do: 'move', ids, by: [pick([0, 800]), 0, pick([0, 400])], degrees: pick([0, 90]) },
        { do: 'clock', ids, percent: pick([50, 100, 175]) },
        { do: 'tier', family: pick(['belt', 'lift', 'pipe', 'pole']), mark: pick([1, 2]) },
      ]));
      if (reply.is === 'changed') apply(reply);
    } else await step(random() < 0.6 ? 'undo' : 'redo');
  }

  await save('built');
  const [sbp, sbpcfg] = [await readFile(join(root, 'built.sbp')), await readFile(join(root, 'built.sbpcfg'))];
  expect(checkFiles({ name: 'built', sbp, sbpcfg })).toEqual([]);
  let steps = 0;
  while (await step('undo')) steps++;
  expect(steps).toBeGreaterThan(50);
  await save('undone');
  for (const end of ['sbp', 'sbpcfg']) expect((await readFile(join(root, `undone.${end}`))).equals(await readFile(join(root, `${name}.${end}`)))).toBe(true);
  // Not further than where it was saved. The last undo isn't counted.
  for (; steps >= 0; steps--) await step('redo');
  const saved = new Map((await open('built')).map((part) => [part.id, part]));
  expect([...saved.keys()].sort()).toEqual([...world.keys()].sort());
  for (const [id, { at }] of saved) at.forEach((value, i) => expect(value).toBeCloseTo(world.get(id)!.at[i]!, 1));
  await rm(root, { recursive: true });
});
