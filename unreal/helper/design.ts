import {
  changeRecipe, changeTier, extentOf, isMachine, markOf, mirrorParts, recipeOf, recipesFor, repeatParts, suggestStep,
  tierFamilyOf, TIER_FAMILIES, type Note,
} from '../../src/augment';
import { joinTouching } from '../../src/augment/connections';
import { getParts } from '../../src/blueprint/io';
import type { Blueprint, SaveEntity, Transform, Vec3 } from '../../src/blueprint/types';
import { catalog } from '../../src/catalog';
import { add, moveBetween, movePoint, multiply, NO_ROTATION, subtract, yaw, yawOf, ZERO, type RigidMove } from '../../src/editor/math';
import { partName } from '../../src/editor/names';
import {
  componentOwners, duplicateParts, FARTHEST, isWire, LONGEST_BEAM, moveParts, SHORTEST_BEAM, takenAlong, wireOwners, withLength, withOwn,
} from '../../src/editor/operations';
import { isPlatform } from '../../src/editor/platforms';
import { hologramState, type HologramState } from '../../src/feel/hologram';
import { limits, rules, toPlacedParts, type PlacementIssue, type RulesContext } from '../../src/rules';
import { familyOf, isBelt, isFoundation, isHypertube, isPipe, isTrack } from '../../src/rules/families';
import { onFace } from '../../src/rules/snap';
import { groupsIn } from './groups';
import type { Calls, Changed, Host, Placed, Shapes, Told } from './host';

// Changes to many parts at once. Unreal keeps the selection and sends it along as `ids`.
// Power lines among them are ignored, because they follow the parts they connect.

type Axis = 'x' | 'y' | 'z';
/** Missing means the whole design. */
interface Some {
  ids?: string[];
}

export type DesignRequest =
  /** What the parts are, and which tiers and recipes they have and could have. */
  | ({ do: 'describe' } & Some)
  /** The spacing that suits repeating the parts along an axis. Slow for big designs. */
  | ({ do: 'spacing'; axis: Axis } & Some)
  /** Where the parts would go if they were moved, or copied, to where the player points. */
  | ({
      do: 'carry';
      /** The part that snaps, with the others following it. Another is used if it isn't fit for that. */
      held?: string;
      copy: boolean;
      /** Quarter turns, or the held part's own step when it is alone. */
      turns: number;
      point: number[];
      /** The way the surface faces there. */
      normal?: number[];
      /** The part under the pointer. */
      part?: string;
      fine?: boolean;
      /** Added after snapping, in cm. */
      nudge?: number[];
      /** The answer to the `carry` before this one is still on screen, so the ghosts can be left out if they are the same. */
      shown?: boolean;
    } & Some)
  /** Moves or copies the parts to where the last `carry` showed them. */
  | { do: 'drop' }
  /** Turns the parts around their middle and then moves them, without snapping. */
  | ({ do: 'move'; by: number[]; degrees?: number } & Some)
  | ({ do: 'tier'; family: string; mark: number } & Some)
  | ({ do: 'recipe'; machine: string; recipe: string } & Some)
  /** `copy` keeps the original and puts the mirrored copy beside it. */
  | ({ do: 'mirror'; axis: 'x' | 'y'; copy: boolean; skipBlocked?: boolean } & Some)
  | ({ do: 'repeat'; step: number[]; count: number } & Some)
  /** Where exactly one part is, and how long if it is a beam. */
  | { do: 'exact'; id: string }
  /** Puts one part exactly there. What is missing stays as it is. */
  | { do: 'adjust'; id: string; at?: number[]; heading?: number; length?: number };

type Of<Name extends DesignRequest['do']> = Extract<DesignRequest, { do: Name }>;

export type DesignReply =
  | {
      is: 'described';
      kinds: { type: string; name: string; count: number }[];
      /** `mark` is null when the parts differ. */
      tiers: { family: string; name: string; count: number; mark: number | null; marks: number[] }[];
      /** `recipe` is null when none is set, and when the machines differ, which `mixed` tells apart. */
      recipes: {
        machine: string;
        name: string;
        count: number;
        recipe: string | null;
        mixed: boolean;
        options: { path: string; name: string }[];
      }[];
    }
  | { is: 'spacing'; axis: Axis; cm: number }
  | {
      is: 'exact';
      id: string;
      type: string;
      name: string;
      at: number[];
      /** In degrees, from -180 to 180. */
      heading: number;
      /** In cm, with the lengths a beam can have. Null for other parts. */
      length: { cm: number; min: number; max: number } | null;
    }
  | Carried;

