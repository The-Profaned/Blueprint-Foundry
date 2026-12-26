import type { Blueprint, SaveEntity, Vec3 } from '../blueprint/types';
import { joinColumns } from '../editor/columns';
import { addSpline, endOf, join } from '../editor/connect';
import { canJoin, MOST_BRANCHES, railways, type Connector } from '../editor/connectors';
import { distance, subtract } from '../editor/math';
import { isPart, makeTemplate, nameSource, withObjects, type PartTemplate } from '../editor/operations';
import { withPaintOf } from '../editor/paint';
import { routeCurve, routeRail } from '../editor/routes';
import { addSwitchControl, sortBranches } from '../editor/tracks';
import { limits, rules, toPlacedParts, type PlacementIssue, type RulesContext } from '../rules';
import { bendsTighterThan, measureSpline } from '../rules/geometry';
import { isBelt, isHypertube, isLift, isPipe, isSwitchControl, isTrack } from '../rules/families';
import { meet, openConnections } from './connections';

// What the game's Auto Connect mode does with a blueprint that is being placed: the open ends of its belts, pipes and
// tracks join what is near, directly where they touch and else with a new line in Curve mode.

/** An open end of the new parts, and what it goes to. */
export interface Pair {
  own: string;
  other: string;
}

export interface Connected {
  blueprint: Blueprint;
  pairs: Pair[];
  /** The lines that were drawn, and the switch controls of the tracks among them. */
  added: string[];
  issues: PlacementIssue[];
  /** Ends that could go together, if a line fitted between them. */
  refused: (Pair & { why: string })[];
}

/**
 * How far a new line can be from end to end, in cm: two foundations (wiki, Patch 1.1.0.2). Tried in 1.2.6: moved nearer
 * by 1 m at a time, belts, pipes and tracks first join when 16 m are left. For hypertubes it is a guess.
 */
export const REACH: Record<string, number> = { belt: 1600, pipe: 1600, hyper: 1600, rail: 1600 };
/** No line is longer than this, however it is made. */
const LONGEST: Record<string, number> = {
  belt: limits.BELT_MAX_LENGTH, pipe: limits.PIPE_MAX_LENGTH, hyper: limits.HYPERTUBE_MAX_LENGTH, rail: limits.RAIL_MAX_LENGTH,
};

const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const back = ({ x, y, z }: Vec3): Vec3 => ({ x: -x, y: -y, z: -z });

/** The ends of several tracks that stop in the same place, going the same way, are one: they all go on from there. */
const isSame = (one: Connector, end: Connector): boolean =>
  one.id === end.id || (one.kind === 'rail' && end.kind === 'rail' && distance(one.position, end.position) < 1 && dot(one.facing, end.facing) > 0.99);
const together = (all: readonly Connector[], end: Connector): Connector[] =>
  [end, ...all.filter((one) => one.id !== end.id && isSame(one, end))].slice(0, railways.canBranch ? MOST_BRANCHES : 1);

interface Place {
  /** The end of the new parts. */
  a: Connector;
  b: Connector;
  aside: number;
  away: number;
}

const byPlace = (one: Place, two: Place): number => one.aside - two.aside || one.away - two.away;

/**
 * Where the ends go, as the game decides it (headers, `UpdateAutomaticConnections`): each place falls to the end that is
 * best for it, and each end then takes the best of those that fell to it. If no line fits there, it stays open.
 */
function choose(own: readonly Connector[], others: readonly Connector[]): Place[] {
  const best = (places: readonly Place[], idOf: (place: Place) => string): Place[] => {
    const found = new Map<string, Place>();
    for (const place of places) {
      const now = found.get(idOf(place));
      if (!now || byPlace(place, now) < 0) found.set(idOf(place), place);
    }
    return [...found.values()];
  };
  const places = own
    .filter((a, i) => a.kind !== 'rail' || !own.slice(0, i).some((one) => isSame(one, a)))
    .flatMap((a) =>
      others
        .filter((b) => meet(a, b) || couldReach(a, b))
        .map((b) => (meet(a, b) ? { a, b, aside: 0, away: 0 } : { a, b, aside: misalignment(a, b), away: distance(a.position, b.position) })));
  return best(best(places, ({ b }) => b.id), ({ a }) => a.id).sort(byPlace);
}

/** Whether a line could go from one to the other if it were as long as it takes. */
const areOpposite = (a: Connector, b: Connector): boolean => {
  const gap = subtract(b.position, a.position);
  return canJoin(a, b) && dot(gap, a.facing) > 0 && dot(gap, b.facing) < 0;
};
const couldReach = (a: Connector, b: Connector): boolean => areOpposite(a, b) && distance(a.position, b.position) <= REACH[a.kind]!;

