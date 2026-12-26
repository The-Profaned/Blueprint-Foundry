import type { SaveEntity, Vec3 } from '../../src/blueprint/types';
import { catalog } from '../../src/catalog';
import { awayFrom } from '../../src/editor/connectors';
import { toWorld } from '../../src/editor/math';

/** One connector of a pole, wall outlet or power tower: how many of its lines are in use, and how many it takes. `at` is in blueprint space. */
export interface PoleLines {
  at: [number, number, number];
  used: number;
  most: number;
}

/** The connector closest to the crosshair, also when it is full. `lines` are the power lines at the part. */
export function linesAt({ typePath, instanceName, transform }: SaveEntity, point: Vec3, lines: SaveEntity[]): PoleLines | undefined {
  const def = catalog.get(typePath);
  // Machines have connectors too, but only these show it in the game (mConnectionWidgetClass).
  if (def?.nativeClass !== 'FGBuildablePowerPole') return undefined;
  const all = (def.connections ?? []).flatMap(({ kind, hidden, name, position, maxWires }) =>
    (kind === 'power' && !hidden && maxWires ? [{ id: `${instanceName}.${name}`, position: toWorld(transform, position), most: maxWires }] : []));
  const [near] = all.sort((a, b) => awayFrom(point, a) - awayFrom(point, b));
  if (!near) return undefined;
  const { x, y, z } = near.position;
  const ends = lines.flatMap(({ specialProperties: wire }) => (wire.type === 'PowerLineSpecialProperties' ? [wire.source.pathName, wire.target.pathName] : []));
  // The class data sometimes differs from the saved name in case.
  return { at: [x, y, z], used: ends.filter((end) => end.toLowerCase() === near.id.toLowerCase()).length, most: near.most };
}
