import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { catalog } from '../catalog';
import { rules, toPlacedParts } from '../rules';
import { bendsTighterThan, measureSpline } from '../rules/geometry';
import { addLift, addSpline, addWire } from './connect';
import { canJoin, freeConnectors, type Connector } from './connectors';
import { distance, rotate, toWorld, yaw, ZERO } from './math';
import { makeTemplate, removeParts } from './operations';
import { routeBelt, routeCurve, routePipe, type RoutePoint } from './routes';

const folder = new URL('../blueprint/fixtures/', import.meta.url);
const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
const load = (name: string) => blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });

const ofType = (blueprint: Blueprint, type: string) =>
  getParts(blueprint).filter((part) => part.typePath.endsWith(`.Build_${type}_C`));
const context = (blueprint: Blueprint) => ({
  parts: toPlacedParts(blueprint), catalog, designerSize: { x: 3200, y: 3200, z: 3200 },
});
const problems = (blueprint: Blueprint) => rules.check(context(blueprint).parts, context(blueprint));
const reload = (blueprint: Blueprint) => blueprintIO.read(blueprintIO.write(blueprint));

/** A saved line's points in blueprint space. */
function savedRoute(part: SaveEntity): RoutePoint[] {
  const turn = (value: any) => rotate(part.transform.rotation, value);
  return part.properties.mSplineData.values.map(({ properties: p }: any) => ({
    location: toWorld(part.transform, p.Location.value),
    arriveTangent: turn(p.ArriveTangent.value),
    leaveTangent: turn(p.LeaveTangent.value),
  }));
}
const ends = (route: RoutePoint[]) => [
  { position: route[0]!.location, heading: route[0]!.arriveTangent },
  { position: route.at(-1)!.location, heading: route.at(-1)!.leaveTangent },
] as const;

describe('curves', () => {
  const curved = ofType(load('2-3 Balancer'), 'ConveyorBeltMk4').map(savedRoute).filter((route) => route.length === 6);
  const straight = ofType(load('Smelter row'), 'ConveyorBeltMk4').map(savedRoute);

  it.each([...curved, ...straight].map((route) => [route.length, route] as const))(
    'draws a %i point belt just as it was saved',
    (_, saved) => {
      const route = routeBelt(...ends(saved))!;
      expect(route).toHaveLength(saved.length);
      route.forEach((point, i) => {
        for (const key of ['location', 'arriveTangent', 'leaveTangent'] as const)
          expect(distance(point[key], saved[i]![key])).toBeLessThan(0.5);
      });
    },
  );

  it('bends belts with the game radius, whichever way they have to go', () => {
    for (let heading = 0; heading < 360; heading += 45) {
      for (const position of [{ x: 1500, y: 0, z: 200 }, { x: 0, y: 900, z: 0 }, { x: -800, y: -700, z: 100 }]) {
        const route = routeBelt(
          { position: ZERO, heading: { x: 1, y: 0, z: 0 } },
          { position, heading: rotate(yaw(heading), { x: 1, y: 0, z: 0 }) },
        )!;
        expect(distance(route.at(-1)!.location, position)).toBeLessThan(0.01);
        expect(measureSpline(route).minFlatRadius).toBeGreaterThan(190);
      }
    }
  });

  const swept = [
    ...ofType(load('2-3 Balancer'), 'ConveyorBeltMk4'),
    ...ofType(load('Hypertube row'), 'PipeHyper'),
  ].map(savedRoute).filter((route) => route.length === 4);
  it.each(swept.map((route) => [route] as const))('sweeps a Curve mode line just as the game saved it', (saved) => {
    const route = routeCurve(...ends(saved))!;
    expect(route).toHaveLength(4);
    route.forEach((point, i) => {
      for (const key of ['location', 'arriveTangent', 'leaveTangent'] as const)
        expect(distance(point[key], saved[i]![key])).toBeLessThan(0.5);
    });
  });

  it('never bends a pipe tighter than the game allows', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    let missed = 0;
    for (let i = 0; i < 1000; i++) {
      const heading = () => rotate(yaw(Math.floor(random() * 8) * 45), { x: 1, y: 0, z: 0 });
      const place = () => Math.round(random() * 40 - 20) * 100;
      const goal = { position: { x: place(), y: place(), z: Math.round(random() * 8) * 100 }, heading: heading() };
      const route = routePipe({ position: ZERO, heading: heading() }, goal);
      if (!route) missed++;
      else {
        expect(distance(route.at(-1)!.location, goal.position)).toBeLessThan(1);
        expect(measureSpline(route).minRadius).toBeGreaterThan(75);
      }
    }
    // The few left have their ends almost on top of each other.
    expect(missed).toBeLessThan(3);
  });

  it('runs pipes straight up and round corners', () => {
    const goals = [
      [{ x: 600, y: 0, z: 900 }, { x: 0, y: 0, z: 1 }],
      [{ x: 600, y: 0, z: 900 }, { x: 1, y: 0, z: 0 }],
      [{ x: 700, y: 700, z: 0 }, { x: 0, y: 1, z: 0 }],
      [{ x: 100, y: 500, z: 0 }, { x: -1, y: 0, z: 0 }],
      [{ x: 0, y: 0, z: 400 }, { x: -1, y: 0, z: 0 }],
    ] as const;
    for (const [position, heading] of goals) {
      const route = routePipe({ position: ZERO, heading: { x: 1, y: 0, z: 0 } }, { position, heading })!;
      expect(distance(route.at(-1)!.location, position)).toBeLessThan(0.01);
      expect(measureSpline(route).minRadius).toBeGreaterThan(75);
    }
  });
});

