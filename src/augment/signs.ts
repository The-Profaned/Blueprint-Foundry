import { editedBy, layoutsOf, newSign, signOf, withSign, type Sign } from '../blueprint/signs';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { isPart } from '../editor/operations';
import type { EditResult } from './result';

/** What a sign shows, with the game's own values where the file has none. Undefined for any other part. */
export function readSign(part: SaveEntity): Sign | undefined {
  const start = newSign(part.typePath);
  if (!start) return undefined;
  const saved = signOf(part)!;
  const known = Object.fromEntries(Object.entries(saved).filter(([, value]) => value !== undefined));
  return { ...start, ...known, texts: { ...start.texts, ...saved.texts }, icons: { ...start.icons, ...saved.icons } };
}

/** `texts` and `icons` only need the ones that change. */
export type SignChange = Partial<Sign>;

/** Changes what signs show. Leaves out what a sign has no place for, as signs of other sizes have other layouts. */
export function setSign(blueprint: Blueprint, ids: ReadonlySet<string>, change: SignChange): EditResult {
  const changed: string[] = [];
  const objects = blueprint.objects.map((object) => {
    const old = isPart(object) && ids.has(object.instanceName) && readSign(object);
    if (!old || !isPart(object)) return object;
    const only = <T>(has: Record<string, T>, given: Record<string, T> = {}): Record<string, T> =>
      Object.fromEntries(Object.entries(has).map(([name, value]) => [name, given[name] ?? value]));
    const sign: Sign = {
      ...old, ...change,
      layout: layoutsOf(object.typePath)!.find(({ id }) => id === change.layout)?.id ?? old.layout,
      texts: only(old.texts, change.texts),
      icons: only(old.icons, change.icons),
      glow: Math.min(3, Math.max(0, Math.round(change.glow ?? old.glow))),
      gloss: (change.gloss ?? old.gloss) > 0 ? 1 : 0,
    };
    if (JSON.stringify(sign) === JSON.stringify(old)) return object;
    changed.push(object.instanceName);
    return { ...object, properties: withSign({ [editedBy.name]: editedBy, ...object.properties }, sign) } as SaveEntity;
  });
  return { blueprint: changed.length ? { ...blueprint, objects } : blueprint, ids: changed, notes: [] };
}
