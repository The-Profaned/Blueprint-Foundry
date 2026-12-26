import { basename } from 'node:path';
import { joinColumns } from '../../src/editor/columns';
import { designerOf } from '../../src/blueprint/designers';
import { getIcon } from '../../src/blueprint/icons';
import { getSettings, type Color } from '../../src/blueprint/settings';
import { getParts } from '../../src/blueprint/io';
import type { Blueprint, SaveEntity, Transform, Vec3 } from '../../src/blueprint/types';
import type { ItemAmount } from '../../src/catalog';
import { meet, openConnections } from '../../src/augment/connections';
import { canJoin, type Connector } from '../../src/editor/connectors';
import { connectOpen, type Connected, type Pair } from '../../src/augment/bridge';
import { add, distance, moveBetween, movePoint, moveTransform, multiply, NO_ROTATION, rotate, subtract, toLocal, toWorld, yaw, yawOf } from '../../src/editor/math';
import { insertBlueprint, isPart, isWire, moveParts } from '../../src/editor/operations';
import { hologramState } from '../../src/feel/hologram';
import { limits, solidOf, toPlacedParts, type PlacementIssue, type RulesContext } from '../../src/rules';
import { clearanceBoxes } from '../../src/rules/clearance';
import { isFoundation, isSwitchControl, isTrack } from '../../src/rules/families';
import { limits as limitsOf } from '../../src/rules/geometry';
import { onFace } from '../../src/rules/snap';
import { ghostSender, newIssues, notesOf, ownFaults, type Carried } from './design';
import { groupsIn, whereNow, type Box, type Group, type Joint } from './groups';
import type { Calls, Changed, Host } from './host';
import { isArea } from './room';
import { costOf } from './screens';

// Placing a saved blueprint inside the open one, as the Blueprints tab of the build menu does.

/** The game's build modes for it, in the order of R: the plain one, against other blueprints, connecting its lines, and both. */
export const STAMP_MODES = ['Default', 'Blueprint Snap', 'Auto Connect', 'Blueprint Snap & Auto Connect'] as const;
/** Not in the game: an open end of what is in hand goes exactly onto one that stands there, also where that leans or is turned by a few degrees. */
export const END_TO_END = 'End to End (only here)';
type StampMode = (typeof STAMP_MODES)[number] | typeof END_TO_END;

export type StampRequest =
  /** Takes a saved blueprint in hand. */
  | { do: 'hold'; path: string }
  /** Where all of it would go. The fields are those of `carry`. */
  | { do: 'stamp'; turns: number; point: number[]; normal?: number[]; part?: string; fine?: boolean; nudge?: number[]; shown?: boolean; mode?: StampMode }
  /** Holds the lines that Auto Connect found, or builds it where the last `stamp` showed it. It stays in hand. */
  | { do: 'build' };

export type StampReply =
  | { is: 'held'; path: string; name: string; icon?: string; color: Color; parts: number; cost: ItemAmount[]; modes: readonly string[]; arrow: number[] }
  | Stamped
  | { is: 'locked'; lines: number };

interface Stamped extends Carried {
  /** How many of its open ends are connected to what stands there, and how many of those are locked. */
  lines: number;
  locked: number;
  /** What the new lines cost on top of the blueprint. */
  extra: ItemAmount[];
}

export interface Ready {
  /** The open blueprint, and the same with the one in hand in it. */
  host: Blueprint;
  within: Blueprint;
  /** What came with the one in hand. */
  own: Blueprint;
  ids: ReadonlySet<string>;
  box: Box;
  /** What is wrong with it wherever it stands. */
  faults: ReadonlySet<string>;
}

interface Shown {
  ready: Ready;
  spot: Transform;
  key: string;
  connects: boolean;
  isEndToEnd: boolean;
  /** Before anything was joined. */
  moved: Blueprint;
  connected: Connected;
  issues: PlacementIssue[];
  ghosts: SaveEntity[];
}

