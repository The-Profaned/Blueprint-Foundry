import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Blueprint } from '../../src/blueprint/types';
import { marksFor, type Mark } from '../../src/rules';
import type { HandsReply } from './hands';
import type { Host, Placed } from './host';
import { flat, list } from './look';

/** What stands at the connections of the holograms and of the buildings near them, and along the pipe that a pump is on. */
export interface Marked {
  /** `model` is a file in the models folder. */
  marks: { model: string; color: Mark['color']; at: number[] }[];
  /** Where a small ring runs along, again and again: x y z of its points, the first one `from` cm behind the pump. */
  paths: { from: number; line: number[] }[];
}

const NONE: Marked = { marks: [], paths: [] };
const fileOf = (mesh: Mark['mesh']): string => `models/Mark_${mesh}.glb`;
const round = (value: number): number => Math.round(value * 1e4) / 1e4;

/** Adds the marks to an answer. Without the game's own meshes in the models folder there are none. */
export function marker(host: Host, folder: string | undefined): (reply: HandsReply) => HandsReply & Marked {
  const files = new Map<string, boolean>();
  const has = ({ mesh }: Mark): boolean => {
    if (!files.has(mesh)) files.set(mesh, folder !== undefined && existsSync(join(folder, fileOf(mesh))));
    return files.get(mesh)!;
  };
  let last: { ghosts: Placed[]; blueprint: Blueprint; marked: Marked } | undefined;
  return (reply) => {
    if (reply.mode !== 'build' || reply.ghosts.length === 0) return { ...reply, ...NONE };
    if (last?.ghosts !== reply.ghosts || last.blueprint !== host.blueprint) {
      const context = host.context();
      const placing = reply.ghosts.map(({ id, type, at: [x, y, z, rx, ry, rz, w, sx, sy, sz] }) => ({
        id,
        typePath: type,
        transform: { translation: { x, y, z }, rotation: { x: rx, y: ry, z: rz, w }, scale3d: { x: sx, y: sy, z: sz } } as Mark['at'],
      }));
      const { marks, paths } = marksFor(placing, { ...context, parts: context.parts.filter(({ id }) => id !== reply.replaces) });
      const marked = {
        marks: marks.filter(has).map(({ mesh, color, at }) => ({ model: fileOf(mesh), color, at: flat(at).map(round) })),
        paths: paths.map(({ from, line }) => ({ from: round(from), line: line.flatMap(list).map(round) })),
      };
      last = { ghosts: reply.ghosts, blueprint: host.blueprint, marked };
    }
    return { ...reply, ...last.marked };
  };
}
