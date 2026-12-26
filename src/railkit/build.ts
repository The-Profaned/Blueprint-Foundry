import type { Blueprint, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { joinTouching } from '../augment/connections';
import { connectionsOf } from '../augment/gameData';
import { withDesigner, type DesignerMark } from '../blueprint/designers';
import { addSpline, addWire, endOf, join } from '../editor/connect';
import { trackEnds } from '../editor/connectors';
import { toLocal, toWorld } from '../editor/math';
import {
  addPart, componentOwners, insertBlueprint, isPart, isWire, makeTemplate, nameSource, removeParts, setWireEnds, wireOwners, wirePoints, type PartTemplate,
} from '../editor/operations';
import { addSwitchControl, sortBranches } from '../editor/tracks';
import { painted } from '../editor/materials';
import { settle } from '../editor/settle';
import { add, distance, dot, multiply, rotate, scale, yawQuat } from '../rules/geometry';
import { anchorPart, type Edge, type Laid } from './lay';
import type { Straight } from './straight';

/** Where the start of a piece goes in the designer. */
export interface Spot {
  origin: Vec3;
  heading: number;
}

type Wire = { like: string; ends: [WireSide, WireSide] };
/** A place on a part of the straight. */
interface WireSide {
  owner: string;
  connection: string;
  local: Vec3;
}

const partOf = (path: string) => path.slice(0, path.lastIndexOf('.'));

/** The power lines of the straight, and where on its parts they are tied. */
function wiresOf({ blueprint }: Straight): Wire[] {
  const parts = new Map(blueprint.objects.filter(isPart).map((part) => [part.instanceName, part]));
  return blueprint.objects.flatMap((wire): Wire[] => {
    const { specialProperties: special } = wire;
    if (!isPart(wire) || special.type !== 'PowerLineSpecialProperties') return [];
    const points = wirePoints(wire);
    const sides = [special.source, special.target].map(({ pathName }, i): WireSide | undefined => {
      const owner = parts.get(partOf(pathName));
      return owner && points && { owner: owner.instanceName, connection: pathName.slice(owner.instanceName.length), local: toLocal(owner.transform, points[i]!) };
    });
    return sides[0] && sides[1] ? [{ like: wire.instanceName, ends: [sides[0], sides[1]] }] : [];
  });
}

/** What new parts are made like, by the parts of a straight. All pieces of a kit use the same ones. */
const likes = new WeakMap<Blueprint, Map<string, PartTemplate>>();

/** Makes the blueprint that a plan describes. `templates` has the switch control, signals, the ramps and sloped railings, and what pieces snap to. */
export function build(straight: Straight, edges: readonly Edge[], laid: Laid, { origin, heading }: Spot, mark: DesignerMark, templates: readonly PartTemplate[]): Blueprint {
  const design = straight.blueprint;
  const turn = yawQuat((heading * 180) / Math.PI);
  const point = (v: Vec3): Vec3 => add(origin, rotate(turn, v));
  const place = ({ translation, rotation, scale3d }: Transform): Transform => ({ translation: point(translation), rotation: multiply(turn, rotation), scale3d });
  const known = new Map<string, PartTemplate>();
  const own = likes.get(design) ?? new Map<string, PartTemplate>();
  likes.set(design, own);
  const like = (id: string): PartTemplate => {
    if (!own.has(id)) own.set(id, makeTemplate(design, id, true));
    return own.get(id)!;
  };
  /** Another kind of part with the paint of one of the straight. */
  const otherLike = (id: string, typePath: string): PartTemplate => {
    const key = `${id} ${typePath}`;
    if (!known.has(key)) known.set(key, painted(like(id).part, templates.find((template) => template.typePath === typePath)!));
    return known.get(key)!;
  };
  const empty: Blueprint = withDesigner({ ...design, objects: [], header: { ...design.header, recipeReferences: [] } }, mark);
  const newName = nameSource(design);
  let result = empty;

  const anchor = anchorPart(straight);
  // Many alike are put in at once, as each edit goes through the whole blueprint.
  const plain = [
    ...laid.tiles.map(({ like: id, as, at }) => ({ template: as ? otherLike(id, as) : like(id), at, length: undefined })),
    ...laid.rods.map(({ like: id, at, length }) => ({ template: like(id), at, length })),
    ...laid.anchors.map((at) => ({ template: anchor.like ? otherLike(anchor.like, anchor.typePath) : templates.find(({ typePath }) => typePath === anchor.typePath)!, at, length: undefined })),
    ...laid.signals.map(({ typePath, at }) => ({ template: templates.find((one) => one.typePath === typePath)!, at, length: undefined })),
  ].map(({ template, at, length }) => {
    const made = addPart(empty, template, place(at), newName).blueprint.objects;
    return length === undefined ? made : made.map((object) =>
      isPart(object) ? ({ ...object, properties: { ...object.properties, mLength: { ...object.properties.mLength, value: length } } } as SaveEntity) : object);
  });
  result = { ...result, objects: plain.flat() };

  // Parts that are joined to each other come along together. Of what they are joined to outside, nothing stays.
  const wires = wiresOf(straight);
  const hung: { edge: number; names: Map<string, string> }[] = [];
  for (const { edge, places } of laid.groups) {
    const rest = design.objects.filter(isPart).filter((part) => !isWire(part) && !places.has(part.instanceName)).map(({ instanceName }) => instanceName);
    const from = removeParts(design, new Set(rest));
    const old = from.objects.filter((part): part is SaveEntity => isPart(part) && !isWire(part));
    const before = result.objects.length;
    const { blueprint: all, ids } = insertBlueprint({ ...result, header: { ...result.header, recipeReferences: [] } }, from);
    const names = new Map(old.map(({ instanceName }, i) => [instanceName, ids[i]!]));
    const spots = new Map(old.map(({ instanceName }, i) => [ids[i]!, place(places.get(instanceName)!)]));
    const oldNames = new Map([...names].map(([was, now]) => [now, was]));
    const now = componentOwners(all);
    result = {
      ...all,
      objects: all.objects.map((object, i) => {
        if (i < before || !isPart(object)) return object;
        const spot = spots.get(object.instanceName);
        if (spot) return { ...object, transform: spot } as SaveEntity;
        const ends = wireOwners(object, now)?.map((name) => name && { spot: spots.get(name), was: oldNames.get(name) });
        const special = object.specialProperties;
        if (!ends || special.type !== 'PowerLineSpecialProperties') return object;
        const local = [special.source, special.target].map(({ pathName }, k) => {
          const end = ends[k];
          const connection = pathName.slice(partOf(pathName).length);
          const side = end && wires.flatMap((wire) => wire.ends).find((one) => one.owner === end.was && one.connection.toLowerCase() === connection.toLowerCase());
          return end && end.spot && side ? toWorld(end.spot, side.local) : undefined;
        });
        if (!local[0] || !local[1]) return object;
        const copy = structuredClone(object);
        setWireEnds(copy, [local[0], local[1]]);
        return copy;
      }),
    };
    hung.push({ edge, names });
  }
  result = hangOn(result, design, wires, hung, edges, newNameIn(result));

  const lines = laid.lines.map(({ lane, route }) => {
    const template = like(lane.like);
    const added = addSpline({ ...empty, objects: [] }, template, route.map(({ location, arriveTangent, leaveTangent }) => ({
      location: point(location), arriveTangent: rotate(turn, arriveTangent), leaveTangent: rotate(turn, leaveTangent),
    })), [undefined, undefined], newName);
    return { id: added.id, objects: added.blueprint.objects };
  });
  result = { ...result, objects: [...result.objects, ...lines.flatMap(({ objects }) => objects)] };

  // The pieces of a track name each other. Where several go on, there is a switch.
  const forks: string[] = [];
  const open = lines.flatMap(({ id }, i) => (laid.lines[i]!.track === undefined ? [] : [0, 1].map((side) => {
    const { route } = laid.lines[i]!;
    const at = route[side === 0 ? 0 : route.length - 1]!;
    return { id: () => endOf(result, id, side as 0 | 1), at: at.location, out: scale(at.leaveTangent, side === 0 ? -1 : 1) };
  })));
  while (open.length > 0) {
    const first = open.shift()!;
    const here = open.filter(({ at }) => distance(at, first.at) < 1);
    for (const one of here) open.splice(open.indexOf(one), 1);
    const [same, opposite] = [true, false].map((isSame) => [first, ...here].filter(({ out }) => dot(out, first.out) > 0 === isSame)) as [typeof open, typeof open];
    for (const one of same) for (const other of opposite) result = join(result, one.id(), other.id());
    if (same.length > 1 && opposite.length > 0) forks.push(opposite[0]!.id());
    if (opposite.length > 1) forks.push(first.id());
  }
  for (const fork of forks) {
    result = sortBranches(result, fork);
    const { id, partId, position, facing } = trackEnds(result).find((one) => one.id === fork)!;
    result = addSwitchControl(result, templates, { id, partId, position, facing, kind: 'rail', flow: 'any', liftReach: 0 }, result, newName).blueprint;
  }
  const others = new Set(result.objects.filter(isPart).filter(({ properties }) => !properties.mConnectedComponents).map(({ instanceName }) => instanceName));
  return withRecipes(settle(empty, joinTouching(result, others)));
}

const newNameIn = (blueprint: Blueprint) => nameSource(blueprint);

/** Lists every recipe once, by adding nothing to the finished blueprint. */
function withRecipes(blueprint: Blueprint): Blueprint {
  const used = new Set(blueprint.objects.filter(isPart).flatMap(({ properties }) =>
    [properties.mBuiltWithRecipe, properties.mBuiltWithPipelineRecipe].flatMap((recipe) => recipe?.value?.pathName || [])));
  return { ...blueprint, header: { ...blueprint.header, recipeReferences: [...used].map((pathName) => ({ levelName: '', pathName })) } };
}

/** Power lines go on from one repeat of the straight to the next, and from the trunk of a split to each of its branches. */
function hangOn(blueprint: Blueprint, design: Blueprint, wires: readonly Wire[], hung: { edge: number; names: Map<string, string> }[], edges: readonly Edge[], newName: (old: string) => string): Blueprint {
  const parts = new Map(design.objects.filter(isPart).map((part) => [part.instanceName, part]));
  let result = blueprint;
  const used = new Map<string, number>();
  for (const { specialProperties: special } of blueprint.objects)
    if (special.type === 'PowerLineSpecialProperties') for (const { pathName } of [special.source, special.target]) used.set(pathName.toLowerCase(), (used.get(pathName.toLowerCase()) ?? 0) + 1);
  const roomOn = (typePath: string, connection: string): number => {
    const point = connectionsOf(typePath).find(({ name }) => `.${name}`.toLowerCase() === connection.toLowerCase());
    return point?.daisyChain ? Math.max(2, point.maxWires ?? 2) : point?.maxWires ?? 1;
  };
  // A line of poles is what one kind of part, tied to its own kind, makes along the straight.
  const chains = new Map<string, { wire: Wire; ids: Set<string>; connection: string }>();
  for (const wire of wires) {
    const [a, b] = wire.ends;
    const [one, other] = [parts.get(a.owner)!, parts.get(b.owner)!];
    if (one.typePath !== other.typePath || a.connection !== b.connection) continue;
    const chain = [...chains.values()].find(({ ids, connection }) => connection === a.connection && (ids.has(a.owner) || ids.has(b.owner)));
    if (chain) chain.ids.add(a.owner).add(b.owner);
    else chains.set(wire.like, { wire, ids: new Set([a.owner, b.owner]), connection: a.connection });
  }
  const placeOf = (name: string) => (result.objects.find(({ instanceName }) => instanceName === name) as SaveEntity).transform;
  for (const { wire, ids, connection } of chains.values()) {
    const local = wire.ends.find(({ connection: name }) => name === connection)!.local;
    const ofGroup = ({ names }: { names: Map<string, string> }) => [...names].filter(([was]) => ids.has(was)).map(([, now]) => now);
    const room = roomOn(parts.get(wire.ends[0].owner)!.typePath, connection);
    /** From one of these to the nearest of those that still has room, and whether there was one. */
    const tie = (from: readonly string[], to: readonly string[]): boolean => {
      const pairs = to.flatMap((b) => from.map((a) => ({ a, b, away: distance(placeOf(a).translation, placeOf(b).translation) }))).sort((p, q) => p.away - q.away);
      const pair = pairs.find(({ a, b, away }) => away < 10_000 && [a, b].every((name) => (used.get((name + connection).toLowerCase()) ?? 0) < room));
      if (!pair) return false;
      const ends = [pair.a, pair.b].map((name) => {
        const id = result.objects.find(({ instanceName }) => instanceName.toLowerCase() === (name + connection).toLowerCase())!.instanceName;
        used.set(id.toLowerCase(), (used.get(id.toLowerCase()) ?? 0) + 1);
        return { id, position: toWorld(placeOf(name), local) };
      });
      result = addWire(result, makeTemplate(design, wire.like), ends[0]!, ends[1]!, newName).blueprint;
      return true;
    };
    /** The poles that hang together. */
    const nets: string[][] = [];
    hung.forEach((group, i) => {
      const own = ofGroup(group);
      let before = [...hung.slice(0, i)].reverse().find(({ edge }) => edge === group.edge);
      // Where the edge before it has no pole, it goes on from the one before that.
      for (let edge = edges[group.edge]!.after; !before && edge !== undefined; edge = edges[edge]!.after)
        before = [...hung].reverse().find((one) => one.edge === edge && ofGroup(one).length > 0);
      const theirs = before ? ofGroup(before) : [];
      const net = tie(theirs, own) && nets.find((names) => names.includes(theirs[0]!));
      if (net) net.push(...own);
      else if (own.length > 0) nets.push(own);
    });
    // The lines of a junction come from several sides, and have the same power there.
    if (edges.some(({ isOut }) => isOut)) for (const net of nets.slice(1)) tie(nets[0]!, net);
  }
  return result;
}

