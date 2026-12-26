import { beforeEach, expect, it } from 'vitest';
import { blueprintCost, withUpdatedHeader } from '../blueprint/costs';
import { createBlueprint } from '../blueprint/create';
import { switchData } from '../blueprint/parts';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import type { Blueprint, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { checkFiles } from '../filecheck/check';
import { nearestOn, rules, toPlacedParts, type RulesContext } from '../rules';
import { mirrorParts } from '../augment';
import { addSpline, join } from './connect';
import { railways, trackEnds } from './connectors';
import { LineDrawer, type DrawAim } from './drawing';
import { PartLibrary } from './library';
import { distance, translationOnly } from './math';
import { placePart } from './onLine';
import { duplicateParts, removeParts } from './operations';
import { routeRail } from './routes';
import { settle } from './settle';
import { controlledBy } from './signals';
import { cutTrackAt, switchOf, turnSwitch } from './tracks';

beforeEach(() => { railways.canBranch = true; });

const library = new PartLibrary();
library.learnSamples();
const empty = createBlueprint('Tracks', 3);
const template = (type: string) => library.all(empty).find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;
const context = (blueprint: Blueprint, hit?: RulesContext['hit']): RulesContext =>
  ({ parts: toPlacedParts(blueprint), catalog, designerSize: { x: 20000, y: 20000, z: 20000 }, ...(hit && { hit }) });
const ray = { origin: { x: 0, y: 0, z: 1000 }, direction: { x: 0, y: 0, z: -1 } };
const at = (x: number, y: number, partId?: string): DrawAim => ({ point: { x, y, z: 0 }, partId, ray, heightOver: () => 0 });
const files = (blueprint: Blueprint) => checkFiles(blueprintIO.write(inGameOrder(withUpdatedHeader(blueprint))));
const errors = (blueprint: Blueprint) => rules.check(toPlacedParts(blueprint), context(blueprint)).map(({ message }) => message);
const named = (blueprint: Blueprint, type: string) => getParts(blueprint).filter(({ typePath }) => typePath.endsWith(`.Build_${type}_C`));
const joined = (blueprint: Blueprint, end: string): string[] =>
  (blueprint.objects.find(({ instanceName }) => instanceName === end)!.properties.mConnectedComponents?.values ?? []).map((ref: any) => ref.pathName);
/** How many tracks go on from each end, for the ends at a place. */
const switches = (blueprint: Blueprint, place: Vec3) => trackEnds(blueprint)
  .filter(({ position: p }) => Math.hypot(p.x - place.x, p.y - place.y) < 1).map(({ id }) => joined(blueprint, id).length).sort();

/** Clicks the floor, a connector or a track, and carries every edit through what the editor does. */
function draw(blueprint: Blueprint, ...aims: ((now: Blueprint, line: LineDrawer) => DrawAim)[]): Blueprint {
  const line = LineDrawer.for(template('RailroadTrack'), library.all(empty))!;
  for (const aim of aims) {
    const pointed = aim(blueprint, line);
    if (line.isStarted) expect(line.preview(blueprint, pointed, context(blueprint)).message).toBeUndefined();
    const result = line.click(blueprint, pointed, context(blueprint));
    expect(result.message).toBeUndefined();
    if (result.blueprint) blueprint = settle(blueprint, result.blueprint);
  }
  return blueprint;
}
const floor = (x: number, y: number) => () => at(x, y);
/** The connector that the pointer finds at a place. */
const joint = (x: number, y: number) => (now: Blueprint, line: LineDrawer): DrawAim =>
  ({ ...at(x, y), connector: line.targets(now).find(({ position: p }) => Math.hypot(p.x - x, p.y - y) < 1)! });
const onTrack = (x: number, y: number) => (now: Blueprint): DrawAim => {
  const away = (id: string) => distance(nearestOn(toPlacedParts(now).find((part) => part.id === id)!, { x, y, z: 0 }).position, { x, y, z: 0 });
  const [track] = named(now, 'RailroadTrack').map(({ instanceName }) => instanceName).sort((a, b) => away(a) - away(b));
  return at(x, y, track);
};

const two = draw(empty, floor(-3000, 0), floor(0, 0), floor(3000, 0));

it.each([['on ahead', 3000, 'right'], ['back', -3000, 'left']])('branches off at a joint, %s', (_, x, side) => {
  const made = draw(two, joint(0, 0), floor(x, 1200));
  expect(named(made, 'RailroadTrack')).toHaveLength(3);
  expect(switches(made, { x: 0, y: 0, z: 0 })).toEqual([1, 1, 2]);
  const [control] = named(made, 'RailroadSwitchControl');
  expect(control!.properties.mControlledConnections.values).toHaveLength(1);
  const end = control!.properties.mControlledConnections.values[0].pathName;
  // Looking along the track, the branch is on this side.
  const branch = named(made, 'RailroadTrack').at(-1)!.instanceName;
  expect(joined(made, end).findIndex((name) => name.startsWith(`${branch}.`))).toBe(side === 'right' ? 1 : 0);
  expect(files(made)).toEqual([]);
  expect(errors(made)).toEqual([]);

  // Without the branch, there is nothing to switch.
  const left = settle(made, removeParts(made, new Set([branch])));
  expect(named(left, 'RailroadSwitchControl')).toEqual([]);
  expect(switches(left, { x: 0, y: 0, z: 0 })).toEqual([1, 1]);
  expect(files(left)).toEqual([]);
});

it('goes on to three tracks at most, on one side of a joint', () => {
  const three = draw(draw(two, joint(0, 0), floor(3000, 1200)), joint(0, 0), floor(3000, -1200));
  expect(switches(three, { x: 0, y: 0, z: 0 })).toEqual([1, 1, 1, 3]);
  expect(named(three, 'RailroadSwitchControl')).toHaveLength(1);
  expect(files(three)).toEqual([]);
  const line = LineDrawer.for(template('RailroadTrack'), library.all(empty))!;
  expect(line.targets(three).filter(({ branch }) => branch)).toEqual([]);
});

it('draws no branches while they are turned off, and leaves the switches that are there alone', () => {
  const made = draw(two, joint(0, 0), floor(3000, 1200));
  railways.canBranch = false;
  const line = LineDrawer.for(template('RailroadTrack'), library.all(empty))!;
  expect(line.targets(made).map(({ position }) => Math.round(Math.abs(position.x)))).toEqual([3000, 3000, 3000]);
  // A track that ends on the middle of another one just lies there, as a loose one.
  const crossed = draw(made, floor(-1500, 3000), onTrack(-1500, 0));
  expect(named(crossed, 'RailroadTrack')).toHaveLength(4);
  expect(named(crossed, 'RailroadSwitchControl')).toEqual(named(made, 'RailroadSwitchControl'));
  expect(files(crossed)).toEqual([]);
});

it('takes a switch whose branches list each other, as a few in saved worlds do', () => {
  const made = draw(two, joint(0, 0), floor(3000, 1200));
  const [end] = named(made, 'RailroadSwitchControl')[0]!.properties.mControlledConnections.values.map((ref: any) => ref.pathName);
  const branches = joined(made, end);
  // We don't save those links ourselves, as most switches there don't have them.
  expect(branches.map((name) => joined(made, name))).toEqual([[end], [end]]);
  const linked = join(made, branches[0]!, branches[1]!);
  expect(switches(linked, { x: 0, y: 0, z: 0 })).toEqual([2, 2, 2]);
  expect(files(linked)).toEqual([]);
  expect(errors(linked)).toEqual([]);

  // A third branch can still go on from there.
  const three = draw(linked, joint(0, 0), floor(3000, -1200));
  expect(joined(three, end)).toHaveLength(3);
  expect(named(three, 'RailroadSwitchControl')).toHaveLength(1);
  expect(files(three)).toEqual([]);

  // Without the track that they part from, both are free for others.
  const apart = settle(linked, removeParts(linked, new Set([end.replace(/\.TrackConnection\d$/, '')])));
  expect(named(apart, 'RailroadSwitchControl')).toEqual([]);
  expect(switches(apart, { x: 0, y: 0, z: 0 })).toEqual([0, 0]);
  expect(switches(draw(apart, floor(-3000, 0), joint(0, 0)), { x: 0, y: 0, z: 0 })).toEqual([0, 1, 1]);
  expect(files(apart)).toEqual([]);

  // Another switch in the same spot, the other way round: its control names the end that parts there.
  const crossed = loose(linked, { x: -3000, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, EAST);
  const other = loose(crossed.blueprint, { x: 0, y: 0, z: 0 }, { x: 3000, y: 0, z: 0 }, EAST);
  const own = `${other.id}.TrackConnection0`;
  const bare = removeParts(join(other.blueprint, `${crossed.id}.TrackConnection1`, own), new Set([named(linked, 'RailroadSwitchControl')[0]!.instanceName]));
  const more = draw(bare, (now, line) => ({ ...at(0, 0), connector: line.targets(now).find(({ id }) => id === own)! }), floor(-3000, 1200));
  expect(named(more, 'RailroadSwitchControl').flatMap(controlledBy)).toEqual([own]);
  expect(files(more)).toEqual([]);

  const left = settle(linked, removeParts(linked, new Set([branches[1]!.replace(/\.TrackConnection\d$/, '')])));
  expect(named(left, 'RailroadSwitchControl')).toEqual([]);
  expect(switches(left, { x: 0, y: 0, z: 0 })).toEqual([1, 1]);
  expect(files(left)).toEqual([]);
});

it('keeps the switches of a file from before version 50, which name one end without a list', () => {
  const made = draw(two, joint(0, 0), floor(3000, 1200));
  const [control] = named(made, 'RailroadSwitchControl');
  const end = controlledBy(control!)[0]!;
  const type = (name: string) => ({ propertyTagType: { name, children: [] } });
  const objects = made.objects.map((object) => {
    if (object.instanceName === end)
      return { ...object, properties: { ...object.properties, mSwitchPosition: { type: 'Int32Property', name: 'mSwitchPosition', ...type('IntProperty'), value: 1 } } };
    if (object !== control) return object;
    const { mControlledConnections: list, ...properties } = object.properties;
    return { ...object, properties: { mControlledConnection: { type: 'ObjectProperty', name: 'mControlledConnection', ...type('ObjectProperty'), value: list.values[0] }, ...properties } };
  }) as Blueprint['objects'];
  const old = blueprintIO.read(blueprintIO.write({ ...made, header: { ...made.header, saveVersion: 46 }, objects }));
  const saved = (blueprint: Blueprint) => named(blueprintIO.read(blueprintIO.write(blueprint)), 'RailroadSwitchControl');
  const position = (blueprint: Blueprint) => blueprint.objects.find(({ instanceName }) => instanceName === end)!.properties.mSwitchPosition.value;
  expect(saved(old).map(controlledBy)).toEqual([[end]]);

  // Another part changes, then everything is copied, mirrored and moved. Nothing of it brings the list, which the game would not expect there.
  const all = new Set(getParts(old).map(({ instanceName }) => instanceName));
  const [first] = named(old, 'RailroadTrack');
  const results: [Blueprint, number][] = [
    [turnSwitch(old, named(old, 'RailroadSwitchControl')[0]!.instanceName), 1],
    [removeParts(old, new Set([first!.instanceName])), 0],
    [duplicateParts(old, all, translationOnly({ x: 0, y: 5000, z: 0 })).blueprint, 2],
    [mirrorParts(old, { axis: 'y', at: 6000 }).blueprint, 1],
    [mirrorParts(old, { axis: 'x', at: 6000, copy: true }).blueprint, 2],
    [cutTrackAt(old, { x: 1500, y: 0, z: 0 }), 1],
  ];
  for (const [blueprint, count] of results) {
    const settled = settle(old, blueprint);
    const controls = saved(settled);
    expect(controls).toHaveLength(count);
    for (const { properties } of controls) {
      expect(properties.mControlledConnections).toBeUndefined();
      expect(joined(settled, properties.mControlledConnection.value.pathName)).toHaveLength(2);
    }
  }

  // Without the branch that it was set to, the switch goes too.
  expect(position(old)).toBe(1);
  expect(position(turnSwitch(old, named(old, 'RailroadSwitchControl')[0]!.instanceName))).toBe(0);
  const left = settle(old, removeParts(old, new Set([named(old, 'RailroadTrack').at(-1)!.instanceName])));
  expect(saved(left)).toEqual([]);
  expect(position(left)).toBe(0);
});

/** Sets the only switch there to one of its tracks. */
const setTo = (blueprint: Blueprint, position: number): Blueprint => blueprintIO.read(blueprintIO.write({
  ...blueprint,
  objects: blueprint.objects.map((object) =>
    (object.typePath.endsWith('SwitchControl_C') ? { ...object, properties: { ...object.properties, mSwitchData: switchData(position) } } : object)) as Blueprint['objects'],
}));
const positions = (blueprint: Blueprint): number[] =>
  named(blueprint, 'RailroadSwitchControl').map(({ properties }) => properties.mSwitchData?.value.properties.Position.value.value ?? 0);

it('sets a switch to its next track by hand, and after the last one to the first', () => {
  const made = draw(draw(two, joint(0, 0), floor(3000, 1200)), joint(0, 0), floor(3000, -1200));
  const id = named(made, 'RailroadSwitchControl')[0]!.instanceName;
  let set = made;
  for (const position of [1, 2, 0]) {
    set = settle(set, turnSwitch(set, id));
    expect([switchOf(set, id), positions(set)]).toEqual([{ position, count: 3 }, [position]]);
    expect(files(set)).toEqual([]);
  }
  expect(switchOf(made, named(made, 'RailroadTrack')[0]!.instanceName)).toBeUndefined();
});

it('keeps a mirrored switch set to the same track', () => {
  const made = draw(draw(two, joint(0, 0), floor(3000, 1200)), joint(0, 0), floor(3000, -1200));
  const setOn = (blueprint: Blueprint) => named(blueprint, 'RailroadSwitchControl').map((control, i) =>
    toPlacedParts(blueprint).find(({ id }) => id === joined(blueprint, controlledBy(control)[0]!)[positions(blueprint)[i]!]!.replace(/\.TrackConnection\d$/, ''))!);
  for (const position of [0, 1, 2]) {
    const set = position ? setTo(made, position) : made;
    for (const axis of ['x', 'y'] as const) {
      const over = settle(set, mirrorParts(set, { axis, at: 6000 }).blueprint);
      expect(positions(over)).toEqual([2 - position]);
      // Parts keep their names when they are mirrored without a copy.
      expect(setOn(over).map(({ id }) => id)).toEqual(setOn(set).map(({ id }) => id));
      expect(files(over)).toEqual([]);
      expect(positions(settle(set, mirrorParts(set, { axis, at: 6000, copy: true }).blueprint))).toEqual([position, 2 - position]);
    }
  }
});

it('gives each switch a control of its own when a mirrored copy lands on the original', () => {
  // Along the track, so that the joints lie in one spot and the control that comes faces the same way.
  for (const start of [draw(two, joint(0, 0), floor(3000, 1200)), draw(two, joint(0, 0), floor(-3000, 1200))])
    for (const axis of ['x', 'y'] as const) {
      // Only the control and the branch, too.
      const some = new Set([...named(start, 'RailroadSwitchControl'), named(start, 'RailroadTrack').at(-1)!].map(({ instanceName }) => instanceName));
      for (const ids of [undefined, some]) {
        const made = settle(start, mirrorParts(start, { axis, at: 0, copy: true, ...(ids && { ids }) }).blueprint);
        const ends = named(made, 'RailroadSwitchControl').flatMap(controlledBy);
        expect(new Set(ends).size).toBe(ends.length);
        for (const end of ends) expect(joined(made, end)).toHaveLength(2);
        expect(files(made)).toEqual([]);
      }
    }
});

it('drops one of two controls that a mirrored line brings to one switch', () => {
  // A line with a switch at both ends, which is the same when it is mirrored. Only one of the controls goes along.
  const line = draw(empty, floor(-4500, 0), floor(-1500, 0), floor(1500, 0), floor(4500, 0));
  const made = draw(draw(line, joint(-1500, 0), floor(-4500, 1200)), joint(1500, 0), floor(4500, 1200));
  const [stays, goes] = named(made, 'RailroadSwitchControl');
  for (const left of [stays!, goes!]) {
    const ids = new Set(getParts(made).filter((part) => part !== left).map(({ instanceName }) => instanceName));
    const over = settle(made, mirrorParts(made, { axis: 'x', at: 0, ids }).blueprint);
    const ends = named(over, 'RailroadSwitchControl').flatMap(controlledBy);
    expect(ends).toHaveLength(1);
    expect(joined(over, ends[0]!)).toHaveLength(2);
    expect(files(over)).toEqual([]);
  }
});

it('keeps the number of a switch when a branch is drawn, as the game does', () => {
  const right = draw(two, joint(0, 0), floor(3000, 1200));
  expect(positions(draw(setTo(right, 1), joint(0, 0), floor(3000, -1200)))).toEqual([1]);
  expect(positions(draw(right, joint(0, 0), floor(3000, -1200)))).toEqual([0]);
});

it('sets a switch back to its first track when one of them goes', () => {
  const three = draw(draw(two, joint(0, 0), floor(3000, 1200)), joint(0, 0), floor(3000, -1200));
  const set = setTo(three, 2);
  expect(files(set)).toEqual([]);
  expect(positions(set)).toEqual([2]);
  const without = (count: number) => settle(set, removeParts(set, new Set(named(set, 'RailroadTrack').slice(-count).map(({ instanceName }) => instanceName))));
  expect(named(without(1), 'RailroadSwitchControl').map(({ properties }) => properties.mSwitchData)).toEqual([undefined]);
  // Also when it is another one than the switch is set to.
  const one = setTo(three, 1);
  expect(positions(settle(one, removeParts(one, new Set([named(one, 'RailroadTrack').at(-1)!.instanceName]))))).toEqual([0]);
  expect(named(without(2), 'RailroadSwitchControl')).toEqual([]);
  // An edit elsewhere leaves it alone.
  const moved = placePart(set, template('Foundation_8x1_01'), { translation: { x: 0, y: 6000, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } });
  expect(named(settle(set, moved.blueprint), 'RailroadSwitchControl')[0]!.properties.mSwitchData).toBeDefined();
});

it('cuts a track in two where another one starts or ends on it', () => {
  const long = draw(empty, floor(-3000, 0), floor(3000, 0));
  const made = draw(long, onTrack(-500, 10), floor(3000, 1500));
  expect(named(made, 'RailroadTrack')).toHaveLength(3);
  expect(switches(made, { x: -500, y: 0, z: 0 })).toEqual([1, 1, 2]);
  expect(files(made)).toEqual([]);
  expect(errors(made)).toEqual([]);
  // A siding that leaves a track and comes back to it.
  const siding = draw(draw(empty, floor(-5000, 0), floor(5000, 0)), onTrack(-2500, 0), floor(0, 800), onTrack(2500, 0));
  expect(named(siding, 'RailroadTrack')).toHaveLength(5);
  expect(named(siding, 'RailroadSwitchControl')).toHaveLength(2);
  expect(files(siding)).toEqual([]);
});

it('puts a signal in the middle of a track, which cuts it in two', () => {
  const [track] = named(two, 'RailroadTrack');
  const signal = template('RailroadBlockSignal');
  const point = { x: -1500, y: 60, z: 0 };
  const spot = rules.snap({ id: '', typePath: signal.typePath, transform: { translation: point, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } } },
    context(two, { point, partId: track!.instanceName }));
  expect(spot.translation.x).toBeCloseTo(-1500);
  expect(spot.translation.y).toBeCloseTo(0);
  const made = settle(two, placePart(two, signal, spot).blueprint);
  expect(named(made, 'RailroadTrack')).toHaveLength(3);
  expect(switches(made, { x: -1500, y: 0, z: 0 })).toEqual([1, 1]);
  expect(switches(made, { x: 0, y: 0, z: 0 })).toEqual([1, 1]);
  const { mGuardedConnections, mObservedConnections } = named(made, 'RailroadBlockSignal')[0]!.properties;
  expect([mGuardedConnections, mObservedConnections].map(({ values }) => values.length)).toEqual([1, 1]);
  expect(files(made)).toEqual([]);
  expect(errors(made)).toEqual([]);
});

it('closes the free end of a track with a buffer stop, also when a joined one is pointed at', () => {
  const [first] = named(two, 'RailroadTrack');
  const stop = template('RailroadEndStop');
  const point = { x: -100, y: 0, z: 0 };
  const spot = rules.snap({ id: '', typePath: stop.typePath, transform: { translation: point, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } } },
    context(two, { point, partId: first!.instanceName }));
  expect(spot.translation.x).toBeLessThan(-2900);
});

