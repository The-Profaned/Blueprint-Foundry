import { joinTouching } from '../../src/augment/connections';
import { createBlueprint } from '../../src/blueprint/create';
import type { Blueprint, Vec3 } from '../../src/blueprint/types';
import { addSpline, addWire } from '../../src/editor/connect';
import { freeConnectors, type Connector } from '../../src/editor/connectors';
import { yaw } from '../../src/editor/math';
import { addPart, nameSource } from '../../src/editor/operations';
import { routeRail } from '../../src/editor/routes';
import { settle } from '../../src/editor/settle';
import { templates } from '../../src/railkit/straights';

// The two designs that the showcase changes with the tools for whole designs, made up for it.

const template = (type: string) => templates.find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;
const at = (x: number, y: number, z: number): Vec3 => ({ x, y, z });

function builder(name: string) {
  const empty = createBlueprint(name, 1);
  const newName = nameSource(empty);
  const ids = new Set<string>();
  let now = empty;
  return {
    put(type: string, translation: Vec3): string {
      const added = addPart(now, template(type), { translation, rotation: yaw(0), scale3d: at(1, 1, 1) }, newName);
      now = added.blueprint;
      ids.add(added.ids[0]!);
      return added.ids[0]!;
    },
    belt(from: Vec3, to: Vec3): void {
      const long = Math.hypot(to.x - from.x, to.y - from.y);
      const heading = at((to.x - from.x) / long, (to.y - from.y) / long, 0);
      const added = addSpline(now, template('ConveyorBeltMk1'), routeRail({ position: from, heading }, { position: to, heading }), [undefined, undefined], newName);
      now = added.blueprint;
      ids.add(added.id);
    },
    wire(from: string, to: string): void {
      now = joinTouching(now, ids);
      const power = (id: string) => freeConnectors(now, 'power').find(({ partId }) => partId === id)!;
      now = addWire(now, template('PowerLine'), power(from), power(to)).blueprint;
    },
    belts: (id: string): Connector[] => freeConnectors(now, 'belt').filter(({ partId }) => partId === id),
    done: (): Blueprint => settle(empty, now),
  };
}

const nearest = (ends: Connector[], x: number, y: number): Vec3 =>
  ends.reduce((a, b) => (Math.hypot(b.position.x - x, b.position.y - y) < Math.hypot(a.position.x - x, a.position.y - y) ? b : a)).position;

/** One smelter between a splitter and a merger, at the edge of the designer, so that copies fit beside it. */
export function smelter(): Blueprint {
  const b = builder('Smelter row');
  const x = -1200;
  for (const y of [-800, 0, 800]) b.put('Foundation_8x1_01', at(x, y, 50));
  const machine = b.belts(b.put('SmelterMk1', at(x, 0, 100)));
  const splitter = b.belts(b.put('ConveyorAttachmentSplitter', at(x, -900, 200)));
  const merger = b.belts(b.put('ConveyorAttachmentMerger', at(x, 900, 200)));
  const pole = b.put('PowerPoleMk1', at(x + 300, 550, 100));
  const [oreIn, oreOut] = [nearest(splitter, x - 500, -900), nearest(splitter, x + 500, -900)];
  const [ingotsIn, ingotsOut] = [nearest(merger, x - 500, 900), nearest(merger, x + 500, 900)];
  b.belt({ ...oreIn, x: x - 400 }, oreIn);
  b.belt(oreOut, { ...oreOut, x: x + 400 });
  b.belt(nearest(splitter, x, 0), machine.find(({ flow }) => flow === 'input')!.position);
  b.belt(machine.find(({ flow }) => flow === 'output')!.position, nearest(merger, x, 0));
  b.belt({ ...ingotsIn, x: x - 400 }, ingotsIn);
  b.belt(ingotsOut, { ...ingotsOut, x: x + 400 });
  b.wire(pole, machine[0]!.partId);
  return b.done();
}

/** Two refineries on a floor. */
export function refineries(): Blueprint {
  const b = builder('Two refineries');
  for (const x of [-800, 0, 800]) for (const y of [-800, 0, 800]) b.put('Foundation_8x1_01', at(x, y, 50));
  for (const x of [-600, 600]) b.put('OilRefinery', at(x, 0, 100));
  return b.done();
}