const NO_SCALE = { x: 1, y: 1, z: 1 };
export const at = (translation: Vec3, rotation = NO_ROTATION): Transform => ({ translation, rotation, scale3d: NO_SCALE });
/** The middle of the floor of the designer that a blueprint was made in, which its places are given by. Not by what the game holds it, see `boxAround`. */
export const START = at({ x: 0, y: 0, z: 0 });
/** How near the edge of a foundation makes it go beside that. A guess. */
const EDGE = 100;

const steps = (value: number, step: number) => Math.round(value / step) * step;
const vec = ([x = 0, y = 0, z = 0]: number[]): Vec3 => ({ x, y, z });
const middleOf = ({ min, max }: Box): Vec3 => ({ x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 });

/** The box after quarter turns. */
function turnedBox({ min, max }: Box, turns: number): Box {
  const [a, b] = [rotate(yaw(turns * 90), min), rotate(yaw(turns * 90), max)];
  const pick = (choose: (...values: number[]) => number): Vec3 => ({ x: choose(a.x, b.x), y: choose(a.y, b.y), z: choose(a.z, b.z) });
  return { min: pick(Math.min), max: pick(Math.max) };
}

interface Beside {
  axis: 'x' | 'y' | 'z';
  way: 1 | -1;
}

/** The side of a box that is nearest to a point on it, and how near. A point can stick out of it, as the game's solid shapes do. */
function sideOf({ min, max }: Box, point: Vec3, axes: readonly Beside['axis'][]): Beside & { away: number } {
  const all = axes.flatMap((axis) => [
    { axis, way: 1 as const, away: max[axis] - point[axis] },
    { axis, way: -1 as const, away: point[axis] - min[axis] },
  ]);
  return all.reduce((best, side) => (side.away < best.away ? side : best));
}

/** Along an axis, where a blueprint goes so that its box stands against that side of the other one. */
const against = (other: Box, own: Box, { axis, way }: Beside): number =>
  way > 0 ? other.max[axis] - own.min[axis] : other.min[axis] - own.max[axis];

type Aim = Omit<Extract<StampRequest, { do: 'stamp' }>, 'do'>;

/** Where a blueprint goes: the middle of its box on the 1 m grid of the foundation that is pointed at, or of the designer, or beside that foundation. */
function spotOf({ turns, point, part, fine }: Aim, { parts }: RulesContext, box: Box): Transform {
  const host = parts.find(({ id, typePath }) => id === part && isFoundation(typePath));
  const floor = host?.transform ?? at({ x: 0, y: 0, z: 0 });
  const step = fine ? limits.FINE_GRID : limits.GRID;
  const local = toLocal(floor, vec(point));
  const own = turnedBox(box, turns);
  const middle = middleOf(own);
  const near = { x: steps(local.x, step) - middle.x, y: steps(local.y, step) - middle.y, z: local.z };
  const solid = host && !fine ? solidOf(host.typePath) : undefined;
  if (host && solid) {
    const side = sideOf(solid, local, ['x', 'y']);
    const beyond = { ...middleOf(solid), [side.axis]: (side.way > 0 ? solid.max : solid.min)[side.axis] + side.way * 50 };
    if (side.away <= EDGE && !isFloorAt(parts, toWorld(floor, beyond))) {
      // The floor of its designer is level with the underside, so that floors of the same height go on.
      near[side.axis] = against(solid, own, side);
      near.z = solid.min.z - box.min.z;
    }
  }
  const spot = toWorld({ ...floor, scale3d: NO_SCALE }, near);
  // Heights settle on whole centimetres, because pointer hits carry rounding noise.
  return at({ ...spot, z: Math.round(spot.z) }, multiply(yaw(yawOf(floor.rotation)), yaw(turns * 90)));
}

const isFloorAt = (parts: RulesContext['parts'], point: Vec3): boolean =>
  parts.some(({ typePath, transform }) => {
    const solid = isFoundation(typePath) ? solidOf(typePath) : undefined;
    const { x, y, z } = toLocal(transform, point);
    return solid !== undefined && x > solid.min.x && x < solid.max.x && y > solid.min.y && y < solid.max.y && z > solid.min.z && z < solid.max.z;
  });

