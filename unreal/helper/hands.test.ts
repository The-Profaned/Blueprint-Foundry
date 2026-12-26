import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../../src/blueprint/io';
import { swatchPath } from '../../src/blueprint/swatches';
import { catalog } from '../../src/catalog';
import { solidOf } from '../../src/rules';
import { distance } from '../../src/editor/math';
import { allWirePoints, removeParts } from '../../src/editor/operations';
import type { HandsAction, HandsAim, HandsReply } from './hands';
import { Session, type Change, type Placed, type Reply } from './session';

const FIXTURES = join(import.meta.dirname, '../../src/blueprint/fixtures');
const FOUNDATION = '/Game/FactoryGame/Buildable/Building/Foundation/Build_Foundation_8x4_01.Build_Foundation_8x4_01_C';

let root: string;
let session: Session;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'unreal-hands-'));
  for (const file of await readdir(FIXTURES)) await copyFile(join(FIXTURES, file), join(root, file));
  session = new Session(join(root, 'backups'));
});
afterEach(() => rm(root, { recursive: true }));

const open = async (name: string) =>
  (await session.handle({ do: 'open', path: join(root, `${name}.sbp`) })) as Extract<Reply, { is: 'opened' }>;
const undo = async () => (await session.handle({ do: 'undo' })) as Extract<Reply, { is: 'changed' }>;
const hands = async (aim: HandsAim, action?: HandsAction) =>
  (await session.handle({ do: 'hands', aim, ...(action && { action }) })) as HandsReply;
const choose = (typePath: string): HandsAction => ({ type: 'choose', item: { kind: 'part', typePath } });
const costOf = (typePath: string, times = 1) =>
  catalog.get(typePath)!.cost!.map(({ itemPath, amount }) => ({ itemPath, amount: amount * times }));
const PRIMARY: HandsAction = { type: 'primary' };

/** Looks steeply down at a point from 10 m above, facing +X. */
function at(x: number, y: number, z = 0, more: Partial<HandsAim> = {}): HandsAim {
  const size = Math.hypot(100, 1000);
  return { origin: [x - 100, y, z + 1000], direction: [100 / size, 0, -1000 / size], point: [x, y, z], heading: 0, ...more };
}

const ofType = (parts: Placed[], name: string) => parts.filter(({ type }) => type.endsWith(`.Build_${name}_C`));

/** Saving gives the very bytes that were opened. */
async function expectUntouched(name: string) {
  await session.handle({ do: 'save', path: join(root, 'after.sbp'), replace: true });
  for (const type of ['sbp', 'sbpcfg'])
    expect(await readFile(join(root, `after.${type}`))).toEqual(await readFile(join(root, `${name}.${type}`)));
}

