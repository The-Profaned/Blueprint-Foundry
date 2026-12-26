import { listProperty, objectProperty, referenceTo } from '../blueprint/parts';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { isSwitchControl } from '../rules/families';
import { onwardLinks, trackEnds } from './connectors';
import { distance, rotate } from './math';
import { isPart, type PartTemplate } from './operations';

// Signals and switch controls name the ends of the railways they stand at. In every saved world a signal guards the ends
// that point the way it does, which belong to the railways behind it, and observes those that point back at it. A switch
// control names only the single end that points its way.

const NEAR = 5;

type Watched = 'mGuardedConnections' | 'mObservedConnections' | 'mControlledConnections';
export const isSignal = (part: SaveEntity): boolean => /\.Build_Railroad(Block|Path)Signal_C$/.test(part.typePath);

/** The first save version with a list of ends in a switch control (`BackToBackRailroadSwitches`). Older ones name one end without a list. */
const LISTS_ENDS = 50;
/** The ends of tracks that a switch control names. */
export const controlledBy = ({ properties: { mControlledConnections: list, mControlledConnection: one } }: Pick<SaveEntity, 'properties'>): string[] =>
  (list ? list.values : [one?.value]).flatMap((ref: { pathName: string } | undefined) => ref?.pathName || []);
const namesIn = (part: SaveEntity, list: Watched): string[] => (part.properties[list]?.values ?? []).map(({ pathName }: { pathName: string }) => pathName);
const isSame = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((name) => b.includes(name));

/** The signal with its post on this side. On the right, the game saves nothing about it. */
export function withHand<Made extends Pick<PartTemplate, 'part'>>(template: Made, isLeft: boolean): Made {
  const { mIsLeftHanded: _, ...rest } = template.part.properties;
  const own = { type: 'BoolProperty', name: 'mIsLeftHanded', propertyTagType: { name: 'BoolProperty', children: [] }, value: true, flags: 0x10 };
  return { ...template, part: { ...template.part, properties: { ...rest, ...(isLeft && { mIsLeftHanded: own }) } } as SaveEntity };
}

/** Lets signals and switch controls name the railways at their place. What an edit didn't touch stays as it was. */
export function settleSignals(from: Blueprint, to: Blueprint): Blueprint {
  const posts = from === to ? [] : to.objects.filter(isPart).filter((part) => isSignal(part) || isSwitchControl(part.typePath));
  if (posts.length === 0) return to;
  const old = new Set(from.objects);
  const rails = trackEnds(to);
  const isOld = new Set(to.objects.filter((object) => old.has(object)).map(({ instanceName }) => instanceName));
  const joined = onwardLinks(to);
  const branches = ({ id }: { id: string }): number => joined(id).length;
  const claimed = new Set(posts.filter((post) => old.has(post) && isSwitchControl(post.typePath)).flatMap(controlledBy));
  /** Other tracks can end in the same spot. A control is about one that parts: the one that it names, or one that no other control has. */
  const switched = <End extends { id: string }>(ends: readonly End[], own: readonly string[]): End[] => {
    const rank = (end: End) => Math.min(2, branches(end)) * 4 + (own.includes(end.id) ? 2 : 0) + (claimed.has(end.id) && !own.includes(end.id) ? 0 : 1);
    return [...ends].sort((a, b) => rank(b) - rank(a) || branches(b) - branches(a)).slice(0, 1);
  };
  /** An edit can leave the end that a control names without a branch, while another one in the same spot still parts. */
  const isIdle = (post: SaveEntity, ends: readonly { id: string }[]): boolean =>
    isSwitchControl(post.typePath) && ends.some((end) => branches(end) > 1) && !controlledBy(post).some((id) => branches({ id }) > 1);
  const isOldForm = to.header.saveVersion < LISTS_ENDS;
  const changed = new Map<SaveEntity, SaveEntity>();
  for (const post of posts) {
    const { translation, rotation } = post.transform;
    const here = rails.filter(({ position }) => distance(position, translation) < NEAR);
    const lists: Watched[] = isSignal(post) ? ['mGuardedConnections', 'mObservedConnections'] : ['mControlledConnections'];
    const saved = isSignal(post) ? lists.map((list) => namesIn(post, list)) : [controlledBy(post)];
    const ahead = rotate(rotation, { x: 1, y: 0, z: 0 });
    const along = ({ facing }: (typeof here)[number]) => facing.x * ahead.x + facing.y * ahead.y;
    const guarded = here.filter((end) => along(end) > 0.7);
    const isKept = here.every(({ partId }) => isOld.has(partId)) && saved.flat().every((name) => !name || here.some(({ id }) => id === name));
    if (old.has(post) && isKept && !isIdle(post, guarded)) continue;
    const wanted = (isSignal(post) ? [guarded, here.filter((end) => along(end) < -0.7)] : [switched(guarded, saved[0]!)]).map((ends) => ends.map(({ id }) => id));
    if (!isSignal(post)) for (const name of wanted[0]!) claimed.add(name);
    const single = isOldForm && isSwitchControl(post.typePath);
    if (lists.every((list, i) => isSame(saved[i]!, wanted[i]!) && (single ? 'mControlledConnection' : list) in post.properties)) continue;
    const others = Object.entries(post.properties).filter(([name]) => name !== 'mControlledConnection' && !lists.includes(name as Watched));
    const own = single
      ? { mControlledConnection: objectProperty('mControlledConnection', wanted[0]![0] ?? '') }
      : Object.fromEntries(lists.map((list, i) => [list, listProperty(list, wanted[i]!.map(referenceTo))]));
    const properties = { ...own, ...Object.fromEntries(others) };
    changed.set(post, { ...post, properties } as unknown as SaveEntity);
  }
  return changed.size ? { ...to, objects: to.objects.map((object) => changed.get(object as SaveEntity) ?? object) } : to;
}
