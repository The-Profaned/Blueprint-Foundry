import { switchData } from '../blueprint/parts';
import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { cutLine, toPlacedParts, type PlacedPart } from '../rules';
import { isSwitchControl, isTrack } from '../rules/families';
import { distance as apart, dot, rotate, splinePosition, sub, yawQuat } from '../rules/geometry';
import { RAIL_MIN_LENGTH } from '../rules/limits';
import { cutOfTrack } from '../rules/special';
import { addSpline, edit, endOf, join } from './connect';
import { onwardLinks, trackEnds, type Connector } from './connectors';
import { isPart, makeTemplate, nameSource, removeParts, rewriteReferences, refersTo, addPart, type PartTemplate } from './operations';
import { controlledBy } from './signals';

// Railways that branch. A third track at a joint makes a switch there, which the game gives a switch control. What comes
// in the middle of a track, a signal or a branch, cuts it in two.

const NEAR = 5;
type NewName = (oldName: string) => string;

const namesIn = (blueprint: Blueprint, end: string): string[] =>
  (blueprint.objects.find(({ instanceName }) => instanceName === end)?.properties.mConnectedComponents?.values ?? [])
    .flatMap(({ pathName }: { pathName: string }) => pathName || []);

/** The place in the middle of a track that is pointed at, as the end of either piece that it would be cut in. */
export function middleOf(track: PlacedPart | undefined, point: Vec3): [Connector, Connector] | undefined {
  const cut = track && cutOfTrack(track, point);
  if (!cut) return undefined;
  const { position, way } = cut;
  const end = (index: 0 | 1, facing: Vec3): Connector => ({
    id: `${track.id}.TrackConnection${index}`, partId: track.id, kind: 'rail', flow: 'any', position, facing, liftReach: 0, branch: 'middle',
  });
  return [end(1, way), end(0, { x: -way.x, y: -way.y, z: -way.z })];
}

/** Cuts the track that goes through this place in two pieces that are joined there. Where none does, nothing changes. */
export function cutTrackAt(blueprint: Blueprint, place: Vec3, newName: NewName = nameSource(blueprint)): Blueprint {
  for (const track of toPlacedParts(blueprint)) {
    const cut = isTrack(track.typePath) ? cutOfTrack(track, place) : undefined;
    if (!cut || apart(cut.position, place) > 1) continue;
    const like = makeTemplate(blueprint, track.id, true);
    const [first, last] = cutLine(track, cut.offset);
    const before = addSpline(blueprint, like, first, [undefined, undefined], newName);
    const after = addSpline(before.blueprint, like, last, [undefined, undefined], newName);
    let result = after.blueprint;
    // The outer ends take over what the whole track was joined to, in the same order.
    const outer = new Map(([[0, before.id], [1, after.id]] as const).map(([end, id]) => [endOf(result, track.id, end), endOf(result, id, end)]));
    for (const [old, now] of outer) {
      const { mConnectedComponents, mSwitchPosition } = result.objects.find(({ instanceName }) => instanceName === old)?.properties ?? {};
      if (mConnectedComponents) result = edit(result, now, ({ properties }) => Object.assign(properties, structuredClone({ mConnectedComponents, ...(mSwitchPosition && { mSwitchPosition }) })));
    }
    for (const object of result.objects)
      if (object.instanceName !== track.id && refersTo(object.properties, (name) => outer.has(name)))
        result = edit(result, object.instanceName, ({ properties }) => rewriteReferences(properties, (name) => outer.get(name)));
    result = join(result, endOf(result, before.id, 1), endOf(result, after.id, 0));
    return removeParts(result, new Set([track.id]));
  }
  return blueprint;
}

/**
 * What the end that a track was drawn to is called now that tracks were cut. Several can lie in one spot, so one that was
 * replaced is only looked for among the ends that came since `before`. Undefined when it couldn't be cut there.
 */
export function endNow(before: Blueprint, blueprint: Blueprint, { id, branch, position, facing }: Connector): string | undefined {
  if (branch !== 'middle' && blueprint.objects.some(({ instanceName }) => instanceName === id)) return id;
  const old = new Set(trackEnds(before).map((end) => end.id));
  return trackEnds(blueprint).find((end) => !old.has(end.id) && apart(end.position, position) < 1 && dot(end.facing, facing) > 0.99)?.id;
}

/** Whether a track can be cut in both places, which leaves a piece between them. */
export function canCutTwice(track: PlacedPart | undefined, a: Vec3, b: Vec3): boolean {
  const [first, last] = [a, b].map((place) => track && cutOfTrack(track, place)?.offset);
  return first === undefined || last === undefined || Math.abs(first - last) >= RAIL_MIN_LENGTH;
}