describe('building by hand', () => {
  it.each(['Foundation_8x1_01', 'Flat_Frame_01', 'Ramp_8x2_01'])('tells the top, underside and side of a %s by the way the surface faces', async (name) => {
    const typed = (part: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${part}_C`))!.typePath;
    await session.handle({ do: 'new', mark: 3 });
    await hands(at(0, 0, 400), choose(typed(name)));
    const { change } = await hands(at(0, 0, 400), PRIMARY);
    const { id, at: [, , middle = 0] } = change!.added[0]!;
    const { min, max } = solidOf(typed(name))!;
    const faces = [
      { normal: [0, 0, 1], place: (d: number) => [150, 90, middle + max.z - d] },
      { normal: [0, 0, -1], place: (d: number) => [150, 90, middle + min.z + d] },
      { normal: [1, 0, 0], place: (d: number) => [max.x - d, 90, middle] },
    ];
    // The top of a ramp is a slope.
    if (name.startsWith('Ramp')) faces.shift();
    for (const part of ['Foundation_8x1_01', 'StandaloneWidgetSign_Medium', 'CeilingLight', 'ConveyorBeltMk1', 'PowerLine'].map(typed)) {
      await hands(at(0, 0), choose(part));
      for (const { normal, place } of faces) {
        const look = async (d: number) => {
          const [x, y, z] = place(d) as [number, number, number];
          const { state, issues, ghosts } = await hands(at(x, y, z, { part: id, normal }));
          return { state, issues, types: ghosts.map(({ type }) => type), at: ghosts[0]?.at.map((value) => Math.round(value)) };
        };
        const plain = await look(0);
        // The game's own shapes lie this much inside or outside the structural size.
        for (const d of normal[2] ? [-4.4, 2, 5] : [2]) expect(await look(d)).toEqual(plain);
      }
    }
  });

  it('sets a valve on a pipe, turns it around the pipe, and cuts the pipe with the second click', async () => {
    const valve = '/Game/FactoryGame/Buildable/Factory/PipeValve/Build_Valve.Build_Valve_C';
    const file = (type: string) => join(root, `Refinery pair.${type}`);
    const full = blueprintIO.read({ name: 'pipe', sbp: await readFile(file('sbp')), sbpcfg: await readFile(file('sbpcfg')) });
    // The level one between the refineries, at x 0 and 375 up.
    const pipe = getParts(full).find((part) => /PipelineMK2/.test(part.typePath) && part.properties.mSplineData.values.length === 2)!.instanceName;
    const others = getParts(full).map(({ instanceName }) => instanceName).filter((id) => id !== pipe);
    const { sbp, sbpcfg } = blueprintIO.write(removeParts(full, new Set(others)));
    await Promise.all([writeFile(join(root, 'pipe.sbp'), sbp), writeFile(join(root, 'pipe.sbpcfg'), sbpcfg)]);
    await open('pipe');
    const on = at(10, 180, 430, { part: pipe });
    const aimed = await hands(on, choose(valve));
    expect(aimed.issues).toEqual([]);
    expect(aimed.ghosts[0]!.at).toEqual(expect.arrayContaining([expect.closeTo(0, 1), expect.closeTo(180, 1), expect.closeTo(375, 1)]));
    const set = await hands(on, PRIMARY);
    expect(set).toMatchObject({ started: true, hint: expect.stringContaining('around the pipe') });
    expect(set.change).toBeUndefined();
    const turned = await hands(on, { type: 'rotate', steps: 1 });
    expect(turned.ghosts[0]!.at.slice(0, 3)).toEqual(set.ghosts[0]!.at.slice(0, 3));
    expect(turned.ghosts[0]!.at).not.toEqual(set.ghosts[0]!.at);
    const { change } = await hands(on, PRIMARY);
    expect(change!.removed).toEqual([pipe]);
    expect(ofType(change!.added, 'Valve')).toHaveLength(1);
    expect(ofType(change!.added, 'PipelineMK2_NoIndicator')).toHaveLength(2);
    await undo();
    await expectUntouched('pipe');
  });

  it('takes the lift version of a splitter where it points at a lift, and the usual one elsewhere', async () => {
    const className = (name: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;
    const splitter = className('ConveyorAttachmentSplitter');
    await open('2Belt Platform');
    await hands(at(1200, 1200), choose(className('ConveyorLiftMk1')));
    await hands(at(1200, 1200), PRIMARY);
    const { change } = await hands({ origin: [200, 1200, 1100], direction: [1, 0, 0], heading: 0 }, PRIMARY);
    const [lift] = ofType(change!.added, 'ConveyorLiftMk1');
    const shaft: HandsAim = { origin: [200, 1200, 600], direction: [1, 0, 0], point: [1150, 1200, 600], part: lift!.id, heading: 0 };
    const aimed = await hands(shaft, choose(splitter));
    expect(aimed).toMatchObject({ type: splitter, issues: [], state: 'valid' });
    expect(aimed.ghosts[0]).toMatchObject({ type: expect.stringMatching(/SplitterLift_C$/) });
    expect(aimed.ghosts[0]!.at.slice(0, 3)).toEqual([1200, 1200, 600]);
    expect((await hands(at(400, 1200))).ghosts[0]!.type).toBe(splitter);
    await hands(shaft);
    const placed = (await hands(shaft, PRIMARY)).change!;
    expect(placed.removed).toEqual([lift!.id]);
    expect(ofType(placed.added, 'ConveyorLiftMk1')).toHaveLength(2);
    const [built] = ofType(placed.added, 'ConveyorAttachmentSplitterLift');
    // The middle button takes the usual one.
    await hands(shaft, { type: 'putAway' });
    expect(await hands({ ...shaft, part: built!.id }, { type: 'sample' })).toMatchObject({ mode: 'build', type: splitter });
    await undo();
    await undo();
    await expectUntouched('2Belt Platform');
  });

  it('keeps the rules of a smart splitter that is copied from a lift', async () => {
    const className = (name: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;
    await session.handle({ do: 'new', mark: 1 });
    await hands(at(1200, 1200), choose(className('ConveyorLiftMk1')));
    await hands(at(1200, 1200), PRIMARY);
    const { change } = await hands({ origin: [200, 1200, 1100], direction: [1, 0, 0], heading: 0 }, PRIMARY);
    const shaft: HandsAim = { origin: [200, 1200, 600], direction: [1, 0, 0], point: [1150, 1200, 600], part: ofType(change!.added, 'ConveyorLiftMk1')[0]!.id, heading: 0 };
    await hands(shaft, choose(className('ConveyorAttachmentSplitterSmart')));
    const [onLift] = ofType((await hands(shaft, PRIMARY)).change!.added, 'ConveyorAttachmentSplitterSmartLift');
    const { rules } = (await session.handle({ do: 'catalog' })) as Extract<Reply, { is: 'catalog' }>;
    await session.handle({ do: 'splitter', ids: [onLift!.id], output: 2, items: [rules[3]!.path] });
    const outputs = async (id: string) => ((await session.handle({ do: 'machine', id })) as Extract<Reply, { is: 'machine' }>).splitter!.outputs;
    await hands({ ...shaft, part: onLift!.id }, { type: 'sample' });
    const [onFloor] = ofType((await hands(at(400, 400), PRIMARY)).change!.added, 'ConveyorAttachmentSplitterSmart');
    expect(await outputs(onFloor!.id)).toEqual(await outputs(onLift!.id));
    expect(await outputs(onFloor!.id)).toContainEqual({ output: 2, side: 'Left', items: [rules[3]!.path] });
  });

  it('slopes a railing with the ramp it stands on, keeps its paint, and puts the level one in hand when it is copied', async () => {
    const className = (name: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;
    const fence = className('Fence_01');
    await session.handle({ do: 'new', mark: 1 });
    const before = await hands(at(1200, 1200), choose(className('Ramp_8x2_01')));
    const [x, y, z] = before.ghosts[0]!.at as [number, number, number];
    const [ramp] = ofType((await hands(at(1200, 1200), PRIMARY)).change!.added, 'Ramp_8x2_01');
    const side = at(x, y + 390, z, { part: ramp!.id });
    const shown = await hands(side, choose(fence));
    expect(shown).toMatchObject({ type: fence, issues: [], state: 'valid', cost: costOf(fence) });
    const [built] = (await hands(side, PRIMARY)).change!.added;
    expect(built).toMatchObject({ type: shown.ghosts[0]!.type, at: shown.ghosts[0]!.at });
    expect(built!.type).toMatch(/Build_FenceRamp_8x2_[LR]_C$/);

    await hands(side, { type: 'rotate', steps: 1 });
    const other = at(x, y - 390, z, { part: ramp!.id });
    expect((await hands(other)).ghosts[0]!.type).toMatch(/Build_FenceRamp_8x2_[LR]_C$/);

    const id = (await hands(side)).ghosts[0]!.swatch!.replace(/Slot0/g, 'Slot4');
    await hands({ ...side, part: built!.id }, { type: 'choose', item: { kind: 'swatch', id } });
    const { swatch } = (await hands({ ...side, part: built!.id }, PRIMARY)).change!.added[0]!;
    expect(await hands({ ...side, part: built!.id }, { type: 'sample' })).toMatchObject({ mode: 'build', type: fence });
    expect((await hands(other)).ghosts[0]).toMatchObject({ swatch });
    expect((await hands(at(400, 400))).ghosts[0]).toMatchObject({ type: fence, swatch });
  });

  it('places a foundation where its hologram is', async () => {
    await open('2Belt Platform');
    const shown = await hands(at(1200, 1200), choose(FOUNDATION));
    expect(shown).toMatchObject({ mode: 'build', type: FOUNDATION, state: 'valid', issues: [], started: false, cost: costOf(FOUNDATION) });
    expect(shown.ghosts).toHaveLength(1);
    expect(shown.shapes[shown.ghosts[0]!.shape]).toBeDefined();
    const placed = await hands(at(1200, 1200), PRIMARY);
    const { added, removed } = placed.change as Change;
    expect(removed).toEqual([]);
    expect(added).toMatchObject([{ type: FOUNDATION, at: shown.ghosts[0]!.at }]);
    // The same place is taken now.
    expect(placed).toMatchObject({ state: 'blocked', cost: costOf(FOUNDATION) });
    expect((await hands(at(1200, 1200), PRIMARY)).change).toBeUndefined();

    expect((await undo()).removed).toEqual([added[0]!.id]);
    await expectUntouched('2Belt Platform');
  });

  it('shows a floor hole as long as the floor is thick', async () => {
    await open('2-3 Balancer');
    const { change } = await hands(at(-1200, 1200), choose(FOUNDATION)).then(() => hands(at(-1200, 1200), PRIMARY));
    const [floor] = change!.added;
    const over = at(floor!.at[0]!, floor!.at[1]!, 400, { part: floor!.id });
    const hole = '/Game/FactoryGame/Buildable/Factory/FoundationPassthrough/Build_FoundationPassthrough_Lift.Build_FoundationPassthrough_Lift_C';
    const { ghosts, state } = await hands(over, choose(hole));
    expect(state).toBe('valid');
    const built = (await hands(over, PRIMARY)).change!.added;
    expect(ghosts.map(({ shape }) => shape)).toEqual(built.map(({ shape }) => shape));
    expect(ghosts[0]!.shape).toContain('|400|');
  });

  it('saves how far down the ground under each foot of a machine is, for its legs', async () => {
    const smelter = '/Game/FactoryGame/Buildable/Factory/SmelterMk1/Build_SmelterMk1.Build_SmelterMk1_C';
    await session.handle({ do: 'new', mark: 1 });
    const place = (await hands(at(0, 0), choose(smelter))).ghosts[0]!.at;
    const feet = [[2, -100], [3, 50]] as [number, number][];
    const { change } = (await session.handle({ do: 'hands', aim: at(0, 0), action: PRIMARY, feet: [{ at: place, feet }] })) as HandsReply;
    expect(change!.added.map((part) => part.feet)).toEqual([feet]);
    // The pointer has moved on since, so what was measured is of another place.
    const next = (await session.handle({ do: 'hands', aim: at(0, 1000), action: PRIMARY, feet: [{ at: place, feet }] })) as HandsReply;
    expect(next.change!.added.map((part) => part.feet)).toEqual([undefined]);
    await session.handle({ do: 'save', path: join(root, 'legs.sbp') });
    expect((await open('legs')).added.map((part) => part.feet)).toEqual([feet, undefined]);
  });
  it('places a row with two clicks, as one step to undo', async () => {
    await open('2Belt Platform');
    await hands(at(-1200, 1200), choose(FOUNDATION));
    expect(await hands(at(-1200, 1200), { type: 'nextBuildMode' })).toMatchObject({ buildMode: 1, buildModes: ['Default', 'Zoop', 'Vertical'] });
    const started = await hands(at(-1200, 1200), PRIMARY);
    expect(started).toMatchObject({ started: true, cost: costOf(FOUNDATION) });
    expect(started.change).toBeUndefined();

    const row = await hands(at(1200, 1200));
    expect(row.ghosts.map(({ at: [x] }) => x)).toEqual([-1200, -400, 400, 1200]);
    expect(row).toMatchObject({ state: 'valid', cost: costOf(FOUNDATION, 4) });
    const placed = await hands(at(1200, 1200), PRIMARY);
    expect(placed.change!.added.map(({ at }) => at)).toEqual(row.ghosts.map(({ at }) => at));
    expect(placed.started).toBe(false);

    expect((await undo()).removed).toHaveLength(4);
    await expectUntouched('2Belt Platform');
  });

  it('stacks in Vertical, and remembers the build mode of each part', async () => {
    const pipe = '/Game/FactoryGame/Buildable/Factory/Pipeline/Build_Pipeline.Build_Pipeline_C';
    const hyper = '/Game/FactoryGame/Buildable/Factory/PipeHyper/Build_PipeHyper.Build_PipeHyper_C';
    await open('2Belt Platform');
    await hands(at(1200, 1200), choose(FOUNDATION));
    // One step back from the first is the last.
    expect(await hands(at(1200, 1200), { type: 'nextBuildMode', steps: -1 })).toMatchObject({ buildMode: 2 });
    const [x, y, z] = (await hands(at(1200, 1200), PRIMARY)).ghosts[0]!.at as [number, number, number];
    const stack = (await hands(at(x, y, z + 700))).ghosts.map((ghost) => ghost.at.slice(0, 3));
    expect(stack).toEqual([[x, y, z], [x, y, z + 400], [x, y, z + 800]]);

    expect(await hands(at(1200, 1200), choose(pipe))).toMatchObject({ buildMode: 0, started: false });
    await hands(at(1200, 1200), { type: 'nextBuildMode', steps: -1 });
    const { buildMode, buildModes } = await hands(at(1200, 1200), { type: 'nextBuildMode', steps: -1 });
    expect(buildModes[buildMode]).toBe('Curve');
    expect(await hands(at(1200, 1200), choose(FOUNDATION))).toMatchObject({ buildMode: 2 });
    expect(await hands(at(1200, 1200), choose(hyper))).toMatchObject({ buildMode });
  });

  it('switches to the next part in the group, and lists the others for the wheel', async () => {
    const quick = async (material?: string) =>
      (await session.handle({ do: 'quick', ...(material && { material }) })) as Extract<Reply, { is: 'quick' }>;
    await open('2Belt Platform');
    expect(await quick()).toEqual({ is: 'quick', groups: [] });
    await hands(at(1200, 1200), choose(FOUNDATION));
    const wheel = await quick();
    expect(wheel).toMatchObject({ material: 'FICSIT Foundation', next: 'Concrete Foundation', previous: 'Asphalt Foundation' });
    const group = wheel.groups.find((entries) => entries.some(({ type }) => type === FOUNDATION))!;
    const concrete = await quick(wheel.next);
    expect(concrete).toMatchObject({ material: 'Concrete Foundation', previous: 'FICSIT Foundation' });
    expect(concrete.groups[0]!.every(({ type, name }) => type.includes('Concrete') && name)).toBe(true);

    const { type } = group[(group.findIndex((entry) => entry.type === FOUNDATION) + 1) % group.length]!;
    const switched = await hands(at(1200, 1200), { type: 'quickSwitch' });
    expect(switched).toMatchObject({ mode: 'build', type, ghosts: [{ type }] });
    await hands(at(0, 0), { type: 'choose', item: { kind: 'swatch', id: 'material:Tar Roof' } });
    expect((await quick()).groups[0]).toContainEqual({ type: 'material:Metal Roof', name: 'Metal Roof' });
  });

  it('places nothing of a row when one part in it is blocked', async () => {
    await open('2Belt Platform');
    await hands(at(400, 1200), choose(FOUNDATION));
    expect((await hands(at(400, 1200), PRIMARY)).change).toBeDefined();
    await hands(at(-1200, 1200), { type: 'nextBuildMode' });
    await hands(at(-1200, 1200), PRIMARY);
    const row = await hands(at(1200, 1200));
    expect(row.ghosts).toHaveLength(4);
    expect(row.state).toBe('blocked');
    expect((await hands(at(1200, 1200), PRIMARY)).change).toBeUndefined();
  });

  it('nudges a locked hologram along the nearest axis, and places it there', async () => {
    await open('2Belt Platform');
    const shown = await hands(at(800, 800), choose(FOUNDATION));
    const [x, y, z] = shown.ghosts[0]!.at as [number, number, number];
    const nudged = await hands(at(800, 800), { type: 'nudge', right: 0, forward: 100, up: 0 });
    expect(nudged).toMatchObject({ locked: false, ghosts: [{ at: shown.ghosts[0]!.at }] });
    await hands(at(800, 800), { type: 'toggleLock' });
    // Facing +Y, more or less, so forward is +Y and right is -X.
    await hands(at(800, 800, 0, { heading: 80 }), { type: 'nudge', right: 0, forward: 100, up: 0 });
    await hands(at(800, 800, 0, { heading: 80 }), { type: 'nudge', right: 50, forward: 0, up: 100 });
    // Looking elsewhere leaves it where it is.
    const locked = await hands(at(-400, 0));
    expect(locked).toMatchObject({ locked: true, state: 'valid' });
    expect(locked.ghosts[0]!.at.slice(0, 3)).toEqual([x - 50, y + 100, z + 100]);
    const { change, locked: isLocked } = await hands(at(-400, 0), PRIMARY);
    expect(change!.added[0]!.at).toEqual(locked.ghosts[0]!.at);
    expect(isLocked).toBe(false);
  });

  it('samples a machine with its recipe, clock speed and paint', async () => {
    const { added } = await open('Smelter row');
    const smelter = ofType(added, 'SmelterMk1')[0]!;
    const [x, y, z] = smelter.at as [number, number, number];
    const sampled = await hands(at(x, y, z, { part: smelter.id }), { type: 'sample' });
    expect(sampled).toMatchObject({ mode: 'build', type: smelter.type });
    const { change } = await hands(at(0, -1000), PRIMARY);
    await session.handle({ do: 'save', path: join(root, 'after.sbp'), replace: true });
    const [sbp, sbpcfg] = await Promise.all(['sbp', 'sbpcfg'].map((type) => readFile(join(root, `after.${type}`))));
    const { objects } = blueprintIO.read({ name: 'after', sbp: sbp!, sbpcfg: sbpcfg! });
    const [from, to] = [smelter.id, change!.added[0]!.id].map(
      (id) => objects.find(({ instanceName }) => instanceName === id)!.properties,
    );
    for (const name of ['mCurrentRecipe', 'mPendingPotential', 'mCustomizationData']) {
      expect(from![name]).toBeDefined();
      expect(to![name]).toEqual(from![name]);
    }
  });

  it('samples only the settings or only the paint when the options say so', async () => {
    const { added } = await open('Smelter row');
    const [smelter, other] = ofType(added, 'SmelterMk1') as [Placed, Placed];
    const on = ({ id, at: [x, y, z] }: Placed) => at(x!, y!, z!, { part: id });
    await hands(on(smelter), { type: 'choose', item: { kind: 'swatch', id: swatchPath('Slot5') } });
    await hands(on(smelter), PRIMARY);
    await hands(on(other), { type: 'newSwatch', group: 'factory', swatch: swatchPath('Slot7') });
    const build = async (action: HandsAction) => {
      await hands(on(smelter), action);
      const { change } = await hands(at(0, -1000), PRIMARY);
      const { properties } = session.blueprint.objects.find(({ instanceName }) => instanceName === change!.added[0]!.id)!;
      await undo();
      return properties;
    };
    const slot = (properties: any) => [properties.mCustomizationData.value.properties.SwatchDesc.value.pathName, properties.mColorSlot?.value.value];
    const both = await build({ type: 'sample' });
    expect(both.mCurrentRecipe).toBeDefined();
    expect(slot(both)).toEqual([swatchPath('Slot5'), 5]);
    const settings = await build({ type: 'sample', colors: false });
    expect(settings.mCurrentRecipe).toEqual(both.mCurrentRecipe);
    expect(slot(settings)).toEqual([swatchPath('Slot7'), 7]);
    const colors = await build({ type: 'sample', settings: false });
    expect(colors.mCurrentRecipe).toBeUndefined();
    expect(slot(colors)).toEqual([swatchPath('Slot5'), 5]);
    const neither = await build({ type: 'sample', settings: false, colors: false });
    expect(neither.mCurrentRecipe).toBeUndefined();
    expect(slot(neither)).toEqual([swatchPath('Slot7'), 7]);
  });

  it('dismantles what is marked, of one kind, as one step to undo', async () => {
    const { added } = await open('Smelter row');
    const smelters = ofType(added, 'SmelterMk1');
    const [splitter] = ofType(added, 'ConveyorAttachmentSplitter');
    const on = ({ id }: Placed) => at(0, 0, 0, { part: id });
    const both = ({ id }: Placed) => at(0, 0, 0, { part: id, multi: true });
    await hands(on(smelters[0]!), { type: 'dismantle' });
    expect((await hands(on(splitter!))).cost).toEqual(costOf(splitter!.type));
    expect(await hands(on(smelters[0]!), { type: 'toggleFilter' })).toMatchObject({ onlyType: smelters[0]!.type });
    expect(await hands(on(smelters[0]!), { type: 'toggleFilter' })).toMatchObject({ message: 'The filter is off.' });
    await hands(on(smelters[0]!), { type: 'toggleFilter' });
    expect(await hands(on(splitter!))).toMatchObject({ cost: [], skips: true });
    for (const part of [smelters[0]!, splitter!, smelters[1]!]) await hands(both(part));
    const marked = await hands(at(0, 0));
    expect(marked.marked).toEqual([smelters[0]!.id, smelters[1]!.id]);
    // The power lines at them come down too, and are paid back.
    const total = async () => new Map(((await session.handle({ do: 'about' })) as Extract<Reply, { is: 'about' }>).cost.map(({ itemPath, amount }) => [itemPath, amount]));
    const before = await total();

    const { change, marked: left } = await hands(at(0, 0), PRIMARY);
    expect([...change!.removed].sort()).toEqual([...marked.along].sort());
    expect(marked.along.filter((id) => id.includes('PowerLine')).length).toBeGreaterThan(0);
    const after = await total();
    for (const { itemPath, amount } of marked.cost) expect([itemPath, amount]).toEqual([itemPath, before.get(itemPath)! - (after.get(itemPath) ?? 0)]);
    expect(marked.cost).toHaveLength(3);
    expect(change!.removed).not.toContain(splitter!.id);
    expect(left).toEqual([]);
    await undo();
    await expectUntouched('Smelter row');
  });

  it('drops a mark when undo takes the part away', async () => {
    await open('2Belt Platform');
    await hands(at(1200, 1200), choose(FOUNDATION));
    const { change } = await hands(at(1200, 1200), PRIMARY);
    const aim = at(1200, 1200, 0, { part: change!.added[0]!.id });
    await hands(aim, { type: 'dismantle' });
    expect((await hands({ ...aim, multi: true })).marked).toHaveLength(1);
    await hands(aim);
    await undo();
    expect(await hands(aim)).toMatchObject({ marked: [], cost: [] });
  });

  it('marks nothing when Ctrl is held for undo', async () => {
    const { added } = await open('2Belt Platform');
    await hands(at(1200, 1200), choose(FOUNDATION));
    await hands(at(1200, 1200), PRIMARY);
    const [one, other] = [added[0]!, added[1]!].map(({ id }) => at(0, 0, 0, { part: id }));
    await hands(one!, { type: 'dismantle' });
    expect((await hands({ ...one!, multi: true })).marked).toHaveLength(1);
    await undo();
    expect((await hands({ ...one!, multi: true })).marked).toEqual([]);
    expect((await hands({ ...other!, multi: true })).marked).toEqual([]);
    await hands(other!);
    expect((await hands({ ...other!, multi: true })).marked).toHaveLength(1);
  });

  it('paints one kind of part', async () => {
    const { added } = await open('Smelter row');
    const smelter = ofType(added, 'SmelterMk1')[0]!;
    const splitter = ofType(added, 'ConveyorAttachmentSplitter')[0]!;
    const on = (part: Placed) => at(0, 0, 0, { part: part.id });
    const id = '/Game/FactoryGame/Buildable/-Shared/Customization/Swatches/SwatchDesc_Slot5.SwatchDesc_Slot5_C';
    expect(await hands(on(smelter), { type: 'choose', item: { kind: 'swatch', id } })).toMatchObject({
      mode: 'customize', swatch: id, name: 'Swatch 5', alike: [], cost: [],
    });
    expect((await hands(on(smelter), { type: 'toggleFilter' })).onlyType).toBe(smelter.type);
    expect((await hands(on(splitter), PRIMARY)).change).toBeUndefined();
    const painted = await hands(on(smelter), PRIMARY);
    expect(painted).toMatchObject({ alike: [smelter.id], message: 'Painted with Swatch 5.' });
    // The same frame again says nothing twice.
    const again = await hands(on(smelter));
    expect([again.message, again.change, again.shapes]).toEqual([undefined, undefined, {}]);
    await undo();
    await expectUntouched('Smelter row');
  });

  it('draws a belt with two clicks, and shows it on the way', async () => {
    const belt = '/Game/FactoryGame/Buildable/Factory/ConveyorBeltMk1/Build_ConveyorBeltMk1.Build_ConveyorBeltMk1_C';
    await open('2Belt Platform');
    expect((await hands(at(-800, 1200), choose(belt))).started).toBe(false);
    // On a bare floor, the first click sets the place and the second the height of the pole.
    expect(await hands(at(-800, 1200), PRIMARY)).not.toHaveProperty('length');
    expect(await hands(at(-800, 1200), PRIMARY)).toMatchObject({ started: true });
    const shown = await hands(at(400, 1200));
    expect(shown.state).not.toBe('blocked');
    expect(shown.length).toBeCloseTo(1200, -1);
    const ghost = shown.ghosts.find(({ type }) => type === belt)!;
    expect(ghost).toBeDefined();
    expect(shown.shapes[ghost.shape]!.length).toBeGreaterThan(0);
    expect(shown.cost.length).toBeGreaterThan(0);
    // The shape comes again only when it changes.
    expect((await hands(at(400, 1200, 0, { heading: 1 }))).shapes).toEqual({});
    expect(Object.keys((await hands(at(800, 1200))).shapes)).toContain(ghost.shape);

    await hands(at(400, 1200), PRIMARY);
    const { change } = await hands(at(400, 1200), PRIMARY);
    expect(ofType(change!.added, 'ConveyorBeltMk1')).toHaveLength(1);
    await undo();
    await expectUntouched('2Belt Platform');
  });
});

describe('building with Ctrl held', () => {
  const smelter = '/Game/FactoryGame/Buildable/Factory/SmelterMk1/Build_SmelterMk1.Build_SmelterMk1_C';

  it('turns a foundation in steps of 5 degrees, and by whole steps without it', async () => {
    await open('2Belt Platform');
    await hands(at(1200, 1200), choose(FOUNDATION));
    const yaw = ({ ghosts: [ghost] }: HandsReply) => {
      const [, , , , , z = 0, w = 1] = ghost!.at;
      return Math.round((Math.atan2(z, w) * 360) / Math.PI);
    };
    const straight = yaw(await hands(at(1200, 1200, 0, { fine: true })));
    expect(yaw(await hands(at(1200, 1200, 0, { fine: true }), { type: 'rotate', steps: 1 })) - straight).toBe(5);
    // Letting go of Ctrl keeps the turn, and the usual step is 45 degrees.
    expect(yaw(await hands(at(1200, 1200), { type: 'rotate', steps: 1 })) - straight).toBe(50);
  });

  it('turns a wall around with one notch on every edge of a foundation', async () => {
    await open('2Belt Platform');
    const placed = await hands(at(1200, 1200), choose(FOUNDATION));
    const [x = 0, y = 0, z = 0] = placed.ghosts[0]!.at;
    const [{ id }] = ((await hands(at(1200, 1200), PRIMARY)).change as Change).added as [Placed];
    const turn = ({ ghosts: [ghost] }: HandsReply) => (Math.atan2(ghost!.at[5]!, ghost!.at[6]!) * 360) / Math.PI;
    for (const [right, forward] of [[1, 0], [0, 1], [-1, 0], [0, -1]] as const) {
      const edge = at(x + right * 390, y + forward * 390, z, { part: id });
      const before = await hands(edge, choose(FOUNDATION.replaceAll('Foundation', 'Wall')));
      const after = await hands(edge, { type: 'rotate', steps: 1 });
      expect(after.ghosts[0]!.at.slice(0, 3)).toEqual(before.ghosts[0]!.at.slice(0, 3));
      expect(Math.cos(((turn(after) - turn(before)) * Math.PI) / 180)).toBeCloseTo(-1);
      await hands(edge, { type: 'rotate', steps: 1 });
    }
  });

  it('lines a machine up with the others, and keeps to the grid without it', async () => {
    const { added } = await open('Smelter row');
    const [first] = added.filter(({ type }) => type === smelter);
    const [x = 0, y = 0, z = 0] = first!.at;
    // Away from the middle of the room, and a little aside of the first smelter.
    const aim = at(x + 30, y > 0 ? y - 1400 : y + 1400, z, { fine: true });
    const { ghosts, guides } = await hands(aim, choose(smelter));
    expect(guides.length).toBeGreaterThan(0);
    expect(guides[0]!.line).toHaveLength(6);
    expect(ghosts).toHaveLength(1);
    expect((await hands({ ...aim, fine: false })).guides).toEqual([]);
  });
});

describe('parts that go on something', () => {
  const path = (folder: string, name: string) => `/Game/FactoryGame/Buildable/${folder}/Build_${name}.Build_${name}_C`;

  it('says what is missing, and builds them where it is there', async () => {
    await open('2-3 Balancer');
    const walls = 'Must snap to a Wall or similar!';
    for (const [type, why] of [
      [path('Factory/ConveyorPoleWall', 'ConveyorPoleWall'), walls],
      [path('Factory/PowerPoleWall', 'PowerPoleWall'), walls],
      [path('Factory/ConveyorPoleWall', 'ConveyorCeilingAttachment'), 'Must be built on a ceiling!'],
    ] as const) {
      expect(await hands(at(1200, 1200), choose(type))).toMatchObject({ type, state: 'blocked', issues: [why] });
    }

    // On the side of a foundation it holds, as the game's own settings for it say.
    const placed = await hands(at(-1200, 1200), choose(FOUNDATION));
    const [ghost] = placed.ghosts;
    const { change } = await hands(at(-1200, 1200), PRIMARY);
    const [id] = (change as Change).added.map((part) => part.id);
    const [x, y] = ghost!.at;
    const side: HandsAim = { origin: [x! + 1400, y!, 200], direction: [-1, 0, 0], point: [x! + 400, y!, 200], part: id, heading: 0 };
    expect(await hands(side, choose(path('Factory/PowerPoleWall', 'PowerPoleWall')))).toMatchObject({ state: 'valid', issues: [] });
  });
});

describe('parts with a second click', () => {
  const path = (folder: string, name: string) => `/Game/FactoryGame/Buildable/${folder}/Build_${name}.Build_${name}_C`;
  /** The stops of the elevator last read by `saved`. */
  let names: string[] = [];
  const saved = async (id: string) => {
    await session.handle({ do: 'save', path: join(root, 'after.sbp'), replace: true });
    const [sbp, sbpcfg] = await Promise.all(['sbp', 'sbpcfg'].map(async (end) => new Uint8Array(await readFile(join(root, `after.${end}`)))));
    const part = blueprintIO.read({ name: 'after', sbp: sbp!, sbpcfg: sbpcfg! }).objects.find(({ instanceName }) => instanceName === id)!;
    names = ((part.properties as any).mFloorStopInfos?.values ?? []).map(({ properties }: any) => properties.FloorName.value);
    return Object.fromEntries(Object.entries(part.properties).map(([name, property]) => [name, (property as { value?: unknown }).value]));
  };
  /** Level, at a height over the part. */
  const looking = (z: number): HandsAim => ({ origin: [700, 1200, z], direction: [1, 0, 0], heading: 0 });

  it.each([
    [path('Factory/ConveyorPole', 'ConveyorPole'), 520, { mHeight: 500, mSelectedPoleVersion: 2 }],
    [path('Factory/PipelineSupport', 'PipelineSupport'), 5000, { mHeight: 475, mSelectedPoleVersion: 3 }],
    [path('Building/Ladder', 'Ladder'), 650, { mNumSegments: 3 }],
  ])('sets how high %s is by looking', async (type, z, expected) => {
    await open('2-3 Balancer');
    const first = await hands(at(1200, 1200), choose(type));
    expect(first).toMatchObject({ state: 'valid', started: false });
    expect((await hands(at(1200, 1200), PRIMARY)).change).toBeUndefined();
    const second = await hands(looking(z));
    expect(second).toMatchObject({ started: true, state: 'valid', ghosts: [{ at: first.ghosts[0]!.at }] });
    // Right click takes it up again.
    expect(await hands(looking(z), { type: 'cancel' })).toMatchObject({ mode: 'build', started: false });
    await hands(at(1200, 1200), PRIMARY);
    const { change } = await hands(looking(z), PRIMARY);
    expect(await saved((change as Change).added[0]!.id)).toMatchObject(expected);
    await undo();
    await expectUntouched('2-3 Balancer');
  });

  it('tilts a pipe support by looking up or down with Ctrl, and keeps its height', async () => {
    await open('2-3 Balancer');
    await hands(at(1200, 1200), choose(path('Factory/PipelineSupport', 'PipelineSupport')));
    await hands(at(1200, 1200), PRIMARY);
    await hands(looking(275));
    // Up at 45 degrees, along the support and against it.
    const up = (x: number): HandsAim => ({ origin: [1200 - 700 * x, 1200, 0], direction: [x * Math.SQRT1_2, 0, Math.SQRT1_2], heading: 0, fine: true });
    await hands(up(-1));
    const { change } = await hands(up(1), PRIMARY);
    expect(await saved((change as Change).added[0]!.id)).toMatchObject({ mHeight: 275, mVerticalAngle: 45 });
  });

  it('swaps the two without Controlled X Axis Rotation', async () => {
    await open('2-3 Balancer');
    await hands(at(1200, 1200), choose(path('Factory/PipelineSupport', 'PipelineSupport')));
    await hands(at(1200, 1200, 0, { freeTilt: true }), PRIMARY);
    await hands({ ...looking(275), fine: true, freeTilt: true });
    const up: HandsAim = { origin: [500, 1200, 0], direction: [Math.SQRT1_2, 0, Math.SQRT1_2], heading: 0, freeTilt: true };
    const { change } = await hands(up, PRIMARY);
    expect(await saved((change as Change).added[0]!.id)).toMatchObject({ mHeight: 275, mVerticalAngle: 45 });
  });

  it('stays level without that option until the player looks elsewhere', async () => {
    await open('2-3 Balancer');
    const down = at(1200, 1200, 0, { freeTilt: true });
    await hands(down, choose(path('Factory/PipelineSupport', 'PipelineSupport')));
    expect((await hands(down, PRIMARY)).hint).toMatch(/^Look up or down to tilt it, or with Ctrl held to set the height/);
    await hands(down);
    const level = { ...looking(275), freeTilt: true };
    await hands({ ...level, fine: true });
    // Letting go of Ctrl tilts nothing yet either.
    const { change } = await hands(level, PRIMARY);
    const { mHeight, mVerticalAngle } = await saved((change as Change).added[0]!.id) as Record<string, number>;
    expect([mHeight, mVerticalAngle ?? 0]).toEqual([275, 0]);
  });

  it('builds with one click when letting go is the second one', async () => {
    await open('2-3 Balancer');
    await hands(at(1200, 1200), choose(path('Factory/ConveyorPole', 'ConveyorPole')));
    expect((await hands(at(1200, 1200), { type: 'release' })).change).toBeUndefined();
    await hands(at(1200, 1200), PRIMARY);
    const { change } = await hands(looking(520), { type: 'release' });
    expect((change as Change).added).toHaveLength(1);
    expect((await hands(at(1200, 800), { type: 'release' })).change).toBeUndefined();
    // Belts bring a pole of their own, and don't end by letting go.
    await hands(at(1200, 0), choose(path('Factory/ConveyorBeltMk1', 'ConveyorBeltMk1')));
    await hands(at(1200, 0), PRIMARY);
    expect(await hands(at(1200, 0), { type: 'release' })).toMatchObject({ started: true });
    expect((await hands(at(1200, -800), { type: 'release' })).change).toBeUndefined();
  });

  it('turns a machine with the player when they take it, or all the time', async () => {
    await open('2-3 Balancer');
    const constructor = path('Factory/ConstructorMk1', 'ConstructorMk1');
    const facing = async (heading: number, more: Partial<HandsAim>, action?: HandsAction) => {
      const [, , , , , z, w] = (await hands({ ...at(1000, 1000), heading, ...more }, action)).ghosts[0]!.at as number[];
      return Math.round((((2 * Math.atan2(z!, w!) * 180) / Math.PI) + 360) % 360);
    };
    expect(await facing(80, {}, choose(constructor))).toBe(0);
    expect(await facing(80, { facing: 'spawn' })).toBe(90);
    expect(await facing(170, { facing: 'spawn' })).toBe(90);
    expect(await facing(170, { facing: 'always' })).toBe(180);
    expect(await facing(170, { facing: 'always', offset: 90 })).toBe(270);
    expect(await facing(170, { facing: 'always' }, { type: 'rotate', steps: 1 })).toBe(270);
  });

  it('refuses a surface that is too steep, and moves out of the space of others', async () => {
    await open('2-3 Balancer');
    const constructor = path('Factory/ConstructorMk1', 'ConstructorMk1');
    const wall = at(1200, 1200, 0, { normal: [1, 0, 0] });
    expect(await hands(wall, choose(constructor))).toMatchObject({ state: 'blocked', issues: ['Surface is too uneven!'] });
    expect((await hands(at(1000, 1000, 0, { normal: [0, 0, 1] }), PRIMARY)).change!.added).toHaveLength(1);
    expect(await hands(at(700, 1000))).toMatchObject({ state: 'blocked' });
    for (const more of [{ fine: true }, { apart: true }]) expect(await hands(at(700, 1000, 0, more))).not.toMatchObject({ state: 'blocked' });
  });

  it('takes a ladder down from the piece that the first click placed, but not into another ladder', async () => {
    await open('2-3 Balancer');
    const ladder = path('Building/Ladder', 'Ladder');
    await hands(at(1200, 1200), choose('/Game/FactoryGame/Buildable/Building/Wall/Build_Wall_8x4_01.Build_Wall_8x4_01_C'));
    const wall = ((await hands(at(1200, 1200), PRIMARY)).change as Change).added[0]!;
    const [x, y, z] = wall.at as [number, number, number];
    // Two metres up the wall, which leaves room for one more piece below.
    const aim: HandsAim = { origin: [x - 700, y, z + 250], direction: [1, 0, 0], point: [x - 25, y, z + 250], part: wall.id, heading: 0 };
    const down = (height: number): HandsAim => ({ origin: [x - 700, y, height], direction: [1, 0, 0], heading: 0 });
    const first = await hands(aim, choose(ladder));
    expect(first.ghosts[0]!.at[2]).toBe(200);
    await hands(aim, PRIMARY);
    const shown = await hands(down(0));
    expect(shown).toMatchObject({ state: 'valid', hint: expect.stringContaining('now 4 m'), cost: costOf(ladder, 2) });
    expect(shown.ghosts[0]!.at[2]).toBe(0);
    const { change } = await hands(down(0), PRIMARY);
    const [built] = (change as Change).added;
    expect(await saved(built!.id)).toMatchObject({ mNumSegments: 2 });

    // On top of it, there is only the way up.
    const on: HandsAim = { ...aim, point: [built!.at[0]!, built!.at[1]!, 390], part: built!.id };
    expect((await hands(on)).ghosts[0]!.at[2]).toBe(400);
    await hands(on, PRIMARY);
    expect((await hands(down(0))).ghosts[0]!.at[2]).toBe(400);
    expect((await hands(down(790))).cost).toEqual(costOf(ladder, 2));
    await undo();
    await undo();
    await expectUntouched('2-3 Balancer');
  });

  it('sets an angle with the wheel, and charges a ladder by the piece', async () => {
    await open('2-3 Balancer');
    const aim = at(1000, 1000);
    await hands(aim, choose(path('Factory/JumpPad', 'JumpPadAdjustable')));
    await hands(aim, PRIMARY);
    expect((await hands(aim, { type: 'rotate', steps: 3 })).hint).toContain('60°');
    expect((await hands(aim, { type: 'rotate', steps: 30 })).hint).toContain('90°');
    const { change } = await hands(aim, PRIMARY);
    expect(await saved((change as Change).added[0]!.id)).toMatchObject({ mLaunchAngle: 90 });

    const ladder = path('Building/Ladder', 'Ladder');
    await hands(at(1200, -1200), choose(ladder));
    await hands(at(1200, -1200), PRIMARY);
    expect((await hands({ origin: [700, -1200, 610], direction: [1, 0, 0], heading: 0 })).cost).toEqual(costOf(ladder, 3));
  });

  it('stands a sign on a pole of its own, that comes down with it', async () => {
    await open('2-3 Balancer');
    const sign = path('Factory/SignDigital', 'StandaloneWidgetSign_Portrait');
    const pole = path('Factory/SignPole', 'SignPole_Portrait');
    const first = await hands(at(1200, 1200), choose(sign));
    expect(first).toMatchObject({ state: 'valid', ghosts: [{ at: expect.arrayContaining([1200]) }, {}] });
    await hands(at(1200, 1200), PRIMARY);
    expect((await hands(looking(360))).cost).toEqual([...costOf(pole), ...costOf(sign)]);
    const { change } = await hands(looking(360), PRIMARY);
    const added = (change as Change).added;
    const [poleId, signId] = [pole, sign].map((type) => added.find(({ id }) => id.includes(type.split('.')[1]!))!.id);
    expect(await saved(poleId!)).toMatchObject({ mHeight: 350, mSelectedPoleVersion: 1, mPoleScale: { x: 1, y: 1 } });
    expect(added.find(({ id }) => id === signId)!.at.slice(0, 3)).toEqual([1200, 1215, 350]);
    await hands({ ...at(1200, 1215), part: signId! }, { type: 'dismantle' });
    const removed = (await hands({ ...at(1200, 1215), part: signId! }, PRIMARY)).change as Change;
    expect(new Set(removed.removed)).toEqual(new Set([poleId, signId]));

    // Ctrl lays it flat, in one click.
    await hands(at(1200, 1200), choose(sign));
    expect((await hands({ ...at(1200, 1200), fine: true }, PRIMARY)).change).toMatchObject({ added: [{}] });
  });

  it('locks and nudges the pole at the end of a belt', async () => {
    await open('2-3 Balancer');
    await hands(at(1200, -1200), choose(path('Factory/ConveyorBeltMk1', 'ConveyorBeltMk1')));
    const spot = (reply: HandsReply) => reply.ghosts.at(-1)!.at.slice(0, 2);
    const free = spot(await hands(at(1200, -1200)));
    await hands(at(1200, -1200), { type: 'toggleLock' });
    expect(await hands(at(800, -800))).toMatchObject({ locked: true, ghosts: [{ at: expect.arrayContaining(free) }, { at: expect.arrayContaining(free) }] });
    const [x, y] = spot(await hands(at(800, -800), { type: 'nudge', right: 0, forward: 50, up: 0 }));
    expect([x! - free[0]!, y! - free[1]!]).toEqual([50, 0]);
    // Two clicks for the pole and its height, and it is loose again.
    await hands(at(800, -800), PRIMARY);
    const started = await hands(at(800, -800), PRIMARY);
    expect(started).toMatchObject({ locked: false, started: true });
    await hands(at(1200, -400), PRIMARY);
    const { added } = (await hands(at(1200, -400), PRIMARY)).change as Change;
    expect(added.filter(({ type }) => type.includes('ConveyorPole')).map(({ at: [px, py] }) => [px, py])).toContainEqual([x, y]);
    await undo();
    await expectUntouched('2-3 Balancer');
  });

  it('builds a row of signs, each on a pole of its own', async () => {
    await open('2-3 Balancer');
    const [sign, pole] = [path('Factory/SignDigital', 'StandaloneWidgetSign_Medium'), path('Factory/SignPole', 'SignPole_Medium')];
    await hands(at(1200, 1200), choose(sign));
    await hands(at(1200, 1200), { type: 'nextBuildMode' });
    expect(await hands(at(1200, 1200), PRIMARY)).toMatchObject({ started: true, hint: 'Click where the line ends.' });
    const row = await hands(at(800, 1200));
    expect([row.state, row.cost]).toEqual(['valid', [...costOf(pole, 3), ...costOf(sign, 3)]]);
    const { added } = (await hands(at(800, 1200), PRIMARY)).change as Change;
    expect(added.filter(({ type }) => type === sign).map(({ at: [x, y] }) => [x, y])).toEqual([[1200, 1211], [1000, 1211], [800, 1211]]);
    const third = added.filter(({ type }) => type === sign)[2]!.id;
    await hands(at(0, 0, 0, { part: third }), { type: 'dismantle' });
    expect(((await hands(at(0, 0, 0, { part: third }), PRIMARY)).change as Change).removed).toHaveLength(2);
    await undo();
    await undo();
    await expectUntouched('2-3 Balancer');
  });

  it('moves, copies and mirrors an elevator with its stops, and a sign with its pole', async () => {
    await open('2-3 Balancer');
    const types = [path('Factory/Elevator', 'Elevator'), path('Factory/SignDigital', 'StandaloneWidgetSign_Medium')] as const;
    for (const [type, own, y] of [[types[0], 'ElevatorFloorStop', 1100], [types[1], 'SignPole', -1200]] as const) {
      await hands(at(1200, y), choose(type));
      await hands(at(1200, y), PRIMARY);
      // The camera has moved on since the last answer, so the change has to bring the shapes itself.
      const { added, shapes } = (await hands(looking(1200), PRIMARY)).change as Change;
      const size = added.length;
      for (const part of added.filter(({ type: kind }) => kind === type)) {
        if (type === types[0]) expect(Object.keys(shapes)).toContain(part.shape);
        const carry = { do: 'carry' as const, ids: [part.id], held: part.id, turns: 0, point: [-1200, y, 0] };
        expect((await session.handle({ ...carry, copy: true })) as object).toMatchObject({ is: 'carried' });
        const copied = (await session.handle({ do: 'drop' })) as Change;
        expect(copied.added.filter(({ type: kind }) => kind === type || kind.includes(own))).toHaveLength(size);
        await undo();
        const moved = (await session.handle({ do: 'move', ids: [part.id], by: [-400, 0, 0] })) as Change;
        expect(moved.added.map(({ id }) => id).sort()).toEqual(added.map(({ id }) => id).sort());
        await undo();
        const mirrored = (await session.handle({ do: 'mirror', ids: added.map(({ id }) => id), axis: 'x', copy: true, skipBlocked: true })) as Change;
        expect(mirrored.added.length - mirrored.removed.length).toBe(size);
        await undo();
      }
      await undo();
    }
    await expectUntouched('2-3 Balancer');
  });

  it('hands a stop to the elevator that it is put down on', async () => {
    await open('2-3 Balancer');
    const type = path('Factory/Elevator', 'Elevator');
    const shafts: string[] = [];
    let spare = '';
    for (const y of [1100, -1100]) {
      await hands(at(1200, y), choose(type));
      await hands(at(1200, y), PRIMARY);
      const { added } = (await hands(looking(2010), PRIMARY)).change as Change;
      shafts.push(added.find((part) => part.type === type)!.id);
      spare ||= added.find((part) => part.type !== type && part.at[2]! > 0)!.id;
    }
    const stopsOf = async (id: string) => (await saved(id)) && names;
    expect([await stopsOf(shafts[0]!), await stopsOf(shafts[1]!)]).toEqual([['0m', '20m'], ['0m', '20m']]);
    for (const copy of [true, false]) {
      const carried = await session.handle({ do: 'carry', ids: [spare], held: spare, turns: 0, point: [800, -1100, 1010], part: shafts[1]!, copy });
      expect(carried).toMatchObject({ is: 'carried' });
      await session.handle({ do: 'drop' });
      expect(await stopsOf(shafts[1]!)).toEqual(['0m', '10m', '20m']);
      expect(await stopsOf(shafts[0]!)).toEqual(copy ? ['0m', '20m'] : ['0m']);
      await undo();
    }
  });

  it('builds an elevator with two stops, and adds, turns and removes stops', async () => {
    await open('2-3 Balancer');
    const [elevator, stop] = ['Elevator', 'ElevatorFloorStop'].map((name) => path('Factory/Elevator', name)) as [string, string];
    const spot = at(1200, 1100);
    expect(await hands(spot, choose(elevator))).toMatchObject({ state: 'valid', ghosts: [{ type: elevator }, { type: stop }, { type: stop }] });
    await hands(spot, PRIMARY);
    const shown = await hands(looking(1510), { type: 'rotate', steps: 2 });
    expect(shown.hint).toContain('15 m');
    expect(shown.cost).toEqual(expect.arrayContaining([{ itemPath: expect.stringContaining('Silica'), amount: 19 }]));
    const built = (await hands(looking(1510), PRIMARY)).change as Change;
    expect(built.added.map(({ type, at }) => [type, at[2]])).toEqual([[elevator, 0], [stop, 0], [stop, 1500]]);
    const [shaft, , upper] = built.added.map(({ id }) => id) as [string, string, string];
    const stops = async () => (await saved(shaft)) && names;
    expect(await saved(shaft)).toMatchObject({ mHeight: 1900 });
    expect(await stops()).toEqual(['0m', '15m']);

    // One in between, which the shaft then leaves room for.
    const side = (z: number, id: string): HandsAim => ({ origin: [0, 1100, z], direction: [1, 0, 0], point: [800, 1100, z], heading: 0, part: id });
    await hands(side(720, shaft), choose(stop));
    const more = (await hands(side(720, shaft), PRIMARY)).change as Change;
    expect(more.added.find(({ type }) => type === stop)!.at[2]).toBe(700);
    expect(await stops()).toEqual(['0m', '7m', '15m']);

    // Pointing at a stop turns it, unless it already stands that way.
    const place = built.added.find(({ id }) => id === upper)!.at;
    const again = await hands(side(1600, upper));
    const other = again.state === 'blocked' ? await hands(side(1600, upper), { type: 'rotate', steps: 1 }) : again;
    expect(other).toMatchObject({ state: 'valid', replaces: upper, cost: [] });
    const { change } = await hands(side(1600, upper), PRIMARY);
    // The shaft comes along, because it writes the floor's name over the door.
    const { added, removed } = change as Change;
    expect([removed, added.map(({ id }) => id)].map((ids) => [...ids].sort())).toEqual(Array(2).fill([shaft, upper].sort()));
    expect(added.find(({ id }) => id === upper)!.at.slice(0, 3)).toEqual(place.slice(0, 3));
    expect(await hands(side(1600, upper))).toMatchObject({ state: 'blocked', issues: ['Invalid Placement - Floor Stop rotation is identical'] });

    // The walls of a stop belong to it, even though the shaft is just as far out.
    expect((await hands(side(1600, shaft), { type: 'dismantle' })).along).toEqual([upper]);
    expect((await hands(side(550, shaft))).along).toHaveLength(4);
    expect(((await hands(side(550, shaft), PRIMARY)).change as Change).removed).toHaveLength(4);
    for (let i = 0; i < 4; i++) await undo();
    await expectUntouched('2-3 Balancer');
  });
});

describe('taking the place of a placed part', () => {
  const path = (folder: string, name: string) => `/Game/FactoryGame/Buildable/${folder}/Build_${name}.Build_${name}_C`;
  const typed = (reply: Extract<Reply, { is: 'opened' }>, name: RegExp) => reply.added.filter(({ type }) => name.test(type));

  it('changes a pole that is pointed at', async () => {
    const [pole] = typed(await open('Hypertube row'), /PowerPoleMk1_C$/) as [Placed];
    const on = at(pole.at[0]!, pole.at[1]!, pole.at[2]! + 300, { part: pole.id });
    const mk3 = path('Factory/PowerPoleMk3', 'PowerPoleMk3');
    const shown = await hands(on, choose(mk3));
    // It stands against a hypertube branch.
    expect(shown).toMatchObject({ replaces: pole.id, state: 'warning', cost: costOf(mk3) });
    expect(shown.ghosts[0]!.at).toEqual(pole.at);
    const { change } = await hands(on, PRIMARY);
    expect(ofType(change!.added as Placed[], 'PowerPoleMk3')[0]!.at).toEqual(pole.at);
    expect(change!.removed).toContain(pole.id);
    await undo();
    await expectUntouched('Hypertube row');
  });

  it('puts a pole in the middle of a power line, and makes it two', async () => {
    await open('Hypertube row');
    const read = async (type: string) => readFile(join(root, `Hypertube row.${type}`));
    const parts = getParts(blueprintIO.read({ name: 'tubes', sbp: await read('sbp'), sbpcfg: await read('sbpcfg') }));
    const lines = parts.flatMap((part) => allWirePoints(part).map(([a, b]) => ({ id: part.instanceName, length: distance(a, b), middle: [a.x + b.x, a.y + b.y, a.z + b.z].map((sum) => sum / 2) as [number, number, number] })));
    const wire = lines.reduce((longest, line) => (line.length > longest.length ? line : longest));
    const on = at(...wire.middle, { part: wire.id });
    const shown = await hands(on, choose(path('Factory/PowerPoleMk1', 'PowerPoleMk1')));
    // That is where the hypertubes are.
    expect(shown).toMatchObject({ replaces: wire.id, issues: ["Overlapping another object's clearance, clipping may occur"] });
    expect(shown.ghosts).toHaveLength(3);
    const { change } = await hands(on, PRIMARY);
    expect(change!.removed).toContain(wire.id);
    expect(ofType(change!.added as Placed[], 'PowerLine')).toHaveLength(2);
    expect(ofType(change!.added as Placed[], 'PowerPoleMk1')).toHaveLength(1);
    await undo();
    await expectUntouched('Hypertube row');
  });

  it('says how many lines are at a pole while a power line is in hand, also when it takes no more', async () => {
    const type = (name: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;
    await session.handle({ do: 'new', mark: 3 });
    await hands(at(0, 0), choose(type('PowerPoleMk1')));
    const poles: Placed[] = [];
    for (const [x, y] of [[0, 0], [800, 0], [0, 800], [-800, 0], [0, -800], [800, 800]] as const) {
      await hands(at(x, y));
      poles.push((await hands(at(x, y), PRIMARY)).change!.added[0]!);
    }
    const on = ({ id, at: [x = 0, y = 0, z = 0] }: Placed) => at(x, y, z + 700, { part: id });
    expect((await hands(on(poles[0]!))).pole).toBeUndefined();
    await hands(on(poles[0]!), choose(type('PowerLine')));
    for (const [used, pole] of poles.slice(1, 5).entries()) {
      expect((await hands(on(poles[0]!))).pole).toMatchObject({ used, most: 4 });
      await hands(on(poles[0]!), PRIMARY);
      await hands(on(pole));
      expect((await hands(on(pole), PRIMARY)).change!.added).toHaveLength(1);
    }
    const { pole } = await hands(on(poles[0]!));
    expect(pole).toMatchObject({ used: 4, most: 4 });
    expect(pole!.at[2]).toBeGreaterThan(poles[0]!.at[2]! + 500);
    expect((await hands(on(poles[5]!))).pole).toMatchObject({ used: 0, most: 4 });
    expect((await hands(at(400, 400))).pole).toBeUndefined();
  });

  it('counts the arms and the foot of a power tower apart', async () => {
    const type = (name: string) => catalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;
    await session.handle({ do: 'new', mark: 3 });
    await hands(at(-1000, 0), choose(type('PowerTower')));
    const [a, b] = [(await hands(at(-1000, 0), PRIMARY)).change!.added[0]!, (await hands(at(1000, 0), PRIMARY)).change!.added[0]!];
    const on = ({ id, at: [x = 0, y = 0, z = 0] }: Placed, up: number) => at(x, y, z + up, { part: id });
    await hands(on(a, 2700), choose(type('PowerLine')));
    await hands(on(a, 2700), PRIMARY);
    await hands(on(b, 2700), PRIMARY);
    expect((await hands(on(a, 2700))).pole).toMatchObject({ used: 1, most: 3 });
    expect((await hands(on(a, 100))).pole).toMatchObject({ used: 0, most: 4 });
  });

  it('changes power lines to lights, and lets no power line start on the floor', async () => {
    const [wire] = typed(await open('Smelter row'), /PowerLine_C$/) as [Placed];
    const lights = catalog.all().find(({ typePath }) => typePath.endsWith('.Build_XmassLightsLine_C'))!.typePath;
    const on = at(wire.at[0]!, wire.at[1]!, wire.at[2]!, { part: wire.id });
    expect((await hands(on, choose(lights))).replaces).toBe(wire.id);
    expect(ofType((await hands(on, PRIMARY)).change!.added as Placed[], 'XmassLightsLine')).toHaveLength(1);
    expect(await hands(at(1500, 1500))).toMatchObject({ ghosts: [], started: false });
    expect((await hands(at(1500, 1500), PRIMARY)).message).toBe('A power line has to start at a power connector.');
  });

  it('puts a window in a wall with Ctrl, and turns it around with the wheel', async () => {
    await open('2-3 Balancer');
    const wall = path('Building/Wall', 'Wall_8x4_01');
    await hands(at(1200, 1200), choose(FOUNDATION));
    const [floor] = (await hands(at(1200, 1200), PRIMARY)).change!.added as [Placed];
    const edge = at(floor.at[0]! + 350, floor.at[1]!, floor.at[2]! + 50, { part: floor.id });
    await hands(edge, choose(wall));
    const [placed] = (await hands(edge, PRIMARY)).change!.added as [Placed];
    const on = at(placed.at[0]!, placed.at[1]!, placed.at[2]! + 200, { part: placed.id, fine: true });
    const window = path('Building/Wall', 'Wall_Window_8x4_01');
    const shown = await hands(on, choose(window));
    expect(shown).toMatchObject({ replaces: placed.id, state: 'valid', issues: [] });
    expect(shown.ghosts[0]!.at).toEqual(placed.at);
    const [ghost] = (await hands(on, { type: 'rotate', steps: 1 })).ghosts as [Placed];
    expect(ghost.at.slice(3)).not.toEqual(placed.at.slice(3));
    expect((await hands({ ...on, fine: false })).replaces).toBeUndefined();
    const { change } = await hands(on, PRIMARY);
    expect(change!.removed).toEqual([placed.id]);
  });
});

describe('signals', () => {
  const inTrain = (folder: string, name: string) => `/Game/FactoryGame/Buildable/Factory/Train/${folder}/Build_${name}.Build_${name}_C`;
  const [block, path] = [inTrain('Signal', 'RailroadBlockSignal'), inTrain('Signal', 'RailroadPathSignal')] as const;

  it('stand on the side of the build mode, and keep it when copied or replaced', async () => {
    await session.handle({ do: 'new', mark: 3 });
    await hands(at(-1800, 0), choose(inTrain('Track', 'RailroadTrack')));
    await hands(at(-1800, 0), PRIMARY);
    const { change } = await hands(at(1800, 0), PRIMARY);
    const [rail] = ofType(change!.added as Placed[], 'RailroadTrack') as [Placed];
    const beside = at(0, -100, 0, { part: rail.id });

    const right = await hands(beside, choose(block));
    expect(right).toMatchObject({ buildModes: ['Right Side', 'Left Side'], buildMode: 0, started: false });
    const left = await hands(beside, { type: 'nextBuildMode' });
    // Its post is on the side that is pointed at, so it faces the other way.
    expect(left.ghosts[0]!.at.slice(0, 3)).toEqual(right.ghosts[0]!.at.slice(0, 3));
    expect(Math.abs(left.ghosts[0]!.at[6]!)).not.toBeCloseTo(Math.abs(right.ghosts[0]!.at[6]!));
    expect(left.ghosts[0]!.shape).not.toBe(right.ghosts[0]!.shape);

    const built = (await hands(beside, PRIMARY)).change!;
    expect(ofType(built.added as Placed[], 'RailroadTrack')).toHaveLength(2);
    const [signal] = ofType(built.added as Placed[], 'RailroadBlockSignal') as [Placed];
    const on = at(0, -450, 200, { part: signal.id });
    await hands(on, choose(block));
    await hands(on, { type: 'nextBuildMode' });
    expect((await hands(on, { type: 'sample' })).buildMode).toBe(1);
    expect(await hands(on, choose(path))).toMatchObject({ replaces: signal.id, buildMode: 0 });
    const [other] = ofType((await hands(on, PRIMARY)).change!.added as Placed[], 'RailroadPathSignal') as [Placed];
    expect(other.shape).toMatch(/left$/);
    expect(other.at).toEqual(signal.at);
  });
});