/** Against the blueprint that is pointed at: beside it, on it or under it, in line with its middle. Ctrl lets it slide along by whole metres. */
export function spotOn({ box: other, origin }: Pick<Group, 'box' | 'origin'>, { turns, point, fine }: Aim, box: Box): Transform {
  const local = toLocal(origin, vec(point));
  const own = turnedBox(box, turns);
  const side = sideOf(other, local, ['x', 'y', 'z']);
  const [there, here] = [middleOf(other), middleOf(own)];
  const near = { x: there.x - here.x, y: there.y - here.y, z: other.min.z - own.min.z };
  if (fine) for (const axis of ['x', 'y'] as const) near[axis] += steps(local[axis] - there[axis], limits.GRID);
  near[side.axis] = against(other, own, side);
  return at(toWorld(origin, near), multiply(origin.rotation, yaw(turns * 90)));
}

/** How far from an open end the ground still means that end, in cm. */
const TO_END = 1600;

/** Where the held point goes so that the open end that is nearest to a point goes on in one of these. The wheel goes through those that can: first where most ends meet, such as both of a double track, and then the least turned. */
function spotAtEnd({ own, others }: { own: readonly Connector[]; others: readonly Connector[] }, { turns, point, part }: Aim): Transform | undefined {
  const near = vec(point);
  const heading = ({ x, y }: Vec3) => (Math.atan2(y, x) * 180) / Math.PI;
  const [end] = others
    .filter((one) => own.some((each) => canJoin(each, one)))
    .sort((a, b) => distance(a.position, near) - distance(b.position, near));
  // Beside what stands there, it goes on the ground.
  if (!end || (!part && distance(end.position, near) > TO_END)) return undefined;
  const ways = own.filter((one) => canJoin(one, end)).map(({ position, facing }) => {
    const turn = heading(end.facing) + 180 - heading(facing);
    const move = { pivot: position, rotation: yaw(turn), translation: subtract(end.position, position) };
    const moved = own.map((each) => ({ ...each, position: movePoint(move, each.position), facing: rotate(move.rotation, each.facing) }));
    return { move, meets: moved.filter((each) => others.some((other) => meet(each, other))).length, turn: Math.round(Math.abs(turn - Math.round(turn / 360) * 360)) };
  }).sort((a, b) => b.meets - a.meets || a.turn - b.turn);
  return moveTransform(ways[((turns % ways.length) + ways.length) % ways.length]!.move, START);
}

/** To the nearest whole number. Exactly half goes to the one nearer to 0, also with the noise of places in files. */
const toZero = (value: number) => Math.sign(value) * Math.ceil(Math.abs(value) - 0.5 - 1e-4) + 0;

/** The game gives this much height to a track, by the boxes of blueprints with one. */
const TRACK_HEIGHT = 100;

/**
 * Half the length of a box goes up to the next whole metre from this part of one on. By the boxes in saved worlds it lies between
 * 0.255 (a slope of the railroad kit that is 40.51 m long) and 0.332, or from 0.32 on if the curve of a belt counts as it does here.
 */
const UP_FROM = 0.325;

/**
 * The box that the game keeps around a blueprint, seen from the middle of its designer's floor. It goes from that floor to the top
 * of the highest clearance box. Along x and y, its middle is the one between the parts that reach farthest, and that and half its
 * length are whole metres. The game holds a blueprint by the middle of this box, on that floor: pieces of the railroad kit that
 * stand to one side of their designer were kept by it in a saved world. Of 22 blueprints whose boxes were compared with their files,
 * this gives the same for all but one, which is 1 m wider along one axis in the game.
 */
