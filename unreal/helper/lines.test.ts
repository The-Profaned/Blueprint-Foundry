import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../../src/blueprint/io';
import type { Blueprint, Vec3 } from '../../src/blueprint/types';
import { catalog } from '../../src/catalog';
import { freeConnectors } from '../../src/editor/connectors';
import { distance, toWorld } from '../../src/editor/math';
import { PartLibrary } from '../../src/editor/library';
import { addPart, moveParts, removeParts } from '../../src/editor/operations';
import { settle } from '../../src/editor/settle';
import { splinePoints } from '../../src/editor/shapes';
import { toPlacedParts, type RulesContext } from '../../src/rules';
import { isBeam } from '../../src/rules/families';
import { Line, type LineAim } from './lines';

const folder = new URL('../../src/blueprint/fixtures/', import.meta.url);
const load = (name: string) => {
  const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
  return blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });
};
const library = new PartLibrary();
library.learnSamples();
for (const file of readdirSync(folder)) if (file.endsWith('.sbp')) library.learn(load(file.slice(0, -4)));
const template = (type: string) => library.all().find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;
const line = (type: string) => Line.for(template(type), library.all())!;
const context = (blueprint: Blueprint): RulesContext => ({
  parts: toPlacedParts(blueprint), catalog, designerSize: { x: 3200, y: 3200, z: 3200 },
});
const count = (blueprint: Blueprint, type: string) =>
  getParts(blueprint).filter(({ typePath }) => typePath.endsWith(`.Build_${type}_C`)).length;
const empty = (() => {
  const blueprint = load('2Belt Platform');
  return removeParts(blueprint, new Set(getParts(blueprint).map(({ instanceName }) => instanceName)));
})();

const eye: Vec3 = { x: 0, y: -1200, z: 900 };
/** Looks from the eye at a point. */
const at = (x: number, y: number, z = 0): LineAim => {
  const [dx, dy, dz] = [x - eye.x, y - eye.y, z - eye.z];
  const far = Math.hypot(dx, dy, dz);
  return { ray: { origin: eye, direction: { x: dx / far, y: dy / far, z: dz / far } }, point: { x, y, z } };
};