/**
 * Where the parts would go. `ghosts` has them as they would be, with the power lines that follow. When
 * they are moved and not copied, they have the ids of the parts that they stand for.
 */
export interface Carried {
  is: 'carried';
  held: string;
  /** The one move that all of them make. */
  move: number[];
  /** Missing when they are where they were shown already. */
  ghosts?: Placed[];
  shapes: Shapes;
  state: HologramState;
  problem: string;
}

/** A changed blueprint, or the same one if nothing changed, and what to tell the player about it. */
type Edited = { blueprint: Blueprint; renamed?: ReadonlyMap<string, string> } & Told;

/** What a request is about. */
export interface Target {
  blueprint: Blueprint;
  context: RulesContext;
  parts: SaveEntity[];
  /** Of the parts, so without power lines. */
  ids: ReadonlySet<string>;
  /** What stays selected if nothing else is said. With nothing selected the whole design changes, and still nothing is. */
  same: string[];
}

interface Carry {
  blueprint: Blueprint;
  ids: ReadonlySet<string>;
  copy: boolean;
  move: RigidMove;
  issues: PlacementIssue[];
  ghosts: SaveEntity[];
  /** The blueprint as it would be, with the ghosts in it. */
  within: Blueprint;
}

/** The size of a room whose walls are never reached. */
export const NOWHERE_NEAR: Vec3 = { x: 1e7, y: 1e7, z: 1e7 };

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const vec = ([x = 0, y = 0, z = 0]: number[]): Vec3 => ({ x, y, z });
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

/** The one value they all share, or undefined when they differ. */
const shared = <T>(values: readonly T[]): T | undefined =>
  values.every((value) => value === values[0]) ? values[0] : undefined;

function groupBy<K>(parts: readonly SaveEntity[], keyOf: (part: SaveEntity) => K | undefined): Map<K, SaveEntity[]> {
  const groups = new Map<K, SaveEntity[]>();
  for (const part of parts) {
    const key = keyOf(part);
    if (key === undefined) continue;
    const members = groups.get(key);
    if (members) members.push(part);
    else groups.set(key, [part]);
  }
  return groups;
}

/** Belts, pipes and tracks go where they were drawn. They have no place of their own to snap to. */
const isLine = ({ typePath }: SaveEntity): boolean =>
  [isBelt, isPipe, isHypertube, isTrack].some((is) => is(typePath));

const isElevator = ({ typePath }: SaveEntity): boolean => familyOf(typePath) === 'elevator';

const isUpright = ({ rotation: { x, y } }: RigidMove): boolean => Math.hypot(x, y) < 1e-6;

export function design(host: Host): Calls<DesignReply | Changed> {
  const carrying = new Carrying();
  const ghostsOf = ghostSender(host);
  host.watch(() => carrying.stop());

  const target = (ids: string[] | undefined): Target => {
    const { blueprint } = host;
    const parts = chosen(blueprint, ids);
    // A selection of nothing but power lines.
    if (parts.length === 0) throw new Error('Power lines only follow the parts they connect.');
    const names = parts.map(({ instanceName }) => instanceName);
    return { blueprint, context: host.context(), parts, ids: new Set(names), same: ids ? names : [] };
  };
  const groups = groupsIn(host);
  const commit = ({ blueprint, renamed, ...told }: Edited, from: string[]) => {
    groups.renamed = renamed;
    return host.commit(blueprint, { ...told, from });
  };
  const edit =
    <Request extends Some>(change: (request: Request, target: Target) => Edited) =>
    (request: Request) => commit(change(request, target(request.ids)), request.ids ?? []);

  return {
    describe: ({ ids }: Some) => describe(host.blueprint, ids),
    spacing: ({ ids: some, axis }: Of<'spacing'>) => {
      const { blueprint, ids } = target(some);
      return { is: 'spacing', axis, cm: suggestStep(blueprint, ids, axis) };
    },
    carry: (request: Of<'carry'>) => {
      const { ghosts, within, ...reply } = carrying.show(request, target(request.ids));
      return { ...reply, ...ghostsOf(ghosts, within, request.shown) };
    },
    drop: () => {
      const { from, ...result } = carrying.drop(host.blueprint);
      return commit(result, from);
    },
    move: edit(move),
    tier: edit(tier),
    recipe: edit(recipe),
    mirror: edit(mirror),
    repeat: edit(repeat),
    exact: ({ id }: Of<'exact'>) => {
      const { typePath: type, transform, properties } = only(host.blueprint, id);
      const { x, y, z } = transform.translation;
      const cm: number | undefined = properties.mLength?.value;
      return {
        is: 'exact', id, type, name: partName(type), at: [x, y, z], heading: yawOf(transform.rotation),
        length: cm === undefined ? null : { cm, min: SHORTEST_BEAM, max: LONGEST_BEAM },
      };
    },
    adjust: (request: Of<'adjust'>) => commit(adjust(request, only(host.blueprint, request.id), host), [request.id]),
  };
}