export function boxAround(blueprint: Blueprint, ids: ReadonlySet<string>, catalog: RulesContext['catalog']): Box {
  const parts = toPlacedParts(blueprint).filter(({ id, wire }) => ids.has(id) && !wire);
  const reach = parts.flatMap((part) => {
    const spans = clearanceBoxes(part, catalog).map(({ box }) => limitsOf(box));
    const up = isTrack(part.typePath) ? TRACK_HEIGHT : 0;
    const line = (part.spline ?? []).map(({ location }) => toWorld(part.transform, { ...location, z: location.z + up }));
    return [part.transform.translation, ...line, ...spans.flatMap(({ min, max }) => [min, max])];
  });
  const along = (axis: 'x' | 'y') => {
    const low = reach.reduce((far, point) => Math.min(far, point[axis]), Infinity) / limits.GRID;
    const high = reach.reduce((far, point) => Math.max(far, point[axis]), -Infinity) / limits.GRID;
    const middle = toZero((low + high) / 2);
    const half = Math.ceil((high - low) / 2 - UP_FROM);
    return [(middle - half) * limits.GRID, (middle + half) * limits.GRID] as const;
  };
  const [[west, east], [north, south]] = [along('x'), along('y')];
  return { min: { x: west, y: north, z: 0 }, max: { x: east, y: south, z: reach.reduce((top, { z }) => Math.max(top, z), 0) } };
}

/** Both blueprints together, to be made once for each change of the open one. */
export function prepare(host: Blueprint, held: Blueprint, context: RulesContext): Ready {
  const { blueprint: within, ids: names } = insertBlueprint(host, held);
  const ids = new Set(names);
  return { host, within, own: { ...within, objects: within.objects.slice(host.objects.length) }, ids, box: boxAround(within, ids, context.catalog), faults: ownFaults(within, ids, context) };
}

/** The one in hand at a place, joined to what is there if it `connects`, and what is wrong with that. */
export function tryOut(
  now: Ready, spot: Transform, connects: boolean, { library }: Host, context: RulesContext, locked: readonly Pair[] = [],
): Pick<Shown, 'moved' | 'connected' | 'issues' | 'ghosts'> {
  const { within, own, ids, faults, host: base } = now;
  // Nothing that stands there is joined to it yet, so only its own parts are looked at.
  const moved = { ...within, objects: [...base.objects, ...moveParts(own, ids, moveBetween(START, spot)).blueprint.objects] };
  const connected = connects
    ? connectOpen(moved, ids, library.all(moved), context, locked, base)
    : { blueprint: joinColumns(moved, ids, base), pairs: [], added: [], issues: [], refused: [] };
  const issues = [...newIssues(connected.blueprint, ids, faults, context, undefined, base), ...connected.issues];
  const known = new Set(base.objects.map(({ instanceName }) => instanceName));
  return { moved, connected, issues, ghosts: getParts(connected.blueprint).filter(({ instanceName }) => !known.has(instanceName)) };
}

/** As if the player clicked until nothing more connects: each click locks what is joined, and the ends left over choose again. */
export function joinAll(now: Ready, spot: Transform, host: Host, context: RulesContext, locked: readonly Pair[] = []): ReturnType<typeof tryOut> {
  let tried = tryOut(now, spot, true, host, context, locked);
  for (;;) {
    const { pairs } = tried.connected;
    if (pairs.length === 0) return tried;
    const next = tryOut(now, spot, true, host, context, pairs);
    if (next.connected.pairs.length <= pairs.length) return tried;
    tried = next;
  }
}

/** The ends that Auto Connect joined, by where they are and where they point, in the space of the placed blueprint. */
const jointsOf = ({ ready, spot, moved, connected }: Pick<Shown, 'ready' | 'spot' | 'moved' | 'connected'>): Joint[] => {
  if (connected.pairs.length === 0) return [];
  const ends = new Map(openConnections(moved, ready.host).map((end) => [end.id, end]));
  const place = (id: string) => {
    const end = ends.get(id)!;
    return { kind: end.kind, flow: end.flow, tips: tipsOf(end).map((point) => toLocal(spot, point)) };
  };
  return connected.pairs.map(({ own, other }) => ({ own: place(own), other: place(other) }));
};
const tipsOf = ({ position, facing }: Connector): [Vec3, Vec3] => [position, { x: position.x + facing.x * 100, y: position.y + facing.y * 100, z: position.z + facing.z * 100 }];

