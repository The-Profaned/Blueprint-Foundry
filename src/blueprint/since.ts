import type { Blueprint } from './types';

// Pointing with a blueprint in hand asks the same about a big design again for each new place, though only a few parts
// are new or joined to something else then. Edits copy the objects they change, and keep the others and their order.

type GameObject = Blueprint['objects'][number];

export interface Since {
  /** The parts that are new or changed, or that have a component that is. */
  ids: ReadonlySet<string>;
  /** Only those parts, with all their components. */
  changed: Blueprint;
}

const partOf = (object: GameObject): string => (object.type === 'SaveEntity' ? object.instanceName : object.parentEntityName);
const known = new WeakMap<Blueprint, { base: Blueprint; since: Since }>();

/** What was added or changed in `blueprint` since `base`. Undefined when the objects of `base` aren't all there in the same order. */
export function changesSince(base: Blueprint, blueprint: Blueprint): Since | undefined {
  const last = known.get(blueprint);
  if (last?.base === base) return last.since;
  const ids = new Set<string>();
  const [old, now] = [base.objects, blueprint.objects];
  if (now.length < old.length) return undefined;
  for (let i = 0; i < now.length; i++) {
    if (now[i] === old[i]) continue;
    if (i < old.length && now[i]!.instanceName !== old[i]!.instanceName) return undefined;
    ids.add(partOf(now[i]!));
  }
  const since = { ids, changed: { ...blueprint, objects: now.filter((object) => ids.has(partOf(object))) } };
  known.set(blueprint, { base, since });
  return since;
}

/**
 * Makes a question about a whole blueprint quick to ask again. `ask` gives entries for each part by itself, in the order
 * of the parts, from nothing but the part and its components. With a `base`, its answer is kept, and only what changed
 * since then is asked again.
 */
export function remembered<Entry>(
  ask: (blueprint: Blueprint) => Entry[], ownerOf: (entry: Entry) => string,
): (blueprint: Blueprint, base?: Blueprint) => Entry[] {
  const answers = new WeakMap<Blueprint, readonly Entry[]>();
  return (blueprint, base) => {
    const since = base && changesSince(base, blueprint);
    if (!since) return ask(blueprint);
    let whole = answers.get(base);
    if (!whole) answers.set(base, (whole = ask(base)));
    const again = new Map<string, Entry[]>();
    for (const entry of ask(since.changed)) {
      const entries = again.get(ownerOf(entry));
      if (entries) entries.push(entry);
      else again.set(ownerOf(entry), [entry]);
    }
    const answer: Entry[] = [];
    for (const entry of whole) {
      const owner = ownerOf(entry);
      if (!since.ids.has(owner)) answer.push(entry);
      else {
        answer.push(...(again.get(owner) ?? []));
        again.delete(owner);
      }
    }
    for (const entries of again.values()) answer.push(...entries);
    return answer;
  };
}