const isSame = (a: number[] | undefined, b: number[]): boolean => a?.length === b.length && b.every((value, i) => value === a[i]);

/** Draws ghosts, and leaves out the triangles that Unreal has on screen already. */
export function ghostSender(host: Host) {
  /** The triangles of the ghosts on screen that are sent with every answer, which are those of lines. */
  let drawn: Shapes = {};
  host.watch(() => (drawn = {}));
  return (parts: SaveEntity[] | undefined, within: Blueprint, shown = false): Pick<Carried, 'ghosts' | 'shapes'> => {
    if (!parts) return { shapes: {} };
    const all: Shapes = {};
    const ghosts = parts.map((part) => host.placed(part, all, within));
    // Unreal only moves the ghosts it has, unless a shape is sent again. Most lines keep theirs.
    const known = shown ? drawn : {};
    drawn = { ...known, ...all };
    return { ghosts, shapes: Object.fromEntries(Object.entries(all).filter(([name, corners]) => !isSame(known[name], corners))) };
  };
}

/** A part that has a place of its own. */
function only(blueprint: Blueprint, id: string): SaveEntity {
  const part = getParts(blueprint).find(({ instanceName }) => instanceName === id);
  if (!part) throw new Error('That part is gone.');
  if (isWire(part)) throw new Error('A power line follows the parts it connects.');
  return part;
}

function adjust({ id, at, heading, length }: Of<'adjust'>, part: SaveEntity, host: Host): Edited {
  const given = [...(at ?? []), heading, length].filter((value) => value !== undefined);
  if (!given.every(Number.isFinite) || (at && at.length !== 3)) throw new Error("That isn't a number.");
  if (at?.some((value) => Math.abs(value) > FARTHEST)) throw new Error('That is too far away.');
  const { blueprint } = host;
  const ids = withOwn(blueprint, new Set([id]));
  const { translation, rotation } = part.transform;
  const move: RigidMove = {
    ...turnAround(translation, heading === undefined ? 0 : heading - yawOf(rotation)),
    translation: at ? subtract(vec(at), translation) : ZERO,
  };
  const { blueprint: apart, detached } = moveParts(blueprint, ids, move);
  const placed = joined(blueprint, apart, ids);
  const old: number | undefined = part.properties.mLength?.value;
  if (length !== undefined && old === undefined) throw new Error('Only beams have a length to change.');
  const cm = Math.min(LONGEST_BEAM, Math.max(SHORTEST_BEAM, length ?? 0));
  const next = length === undefined || cm === old ? placed : withLength(placed, id, cm);
  const context = host.context();
  const notes = next === blueprint ? [] : notesOf(newIssues(next, ids, ownFaults(blueprint, ids, context), context));
  return edited(blueprint, { blueprint: next, notes }, [id], `Changed ${partName(part.typePath)}.${cameApart(detached)}`);
}

function move({ by, degrees = 0 }: Of<'move'>, { blueprint, context, parts, ids, same }: Target): Edited {
  const how = { ...turnAround(middleOf(parts), degrees), translation: vec(by) };
  return moved(blueprint, ids, how, faultsAfter(blueprint, ids, how, context), same);
}