/** The one in hand at a place, joined as it was there before. Ends that are gone or moved, and new ones, choose anew. */
export function joinAgain(now: Ready, spot: Transform, joints: readonly Joint[], host: Host, context: RulesContext): ReturnType<typeof tryOut> {
  const { moved } = tryOut(now, spot, false, host, context);
  const ends = openConnections(moved, now.host).map((end) => ({ ...end, isOwn: now.ids.has(end.partId), tips: tipsOf(end) }));
  // Ends for both ways can be at one place, when blueprints stand in each other.
  const find = (isOwn: boolean, { kind, flow, tips }: Joint['own']) => {
    const there = tips.map((tip) => toWorld(spot, tip));
    return ends.find((end) => end.isOwn === isOwn && end.kind === kind && end.flow === flow && end.tips.every((tip, i) => distance(tip, there[i]!) < 1))?.id;
  };
  const locked = joints.flatMap((joint) => {
    const [own, other] = [find(true, joint.own), find(false, joint.other)];
    return own && other ? [{ own, other }] : [];
  });
  return joinAll(now, spot, host, context, locked);
}

/** What was placed, as one blueprint. */
export function groupFrom(
  { name, path }: { name: string; path: string }, shown: Pick<Shown, 'ready' | 'spot' | 'connects' | 'moved' | 'connected' | 'ghosts'>,
): Omit<Group, 'id'> {
  const { ready, spot, connects, connected, ghosts } = shown;
  // Unlike `ids`, these have its power lines too, and the lines that connect it.
  const lines = new Set(connected.added);
  const joining = ghosts.filter(({ instanceName, typePath }) => lines.has(instanceName) && !isSwitchControl(typePath));
  const names = new Set([...ready.own.objects, ...joining].map(({ instanceName }) => instanceName));
  const parts = new Map(ghosts.filter(({ instanceName }) => names.has(instanceName)).map(({ instanceName, transform }) => [instanceName, transform]));
  return { name, path, box: ready.box, origin: spot, connects, parts, joining: lines, joints: jointsOf(shown) };
}