/** Whether nothing but `REACH` keeps two ends apart that a line could go between. */
export const isOnlyTooFar = (a: Connector, b: Connector): boolean => {
  const away = distance(a.position, b.position);
  return areOpposite(a, b) && away > REACH[a.kind]! && away <= LONGEST[a.kind]!;
};

/** For the player. */
export const reachOf = (kind: string): string => `Auto Connect reaches ${REACH[kind]! / 100} m${kind === 'hyper' ? ', which is a guess for hypertubes' : ''}`;

/** Why two ends of the same kind can't go together, whatever is between them. Nothing if they could. */
export function whyNot(a: Connector, b: Connector): string | undefined {
  if (meet(a, b) || couldReach(a, b)) return undefined;
  if (!canJoin(a, b)) return a.flow === 'output' ? 'items come out of both' : 'items go into both';
  if (!areOpposite(a, b)) return dot(a.facing, b.facing) < -0.5 ? 'one reaches past the other' : "they don't face each other";
  return `they are ${(distance(a.position, b.position) / 100).toFixed(1)} m apart, and ${reachOf(a.kind)}`;
}

/** Whether the ends of this part look for a connection when its blueprint is placed. Those of other parts only wait for one. */
export const isLine = (typePath: string): boolean => [isBelt, isLift, isPipe, isHypertube, isTrack].some((is) => is(typePath));

/**
 * How far two ends are from lying in one line, in cm: what each is aside of where the other points. The game takes the
 * best aligned in place of the nearest since version 1.1 (wiki, Patch 1.1.0.2). How it measures that is a guess.
 */
export function misalignment(a: Connector, b: Connector): number {
  const gap = subtract(b.position, a.position);
  const aside = ({ facing }: Connector) => Math.sqrt(Math.max(0, dot(gap, gap) - dot(gap, facing) ** 2));
  return Math.round(aside(a) + aside(b));
}

/** What a new line from this end is made like: the belt, pipe or track itself, or the belt as fast as the lift. It has the same paint (wiki, Patch 1.1.0.4). */
function likeOf(blueprint: Blueprint, part: SaveEntity, templates: readonly PartTemplate[]): PartTemplate | undefined {
  const { typePath, instanceName } = part;
  if (!isLift(typePath)) return makeTemplate(blueprint, instanceName);
  const mark = /Mk\d/.exec(typePath)?.[0];
  const belt = templates.find((template) => isBelt(template.typePath) && template.typePath.includes(`${mark}_C`));
  return belt && { ...belt, part: withPaintOf(part, belt.part) };
}

/**
 * Connects the open ends of `ids`. Pairs that are `locked` stay as they are, also where no line can go any more, which is
 * then a problem. The others are chosen anew. What they leave open can still join in a next round, with these pairs locked.
 * `base` is the blueprint before `ids` were put in it. With it, this takes no longer in a big design.
 */