function tier({ family, mark }: Of<'tier'>, { blueprint, ids, same }: Target): Edited {
  const result = changeTier(blueprint, ids, family, mark);
  // Changing a tier renames parts, so the same places in the list give the new names.
  const kept = new Set(same);
  const selected = blueprint.objects.flatMap(({ instanceName }, i) =>
    kept.has(instanceName) ? [result.blueprint.objects[i]!.instanceName] : [],
  );
  return edited(blueprint, result, selected, `Changed ${count(result.ids.length, 'part')} to Mk.${mark}.`);
}

function recipe({ machine, recipe: path }: Of<'recipe'>, { blueprint, parts, same }: Target): Edited {
  const machines = parts.filter(({ typePath }) => typePath === machine).map(({ instanceName }) => instanceName);
  const result = changeRecipe(blueprint, new Set(machines), path);
  return edited(blueprint, result, same, `Changed the recipe of ${count(result.ids.length, 'machine')}.`);
}

function repeat({ step, count: wanted }: Of<'repeat'>, { blueprint, ids, same }: Target): Edited {
  const copies = Math.min(50, Math.max(1, Math.round(wanted) || 1));
  const result = repeatParts(blueprint, { ids, step: vec(step), count: copies });
  return edited(blueprint, result, result.added ? result.ids : same, `Added ${count(result.added, 'copy', 'copies')}.`);
}

/** Remembers what the last `carry` showed, so that `drop` does exactly that. */
export class Carrying {
  private carried: Carry | undefined;
  /** What was already wrong with the parts being carried, whatever is around them. */
  private known: { blueprint: Blueprint; key: string; faults: ReadonlySet<string> } | undefined;

  stop(): void {
    this.carried = this.known = undefined;
  }

  show(
    { held: wantedHeld, copy, turns, point, normal, part, fine = false, nudge = [], shown }: Of<'carry'>,
    { blueprint, context, parts, ids }: Target,
  ): Omit<Carried, 'ghosts' | 'shapes'> & { ghosts?: SaveEntity[]; within: Blueprint } {
    const owns = (owner: SaveEntity, id?: string) => id !== undefined && takenAlong(owner).includes(id);
    // Stops follow their elevator, and tracks their platform. Signs follow their poles, which stand on the floor.
    const leads = (one: SaveEntity) => isElevator(one) || isPlatform(one);
    const free = parts.filter((one) =>
      leads(one) || !parts.some((other) => (leads(other) ? owns(other, one.instanceName) : owns(one, other.instanceName))));
    const wanted = parts.find((one) => one.instanceName === wantedHeld);
    const candidates = holdable(free);
    const held =
      candidates.find((one) => one === wanted) ??
      candidates.find((one) => wanted && (owns(wanted, one.instanceName) || owns(one, wantedHeld))) ??
      bestToHold(candidates);
    const others = copy ? context.parts : context.parts.filter(({ id }) => !ids.has(id));
    const on = others.find(({ id }) => id === part);
    const hit = { point: onFace(on, vec(point), normal && vec(normal)), ...(on && { partId: on.id }) };
    const degrees = turns * (free.length === 1 ? rules.rotationStep(held.typePath) : 90);
    const snapped = snapMove(held, free.length, degrees, { ...context, parts: others, hit, fine });
    const move = { ...snapped, translation: add(snapped.translation, vec(nudge)) };
    return this.at(move, held.instanceName, copy, shown, { blueprint, context, parts, ids });
  }

  /** The same for a move that is known already. */
  at(
    move: RigidMove, held: string, copy: boolean, shown = false, { blueprint, context, ids }: Omit<Target, 'same'>,
  ): Omit<Carried, 'ghosts' | 'shapes'> & { ghosts?: SaveEntity[]; within: Blueprint } {
    const last = this.carried;
    const isSame =
      last?.blueprint === blueprint && last.copy === copy && last.ids.size === ids.size &&
      [...ids].every((id) => last.ids.has(id)) && JSON.stringify(last.move) === JSON.stringify(move);
    // The crosshair moves far more often than the snapped place does.
    const { issues, ghosts, within } = isSame ? last : this.tryOut(blueprint, ids, move, copy, context);
    this.carried = { blueprint, ids, copy, move, issues, ghosts, within };
    const { x, y, z, w } = move.rotation;
    const at = movePoint(move, ZERO);
    const worst = issues.find(({ severity }) => severity === 'error') ?? issues[0];
    return {
      is: 'carried',
      held,
      move: [at.x, at.y, at.z, x, y, z, w, 1, 1, 1],
      ...(!(shown && isSame) && { ghosts }),
      within,
      state: hologramState(issues),
      problem: worst?.message ?? '',
    };
  }