const travel = (from: Connector, to: Connector) => [
  { position: from.position, heading: from.facing },
  { position: to.position, heading: { x: -to.facing.x, y: -to.facing.y, z: -to.facing.z } },
] as const;

/** Every joint must be known to both sides. */
function expectJoined(blueprint: Blueprint, a: string, b: string) {
  const target = (name: string) =>
    blueprint.objects.find((object) => object.instanceName === name)!.properties.mConnectedComponent.value.pathName;
  expect(target(a)).toBe(b);
  expect(target(b)).toBe(a);
}

describe('building lines', () => {
  it('replaces every belt and wire of a blueprint with new ones', () => {
    const original = load('Smelter row');
    const lines = [...ofType(original, 'ConveyorBeltMk4'), ...ofType(original, 'PowerLine')];
    let blueprint = removeParts(original, new Set(lines.map((part) => part.instanceName)));
    const templateOf = (type: string) => makeTemplate(original, ofType(original, type)[0]!.instanceName);
    const belt = templateOf('ConveyorBeltMk4');

    for (const old of ofType(original, 'ConveyorBeltMk4')) {
      const [start, end] = ends(savedRoute(old));
      const near = (point: typeof start.position) =>
        freeConnectors(blueprint, 'belt').find((connector) => distance(connector.position, point) < 1);
      const [from, to] = [near(start.position), near(end.position)];
      const route = routeBelt(start, end)!;
      const added = addSpline(blueprint, belt, route, [from?.id, to?.id]);
      blueprint = added.blueprint;
      if (from) expectJoined(blueprint, from.id, `${added.id}.ConveyorAny0`);
      if (to) expectJoined(blueprint, to.id, `${added.id}.ConveyorAny1`);
    }
    const poles = freeConnectors(blueprint, 'power');
    expect(poles).toHaveLength(3);
    blueprint = addWire(blueprint, templateOf('PowerLine'), poles[0]!, poles[1]!).blueprint;

    const again = reload(blueprint);
    expect(ofType(again, 'ConveyorBeltMk4')).toHaveLength(12);
    expect(ofType(again, 'PowerLine')).toHaveLength(1);
    expect(problems(again).filter(({ severity }) => severity === 'error')).toEqual([]);
    expect(freeConnectors(again, 'belt').length).toBe(freeConnectors(original, 'belt').length);
  });

  it('only joins outputs to inputs', () => {
    const original = load('2-3 Balancer');
    const belts = new Set(ofType(original, 'ConveyorBeltMk4').map((part) => part.instanceName));
    const connectors = freeConnectors(removeParts(original, belts), 'belt');
    const output = connectors.find((connector) => connector.flow === 'output')!;
    const others = connectors.filter((connector) => connector.partId !== output.partId);
    for (const other of others) expect(canJoin(output, other)).toBe(other.flow === 'input');
  });

  it('joins a new pipe where an old one was', () => {
    const original = load('Refinery pair');
    const old = ofType(original, 'PipelineMK2_NoIndicator').find((part) => savedRoute(part).length > 2)!;
    const template = makeTemplate(original, old.instanceName);
    const cut = removeParts(original, new Set([old.instanceName]));
    const to = freeConnectors(cut, 'pipe').find((c) => c.id.endsWith('PipeInputFactory'))!;
    const from = { ...to, position: savedRoute(old)[0]!.location, facing: savedRoute(old)[0]!.arriveTangent };
    const { blueprint, id } = addSpline(cut, template, routePipe(...travel(from, to))!, [undefined, to.id]);
    expectJoined(reload(blueprint), to.id, `${id}.PipelineConnection1`);
  });

  it('puts a new lift exactly where the game had one', () => {
    const original = load('Refinery pair');
    const old = ofType(original, 'ConveyorLiftMk4')[0]!;
    const template = makeTemplate(original, old.instanceName);
    const { Translation, Rotation } = old.properties.mTopTransform.value.properties;
    const cut = removeParts(original, new Set([old.instanceName]));
    const free = freeConnectors(cut, 'belt');
    // Its two ends reach the connectors it was joined to: 1 m out, or 3 m out for a machine.
    const joined = ['ConveyorAny0', 'ConveyorAny1'].map((name) =>
      original.objects.find((o) => o.instanceName === `${old.instanceName}.${name}`)!.properties.mConnectedComponent.value.pathName as string,
    );
    const { blueprint, id } = addLift(cut, template, old.transform, { translation: Translation.value, rotation: Rotation.value }, [joined[0], joined[1]]);
    const loose = addLift(cut, template, old.transform, { translation: Translation.value, rotation: Rotation.value }, [undefined, undefined]);
    const liftEnds = freeConnectors(loose.blueprint, 'belt').filter((c) => c.partId === loose.id);
    joined.forEach((name, end) => {
      const connector = free.find((c) => c.id === name)!;
      const reach = distance(connector.position, liftEnds.find((c) => c.id.endsWith(String(end)))!.position) + 100;
      expect(Math.abs(reach - connector.liftReach)).toBeLessThan(1);
      expectJoined(reload(blueprint), name, `${id}.ConveyorAny${end}`);
    });
  });
});

it('tells a tight bend quickly, and just as the full measure does', () => {
  const seen = new Set<boolean>();
  for (let ahead = 250; ahead <= 1600; ahead += 90)
    for (let aside = -600; aside <= 600; aside += 75)
      for (const up of [0, 150, -400]) {
        const heading = { x: 1, y: 0, z: 0 };
        const route = routeCurve({ position: { x: 0, y: 0, z: 0 }, heading }, { position: { x: ahead, y: aside, z: up }, heading });
        if (!route) continue;
        const isTight = measureSpline(route).minRadius < 199;
        seen.add(isTight);
        expect(bendsTighterThan(route, 199)).toBe(isTight);
      }
  expect(seen.size).toBe(2);
});

it('runs straight where a curve has no room for its ends', () => {
  const heading = { x: 1, y: 0, z: 0 };
  const curve = (x: number, y = 0) => routeCurve({ position: { x: 0, y: 0, z: 0 }, heading }, { position: { x, y, z: 0 }, heading });
  for (const gap of [60, 100, 199, 200]) expect(curve(gap)?.map(({ location }) => location.x)).toEqual([0, gap]);
  expect(curve(300)).toHaveLength(4);
  expect(curve(-100)).toBeUndefined();
});
