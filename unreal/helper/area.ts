import { basename } from 'node:path';
import { REACH, isLine, isOnlyTooFar } from '../../src/augment/bridge';
import { meet, openConnections } from '../../src/augment/connections';
import { createBlueprint } from '../../src/blueprint/create';
import { getParts } from '../../src/blueprint/io';
import type { Blueprint, SaveComponent, Transform } from '../../src/blueprint/types';
import { catalog } from '../../src/catalog';
import type { Connector } from '../../src/editor/connectors';
import { distance, subtract } from '../../src/editor/math';
import { partName } from '../../src/editor/names';
import { isPart } from '../../src/editor/operations';
import { hologramState } from '../../src/feel/hologram';
import { designerSize, limits, rules, toPlacedParts } from '../../src/rules';
import { dot } from '../../src/rules/geometry';
import { ownFaults } from './design';
import { groupsIn, whereNow, type Group, type Joint } from './groups';
import type { Calls, Host, Opened } from './host';
import { Kept } from './kept';
import { bestOf, tally, whyApart, type LinkReply } from './linking';
import { AREA, isArea } from './room';
import { groupFrom, joinAgain, prepare, tryOut } from './stamp';

// The open area: a wide field without a designer around it, to place saved blueprints on and see how they go together.
// It keeps which files stand where, and never a blueprint of its own. So it always has the newest version of each file.

export type AreaRequest =
  /** Opens it with what stood there, or reads those files anew. */
  | { do: 'area' }
  /** What links up in all of it. Answers like `link`. */
  | { do: 'links' };

/** One placed blueprint: its file, where its own origin is, and whether and where Auto Connect joined it to those before it. */
interface Standing {
  path: string;
  origin: Transform;
  connects: boolean;
  joints: Group['joints'];
}

/** In cm. */
const NEAR = 400;
const nameOf = (path: string): string => basename(path).slice(0, -4);

function known(saved: unknown): Standing[] {
  const isNumbers = (value: unknown, names: string) => [...names].every((name) => Number.isFinite((value as Record<string, unknown> | undefined)?.[name]));
  return (Array.isArray(saved) ? saved : []).filter(({ path, origin, connects } = {}) =>
    typeof path === 'string' && typeof connects === 'boolean' && isNumbers(origin?.translation, 'xyz') && isNumbers(origin?.rotation, 'xyzw'))
    .map((one) => ({ ...one, joints: (Array.isArray(one.joints) ? one.joints : []).filter((joint: Partial<Joint> | null) =>
      [joint?.own, joint?.other].every((end) => Array.isArray(end?.tips) && end.tips.length === 2 && end.tips.every((tip) => isNumbers(tip, 'xyz')))) }));
}

function emptyArea(): Blueprint {
  const { header, ...rest } = createBlueprint('Open area', 3);
  return { ...rest, header: { ...header, designerDimension: { x: AREA, y: AREA, z: AREA } } };
}