it('takes a track of 12 m or more, and charges it as the game does', () => {
  const cost = (metres: number) => blueprintCost(draw(empty, floor(0, 0), floor(metres * 100, 0)), catalog).items.map(({ amount }) => amount);
  expect([12, 18, 19, 30, 31, 100].map((metres) => cost(metres)[0])).toEqual([1, 1, 2, 2, 3, 8]);
  const line = LineDrawer.for(template('RailroadTrack'), library.all(empty))!;
  line.click(empty, at(0, 0), context(empty));
  expect(line.click(empty, at(1100, 0), context(empty)).message).toMatch(/shortest allowed is 12 m/);
});

it('lets no track branch off right beside a train station', () => {
  const station = settle(empty, placePart(empty, template('TrainStation'), { translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } }).blueprint);
  const made = draw(station, joint(800, 0), floor(4000, 0), floor(7000, 0));
  const line = LineDrawer.for(template('RailroadTrack'), library.all(empty))!;
  expect(new Set(line.targets(made).filter(({ branch }) => branch).map(({ position }) => Math.round(position.x)))).toEqual(new Set([4000]));
});

/** A track that touches others without being joined to them. */
const loose = (blueprint: Blueprint, from: Vec3, to: Vec3, heading: Vec3) =>
  addSpline(blueprint, template('RailroadTrack'), routeRail({ position: from, heading }, { position: to, heading }), [undefined, undefined]);
