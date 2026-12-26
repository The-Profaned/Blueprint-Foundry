import { basename } from 'node:path';
import { REACH, isLine, isOnlyTooFar, misalignment, reachOf, whyNot } from '../../src/augment/bridge';
import { meet, openConnections } from '../../src/augment/connections';
import { getParts } from '../../src/blueprint/io';
import type { Vec3 } from '../../src/blueprint/types';
import type { Connector } from '../../src/editor/connectors';
import { distance } from '../../src/editor/math';
import { partName } from '../../src/editor/names';
import { isPart, isWire } from '../../src/editor/operations';
import { hologramState, type HologramState } from '../../src/feel/hologram';
import { dot } from '../../src/rules/geometry';
import { ghostSender, NOWHERE_NEAR } from './design';
import type { Calls, Host, Placed, Shapes } from './host';
import { boxAround, joinAll, prepare, spotOn, START } from './stamp';

// Whether a second blueprint would link up with the open one if both were placed side by side in a world, in the build
// mode "Blueprint Snap & Auto Connect". It uses what placing uses (stamp.ts, bridge.ts), and changes nothing.

const SIDES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const;
type Side = (typeof SIDES)[number];

/** `path` is a saved blueprint, or missing for the open one once more, as it is now. `turns` are quarter turns of it. */
export type LinkRequest = { do: 'link'; path?: string; side: Side; turns?: number };

export interface LinkReply {
  is: 'linked';
  /** How many connections there are, for the player. */
  done: string;
  /** What joins, what doesn't and why, and what else is wrong with that place. `partIds` are parts of the open blueprint. */
  lines: LinkLine[];
  /** The second blueprint, with the lines that connect it. */
  ghosts?: Placed[];
  shapes: Shapes;
  state: HologramState;
  /** The ends on that side that stay open, as x, y and z of each. */
  targets: number[];
}

interface LinkLine {
  /** `joined`, or `open` for an end that stays open. The game may refuse the place for a `warning`, and does for `blocked`. */
  is: 'joined' | 'open' | 'warning' | 'blocked';
  text: string;
  partIds: string[];
}

const ENDS: Record<string, string> = { belt: 'belt', pipe: 'pipe', hyper: 'hypertube', rail: 'track' };
const ORDER: LinkLine['is'][] = ['joined', 'blocked', 'warning', 'open'];
const NAMES: Record<Side, string> = { '+x': '+X', '-x': '-X', '+y': '+Y', '-y': '-Y', '+z': 'the top', '-z': 'the bottom' };

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;
const wayOf = (side: Side): Vec3 => ({ x: 0, y: 0, z: 0, [side[1]!]: side[0] === '+' ? 1 : -1 });
const facesTo = ({ facing }: Connector, way: Vec3): boolean => dot(facing, way) > 0.7;

/** Why Auto Connect leaves two ends apart that are opposite each other, for the player. `own` is of what is placed last. Nothing if a line may go there. */
export function whyApart(own: Connector, other: Connector, opposite: string, isLineEnd: (end: Connector) => boolean): string | undefined {
  const why = whyNot(own, other);
  if (why) return `${opposite} is opposite, but ${why}.`;
  if (isLineEnd(own)) return undefined;
  // That the others only wait for one is a guess: the wiki names belts, pipes and tracks, and says nothing about the rest.
  return isLineEnd(other)
    ? `${opposite} is opposite. Only what is placed last looks for a connection, with its belts, pipes and tracks, so this could join the other way round. A guess about the game.`
    : `${opposite} is opposite, and neither is a belt, pipe or track that could look for a connection. A guess about the game.`;
}