export function area(host: Host, file: string): Calls<Opened | LinkReply> {
  const groups = groupsIn(host);
  const kept = new Kept(file, known);
  let standing: Standing[] | undefined;
  /** Those whose file isn't there now. It may come back. */
  let away: Standing[] = [];
  let isDue = false;

  const write = () => {
    isDue = false;
    if (!host.isOpen || !isArea(host.blueprint)) return;
    standing = [
      ...groups.all().flatMap((group) => {
        const now = whereNow(group, host.blueprint);
        return now ? [{ path: now.path, origin: now.origin, connects: now.connects, joints: now.joints }] : [];
      }),
      ...away,
    ];
    try {
      kept.late();
      kept.write(standing);
    } catch (error) {
      console.error(error);
    }
  };
  // What is placed becomes a group right after the change, so this waits for the end of the call.
  host.watch(() => {
    if (!isDue) queueMicrotask(write);
    isDue = true;
  });

  return {
    area: async () => {
      if (isDue) write();
      standing ??= kept.read();
      const read = new Map<string, Promise<Blueprint | undefined>>();
      const placed: Omit<Group, 'id'>[] = [];
      const missing: Standing[] = [];
      let blueprint = emptyArea();
      const size = designerSize(blueprint.header.designerDimension!);
      for (const one of standing) {
        const { path, origin, connects, joints } = one;
        if (!read.has(path)) read.set(path, host.read(path).catch(() => undefined));
        const held = await read.get(path);
        if (!held || getParts(held).length === 0) {
          missing.push(one);
          continue;
        }
        const context = { parts: toPlacedParts(blueprint), catalog, designerSize: size };
        const ready = prepare(blueprint, held, context);
        const shown = { ready, spot: origin, connects, ...(connects ? joinAgain(ready, origin, joints, host, context) : tryOut(ready, origin, false, host, context)) };
        placed.push(groupFrom({ name: nameOf(path), path }, shown));
        blueprint = shown.connected.blueprint;
      }
      away = missing;
      const opened = host.start(blueprint);
      for (const group of placed) groups.add(group);
      const gone = [...new Set(missing.map(({ path }) => `"${nameOf(path)}"`))].join(', ');
      const message = gone ? `These couldn't be read, so they aren't shown: ${gone}.`
        : placed.length > 0 ? `The open area, with ${placed.length} ${placed.length === 1 ? 'blueprint' : 'blueprints'}.`
          : 'The open area. Place saved blueprints here to see how they link up. Other parts that you build here are not kept.';
      return { ...opened, isArea: true, message };
    },
    links: () => {
      const { blueprint } = host;
      const all = groups.all();
      if (all.length === 0) throw new Error('Place some saved blueprints here first.');
      const order = new Map(all.map(({ id }, i) => [id, i]));
      const parts = new Map(blueprint.objects.filter(isPart).map((part) => [part.instanceName, part]));
      const groupOf = (id: string) => groups.with(id);
      const { lines, tell, tooFar } = tally();
      const named = (id: string) => `${partName(parts.get(id)!.typePath)} of "${groupOf(id)!.name}"`;

      const components = new Map(blueprint.objects.flatMap((object) => (isPart(object) ? [] : [[object.instanceName, object as SaveComponent]])));
      let joined = 0;
      for (const [name, { parentEntityName: own, properties }] of components) {
        const refs = [properties.mConnectedComponent?.value, ...(properties.mConnectedComponents?.values ?? [])];
        for (const { pathName } of refs.filter(Boolean)) {
          const other = components.get(pathName)?.parentEntityName;
          // Both name each other, and each joint counts once.
          if (!other || name > pathName || !groupOf(own) || !groupOf(other) || groupOf(own) === groupOf(other)) continue;
          joined++;
          tell('joined', `${named(own)} to ${named(other)}`, [own, other]);
        }
      }

      const ends = openConnections(blueprint).filter(({ partId }) => groupOf(partId));
      /** Ahead of it and facing back, or so near that they may have been meant to meet. */
      const isOpposite = (a: Connector, b: Connector, away: number) =>
        dot(a.facing, b.facing) < 0 && (away <= REACH[a.kind]! || isOnlyTooFar(a, b)) && (away < NEAR || dot(subtract(b.position, a.position), a.facing) > 0.5 * away);
      let apart = 0;
      const alone: string[] = [];
      const targets: number[] = [];
      for (const end of ends) {
        const best = bestOf(end, ends.filter((one) =>
          one.kind === end.kind && groupOf(one.partId) !== groupOf(end.partId) && isOpposite(end, one, distance(one.position, end.position))));
        targets.push(end.position.x, end.position.y, end.position.z);
        if (!best) {
          alone.push(end.partId);
          continue;
        }
        if (isOnlyTooFar(end, best.one)) {
          tooFar(end.kind, best.away, [end.partId]);
          continue;
        }
        apart++;
        const isLater = order.get(groupOf(end.partId)!.id)! > order.get(groupOf(best.one.partId)!.id)!;
        const [own, other] = isLater ? [end, best.one] : [best.one, end];
        const why = whyApart(own, other, named(best.one.partId), (one) => isLine(parts.get(one.partId)!.typePath))
          ?? (end.kind === 'rail' && !meet(own, other) && best.away < limits.RAIL_MIN_LENGTH
            ? `${named(best.one.partId)} is opposite, but only ${(best.away / 100).toFixed(1)} m away. No track is shorter than ${limits.RAIL_MIN_LENGTH / 100} m, so Auto Connect would block the whole blueprint. Put them end to end or farther apart.`
            : `${named(best.one.partId)} is opposite. Auto Connect was off for the later one, or no line fits between them.`);
        tell('open', `${named(end.partId)}: ${why}`, [end.partId]);
      }

      const context = host.context();
      const issues = rules.check(context.parts, context);
      // What is wrong with a blueprint wherever it stands is no news here.
      const faults = new Map<Group, ReadonlySet<string>>();
      const faultsOf = (group: Group) => faults.get(group) ?? faults.set(group, ownFaults(blueprint, new Set([...group.parts.keys()].filter((id) => !group.joining.has(id))), context)).get(group)!;
      const problems = issues.filter(({ partId, message }) => !(groupOf(partId) && faultsOf(groupOf(partId)!).has(`${partId}|${message}`)));
      for (const { severity, message, partId } of problems) tell(severity === 'error' ? 'blocked' : 'warning', message, [partId]);
      for (const id of alone) tell('open', 'Nothing is near these ends', [id]);
      const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
      return {
        is: 'linked',
        done: `${count(all.length, 'blueprint')}, ${count(joined, 'connection')} between them, and ${count(apart, 'end')} that could meet but ${apart === 1 ? "doesn't" : "don't"}.${problems.some(({ severity }) => severity === 'error') ? " But some of it can't be built like this." : ''}`,
        lines: lines(),
        ghosts: [],
        shapes: {},
        state: hologramState(problems),
        targets,
      };
    },
  };
}