export function connectOpen(
  blueprint: Blueprint, ids: ReadonlySet<string>, templates: readonly PartTemplate[], context: RulesContext, locked: readonly Pair[] = [], base?: Blueprint,
): Connected {
  const parts = new Map(blueprint.objects.filter(isPart).map((part) => [part.instanceName, part]));
  const placed = toPlacedParts(blueprint, base);
  const open = openConnections(blueprint, base);
  const byId = new Map(open.map((one) => [one.id, one]));
  const typeOf = ({ partId }: Connector) => parts.get(partId)!.typePath;
  const own = open.filter((one) => ids.has(one.partId) && isLine(typeOf(one)));
  const others = open.filter(({ partId }) => !ids.has(partId));

  let names: ((oldName: string) => string) | undefined;
  const newName = (oldName: string) => (names ??= nameSource(blueprint))(oldName);
  const taken = new Set<string>();
  const lockedEnds = locked.flatMap((pair) => [byId.get(pair.own) ?? [], byId.get(pair.other) ?? []].flat());
  const isFree = (end: Connector) => !lockedEnds.some((one) => isSame(one, end));
  const wanted = choose(own.filter(isFree), others.filter(isFree));
  // Lines are drawn in what they can touch, and only then in the whole design.
  const asked = new Set([...ids, ...wanted.map(({ b }) => b.partId), ...locked.flatMap(({ other }) => byId.get(other)?.partId ?? [])]);
  const hasTracks = own.some(({ kind }) => kind === 'rail');
  const isAsked = ({ instanceName, typePath }: SaveEntity) => asked.has(instanceName) || (hasTracks && (isTrack(typePath) || isSwitchControl(typePath)));
  const nearby = base ? { ...blueprint, objects: blueprint.objects.filter((object) => isAsked(isPart(object) ? object : parts.get(object.parentEntityName)!)) } : blueprint;
  let result = nearby;
  const pairs: Pair[] = [];
  const added: string[] = [];
  const issues: PlacementIssue[] = [];
  const refused: Connected['refused'] = [];
  const refuse = (a: Connector, b: Connector, why: string): false => {
    refused.push({ own: a.id, other: b.id, why });
    return false;
  };

  /** Several tracks that go on from one end make a switch there. */
  const branch = (end: Connector) => {
    result = sortBranches(result, end.id);
    const control = addSwitchControl(result, templates, end, result, newName);
    result = control.blueprint;
    if (control.id) added.push(control.id);
  };

  /** False if no line can go there. */
  const connect = (a: Connector, b: Connector, isLocked: boolean): boolean => {
    const [these, those] = [together(own, a), together(others, b)];
    if (meet(a, b)) {
      // Only one side of a joint can part.
      if (these.length > 1) {
        for (const one of these) result = join(result, one.id, b.id);
        branch(b);
      } else {
        for (const other of those) result = join(result, a.id, other.id);
        if (those.length > 1) branch(a);
      }
    } else {
      const isBack = a.flow === 'input' || b.flow === 'output';
      const [from, to] = isBack ? [b, a] : [a, b];
      const ends = [{ position: from.position, heading: from.facing }, { position: to.position, heading: back(to.facing) }] as const;
      const route = a.kind === 'rail' ? routeRail(...ends) : routeCurve(...ends);
      // Pipes bend up to a limit, which is quicker to tell than the rest.
      if (!isLocked && (!route || ((a.kind === 'pipe' || a.kind === 'hyper') && bendsTighterThan(route, limits.PIPE_MIN_BEND_RADIUS)))) return refuse(a, b, 'It would bend too tightly.');
      const template = route && likeOf(nearby, parts.get(a.partId)!, templates);
      if (!template) {
        if (isLocked) issues.push({ partId: a.partId, severity: 'error', message: "The line to what this is connected to doesn't fit any more." });
        return false;
      }
      const line = addSpline({ ...blueprint, objects: [] }, template, route, [from.id, to.id]);
      const [shown] = toPlacedParts(line.blueprint);
      const faults = rules.check([shown!], { ...context, parts: placed }).filter(({ severity }) => severity === 'error');
      // A track that is only too short still goes there, and with it the whole blueprint can't be built. Seen in 1.2.6.
      const isShort = isTrack(shown!.typePath) && faults.length === 1 && measureSpline(shown!.spline!).length < limits.RAIL_MIN_LENGTH;
      if (faults.length && !isLocked && !isShort) return refuse(a, b, faults[0]!.message);
      const drawn = addSpline(result, template, route, [from.id, to.id], newName);
      result = drawn.blueprint;
      added.push(drawn.id);
      issues.push(...faults.map((fault) => ({ ...fault, partId: drawn.id })));
      for (const [group, end] of [[these, a], [those, b]] as const) {
        if (group.length < 2) continue;
        const near = endOf(result, drawn.id, end === from ? 0 : 1);
        for (const one of group) if (one !== end) result = join(result, near, one.id);
        branch({ ...end, id: near, facing: back(end.facing) });
      }
    }
    for (const { id } of [...these, ...those]) taken.add(id);
    pairs.push({ own: a.id, other: b.id });
    return true;
  };

  for (const pair of locked) {
    const [a, b] = [byId.get(pair.own), byId.get(pair.other)];
    if (a && b && !connect(a, b, true)) pairs.push(pair);
  }
  for (const { a, b } of wanted) if (!taken.has(a.id) && !taken.has(b.id)) connect(a, b, false);
  return { blueprint: joinColumns(putBack(blueprint, nearby, result), ids, base), pairs, added, issues, refused };
}

/** Does to the whole blueprint what was done to a part of it: some objects were changed, and others added. */
function putBack(whole: Blueprint, before: Blueprint, after: Blueprint): Blueprint {
  if (before === whole) return after;
  if (before === after) return whole;
  const changed = new Map(before.objects.flatMap((object, i) => (after.objects[i] === object ? [] : [[object, after.objects[i]!] as const])));
  return withObjects(whole, [...whole.objects.map((object) => changed.get(object) ?? object), ...after.objects.slice(before.objects.length)]);
}