describe('drawing lines from Unreal', () => {
  // A pole takes a second click for its height.
  it.each([['ConveyorBeltMk1', 2], ['Pipeline', 2], ['PipeHyper', 2], ['RailroadTrack', 1]])('draws a %s with %i clicks for each end', (type, clicks) => {
    const drawn = line(type);
    expect(drawn.look(empty, at(-800, 0), context(empty)).started).toBe(false);
    for (let i = 0; i < clicks; i++) expect(drawn.click(empty, at(-800, 0), context(empty))).toEqual({});

    const look = drawn.look(empty, at(800, 0), context(empty));
    expect(look).toMatchObject({ started: true });
    expect(look.state).not.toBe('blocked');
    expect(look.parts[0]!.typePath).toBe(template(type).typePath);
    expect(look.parts).toHaveLength(clicks === 2 ? 3 : 1);

    for (let i = 1; i < clicks; i++) drawn.click(empty, at(800, 0), context(empty));
    const { blueprint } = drawn.click(empty, at(800, 0), context(empty));
    expect(count(blueprint!, type)).toBe(1);
  });

  it('draws a beam, and forgets its first end', () => {
    const beam = library.all().find(({ typePath }) => isBeam(typePath))!;
    const drawn = Line.for(beam, library.all())!;
    drawn.click(empty, at(0, 0), context(empty));
    expect(drawn.look(empty, at(400, 0), context(empty)).started).toBe(true);
    expect(drawn.back()).toBe(true);
    expect(drawn.back()).toBe(false);
  });

  it('snaps to the connector pointed at, and to the nearest one of the part pointed at', () => {
    const { blueprint } = addPart(empty, template('ConveyorAttachmentMerger'), {
      translation: { x: 0, y: 0, z: 100 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 },
    });
    const [{ position, partId }] = freeConnectors(blueprint, 'belt') as [ReturnType<typeof freeConnectors>[number]];
    const far = { x: position.x * 4, y: position.y * 4 };
    const beside = { ...at(position.x * 0.8, position.y * 0.8, 180), part: partId };
    for (const aim of [at(position.x, position.y, position.z), beside]) {
      const belt = line('ConveyorBeltMk1');
      expect(belt.look(blueprint, aim, context(blueprint)).targets.length).toBeGreaterThan(1);
      belt.click(blueprint, aim, context(blueprint));
      const { parts, message } = belt.look(blueprint, at(far.x, far.y), context(blueprint));
      expect(message).toBeUndefined();
      // One of the belt's ends is on the connector.
      const { translation } = parts[0]!.transform;
      const ends: Vec3[] = splinePoints(parts[0]!).map(({ location: { x, y, z } }) => ({
        x: x + translation.x, y: y + translation.y, z: z + translation.z,
      }));
      const away = ends.map((end) => distance(end, position));
      expect(Math.min(...away)).toBeLessThan(1);
    }
  });

  it.each([['ConveyorBeltMk1', 'ConstructorMk1', 'belt', 0], ['Pipeline', 'OilRefinery', 'pipe', 1]] as const)(
    'lines the loose end of a %s up with the %s it comes from while Ctrl is held', (type, machine, kind, turned) => {
      const { blueprint } = addPart(empty, template(machine), { translation: { x: 0, y: -600, z: 0 }, rotation: { x: 0, y: 0, z: turned, w: 1 - turned }, scale3d: { x: 1, y: 1, z: 1 } });
      const drawn = line(type);
      const out = freeConnectors(blueprint, kind).find(({ facing, flow }) => facing.y > 0.9 && flow !== 'input')!;
      const { x, y, z } = out.position;
      drawn.click(blueprint, { ...at(x, y, z), part: out.partId }, context(blueprint));
      const end = (fine: boolean) => drawn.look(blueprint, { ...at(x + 130, 1000), fine }, context(blueprint));
      const [free, lined] = [end(false), end(true)];
      expect(free).toMatchObject({ started: true, guides: [] });
      expect(free.parts[1]!.transform.translation.x).not.toBeCloseTo(x);
      expect(lined.parts[1]!.transform.translation.x).toBeCloseTo(x);
      expect(lined.guides).toHaveLength(1);
      expect(lined.guides[0]!.to).toEqual(out.position);
      // Past its reach of 2 to 4 m, it stays where the grid puts it.
      expect(drawn.look(blueprint, { ...at(x + 700, 1000), fine: true }, context(blueprint)).guides).toEqual([]);
    });

  it('lines a pole for a power line up with one nearby while Ctrl is held', () => {
    const pole = template('PowerPoleMk1');
    const put = (blueprint: Blueprint, x: number, y: number) => addPart(blueprint, pole, { translation: { x, y, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } });
    const first = put(empty, 0, -400);
    const { blueprint } = put(first.blueprint, 1130, 30);
    const drawn = line('PowerLine');
    drawn.click(blueprint, { ...at(0, -400, 300), part: first.ids[0]! }, context(blueprint));
    const look = drawn.look(blueprint, { ...at(80, 90), fine: true }, context(blueprint));
    const { x, y } = look.parts.find(({ typePath }) => typePath === pole.typePath)!.transform.translation;
    expect([x, y].map(Math.round)).toEqual([0, 30]);
    expect(look.guides.map(({ kind }) => kind)).toEqual(['center', 'center']);
  });

  it('changes the lift whose shaft is pointed at, and goes on from an open end', () => {
    const lift = line('ConveyorLiftMk2');
    lift.click(empty, at(0, 0), context(empty));
    const { blueprint } = lift.click(empty, at(0, 0, 700), context(empty));
    const part = getParts(blueprint!)[0]!.instanceName;
    const other = line('ConveyorLiftMk5');
    const shaft = { ...at(0, -50, 400), part };
    expect(other.look(blueprint!, shaft, context(blueprint!)).parts[0]!.typePath).toContain('ConveyorLiftMk5');
    expect(count(other.click(blueprint!, shaft, context(blueprint!)).blueprint!, 'ConveyorLiftMk5')).toBe(1);
    const [{ position }] = freeConnectors(blueprint!, 'belt') as [ReturnType<typeof freeConnectors>[number]];
    other.click(blueprint!, { ...at(position.x, position.y, position.z + 60), part }, context(blueprint!));
    expect(other.look(blueprint!, shaft, context(blueprint!)).started).toBe(true);
  });

  it('takes the end of a lift for a belt from the far side of its head, and stands no pole there', () => {
    const lift = line('ConveyorLiftMk1');
    lift.click(empty, at(0, 0), context(empty));
    const { blueprint } = lift.click(empty, at(0, 0, 700), context(empty));
    const { position, facing } = freeConnectors(blueprint!, 'belt').sort((a, b) => b.position.z - a.position.z)[0]!;
    const behind = at(position.x - 170 * facing.x, position.y - 170 * facing.y, position.z);
    const aim = { ...behind, part: getParts(blueprint!)[0]!.instanceName };
    const belt = line('ConveyorBeltMk1');
    expect(belt.click(blueprint!, aim, context(blueprint!))).toEqual({});
    const { x, y, z } = belt.look(blueprint!, at(800, 800), context(blueprint!)).parts.find(({ typePath }) => typePath.includes('ConveyorBeltMk1'))!.transform.translation;
    expect([x, y, z].map(Math.round)).toEqual([position.x, position.y, position.z].map(Math.round));
  });

  it('shows a short piece at the connector or on the pole before the first click', () => {
    const { blueprint } = addPart(empty, template('SmelterMk1'), {
      translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 },
    });
    const part = getParts(blueprint)[0]!.instanceName;
    const [input, output] = ['input', 'output'].map((flow) => freeConnectors(blueprint, 'belt').find((connector) => connector.flow === flow)!) as [ReturnType<typeof freeConnectors>[number], ReturnType<typeof freeConnectors>[number]];
    const ends = ({ position: { x, y, z } }: typeof input) => {
      const { parts, started } = line('ConveyorBeltMk1').look(blueprint, { ...at(x, y, z), part }, context(blueprint));
      expect([parts.length, started]).toEqual([1, false]);
      return splinePoints(parts[0]!).map(({ location }) => toWorld(parts[0]!.transform, location));
    };
    // Items flow out of the output, and into the input.
    expect(distance(ends(output)[0]!, output.position)).toBeLessThan(1);
    expect(distance(ends(input).at(-1)!, input.position)).toBeLessThan(1);
    expect(line('Pipeline').look(empty, at(0, 0), context(empty)).parts.map(({ typePath }) => typePath.split('.').at(-1))).toEqual(['Build_PipelineSupport_C', 'Build_Pipeline_C']);
    expect(line('RailroadTrack').look(empty, at(0, 0), context(empty)).parts).toEqual([]);
  });

  it('keeps a pipe that can\'t end there on screen, going to where the player points', () => {
    const { blueprint } = addPart(empty, template('SmelterMk1'), {
      translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 },
    });
    const { min } = (catalog.get(template('SmelterMk1').typePath)!.shape as { bounds: { min: Vec3; max: Vec3 } }).bounds;
    const pipe = line('Pipeline');
    for (let i = 0; i < 2; i++) pipe.click(blueprint, at(-1200, -800), context(blueprint));
    const side = { ...at(0, min.y, 700), part: getParts(blueprint)[0]!.instanceName };
    const look = pipe.look(blueprint, side, context(blueprint));
    expect(look).toMatchObject({ started: true, state: 'blocked', message: 'Nothing can hold it up here.' });
    const end = splinePoints(look.parts[0]!).at(-1)!.location;
    expect(distance(toWorld(look.parts[0]!.transform, end), side.point!)).toBeLessThan(1);
    expect(pipe.click(blueprint, side, context(blueprint)).blueprint).toBeUndefined();
    const higher = { ...at(0, min.y, 800), part: side.part };
    const [moved] = pipe.look(blueprint, higher, context(blueprint)).parts;
    expect(distance(toWorld(moved!.transform, splinePoints(moved!).at(-1)!.location), higher.point!)).toBeLessThan(1);
  });

  it.each([
    ['ConveyorBeltMk1', 'belt'], ['ConveyorLiftMk1', 'belt'], ['Pipeline', 'pipe'], ['PipeHyper', 'hyper'], ['RailroadTrack', 'rail'], ['PowerLine', 'power'], ['Beam', undefined],
  ] as const)('speaks of the wheel for a %s only where the wheel turns something', (type, kind) => {
    const host = { belt: 'ConstructorMk1', pipe: 'OilRefinery', hyper: 'PipeHyperStart', rail: 'RailroadTrack', power: 'PowerPoleMk1' }[kind ?? 'belt'];
    const { blueprint, ids: [part] } = addPart(empty, template(host), { translation: { x: -900, y: 600, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 } });
    const free = kind && freeConnectors(blueprint, kind)[0]!.position;
    const on = free && { ...at(free.x, free.y, free.z), part };
    const spoken = new Set<boolean>();
    const compare = (drawn: Line, aim: LineAim) => {
      const look = () => drawn.look(blueprint, aim, context(blueprint));
      const { hint, started } = look();
      // The first end of a track can be turned, but there is nothing to see yet.
      if (type === 'RailroadTrack' && !started) return;
      const ways = new Set([0, 1, 2, 3].map(() => {
        const { parts, message } = look();
        drawn.rotate(1);
        return JSON.stringify([parts, message]);
      }));
      expect([aim.point, started, hint.includes('The wheel turns')]).toEqual([aim.point, started, ways.size > 1]);
      spoken.add(ways.size > 1);
    };
    for (const start of [on, at(900, -300)]) {
      if (!start) continue;
      const drawn = line(type);
      for (const aim of [on, at(900, -300)]) if (aim) compare(drawn, aim);
      drawn.click(blueprint, start, context(blueprint));
      if (drawn.isRaising) drawn.click(blueprint, start, context(blueprint));
      for (const aim of [on, at(300, 100), at(300, -700)]) if (aim && aim !== start) compare(drawn, aim);
    }
    expect(spoken).toContain(true);
  });

  it('stands no pole on the side of a machine', () => {
    const { blueprint } = addPart(empty, template('SmelterMk1'), {
      translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 },
    });
    const { min, max } = (catalog.get(template('SmelterMk1').typePath)!.shape as { bounds: { min: Vec3; max: Vec3 } }).bounds;
    const part = getParts(blueprint)[0]!.instanceName;
    const look = (aim: LineAim) => line('Pipeline').look(blueprint, { ...aim, part }, context(blueprint));
    expect(look(at(0, min.y, 300))).toMatchObject({ parts: [], state: 'blocked', message: 'Nothing can hold it up here.' });
    // The support, and the piece of pipe on it.
    expect(look(at(0, 0, max.z)).parts).toHaveLength(2);
  });

  it('snaps a track to the nearest end of the train platform pointed at, and a pipe to its connectors', () => {
    const added = addPart(empty, template('TrainDockingStationLiquid'), {
      translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 },
    });
    const blueprint = settle(empty, added.blueprint);
    for (const [type, kind] of [['RailroadTrack', 'rail'], ['Pipeline', 'pipe']] as const) {
      const aim = { ...at(-817, 600, 1500), part: added.ids[0]! };
      const drawn = line(type);
      drawn.click(blueprint, aim, context(blueprint));
      const [part] = drawn.look(blueprint, at(-2500, 1700), context(blueprint)).parts;
      const ends = splinePoints(part!).map(({ location }) => toWorld(part!.transform, location));
      const [nearest] = freeConnectors(blueprint, kind).sort((a, b) => distance(a.position, aim.point!) - distance(b.position, aim.point!));
      expect(Math.min(...ends.map((end) => distance(end, nearest!.position)))).toBeLessThan(0.1);
    }
  });

  it('follows the connector it started on when an undo moves the part', () => {
    const { blueprint: after } = addPart(empty, template('SmelterMk1'), {
      translation: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale3d: { x: 1, y: 1, z: 1 },
    });
    const smelter = new Set(getParts(after).map(({ instanceName }) => instanceName));
    const before = moveParts(after, smelter, { pivot: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, translation: { x: 300, y: 0, z: 0 } }).blueprint;
    const output = (blueprint: Blueprint) => freeConnectors(blueprint, 'belt').find(({ flow }) => flow === 'output')!;
    const belt = line('ConveyorBeltMk1');
    const { x, y, z } = output(after).position;
    belt.click(after, { ...at(x, y, z), part: [...smelter][0] }, context(after));
    expect(belt.look(after, at(0, 1500), context(after)).started).toBe(true);
    const [part] = belt.look(before, at(0, 1500), context(before)).parts;
    const { translation } = part!.transform;
    expect(translation.x + splinePoints(part!)[0]!.location.x).toBeCloseTo(output(before).position.x, 1);
  });

  it('says why a line is not possible', () => {
    const drawn = line('ConveyorBeltMk1');
    for (let i = 0; i < 2; i++) drawn.click(empty, at(-800, 0), context(empty));
    const look = drawn.look(empty, at(-790, 0), context(empty));
    expect(look.state).toBe('blocked');
    expect(look.message).toBeTruthy();
    // Another height for the pole wouldn't help, so the click doesn't go on to it.
    const same = at(-800, 0);
    expect(drawn.click(empty, same, context(empty)).message).toBe('Move away from the start.');
    expect(drawn.look(empty, at(800, 0), context(empty)).state).not.toBe('blocked');
  });
});