export function stamp(host: Host): Calls<StampReply | Changed> {
  const ghostsOf = ghostSender(host);
  let held: { name: string; path: string; blueprint: Blueprint } | undefined;
  let ready: Ready | undefined;
  let shown: Shown | undefined;
  let locked: Pair[] = [];
  /** The open ends of the one in hand, and of what stands there. */
  let ends: { of: Ready; own: Connector[]; others: Connector[] } | undefined;
  const endsOf = (now: Ready) => {
    if (ends?.of !== now) {
      const own = openConnections(now.within, now.host).filter(({ partId }) => now.ids.has(partId));
      // One that points up or down has no way to turn to.
      ends = { of: now, own: own.filter(({ facing }) => Math.abs(facing.z) < 0.9), others: openConnections(now.host).filter(({ facing }) => Math.abs(facing.z) < 0.9) };
    }
    return ends;
  };
  const groups = groupsIn(host);
  const letGo = () => {
    ready = shown = undefined;
    locked = [];
  };
  host.watch(letGo);

  /** Both together, made once for each change of the open one. */
  const together = (): Ready => {
    if (!held) throw new Error('No blueprint is in hand.');
    if (ready?.host === host.blueprint) return ready;
    return (ready = prepare(host.blueprint, held.blueprint, host.context()));
  };

  /** The placed blueprint that a part belongs to, where that stands now. */
  const groupOf = (part: string | undefined): Group | undefined => {
    const group = groups.with(part);
    return group && whereNow(group, host.blueprint, part);
  };

  return {
    hold: async ({ path }: { path: string }) => {
      const blueprint = await host.read(path);
      const name = basename(path).slice(0, -4);
      const parts = blueprint.objects.filter(isPart);
      if (!parts.some((part) => !isWire(part))) throw new Error(`"${name}" is empty.`);
      const [mark, room] = [designerOf(blueprint)?.mark ?? Infinity, designerOf(host.blueprint)?.mark ?? Infinity];
      if (mark > room) throw new Error(mark === Infinity ? `"${name}" is larger than any designer. The open area has room for it.` : `"${name}" was made in a larger designer, so it can't go in this one.`);
      // Fails here for one of another version, and not at the first look around.
      insertBlueprint(host.blueprint, blueprint);
      held = { name, path, blueprint };
      letGo();
      const { box } = together();
      const { iconId, color } = getSettings(blueprint);
      const icon = getIcon(iconId)?.texture;
      return { is: 'held', path, name, ...(icon && { icon }), color, parts: parts.length, cost: costOf(parts), modes: isArea(host.blueprint) ? [END_TO_END, ...STAMP_MODES] : STAMP_MODES, arrow: [box.max.x, middleOf(box).y, 0] };
    },
    stamp: ({ nudge = [], mode = 'Default', normal, ...sent }: Extract<StampRequest, { do: 'stamp' }>) => {
      const { x: atX, y: atY, z: atZ } = onFace(host.context().parts.find(({ id }) => id === sent.part), vec(sent.point), normal && vec(normal));
      const aim = { ...sent, point: [atX, atY, atZ] };
      const now = together();
      const isEndToEnd = mode === END_TO_END;
      const atEnd = isEndToEnd ? spotAtEnd(endsOf(now), aim) : undefined;
      const connects = isEndToEnd ? atEnd !== undefined : mode.includes('Auto Connect');
      if (!connects || isEndToEnd) locked = [];
      const group = mode.includes('Blueprint Snap') ? groupOf(aim.part) : undefined;
      const snapped = atEnd ?? (group ? spotOn(group, aim, now.box) : spotOf(aim, host.context(), now.box));
      const spot = { ...snapped, translation: add(snapped.translation, vec(nudge)) };
      const key = JSON.stringify([spot, connects, locked]);
      const isSame = shown?.ready === now && shown.key === key;
      // The crosshair moves far more often than the snapped place does.
      if (!isSame) shown = { ready: now, spot, key, connects, isEndToEnd, ...(atEnd ? joinAll(now, spot, host, host.context()) : tryOut(now, spot, connects, host, host.context(), locked)) };
      const { connected, issues, ghosts } = shown!;
      const move = moveBetween(START, spot);
      const { x, y, z } = movePoint(move, { x: 0, y: 0, z: 0 });
      const { rotation } = move;
      const worst = issues.find(({ severity }) => severity === 'error') ?? issues[0];
      const lines = new Set(connected.added);
      return {
        is: 'carried',
        held: [...now.ids][0]!,
        move: [x, y, z, rotation.x, rotation.y, rotation.z, rotation.w, 1, 1, 1],
        state: hologramState(issues),
        problem: worst?.message ?? '',
        lines: connected.pairs.length,
        // End to End has nothing to fix first: its one click places it.
        locked: isEndToEnd ? connected.pairs.length : locked.length,
        extra: costOf(ghosts.filter(({ instanceName }) => lines.has(instanceName))),
        ...ghostsOf(aim.shown && isSame ? undefined : ghosts, connected.blueprint, aim.shown),
      };
    },
    build: () => {
      const { ids } = together();
      if (!shown) throw new Error('Nothing is being placed.');
      const { connected: { blueprint, pairs, added }, issues } = shown;
      const error = issues.find(({ severity }) => severity === 'error');
      if (error) throw new Error(`That doesn't fit there. ${error.message}`);
      // The first click holds on to what is connected, and it can still be moved then.
      if (pairs.length > locked.length && !shown.isEndToEnd) {
        locked = pairs;
        return { is: 'locked', lines: pairs.length };
      }
      const group = groupFrom(held!, shown);
      const isJoined = added.length > 0 ? ` and connected it with ${added.length === 1 ? 'a new part' : `${added.length} new parts`}` : '';
      const changed = host.commit(blueprint, { notes: notesOf(issues), done: `Placed "${held!.name}", ${ids.size} parts${isJoined}.` });
      groups.add(group);
      return changed;
    },
  };
}