/** Collects lines, and counts those that say the same. */
export function tally() {
  const all = new Map<string, LinkLine & { times: number }>();
  /** By kind, in one line each, as a large design can have many of them. */
  const far = new Map<string, { away: number[]; partIds: string[] }>();
  return {
    tooFar: (kind: string, away: number, ids: string[]) => {
      const one = far.get(kind) ?? { away: [], partIds: [] };
      far.set(kind, one);
      one.away.push(away / 100);
      one.partIds.push(...ids.filter((id) => !one.partIds.includes(id)));
    },
    tell: (is: LinkLine['is'], text: string, ids: string[]) => {
      const line = all.get(is + text) ?? { is, text, partIds: [], times: 0 };
      all.set(is + text, line);
      line.times++;
      for (const id of ids) if (!line.partIds.includes(id)) line.partIds.push(id);
    },
    joined: () => [...all.values()].reduce((sum, { is, times }) => sum + (is === 'joined' ? times : 0), 0),
    /** What joins, then what is wrong, then what stays open, and last what is too far away. */
    lines: (): LinkLine[] => [
      ...[...all.values()]
        .sort((a, b) => ORDER.indexOf(a.is) - ORDER.indexOf(b.is))
        .map(({ is, text, partIds, times }) => ({ is, text: times > 1 ? `${times} × ${text}` : text, partIds })),
      ...[...far].map(([kind, { away, partIds }]): LinkLine => {
        const [least, most] = [Math.min(...away).toFixed(1), Math.max(...away).toFixed(1)];
        return {
          is: 'open', partIds,
          text: `${count(away.length, `${ENDS[kind]} end`)} with one opposite, ${least === most ? least : `${least} to ${most}`} m away. That is too far: ${reachOf(kind)}.`,
        };
      }),
    ],
  };
}

/** The one that an open end would most likely have gone to. One that it could reach comes first, then one that is only too far away. */
export function bestOf(end: Connector, others: readonly Connector[]): { one: Connector; away: number } | undefined {
  return others
    .map((one) => ({ one, rank: whyNot(end, one) ? (isOnlyTooFar(end, one) ? 1 : 2) : 0, aside: misalignment(end, one), away: distance(end.position, one.position) }))
    .sort((a, b) => a.rank - b.rank || a.aside - b.aside || a.away - b.away)[0];
}