/** Sorts the branches of these tracks again, after they were turned inside out. Their switches stay set to the same tracks. */
export const sortBranchesOf = (blueprint: Blueprint, ids: ReadonlySet<string>): Blueprint =>
  trackEnds(blueprint).filter(({ partId }) => ids.has(partId)).reduce((result, { id }) => sortBranches(result, id, true), blueprint);

/**
 * The tracks that go on from an end, from left to right, as the game keeps them. Its switch keeps its number then, even
 * when that is another track now (header of `SortConnections`), unless `keepsTrack`.
 */
export function sortBranches(blueprint: Blueprint, end: string, keepsTrack = false): Blueprint {
  const from = trackEnds(blueprint).find(({ id }) => id === end);
  const others = namesIn(blueprint, end);
  if (!from || others.length < 2) return blueprint;
  const parts = new Map(toPlacedParts(blueprint).map((part) => [part.id, part]));
  const toRight = (name: string): number => {
    const { spline = [], transform } = parts.get(name.slice(0, name.lastIndexOf('.'))) ?? {};
    if (spline.length < 2 || !transform) return 0;
    // They start out alike, so a little further on tells them apart.
    const isFirst = name.endsWith('0');
    const [a, b] = isFirst ? spline : spline.slice(-2);
    const at = splinePosition(a!, b!, isFirst ? 0.25 : 0.75);
    const start = (isFirst ? a : b)!.location;
    // Tracks aren't turned, but a loaded one may be.
    const { x, y } = rotate(transform.rotation, sub(at, start));
    return (y * from.facing.x - x * from.facing.y) / Math.hypot(x, y);
  };
  const place = new Map(others.map((name) => [name, toRight(name)]));
  return relist(blueprint, end, (names) => names.map((_, i) => i).sort((a, b) => (place.get(names[a]!) ?? 0) - (place.get(names[b]!) ?? 0)),
    (position, now) => (keepsTrack ? Math.max(0, now.indexOf(position)) : position));
}

/** The parser's property types are a wide union, so the values built here are untyped. */
type Properties = Record<string, any>;
const positionIn = (control: Properties): number => control.mSwitchData?.value.properties.Position?.value.value ?? 0;
function setTo(control: Properties, position: number): void {
  // The game leaves it out for the first track.
  delete control.mSwitchData;
  if (position) control.mSwitchData = switchData(position);
}

/**
 * Changes the list of tracks that go on from an end, and which of them its switch is set to. `order` says which entries
 * the list has now, by where they were. Before save version 50 the end itself has the position, and now its control does.
 */
function relist(blueprint: Blueprint, end: string, order: (names: string[]) => number[], follow: (position: number, now: number[]) => number): Blueprint {
  const listed = blueprint.objects.find(({ instanceName }) => instanceName === end)?.properties.mConnectedComponents?.values ?? [];
  const now = order(listed.map(({ pathName }: { pathName: string }) => pathName));
  if (now.length === listed.length && now.every((was, i) => was === i)) return blueprint;
  return {
    ...blueprint,
    objects: blueprint.objects.map((object) => {
      const isEnd = object.instanceName === end;
      if (!isEnd && !(isPart(object) && isSwitchControl(object.typePath) && controlledBy(object).includes(end))) return object;
      const copy = structuredClone(object);
      const { properties } = copy;
      if (isEnd) {
        properties.mConnectedComponents.values = now.map((i) => properties.mConnectedComponents.values[i]);
        if (properties.mSwitchPosition) properties.mSwitchPosition.value = follow(properties.mSwitchPosition.value, now);
      } else if (properties.mControlledConnections) {
        setTo(properties, follow(positionIn(properties), now));
      }
      return copy;
    }),
  };
}

export interface SwitchState {
  /** Which of its tracks trains take, from left to right, counted from 0. */
  position: number;
  count: number;
}

/** What a switch control is set to. Undefined for other parts, and where no tracks part. */
export function switchOf(blueprint: Blueprint, id: string): SwitchState | undefined {
  const control = blueprint.objects.find(({ instanceName }) => instanceName === id);
  if (!control || !isPart(control) || !isSwitchControl(control.typePath)) return undefined;
  const [end = ''] = controlledBy(control);
  const count = onwardLinks(blueprint)(end).length;
  if (count < 2) return undefined;
  const old = blueprint.objects.find(({ instanceName }) => instanceName === end)?.properties.mSwitchPosition?.value;
  return { position: control.properties.mControlledConnections ? positionIn(control.properties) : old ?? 0, count };
}

