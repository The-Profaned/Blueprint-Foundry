import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { blueprintIO, inGameOrder } from '../../src/blueprint/io';
import { withUpdatedHeader } from '../../src/blueprint/costs';
import { addSpline } from '../../src/editor/connect';
import { PartLibrary } from '../../src/editor/library';
import { routeRail } from '../../src/editor/routes';
import { pointsAlong } from '../../src/rules/onLine';
import { Session } from './session';

vi.mock('../../src/rules/onLine', { spy: true });

it('knows which upgraded part is which without comparing all of them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'unreal-groups-'));
  try {
    const session = new Session(join(root, 'backups'));
    await session.handle({ do: 'new', mark: 3 });
    const library = new PartLibrary();
    library.learnSamples();
    const belt = library.all().find(({ typePath }) => typePath.endsWith('.Build_ConveyorBeltMk1_C'))!;
    const heading = { x: 1, y: 0, z: 0 };
    let piece = session.blueprint;
    for (let i = 0; i < 40; i++) {
      const [y, z] = [(i % 8) * 200, 200 + Math.floor(i / 8) * 200];
      piece = addSpline(piece, belt, routeRail({ position: { x: -300, y, z }, heading }, { position: { x: 300, y, z }, heading }), [undefined, undefined]).blueprint;
    }
    const path = join(root, 'piece.sbp');
    const { sbp, sbpcfg } = blueprintIO.write(inGameOrder(withUpdatedHeader({ ...piece, name: 'piece' })));
    await Promise.all([writeFile(path, sbp), writeFile(`${path}cfg`, sbpcfg)]);
    await session.handle({ do: 'hold', path });
    await session.handle({ do: 'stamp', turns: 0, point: [0, 0, 0], mode: 'Default' });
    expect(await session.handle({ do: 'build' })).toMatchObject({ is: 'changed' });

    vi.mocked(pointsAlong).mockClear();
    expect(await session.handle({ do: 'tier', family: 'belt', mark: 3 })).toMatchObject({ is: 'changed', done: 'Changed 40 parts to Mk.3.' });
    expect(pointsAlong).not.toHaveBeenCalled();

    const aim = { origin: [0, 0, 900], direction: [0, 0, -1], heading: 0, point: [0, 0, 200], part: session.blueprint.objects.find(({ typePath }) => typePath.includes('ConveyorBeltMk3'))!.instanceName };
    await session.handle({ do: 'hands', action: { type: 'dismantle' }, aim });
    const whole = await session.handle({ do: 'hands', action: { type: 'nextBuildMode' }, aim });
    expect(whole.is === 'hands' && whole.along).toHaveLength(40);
  } finally {
    await rm(root, { recursive: true });
  }
});