export function linking(host: Host): Calls<LinkReply> {
  const ghostsOf = ghostSender(host);
  return {
    link: async ({ path, side, turns = 0 }: LinkRequest) => {
      if (!SIDES.includes(side)) throw new Error(`Not a side: ${side}`);
      const second = path ? await host.read(path) : host.blueprint;
      const open = host.blueprint;
      const solid = getParts(open).filter((part) => !isWire(part));
      if (solid.length === 0) throw new Error('There are no parts to link up with yet.');
      if (!getParts(second).some((part) => !isWire(part))) throw new Error(`"${basename(path!, '.sbp')}" is empty.`);

      // In a world, so without the walls of the designer.
      const context = { ...host.context(), designerSize: NOWHERE_NEAR };
      const ready = prepare(open, second, context);
      const box = boxAround(open, new Set(solid.map(({ instanceName }) => instanceName)), context.catalog);
      const axis = side[1] as 'x' | 'y' | 'z';
      const middle = { x: (box.min.x + box.max.x) / 2, y: (box.min.y + box.max.y) / 2, z: (box.min.z + box.max.z) / 2 };
      const face = { ...middle, [axis]: (side[0] === '+' ? box.max : box.min)[axis] };
      const spot = spotOn({ box, origin: START }, { turns, point: [face.x, face.y, face.z] }, ready.box);
      const { moved, connected, issues, ghosts } = joinAll(ready, spot, host, context);

      const way = wayOf(side);
      const back = wayOf(`${side[0] === '+' ? '-' : '+'}${axis}` as Side);
      const ends = openConnections(moved, open);
      const isSecond = ({ partId }: Connector) => ready.ids.has(partId);
      const seam = dot(face, way);
      const facing = ends.filter((end) => facesTo(end, isSecond(end) ? back : way));
      const atSeam = facing.filter((end) => Math.abs(dot(end.position, way) - seam) <= REACH[end.kind]!);
      const stillOpen = new Set(openConnections(connected.blueprint).map(({ id }) => id));
      const byId = new Map(ends.map((end) => [end.id, end]));
      const types = new Map(getParts(moved).map(({ instanceName, typePath }) => [instanceName, typePath]));
      const typeOf = ({ partId }: Connector) => types.get(partId)!;
      const nameOf = (end: Connector) => partName(typeOf(end));

      // The copies come in the order of what they were made from.
      const originals = second.objects.filter(isPart);
      const originalOf = new Map(path ? [] : ready.own.objects.filter(isPart).map(({ instanceName }, i) => [instanceName, originals[i]!.instanceName]));
      const inOpen = (id: string): string[] => (ready.ids.has(id) ? [originalOf.get(id) ?? []].flat() : types.has(id) ? [id] : []);

      /** Open ends across the seam that are only too far from this one. */
      const tooFarFrom = (end: Connector): Connector[] =>
        facing.filter((one) => isSecond(one) !== isSecond(end) && isOnlyTooFar(end, one) && !told.has(one.id) && stillOpen.has(one.id));

      const tellOpen = (end: Connector) => {
        const near = atSeam.includes(end) ? atSeam.filter((one) => isSecond(one) !== isSecond(end) && one.kind === end.kind) : [];
        const best = bestOf(end, [...new Set([...near, ...tooFarFrom(end)])]);
        if (best && isOnlyTooFar(end, best.one)) return all.tooFar(end.kind, best.away, inOpen(end.partId));
        const why = best ? whyOpen(end, best) : `no open ${ENDS[end.kind]} end is opposite.`;
        tell('open', `${nameOf(end)} ${isSecond(end) ? (path ? 'of the second one' : 'of the copy') : 'of this one'}: ${why}`, end.partId);
      };
      const whyOpen = (end: Connector, best: { one: Connector }): string => {
        const [own, other] = isSecond(end) ? [end, best.one] : [best.one, end];
        const why = whyApart(own, other, nameOf(best.one), (one) => isLine(typeOf(one)));
        if (why) return why;
        const refused = connected.refused.find((pair) => pair.own === own.id && pair.other === other.id);
        if (refused) return `no ${ENDS[end.kind]} fits to the ${nameOf(best.one)} opposite. ${refused.why}`;
        // The better one may not fit itself, and still nothing else joins (headers, FGBlueprintOpenConnectionManager.h).
        if (connected.refused.some((pair) => pair.own === own.id || pair.other === other.id))
          return `${nameOf(best.one)} is opposite, but one of the two goes for an end that is better in line, which no ${ENDS[end.kind]} fits to. The game doesn't try the next best.`;
        return `the ${nameOf(best.one)} opposite goes to an end that is better in line.`;
      };

      const all = tally();
      const tell = (is: LinkLine['is'], text: string, id: string) => all.tell(is, text, inOpen(id));
      const told = new Set<string>();
      for (const pair of connected.pairs) {
        const [own, other] = [byId.get(pair.own)!, byId.get(pair.other)!];
        const how = meet(own, other) ? 'end to end' : `with a new ${ENDS[own.kind]} over ${(distance(own.position, other.position) / 100).toFixed(1)} m`;
        tell('joined', `${nameOf(other)} to ${nameOf(own)}, ${how}`, other.partId);
        told.add(own.id).add(other.id);
      }
      const left = facing.filter((end) => !told.has(end.id) && (atSeam.includes(end) || tooFarFrom(end).length > 0));
      const apart = left.filter(({ id }) => stillOpen.has(id));
      // Several tracks can go on from one end, and lines can meet in a floor hole.
      for (const end of left) if (!stillOpen.has(end.id) && !isSecond(end)) tell('joined', `${nameOf(end)}, at a joint with others`, end.partId);
      apart.forEach(tellOpen);
      for (const { severity, message, partId } of issues) tell(severity === 'error' ? 'blocked' : 'warning', message, partId);

      const joined = all.joined();
      const elsewhere = SIDES.flatMap((one) => {
        const there = ends.filter((end) => !isSecond(end) && facesTo(end, wayOf(one))).length;
        return there ? [`${there} at ${NAMES[one]}`] : [];
      });
      const nothing = elsewhere.length ? `No open ends face each other there. This one has ${elsewhere.join(', ')}.` : 'This blueprint has no open belt, pipe or track ends.';
      const isBlocked = issues.some(({ severity }) => severity === 'error');
      const sum = joined + apart.length === 0 ? nothing : `${count(joined, 'connection')}, and ${count(apart.length, 'end')} left open.`;
      return {
        is: 'linked',
        done: isBlocked ? `${sum} But it can't be placed there.` : sum,
        lines: all.lines(),
        ...ghostsOf(ghosts, connected.blueprint),
        state: hologramState(issues),
        targets: apart.flatMap(({ position: { x, y, z } }) => [x, y, z]),
      };
    },
  };
}