/** Sets a switch to its next track, and after the last one to the first (header of `ToggleSwitchPosition`). */
export function turnSwitch(blueprint: Blueprint, id: string): Blueprint {
  const now = switchOf(blueprint, id);
  if (!now) return blueprint;
  const position = (now.position + 1) % now.count;
  const control = blueprint.objects.find(({ instanceName }) => instanceName === id)!;
  if (control.properties.mControlledConnections) return edit(blueprint, id, ({ properties }) => setTo(properties, position));
  // Before save version 50 the end of the track has it.
  const [end] = controlledBy(control);
  return edit(blueprint, end!, ({ properties }) => {
    properties.mSwitchPosition = { type: 'Int32Property', name: 'mSwitchPosition', propertyTagType: { name: 'IntProperty', children: [] }, value: position };
  });
}

/**
 * Takes the tracks that an edit took away off the lists of the ends they were joined to. The switch there goes back to
 * its first track (header of `RemoveConnection`). Branches that list each other let go when the track they part from is gone,
 * so that others can join them.
 */
export function settleJoints(from: Blueprint, to: Blueprint): Blueprint {
  if (from === to) return to;
  const old = new Set(from.objects);
  const torn = to.objects.filter((object) => !old.has(object) && object.properties.mConnectedComponents?.values.some(({ pathName }: { pathName: string }) => !pathName));
  if (torn.length === 0) return to;
  const onward = onwardLinks(to);
  const drop = (blueprint: Blueprint, end: string, isGone: (name: string) => boolean) =>
    relist(blueprint, end, (names) => names.flatMap((name, i) => (isGone(name) ? [] : i)), () => 0);
  return torn.map(({ instanceName }) => instanceName).reduce((result, end) => {
    const beside = onward(end).length ? [] : namesIn(to, end);
    return beside.reduce((all, other) => drop(all, other, (name) => name === end), drop(result, end, (name) => !name || beside.includes(name)));
  }, to);
}


/** Puts up the switch control of an end with several tracks, unless it is there. One that faces the other way, or names another end that parts, is about other tracks in the same spot. */
export function addSwitchControl(
  blueprint: Blueprint, templates: readonly PartTemplate[], { id: end, position, facing }: Connector, standing: Blueprint, newName: NewName,
): { blueprint: Blueprint; id?: string } {
  const template = templates.find(({ part }) => isSwitchControl(part.typePath));
  const near = standing.objects.filter(isPart).filter(({ typePath, transform: { translation, rotation } }) =>
    isSwitchControl(typePath) && apart(translation, position) < NEAR && dot(rotate(rotation, { x: 1, y: 0, z: 0 }), facing) > 0);
  const onward = near.length ? onwardLinks(standing) : () => [];
  const isThere = near.map(controlledBy).some((names) => names.includes(end) || !names.some((name) => onward(name).length > 1));
  if (!template || isThere) return { blueprint };
  const rotation = yawQuat((Math.atan2(facing.y, facing.x) * 180) / Math.PI);
  const added = addPart(blueprint, template, { translation: position, rotation, scale3d: { x: 1, y: 1, z: 1 } }, newName);
  return { blueprint: added.blueprint, id: added.ids[0]! };
}

/** Takes away the switch controls of joints that an edit left without a branch, and those that came without one or for a joint that has one. */
export function settleSwitches(from: Blueprint, to: Blueprint): Blueprint {
  if (from === to) return to;
  const controls = to.objects.filter(isPart).filter(({ typePath }) => isSwitchControl(typePath));
  if (controls.length === 0) return to;
  const [before, now] = [onwardLinks(from), onwardLinks(to)];
  const old = new Map(from.objects.filter(isPart).map((part) => [part.instanceName, part]));
  const parts = (joined: typeof now, control: SaveEntity) => controlledBy(control).some((end) => joined(end).length > 1);
  // What the file came with stays, also two controls for one end.
  const isSame = (control: SaveEntity) => old.get(control.instanceName) === control;
  const taken = new Set(controls.filter(isSame).flatMap(controlledBy));
  const idle = controls.filter((control) => {
    const known = old.get(control.instanceName);
    if (!parts(now, control)) return !known || parts(before, known);
    if (isSame(control)) return false;
    const isTwice = controlledBy(control).some((end) => taken.has(end));
    for (const end of controlledBy(control)) taken.add(end);
    return isTwice;
  });
  return idle.length ? removeParts(to, new Set(idle.map(({ instanceName }) => instanceName))) : to;
}