  /** The parts as they would be, and what that would add to what is wrong already. */
  private tryOut(
    blueprint: Blueprint, ids: ReadonlySet<string>, move: RigidMove, copy: boolean, context: RulesContext,
  ): Pick<Carry, 'issues' | 'ghosts' | 'within'> {
    const key = [...ids].join();
    if (this.known?.blueprint !== blueprint || this.known.key !== key)
      this.known = { blueprint, key, faults: ownFaults(blueprint, ids, context) };
    const { faults } = this.known;
    if (!copy) {
      const { blueprint: next } = moveParts(blueprint, ids, move);
      const owners = componentOwners(blueprint);
      const isAlong = (part: SaveEntity) =>
        ids.has(part.instanceName) || wireOwners(part, owners)?.some((owner) => owner !== undefined && ids.has(owner));
      return { issues: newIssues(next, ids, faults, context), ghosts: getParts(next).filter(isAlong), within: next };
    }
    const { blueprint: next, ids: copies } = duplicateParts(blueprint, ids, move);
    const originalOf = new Map([...copyNames(blueprint, ids, copies)].map(([original, id]) => [id, original]));
    // Copies are named again when they are put down, so issues go by the originals.
    const issues = newIssues(next, new Set(copies), faults, context, (id) => originalOf.get(id) ?? id);
    const known = new Set(blueprint.objects.map(({ instanceName }) => instanceName));
    return { issues, ghosts: getParts(next).filter(({ instanceName }) => !known.has(instanceName)), within: next };
  }

  drop(blueprint: Blueprint): Edited & { from: string[] } {
    const { carried } = this;
    if (!carried || carried.blueprint !== blueprint) throw new Error('Nothing is being moved.');
    const { ids, copy, move, issues } = carried;
    if (hologramState(issues) === 'blocked') throw new Error(`That doesn't fit there. ${issues.find(({ severity }) => severity === 'error')!.message}`);
    const from = [...ids];
    if (!copy) return { ...moved(blueprint, ids, move, issues, from), from };
    const added = duplicateParts(blueprint, ids, move);
    const result = { blueprint: joined(blueprint, added.blueprint, new Set(added.ids)), notes: notesOf(issues, copyNames(blueprint, ids, added.ids)) };
    return { ...edited(blueprint, result, added.ids, `Copied ${count(ids.size, 'part')}.`), from };
  }
}

function moved(
  blueprint: Blueprint, ids: ReadonlySet<string>, move: RigidMove, issues: readonly PlacementIssue[], selected: string[],
): Edited {
  const { blueprint: next, detached } = moveParts(blueprint, ids, move);
  return edited(blueprint, { blueprint: joined(blueprint, next, ids), notes: notesOf(issues) }, selected, `Moved ${count(ids.size, 'part')}.${cameApart(detached)}`);
}

/** Joins what was moved to what it touches there, so that moving it back leaves nothing apart. */
const joined = (before: Blueprint, after: Blueprint, ids: ReadonlySet<string>): Blueprint =>
  after === before ? before : joinTouching(after, ids);

const cameApart = (joints: number): string =>
  joints > 0 ? ` ${count(joints, 'belt, pipe or rail joint')} came apart, because only one side moved.` : '';

/** The parts among these that can be changed with what belongs to them, or all of them. */
export function chosen(blueprint: Blueprint, ids: readonly string[] | undefined): SaveEntity[] {
  const wanted = ids && withOwn(blueprint, new Set(ids));
  return getParts(blueprint).filter((part) => !isWire(part) && (!wanted || wanted.has(part.instanceName)));
}

/** Each part and its copy. Copies come in the order of their originals. */
const copyNames = (blueprint: Blueprint, ids: ReadonlySet<string>, copies: readonly string[]): Map<string, string> =>
  new Map(chosen(blueprint, [...ids]).map(({ instanceName }, i) => [instanceName, copies[i]!]));