const EAST = { x: 1, y: 0, z: 0 };
const controlled = (blueprint: Blueprint): string[][] =>
  named(blueprint, 'RailroadSwitchControl').map(({ properties }) => properties.mControlledConnections.values.map((ref: any) => ref.pathName));

it('branches off the end that was clicked, where others lie in the same spot', () => {
  const crossed = loose(two, { x: -3000, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, EAST);
  const other = `${crossed.id}.TrackConnection1`;
  // As the first or the last one in the file.
  const { objects } = crossed.blueprint;
  const isOther = ({ instanceName }: { instanceName: string }) => instanceName.startsWith(crossed.id);
  for (const start of [crossed.blueprint, { ...crossed.blueprint, objects: [...objects.filter(isOther), ...objects.filter((object) => !isOther(object))] }]) {
    const made = draw(start, (now, line) => ({ ...at(0, 0), connector: line.targets(now).find(({ branch }) => branch === 'joint')! }), floor(3000, 1200));
    expect(switches(made, { x: 0, y: 0, z: 0 })).toEqual([0, 1, 1, 2]);
    expect(joined(made, other)).toEqual([]);
    // The control is about the one that parts.
    const [ends] = controlled(made);
    expect(ends).toHaveLength(1);
    expect(joined(made, ends![0]!)).toHaveLength(2);
    expect(files(made)).toEqual([]);
  }
});

it('keeps the control of a spot while another track there still parts', () => {
  const crossed = loose(two, { x: -3000, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, EAST);
  const other = loose(crossed.blueprint, { x: 0, y: 0, z: 0 }, { x: 3000, y: 0, z: 0 }, EAST);
  const start = join(other.blueprint, `${crossed.id}.TrackConnection1`, `${other.id}.TrackConnection0`);
  // Two tracks that lie in one another, and both part there.
  const from = (index: number) => (now: Blueprint, line: LineDrawer): DrawAim =>
    ({ ...at(0, 0), connector: line.targets(now).filter(({ branch, facing }) => branch === 'joint' && facing.x > 0)[index]! });
  const first = draw(start, from(0), floor(3000, 1200));
  const branch = named(first, 'RailroadTrack').at(-1)!.instanceName;
  const both = draw(first, from(1), floor(3000, -1200));
  expect(switches(both, { x: 0, y: 0, z: 0 })).toEqual([1, 1, 1, 1, 2, 2]);
  // Each has a control of its own.
  const own = named(both, 'RailroadSwitchControl').flatMap(controlledBy);
  expect(new Set(own).size).toBe(2);
  expect(own.map((end) => joined(both, end).length)).toEqual([2, 2]);
  expect(files(both)).toEqual([]);
  const left = settle(both, removeParts(both, new Set([branch])));
  const [ends] = controlled(left);
  expect(ends!.map((end) => joined(left, end).length)).toEqual([2]);
  expect(files(left)).toEqual([]);
});

it('cuts the track that was clicked, where the end of another lies on it', () => {
  const long = draw(empty, floor(-3000, 0), floor(3000, 0));
  const [track] = named(long, 'RailroadTrack');
  const crossed = loose(long, { x: -3000, y: 0, z: 0 }, { x: -500, y: 0, z: 0 }, EAST);
  const made = draw(crossed.blueprint, () => at(-500, 0, track!.instanceName), floor(3000, 1500));
  expect(joined(made, `${crossed.id}.TrackConnection1`)).toEqual([]);
  expect(switches(made, { x: -500, y: 0, z: 0 })).toEqual([0, 1, 1, 2]);
});

it("doesn't cut a track twice where the piece between would be too short", () => {
  const long = draw(empty, floor(-5000, 0), floor(5000, 0));
  const [track] = named(long, 'RailroadTrack');
  const line = LineDrawer.for(template('RailroadTrack'), library.all(empty))!;
  const click = (x: number) => line.click(long, at(x, 0, track!.instanceName), context(long));
  expect(click(-500)).toEqual({});
  expect(line.preview(long, at(600, 0, track!.instanceName), context(long)).message).toMatch(/too close together/);
  const second = click(600);
  expect(second.blueprint).toBeUndefined();
  expect(second.message).toMatch(/too close together/);
});

it('mirrors a branch with its control, and a signal with its post on the other side', () => {
  const branched = draw(two, joint(0, 0), floor(3000, 1200));
  const signal = placePart(branched, template('RailroadBlockSignal'), { translation: { x: 3000, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } });
  const made = settle(branched, signal.blueprint);
  for (const axis of ['x', 'y'] as const) {
    const result = mirrorParts(made, { axis, at: 6000, copy: true });
    expect(result.notes).toEqual([]);
    const both = settle(made, result.blueprint);
    expect(controlled(both).map((ends) => ends.map((end) => joined(both, end).length))).toEqual([[2], [2]]);
    // The branch is on the left there, so it comes first.
    const branches = controlled(both).map(([end]) => joined(both, end!).findIndex((name) => {
      const { spline } = toPlacedParts(both).find(({ id }) => name.startsWith(`${id}.`))!;
      return spline!.some(({ location }) => Math.abs(location.y - spline![0]!.location.y) > 100);
    }));
    expect([...branches].sort()).toEqual([0, 1]);
    expect(named(both, 'RailroadBlockSignal').map(({ properties }) => properties.mIsLeftHanded?.value ?? false)).toEqual([false, true]);
    expect(named(both, 'RailroadBlockSignal').map(({ properties }) => properties.mGuardedConnections.values.length)).toEqual([1, 1]);
    expect(files(both)).toEqual([]);
    // Twice is as it was.
    const back = named(mirrorParts(both, { axis, at: 6000 }).blueprint, 'RailroadBlockSignal');
    expect(back.map(({ properties }) => properties.mIsLeftHanded?.value ?? false)).toEqual([true, false]);
  }
});

it('leaves a copied control out when its branches stay behind', () => {
  const made = draw(two, joint(0, 0), floor(3000, 1200));
  const [control] = named(made, 'RailroadSwitchControl');
  const alone = duplicateParts(made, new Set([control!.instanceName]), translationOnly({ x: 0, y: 5000, z: 0 }));
  expect(named(settle(made, alone.blueprint), 'RailroadSwitchControl')).toHaveLength(1);
  const all = duplicateParts(made, new Set(getParts(made).map(({ instanceName }) => instanceName)), translationOnly({ x: 0, y: 5000, z: 0 }));
  expect(named(settle(made, all.blueprint), 'RailroadSwitchControl')).toHaveLength(2);
});