function edited(
  before: Blueprint, { blueprint, notes, renamed }: { blueprint: Blueprint; notes: Note[]; renamed?: ReadonlyMap<string, string> }, selected: string[], done: string, canSkip = false,
): Edited {
  return { blueprint, selected, notes, done: blueprint === before ? '' : done, canSkip, ...(renamed && { renamed }) };
}

/** Counts power lines too, because they can be selected and deleted. */
function kindsOf(blueprint: Blueprint, ids: readonly string[] | undefined) {
  const wanted = ids && new Set(ids);
  const parts = getParts(blueprint).filter(({ instanceName }) => !wanted || wanted.has(instanceName));
  return [...groupBy(parts, ({ typePath }) => typePath)]
    .map(([type, members]) => ({ type, name: partName(type), count: members.length }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

function describe(blueprint: Blueprint, ids: readonly string[] | undefined): DesignReply {
  const parts = chosen(blueprint, ids);
  const byFamily = groupBy(parts, ({ typePath }) => tierFamilyOf(typePath)?.id);
  const byMachine = groupBy(parts, ({ typePath }) => (isMachine(typePath) ? typePath : undefined));
  return {
    is: 'described',
    kinds: kindsOf(blueprint, ids),
    tiers: TIER_FAMILIES.flatMap(({ id, name, tiers }) => {
      const members = byFamily.get(id);
      if (!members) return [];
      const mark = shared(members.map(({ typePath }) => markOf(typePath))) ?? null;
      return [{ family: id, name, count: members.length, mark, marks: tiers.map((tier) => tier.mark) }];
    }),
    recipes: [...byMachine].map(([machine, members]) => {
      const recipes = members.map((part) => recipeOf(part)?.path);
      const recipe = shared(recipes) ?? null;
      return {
        machine,
        name: `${partName(machine)} recipe`,
        count: members.length,
        recipe,
        mixed: recipe === null && recipes.some((path) => path !== undefined),
        options: recipesFor(machine)
          .map(({ path, name }) => ({ path, name }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    }),
  };
}

function mirror(
  { axis, copy, skipBlocked = false, ids: chosenIds }: Of<'mirror'>, { blueprint, ids }: Target,
): Edited {
  const { low, high } = extentOf(blueprint, ids, axis);
  // The whole design turns over around the middle of the designer.
  const at = copy ? high : chosenIds ? (low + high) / 2 : 0;
  const result = mirrorParts(blueprint, { ids, axis, at, copy, skipBlocked });
  const blocked = new Set(result.notes.filter(({ severity }) => severity === 'blocked').flatMap(({ partIds }) => partIds));
  const canSkip = !skipBlocked && blocked.size > 0 && blocked.size < ids.size;
  const parts = count(result.ids.length, 'part');
  // Parts that were left out stay selected, so that they can be dealt with next.
  const same = result.blueprint === blueprint ? [...ids] : [...result.ids, ...blocked];
  const selected = copy && result.blueprint !== blueprint ? result.ids : chosenIds ? same : [];
  return edited(blueprint, result, selected, copy ? `Added a mirrored copy of ${parts}.` : `Mirrored ${parts}.`, canSkip);
}

// Moving --------------------------------------------------------------------------------------

/** The parts a group can be held by. Foundations carry the grid that the rest was built on, so they come first. */
function holdable(parts: readonly SaveEntity[]): readonly SaveEntity[] {
  const floors = parts.filter(({ typePath }) => isFoundation(typePath));
  if (floors.length > 0) return floors;
  const solid = parts.filter((part) => !isLine(part));
  return solid.length > 0 ? solid : parts;
}

/** The lowest part, nearest to the middle, which is what a design stands on. */
function bestToHold(from: readonly SaveEntity[]): SaveEntity {
  const [x, y] = (['x', 'y'] as const).map((axis) => sum(from.map((part) => part.transform.translation[axis])) / from.length);
  const away = ({ transform: { translation: t } }: SaveEntity) => Math.hypot(t.x - x!, t.y - y!);
  return from.reduce((best, part) => {
    const higher = part.transform.translation.z - best.transform.translation.z;
    return higher < -1 || (higher < 1 && away(part) < away(best)) ? part : best;
  });
}

const turnAround = (pivot: Vec3, degrees: number): RigidMove => ({
  pivot,
  rotation: degrees === 0 ? NO_ROTATION : yaw(degrees),
  translation: ZERO,
});

/** One part turns around its origin. A group turns around its middle, kept on the 1 m grid. */
function middleOf(parts: readonly SaveEntity[]): Vec3 {
  const points = parts.map(({ transform }) => transform.translation);
  if (points.length === 1) return points[0]!;
  const middle = (axis: Axis) => {
    const values = points.map((point) => point[axis]);
    return Math.round((Math.min(...values) + Math.max(...values)) / 200) * 100;
  };
  return { x: middle('x'), y: middle('y'), z: middle('z') };
}

/** Takes the held part where the game would put it if it were being built, and everything else along. */
function snapMove(held: SaveEntity, size: number, degrees: number, context: RulesContext & { hit: { point: Vec3 } }): RigidMove {
  const { typePath, transform: from } = held;
  const { point } = context.hit;
  const shape = catalog.get(typePath)?.shape;
  const lift = shape && 'bounds' in shape ? -shape.bounds.min.z : 0;
  if (size === 1 ? !isLine(held) : isFoundation(typePath)) {
    const rotation = degrees === 0 ? from.rotation : multiply(yaw(degrees), from.rotation);
    const wanted: Transform = { ...from, translation: add(point, { x: 0, y: 0, z: lift }), rotation };
    const placed = toPlacedParts({ ...EMPTY, objects: [held] } as unknown as Blueprint)[0]!;
    const move = moveBetween(from, rules.snap({ ...placed, id: '', transform: wanted }, context));
    // A single part may be laid against a wall. A group would fall over with it.
    if (size === 1 || isUpright(move)) return move;
  }
  // Whole steps keep the parts on the grid they are on, also when the held one is a little off it.
  const steps = (distance: number, step: number) => Math.round(distance / step) * step;
  const step = context.fine ? limits.FINE_GRID : limits.GRID;
  const { x, y, z } = from.translation;
  return {
    ...turnAround(from.translation, degrees),
    translation: {
      x: steps(point.x - x, step),
      y: steps(point.y - y, step),
      z: steps(point.z + (isLine(held) ? 0 : lift) - z, limits.FINE_GRID),
    },
  };
}
const EMPTY = { header: {}, name: '' };

// Checking ------------------------------------------------------------------------------------

const faultKey = ({ partId, message }: PlacementIssue): string => `${partId}|${message}`;

/** What is wrong with these parts even without a room and other parts around them. */
export function ownFaults(blueprint: Blueprint, ids: ReadonlySet<string>, context: RulesContext): Set<string> {
  const parts = toPlacedParts(blueprint).filter(({ id }) => ids.has(id));
  return new Set(rules.check(parts, { ...context, parts, designerSize: NOWHERE_NEAR }).map(faultKey));
}

/** What is wrong with these parts now, leaving out faults that the parts had before. `before` gives their names from then, and `base` is a blueprint that this one was made from by a few edits. */
export function newIssues(
  blueprint: Blueprint, ids: ReadonlySet<string>, faults: ReadonlySet<string>, context: RulesContext, before = (id: string) => id, base?: Blueprint,
): PlacementIssue[] {
  const parts = toPlacedParts(blueprint, base);
  return rules
    .check(parts.filter(({ id }) => ids.has(id)), { ...context, parts })
    .map((issue) => ({ ...issue, partId: before(issue.partId) }))
    .filter((issue) => !faults.has(faultKey(issue)));
}

const faultsAfter = (blueprint: Blueprint, ids: ReadonlySet<string>, move: RigidMove, context: RulesContext): PlacementIssue[] =>
  newIssues(moveParts(blueprint, ids, move).blueprint, ids, ownFaults(blueprint, ids, context), context);

/** Problems as notes. The parts were moved all the same, so none of them counts as blocked. */
export function notesOf(issues: readonly PlacementIssue[], names?: ReadonlyMap<string, string>): Note[] {
  const notes = new Map<string, Note>();
  for (const { partId: id, message } of issues) {
    const partId = names?.get(id) ?? id;
    const known = notes.get(message);
    if (!known) notes.set(message, { severity: 'warning', message, partIds: [partId] });
    else if (!known.partIds.includes(partId)) known.partIds.push(partId);
  }
  return [...notes.values()];
}
