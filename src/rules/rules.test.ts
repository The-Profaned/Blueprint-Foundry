import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO } from '../blueprint/io';
import type { Transform, Vec3 } from '../blueprint/types';
import { catalog as partCatalog } from '../catalog';
import type { ClearanceBox, PartCatalog, PartDef } from '../catalog/types';
import { isBelt, isPipe } from './families';
import { add, conjugate, distance, measureSpline, rotate, yawQuat } from './geometry';
import { designerSize, floorThickness, rules, toPlacedParts, type PlacedPart, type RulesContext, type SplinePoint } from './index';

import { onFace } from './snap';

import placements from './placement.json';

const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const one = v(1, 1, 1);
const at = (x: number, y: number, z: number, yaw = 0): Transform => ({
  translation: v(x, y, z),
  rotation: yawQuat(yaw),
  scale3d: one,
});
/** The game's own path where the part exists, so that the game's data applies. */
const path = (name: string): string =>
  Object.keys(placements).find((key) => key.endsWith(`.${name}`)) ?? `/Game/Test/${name}.${name}`;

const clearance = (type: ClearanceBox['type'], size: Vec3, softOverlap?: string): ClearanceBox => ({
  type,
  min: v(-size.x / 2, -size.y / 2, 0),
  max: v(size.x / 2, size.y / 2, size.z),
  translation: v(0, 0, 0),
  rotation: yawQuat(0),
  scale: one,
  excludeForSnapping: false,
  ...(softOverlap && { softOverlap }),
});

const def = (name: string, size: Vec3, extra: Partial<PartDef> = {}, bottom = 0): PartDef => ({
  typePath: path(name),
  name,
  category: 'test',
  shape: {
    kind: 'box',
    bounds: { min: v(-size.x / 2, -size.y / 2, bottom), max: v(size.x / 2, size.y / 2, bottom + size.z) },
  },
  ...extra,
});
const power = (maxWires: number, name = 'P') => ({
  connections: [
    { name, kind: 'power', direction: 'any' as const, position: v(0, 0, 0), rotation: yawQuat(0), maxWires },
  ],
});

const defs: PartDef[] = [
  def('Build_Machine_C', v(600, 900, 500), { clearance: [clearance('default', v(600, 900, 500))] }),
  def('Build_Shelf_C', v(400, 400, 100), { clearance: [clearance('soft', v(400, 400, 100))] }),
  def('Build_Quiet_C', v(400, 400, 100), {
    clearance: [clearance('soft', v(400, 400, 100), 'SCOR_IgnoreBothSoft')],
  }),
  def('Build_Solid_C', v(400, 400, 100), { clearance: [clearance('blockEverything', v(400, 400, 100))] }),
  def('Build_Unknown_C', v(400, 400, 100)),
  def('Build_Foundation_8x1_01_C', v(800, 800, 100), {}, -50),
  def('Build_Foundation_8x2_01_C', v(800, 800, 200), {}, -100),
  def('Build_Wall_8x4_01_C', v(800, 20, 400)),
  def('Build_PowerPoleMk1_C', v(50, 50, 700), power(4)),
  def('Build_PowerTower_C', v(400, 400, 2400), power(3, 'PowerTowerConnection')),
];
const catalog: PartCatalog = { all: () => defs, get: (type) => defs.find((d) => d.typePath === type) };

let nextId = 0;
const place = (name: string, transform: Transform, extra: Partial<PlacedPart> = {}): PlacedPart => ({
  id: `part${nextId++}`,
  typePath: path(name),
  transform,
  ...extra,
});
const context = (extra: Partial<RulesContext> = {}): RulesContext => ({
  parts: [],
  catalog,
  designerSize: designerSize(v(4, 4, 4)),
  ...extra,
});
const severities = (parts: PlacedPart[], extra?: Partial<RulesContext>): string[] =>
  rules.check(parts, context(extra)).map((issue) => issue.severity);

describe('the sample blueprints', () => {
  const folder = new URL('../blueprint/fixtures/', import.meta.url);
  const names = readdirSync(folder).filter((file) => file.endsWith('.sbp')).map((file) => file.slice(0, -4));
  const load = (name: string) => {
    const bytes = (extension: string) =>
      new Uint8Array(readFileSync(new URL(encodeURIComponent(`${name}.${extension}`), folder)));
    return blueprintIO.read({ name, sbp: bytes('sbp'), sbpcfg: bytes('sbpcfg') });
  };

  it.each(names)('finds nothing wrong with %s', (name) => {
    const blueprint = load(name);
    const parts = toPlacedParts(blueprint);
    const size = designerSize((blueprint.header as unknown as { designerDimension: Vec3 }).designerDimension);
    const empty: PartCatalog = { all: () => [], get: () => undefined };
    expect(rules.check(parts, { parts: [], catalog: empty, designerSize: size })).toEqual([]);
    const issues = rules.check(parts, { parts: [], catalog: partCatalog, designerSize: size });
    expect(issues.filter((issue) => issue.severity === 'error')).toEqual([]);
  });

  it('warns about a belt, pipe or lift in a machine, and not about those that are joined to it', () => {
    const parts = toPlacedParts(load('Smelter row'));
    const size = v(3200, 3200, 3200);
    const warnings = (part: PlacedPart) => rules.check([part], { parts, catalog: partCatalog, designerSize: size }).map(({ message }) => message);
    expect(parts.flatMap(warnings)).toEqual([]);
    const smelter = parts.find(({ typePath }) => typePath.includes('SmelterMk1'))!;
    const through = (name: string, extra: Partial<PlacedPart>): PlacedPart => {
      const { typePath } = partCatalog.all().find((one) => one.typePath.endsWith(`.Build_${name}_C`))!;
      return { id: 'new', typePath, transform: { ...smelter.transform, translation: { ...smelter.transform.translation, z: 200 } }, ...extra };
    };
    const tangent = v(300, 0, 0);
    const spline = [v(-300, 0, 0), v(300, 0, 0)].map((location) => ({ location, arriveTangent: tangent, leaveTangent: tangent }));
    const liftTop = { ...smelter.transform, translation: v(0, 0, 400) };
    for (const line of [through('ConveyorBeltMk1', { spline }), through('Pipeline', { spline }), through('ConveyorLiftMk1', { liftTop })])
      expect(warnings(line)).toContain('This clips into Smelter. The game allows it.');
  });

  it("doesn't warn about a line and the wall, hole or support that holds it, also in a stack", () => {
    const size = v(3200, 3200, 3200);
    const clips = (part: PlacedPart, parts: PlacedPart[]) => rules.check([part], { parts, catalog: partCatalog, designerSize: size }).map(({ message }) => message);
    const lines = { belt: 'ConveyorBeltMk1', pipe: 'Pipeline', hyper: 'PipeHyper' };
    const typeOf = (name: string) => partCatalog.all().find(({ typePath }) => typePath.endsWith(`.Build_${name}_C`))!.typePath;
    const holders = partCatalog.all().flatMap(({ typePath, connections = [] }) => connections.filter(({ snapOnly }) => snapOnly).map((point) => ({ typePath, point })));
    expect(holders.length).toBeGreaterThan(30);
    for (const { typePath, point } of holders) {
      const line = (name: string, up = 0): PlacedPart => {
        // On the way out of a wall it goes along X, as belts do through their holes and over their supports.
        const spline = [-600, 600].map((x) => ({ location: v(x, 0, 0), arriveTangent: v(1200, 0, 0), leaveTangent: v(1200, 0, 0) }));
        return { id: 'line', typePath: typeOf(name), transform: at(point.position.x, point.position.y, 500 + point.position.z + up), spline };
      };
      const holder: PlacedPart = { id: 'holder', typePath, transform: at(0, 0, 500) };
      const held = line(lines[point.kind as keyof typeof lines]);
      expect([typePath, ...clips(held, [holder])]).toEqual([typePath]);
      expect([typePath, ...clips(holder, [held])]).toEqual([typePath]);
      if (!/Stackable/.test(typePath)) continue;
      const next: PlacedPart = { id: 'next', typePath, transform: at(0, 0, 700) };
      expect(clips(held, [holder, next])).toEqual([]);
      expect(clips(next, [holder, held])).toEqual([]);
    }
    const [wall, through] = ['Wall_Conveyor_8x4_03', 'ConveyorBeltMk1'].map(typeOf) as [string, string];
    const beside = [-600, 600].map((x) => ({ location: v(x, 200, 100), arriveTangent: v(1200, 0, 0), leaveTangent: v(1200, 0, 0) }));
    expect(clips({ id: 'line', typePath: through, transform: at(0, 0, 500), spline: beside }, [{ id: 'wall', typePath: wall, transform: at(0, 0, 500) }])).toHaveLength(1);
  });

  it('reads belts, lifts, wires and links', () => {
    const smelters = toPlacedParts(load('Smelter row'));
    expect(smelters.filter((part) => part.wire)).toHaveLength(2);
    expect(smelters.some((part) => part.links?.length)).toBe(true);
    const fuel = toPlacedParts(load('Refinery pair'));
    const heights = fuel.flatMap((part) => (part.liftTop ? [Math.round(part.liftTop.translation.z)] : []));
    expect(heights.sort()).toEqual([200, 200, 400, 400]);
  });

  it('measures belts at the length that they are drawn with', () => {
    const belts = toPlacedParts(load('Smelter row')).filter((part) => isBelt(part.typePath));
    const lengths = new Set(belts.map((belt) => Math.round(measureSpline(belt.spline!).length)));
    expect([...lengths].sort()).toEqual([200, 400, 500, 600]);
  });

  it('only turns poles by 45 degrees', () => {
    for (const part of names.flatMap((name) => toPlacedParts(load(name)))) {
      const { x, y, z, w } = part.transform.rotation;
      if (!/Pole|Support/.test(part.typePath) || part.typePath.includes('Beam') || Math.hypot(x, y) > 0.01) continue;
      const turns = (Math.atan2(z, w) * 360) / Math.PI / rules.rotationStep(part.typePath);
      expect(Math.abs(turns - Math.round(turns))).toBeLessThan(0.01);
    }
  });
});

it('puts foundations on the 8 m grid of the designer with Ctrl', () => {
  const on = (name: string, x: number, y: number, tiles: number, yaw = 0) => {
    const { translation } = rules.snap(place(name, at(x, y, 0, yaw)), context({ designerSize: designerSize(v(tiles, tiles, tiles)), fine: true, hit: { point: v(x, y, 0) } }));
    return [translation.x, translation.y, translation.z];
  };
  expect(on('Build_Foundation_8x1_01_C', 130, -900, 4)).toEqual([400, -1200, 50]);
  expect(on('Build_Foundation_8x1_01_C', 130, -900, 5)).toEqual([0, -800, 50]);
  expect(on('Build_Foundation_8x1_01_C', 130, -900, 5, 90)).toEqual([0, -800, 50]);
});

describe('points where parts attach', () => {
  const by = (parts: PlacedPart[]) => context({ parts, designerSize: designerSize(v(6, 6, 6)) });
  const round = (p: Vec3) => [p.x, p.y, p.z].map((value) => Math.round(value) + 0);
  /** Points at a part, and gives the new part's position and the directions of its X and Z axes. */
  const on = (name: string, host: PlacedPart, point: Vec3, yaw = 0, fine = false) => {
    const { translation, rotation } = rules.snap(place(name, { ...at(0, 0, 0, yaw), translation: point }), {
      ...by([host]),
      hit: { point, partId: host.id },
      fine,
    });
    return [round(translation), round(rotate(rotation, v(1, 0, 0))), round(rotate(rotation, v(0, 0, 1)))];
  };
  const [up, down] = [[0, 0, 1], [0, 0, -1]];
  const beam = place('Build_Beam_C', at(0, 0, 500), { length: 1000 });
  const pillar = place('Build_Pillar_Small_Metal_C', at(0, 0, 200));
  const floor = place('Build_Foundation_8x1_01_C', at(0, 0, 450));

  it('stands beams up, and lets them stick out of sides and undersides', () => {
    expect(on('Build_Beam_C', floor, v(110, 0, 500)).slice(0, 2)).toEqual([[100, 0, 500], up]);
    expect(on('Build_Beam_C', floor, v(110, 0, 400)).slice(0, 2)).toEqual([[100, 0, 400], down]);
    expect(on('Build_Beam_C', floor, v(-400, 90, 450)).slice(0, 2)).toEqual([[-400, 100, 450], [-1, 0, 0]]);
    expect(on('Build_Beam_C', floor, v(110, 0, 500), 0, true)[1]).toEqual([1, 0, 0]);
  });

  it('goes on from the end of a beam, or out of its side', () => {
    expect(on('Build_Beam_C', beam, v(1000, 10, 520))).toEqual([[1000, 0, 500], [1, 0, 0], up]);
    expect(on('Build_Beam_C', beam, v(0, 10, 520)).slice(0, 2)).toEqual([[0, 0, 500], [-1, 0, 0]]);
    expect(on('Build_Beam_C', beam, v(980, 10, 550)).slice(0, 2)).toEqual([[1000, 0, 500], up]);
    expect(on('Build_Beam_C', beam, v(420, -50, 510)).slice(0, 2)).toEqual([[400, 0, 500], [0, -1, 0]]);
  });

  it('starts beams on pillars, supports and connectors', () => {
    expect(on('Build_Beam_C', pillar, v(100, 0, 220)).slice(0, 2)).toEqual([[100, 0, 200], [1, 0, 0]]);
    expect(on('Build_Beam_C', pillar, v(0, 0, 400)).slice(0, 2)).toEqual([[0, 0, 400], up]);
    const support = place('Build_Beam_Support_C', at(0, 0, 100));
    expect(on('Build_Beam_C', support, v(10, 0, 160)).slice(0, 2)).toEqual([[0, 0, 100], up]);
    const connector = place('Build_Beam_Connector_C', at(0, 0, 100));
    expect(on('Build_Beam_C', connector, v(10, 55, 110)).slice(0, 2)).toEqual([[0, 0, 100], [0, 1, 0]]);
  });

  it('puts a sign against the edge of another one', () => {
    const host = place('Build_StandaloneWidgetSign_Large_C', at(0, 0, 1000, 90));
    const shape = partCatalog.get(host.typePath)!.shape as { bounds: { max: Vec3 } };
    expect(shape.bounds.max.x).toBeGreaterThan(400);
    const beside = (point: Vec3) => rules.snap(place('Build_StandaloneWidgetSign_Square_C', { ...at(0, 0, 0), translation: point }), {
      ...context({ parts: [host], designerSize: designerSize(v(6, 6, 6)) }), catalog: partCatalog, hit: { point, partId: host.id },
    });
    expect(round(beside(v(0, 380, 1020)).translation)).toEqual([0, 500, 1000]);
    expect(round(beside(v(0, 50, 850)).translation)).toEqual([0, 0, 700]);
    expect(beside(v(0, 50, 850)).rotation).toEqual(host.transform.rotation);
  });

  it('turns a storage box on a shelf right round', () => {
    const shelf = place('Build_StackableShelf_C', at(0, 0, 0));
    const ways = [90, 270].map((yaw) => on('Build_StoragePlayer_C', shelf, v(100, 0, 0), yaw));
    expect(ways[0]![0]).toEqual(ways[1]![0]);
    expect(ways[0]![1]).toEqual((ways[1]![1] as number[]).map((value) => 0 - value));
    expect(ways.map(([, , z]) => z)).toEqual([up, up]);
  });

  it('puts connectors in the middle of beams, and supports on ends, pillars, walls and ceilings', () => {
    expect(on('Build_Beam_Connector_C', beam, v(420, -50, 510))[0]).toEqual([420, 0, 500]);
    expect(on('Build_Beam_Support_C', beam, v(900, 0, 550)).at(-1)).toEqual([-1, 0, 0]);
    expect(on('Build_Beam_Support_C', pillar, v(100, 20, 290))).toEqual([[100, 0, 300], [0, 0, -1], [1, 0, 0]]);
    expect(on('Build_Beam_Support_C', floor, v(110, 0, 400)).at(-1)).toEqual(down);
    expect(on('Build_ConveyorCeilingAttachment_C', floor, v(110, 0, 400)).at(-1)).toEqual(down);
    const wall = place('Build_Wall_8x4_01_C', at(0, 0, 0));
    expect(on('Build_Beam_Support_C', wall, v(-10, 0, 200)).at(-1)).toEqual([-1, 0, 0]);
    expect(on('Build_LargeVent_C', beam, v(420, -50, 510))).toEqual([[400, -50, 500], [0, -1, 0], up]);
  });

  it('puts signs and walkways on machines', () => {
    const smelter = place('Build_ConstructorMk1_C', at(0, 0, 0));
    expect(on('Build_StandaloneWidgetSign_Medium_C', smelter, v(0, 400, 400))).toEqual([[0, 320, 570], [1, 0, 0], up]);
    expect(on('Build_CatwalkStraight_C', smelter, v(0, -450, 500))[0]).toEqual([0, -660, 570]);
  });

  it('stands ladders against walls and joins them end to end', () => {
    const wall = place('Build_Wall_8x4_01_C', at(0, 0, 0));
    // As in saved worlds: its own X axis points away from the wall.
    expect(on('Build_Ladder_C', wall, v(10, 90, 150))).toEqual([[50, 100, 0], [1, 0, 0], up]);
    expect(on('Build_Ladder_C', wall, v(-10, 90, 290))).toEqual([[-50, 100, 200], [-1, 0, 0], up]);
    expect(on('Build_Ladder_C', floor, v(400, 90, 450))).toEqual([[410, 100, 400], [1, 0, 0], up]);
    expect(on('Build_Ladder_C', floor, v(90, -400, 450))).toEqual([[100, -410, 400], [0, -1, 0], up]);
    const ladder = place('Build_Ladder_C', at(100, 0, 1000, 90), { height: 600 });
    expect(on('Build_Ladder_C', ladder, v(100, 0, 1500))).toEqual([[100, 0, 1600], [0, 1, 0], up]);
    expect(on('Build_Ladder_C', ladder, v(100, 0, 1100))[0]).toEqual([100, 0, 800]);
  });

  it('puts stops on elevators, and nowhere else', () => {
    const elevator = place('Build_Elevator_C', at(100, 200, 100), { height: 1200 });
    expect(on('Build_ElevatorFloorStop_C', elevator, v(500, 200, 540), 90)).toEqual([[100, 200, 500], [0, 1, 0], up]);
    expect(on('Build_ElevatorFloorStop_C', elevator, v(500, 200, 1600))[0]).toEqual([100, 200, 900]);
    const stop = place('Build_ElevatorFloorStop_C', at(100, 200, 500));
    expect(rules.check([stop], by([elevator]))).toEqual([]);
    expect(rules.check([stop], by([])).map(({ severity }) => severity)).toEqual(['error']);
  });

  it('puts floor holes in the middle of the floor, from above, below and the side', () => {
    const thin = place('Build_Foundation_8x4_01_C', at(0, 0, 200, 45));
    for (const name of ['Pipe', 'Hypertube', 'Lift'].map((kind) => `Build_FoundationPassthrough_${kind}_C`)) {
      for (const z of [500, 400, 460]) expect(on(name, floor, v(110, 190, z))[0]).toEqual([100, 200, 450]);
      expect(on(name, thin, v(0, 0, 400), 50)).toEqual([[0, 0, 200], [1, 1, 0], up]);
    }
    expect(on('Build_FoundationPassthrough_Pipe_C', floor, v(140, 0, 500), 0, true)[0]).toEqual([150, 0, 450]);
    expect([floor, thin].map(({ typePath }) => floorThickness(typePath))).toEqual([100, 400]);
    expect(floorThickness(place('Build_Ramp_8x4_01_C', at(0, 0, 0)).typePath)).toBeUndefined();
  });

  it('hangs ceiling lights under foundations, and floodlights on walls', () => {
    expect(on('Build_CeilingLight_C', floor, v(110, 0, 400))).toEqual([[100, 0, 400], [1, 0, 0], up]);
    const wall = place('Build_Wall_8x4_01_C', at(0, 0, 0));
    expect(on('Build_FloodlightWall_C', wall, v(-10, 0, 210))).toEqual([[0, 0, 200], [-1, 0, 0], up]);
  });

  it('joins platforms end to end, buffer stops to free ends and signals to the side pointed at', () => {
    const station = place('Build_TrainStation_C', at(0, 0, 0));
    expect(on('Build_TrainPlatformEmpty_C', station, v(700, 90, 300))[0]).toEqual([1600, 0, 0]);
    expect(on('Build_TrainPlatformEmpty_C', station, v(-700, 90, 300), 180).slice(0, 2)).toEqual([[-1600, 0, 0], [-1, 0, 0]]);
    const big = { designerSize: v(20000, 20000, 20000) };
    const platform = place('Build_TrainPlatformEmpty_C', at(1600, 0, 0));
    expect(severities([platform], { ...big, parts: [station] })).toEqual([]);
    expect(severities([platform], big)).toEqual(['warning']);

    const along = v(0, 1200, 0);
    const track = place('Build_RailroadTrack_C', at(0, 0, 100), {
      spline: [v(0, 0, 0), along].map((location) => ({ location, arriveTangent: along, leaveTangent: along })),
    });
    expect(on('Build_RailroadEndStop_C', track, v(0, 900, 120)).slice(0, 2)).toEqual([[0, 1500, 100], [0, -1, 0]]);
    const linked = { ...track, links: [{ own: 'TrackConnection1', to: { partId: 'x', connection: 'TrackConnection0' } }] };
    expect(on('Build_RailroadEndStop_C', linked, v(0, 900, 120)).slice(0, 2)).toEqual([[0, -300, 100], [0, 1, 0]]);
    expect(on('Build_RailroadBlockSignal_C', track, v(-200, 1100, 120)).slice(0, 2)).toEqual([[0, 1200, 100], [0, 1, 0]]);
    expect(on('Build_RailroadBlockSignal_C', track, v(200, 1100, 120)).slice(0, 2)).toEqual([[0, 1200, 100], [0, -1, 0]]);
    const steep = v(0, 1200, 600);
    const climb = [v(0, 0, 0), steep].map((location) => ({ location, arriveTangent: steep, leaveTangent: steep }));
    expect(severities([{ ...track, spline: climb }], big)).toEqual(['error']);
  });

  it('gives no overlap warning for parts that hold on to a beam', () => {
    const support = place('Build_Beam_Support_C', at(0, 0, 500));
    support.transform = rules.snap(support, { ...by([beam]), hit: { point: v(100, 0, 550), partId: beam.id } });
    expect(rules.check([support], by([beam]))).toEqual([]);
  });

  it('puts connectors and supports on beams as the game does', () => {
    const file = (extension: string) =>
      new Uint8Array(readFileSync(new URL(`../blueprint/fixtures/Beam%20frame.${extension}`, import.meta.url)));
    const parts = toPlacedParts(blueprintIO.read({ name: 'Beam frame', sbp: file('sbp'), sbpcfg: file('sbpcfg') }));
    const posts = parts.filter(({ typePath }) => /Beam|Pillar/.test(typePath));
    const matches = (part: PlacedPart) => {
      const { translation, rotation } = part.transform;
      return posts.some((host) => {
        if (host === part || distance(host.transform.translation, translation) > 2500) return false;
        return [-60, 60].some((away) =>
          (['x', 'y', 'z'] as const).some((axis) => {
            const aside = add(translation, rotate(host.transform.rotation, { ...v(0, 0, 0), [axis]: away }));
            const spot = rules.snap(part, { ...by([host]), hit: { point: aside, partId: host.id } });
            const facing = conjugate(spot.rotation);
            const normal = rotate(facing, rotate(rotation, v(0, 0, 1)));
            return distance(spot.translation, translation) < 1 && (/Connector/.test(part.typePath) || normal.z > 0.999);
          }),
        );
      });
    };
    const fitted = (pattern: RegExp) => posts.filter(({ typePath }) => pattern.test(typePath)).map(matches);
    // They have the places and turns on their beams that the game saved.
    expect(fitted(/Connector/)).toEqual(Array(12).fill(true));
    expect(fitted(/Support/)).toEqual(Array(4).fill(true));
  });
});

describe('designer', () => {
  it('has the three sizes', () => {
    expect(designerSize(v(6, 6, 6))).toEqual(v(4800, 4800, 4800));
  });

  it('refuses parts outside, and allows them against the edge', () => {
    expect(severities([place('Build_Machine_C', at(1300, 0, 0))])).toEqual([]);
    expect(severities([place('Build_Machine_C', at(1400, 0, 0))])).toEqual(['error']);
    expect(severities([place('Build_Machine_C', at(0, 0, 2800))])).toEqual(['error']);
    expect(severities([place('Build_Machine_C', at(1400, 0, 0))], { designerSize: v(4000, 4000, 4000) })).toEqual([]);
  });

  it('lets walls stand on the edge but not beyond it', () => {
    expect(severities([place('Build_Wall_8x4_01_C', at(1600, 0, 0, 90))])).toEqual([]);
    expect(severities([place('Build_Wall_8x4_01_C', at(1700, 0, 0, 90))])).toEqual(['error']);
  });

  it('only warns when the real box is unknown', () => {
    expect(severities([place('Build_Unknown_C', at(1500, 0, 0))])).toEqual(['warning']);
  });

  it('refuses miners', () => {
    expect(severities([place('Build_MinerMk1_C', at(0, 0, 0))])).toEqual(['error']);
  });
});

describe('overlap', () => {
  const pair = (a: string, b: string, x: number, yaw = 0): string[] =>
    severities([place(a, at(0, 0, 0))], { parts: [place(b, at(x, 0, 0, yaw))] });

  it('refuses machines that overlap and accepts ones that touch', () => {
    expect(pair('Build_Machine_C', 'Build_Machine_C', 500)).toEqual(['error']);
    expect(pair('Build_Machine_C', 'Build_Machine_C', 600)).toEqual([]);
    expect(pair('Build_Machine_C', 'Build_Machine_C', 599.98)).toEqual([]);
  });

  it('takes rotation into account', () => {
    expect(pair('Build_Machine_C', 'Build_Machine_C', 700, 90)).toEqual(['error']);
    expect(pair('Build_Machine_C', 'Build_Machine_C', 750, 90)).toEqual([]);
  });

  it('follows the clearance types', () => {
    expect(pair('Build_Machine_C', 'Build_Shelf_C', 100)).toEqual(['warning']);
    expect(pair('Build_Shelf_C', 'Build_Shelf_C', 100)).toEqual(['warning']);
    expect(pair('Build_Shelf_C', 'Build_Quiet_C', 100)).toEqual([]);
    expect(pair('Build_Machine_C', 'Build_Quiet_C', 100)).toEqual(['warning']);
    expect(pair('Build_Shelf_C', 'Build_Solid_C', 100)).toEqual(['error']);
  });

  it('refuses an identical part in the same place', () => {
    expect(pair('Build_Unknown_C', 'Build_Unknown_C', 0)).toEqual(['error']);
  });

  it('reports both parts when both are being placed', () => {
    const parts = [place('Build_Machine_C', at(0, 0, 0)), place('Build_Machine_C', at(100, 0, 0))];
    expect(severities(parts)).toEqual(['error', 'error']);
  });
});

describe('snapping', () => {
  const snapped = (part: PlacedPart, extra?: Partial<RulesContext>): Vec3 =>
    rules.snap(part, context(extra)).translation;

  it('uses a 1 m grid, or half a metre while fine', () => {
    const part = place('Build_Machine_C', at(130, -170, 20));
    expect(snapped(part)).toEqual(v(100, -200, 0));
    expect(snapped(part, { fine: true })).toEqual(v(150, -150, 0));
  });

  it('rests the underside on the surface under the pointer', () => {
    const part = place('Build_Foundation_8x1_01_C', at(0, 0, 0));
    expect(snapped(part, { hit: { point: v(0, 0, 400) } })).toEqual(v(0, 0, 450));
    expect(snapped(part)).toEqual(v(0, 0, 50));
  });

  it('joins foundations edge to edge with level tops', () => {
    const parts = [place('Build_Foundation_8x1_01_C', at(50, 0, 250, 30))];
    const next = rules.snap(place('Build_Foundation_8x2_01_C', at(700, 450, 200, 30)), context({ parts }));
    expect(next.translation.x).toBeCloseTo(50 + 800 * Math.cos(Math.PI / 6));
    expect(next.translation.y).toBeCloseTo(400);
    expect(next.translation.z).toBeCloseTo(200);
  });

  it('knows the rotation steps', () => {
    expect(rules.rotationStep(path('Build_Machine_C'))).toBe(90);
    expect(rules.rotationStep(path('Build_PowerPoleMk1_C'))).toBe(45);
    expect(rules.rotationStep(path('Build_Foundation_8x1_01_C'), true)).toBe(5);
  });
});

it.each([
  // Host, the way the surface faces, the height that was hit, and where that counts as.
  ['Build_Foundation_8x1_01_C', v(0, 0, 1), 45, 50],
  ['Build_Foundation_Frame_01_C', v(0, 0, 1), -160.6, 200],
  // Ramps are level underneath, upside down ones on top. Their slopes keep the height.
  ['Build_Ramp_8x2_01_C', v(0, 0.01, -1), -90.2, -100],
  ['Build_Ramp_8x2_01_C', v(0, -0.24, 0.97), 30, 30],
  ['Build_RampInverted_8x2_01_C', v(0, 0.01, 1), 90.2, 100],
  ['Build_RampInverted_8x2_01_C', v(0, 0.24, -0.97), 30, 30],
  ['Build_RampDouble_C', v(0, 0.24, -0.97), -30, -30],
  ['Build_Roof_Orange_03_C', v(0, 0.24, -0.97), -20, -20],
  ['Build_Roof_Orange_01_C', v(0, 0, -1), -25.5, -25],
  ['Build_QuarterPipe_Asphalt_8x4_C', v(0, 0, -1), -195, -200],
  ['Build_QuarterPipe_Asphalt_8x4_C', v(0, 0.5, 0.86), 30, 30],
  ['Build_QuarterPipe_Asphalt_8x4_C', v(0, 0, 1), -150, -150],
])('takes a hit on %s that faces %o at %d as one at %d', (name, normal, hit, height) => {
  const host = place(name, at(400, 0, 1000, 90));
  const { x, y, z } = onFace(host, v(450, 60, 1000 + hit), normal);
  expect([x, y, z - 1000].map((value) => Math.round(value * 10) / 10)).toEqual([450, 60, height]);
});

it('keeps an outlet off the slope of a ramp that takes none there, and hangs it under the level side', () => {
  const ramp = place('Build_RampInverted_8x2_01_C', at(0, 0, 1000));
  const level = place('Build_Ramp_8x2_01_C', at(0, 0, 1000));
  const outlet = (host: PlacedPart, point: Vec3, normal: Vec3) => {
    const around = { ...context({ parts: [host] }), hit: { point, partId: host.id, normal } };
    const part = place('Build_PowerPoleWall_C', at(point.x, point.y, point.z));
    return { ...part, transform: rules.snap(part, around) };
  };
  expect(outlet(ramp, v(300, 100, 970), v(0.24, 0, -0.97)).transform.translation.x).toBe(300);
  expect(outlet(ramp, v(400, 100, 970), v(1, 0, 0)).transform.translation.x).toBe(370);
  expect(outlet(level, v(300, 100, 900), v(0, 0, -1)).transform.translation).toEqual(v(300, 100, 930));
});

it('takes a hit on the side of a foundation or ramp as one on its structural side', () => {
  for (const [name, height] of [['Build_Foundation_8x2_01_C', 98], ['Build_Ramp_8x2_01_C', 99.9]] as const)
    expect(onFace(place(name, at(0, 0, 0)), v(395, 60, 99.9), v(1, 0, 0))).toEqual(v(400, 60, height));
});

describe('joining structures', () => {
  const place3 = (name: string, x: number, y: number, z: number, yaw = 0) => place(name, at(x, y, z, yaw));
  /** Snaps a part while the pointer is on `point`, and rounds the answer. */
  const pointAt = (name: string, point: Vec3, parts: PlacedPart[], yaw = 0) => {
    const { translation: t, rotation: r } = rules.snap(place(name, { ...at(0, 0, 0, yaw), translation: point }), {
      ...context({ parts, designerSize: designerSize(v(6, 6, 6)) }),
      hit: { point },
    });
    const turn = Math.round((Math.atan2(r.z, r.w) * 360) / Math.PI);
    return [Math.round(t.x) + 0, Math.round(t.y) + 0, Math.round(t.z) + 0, ((turn % 360) + 360) % 360];
  };
  const floor = place3('Build_Foundation_8x1_01_C', 0, 0, 50);

  it('extends a floor towards the side under the pointer', () => {
    expect(pointAt('Build_Foundation_8x1_01_C', v(300, 20, 100), [floor])).toEqual([800, 0, 50, 0]);
    expect(pointAt('Build_Foundation_8x4_01_C', v(10, -300, 100), [floor])).toEqual([0, -800, -100, 0]);
  });

  it('stacks from the top quarter of a side', () => {
    expect(pointAt('Build_Foundation_8x1_01_C', v(400, 0, 90), [floor])).toEqual([0, 0, 150, 0]);
    expect(pointAt('Build_Foundation_8x1_01_C', v(400, 0, 50), [floor])).toEqual([800, 0, 50, 0]);
  });

  it('continues ramps the way a saved blueprint has them', () => {
    // From "Beam frame": a floor and two ramps going down, all turned by -90.
    const top = place3('Build_Foundation_ConcretePolished_8x2_2_C', 0, 0, 100, -90);
    const first = place3('Build_Ramp_Polished_8x1_C', 0, -800, 150, -90);
    expect(pointAt('Build_Ramp_Polished_8x1_C', v(0, -390, 200), [top], -90)).toEqual([0, -800, 150, 270]);
    expect(pointAt('Build_Ramp_Polished_8x1_C', v(0, -1190, 100), [top, first], -90)).toEqual([0, -1600, 50, 270]);
    // Turned around, it goes up instead.
    expect(pointAt('Build_Ramp_Polished_8x1_C', v(0, -390, 200), [top], 90)).toEqual([0, -800, 250, 90]);
  });

  it('stands walls on the nearest edge of a floor', () => {
    expect(pointAt('Build_Wall_8x4_01_C', v(350, 100, 100), [floor])).toEqual([400, 0, 100, 0]);
    expect(pointAt('Build_Wall_8x4_01_C', v(0, 350, 100), [floor])).toEqual([0, 400, 100, 90]);
    expect(pointAt('Build_Wall_8x4_01_C', v(0, 350, 100), [floor], -90)).toEqual([0, 400, 100, 270]);
    expect(pointAt('Build_ChainLinkFence_C', v(390, 150, 100), [floor])).toEqual([400, 200, 100, 0]);
  });

  it('joins walls to walls', () => {
    const wall = place3('Build_Wall_8x4_01_C', 400, 0, 100);
    expect(pointAt('Build_Wall_8x4_01_C', v(410, 390, 300), [floor, wall])).toEqual([400, 800, 100, 0]);
    expect(pointAt('Build_Wall_8x4_01_C', v(410, 390, 300), [floor, wall], 90)).toEqual([800, 400, 100, 90]);
    expect(pointAt('Build_Wall_8x4_01_C', v(410, 0, 480), [floor, wall])).toEqual([400, 0, 500, 0]);
  });

  it('knows the low sides of corner ramps', () => {
    const outer = place3('Build_Ramp_UpCorner_Concrete_8x2_C', 0, 0, 100);
    expect(pointAt('Build_Foundation_8x1_01_C', v(390, 0, 10), [outer])).toEqual([800, 0, -50, 0]);
    expect(pointAt('Build_Foundation_8x1_01_C', v(0, -390, 10), [outer])).toEqual([0, -800, -50, 0]);
    expect(pointAt('Build_Ramp_8x2_01_C', v(-390, 0, 100), [outer], 90)).toEqual([-800, 0, 100, 90]);
    const inner = place3('Build_Ramp_DownCorner_Concrete_8x2_C', 0, 0, 100);
    expect(pointAt('Build_Foundation_8x1_01_C', v(390, 0, 140), [inner])).toEqual([800, 0, 150, 0]);
  });

  it('puts wall outlets on walls and floor edges, facing out', () => {
    const wall = place3('Build_Wall_8x4_01_C', 400, 0, 100);
    expect(pointAt('Build_PowerPoleWall_C', v(410, 130, 290), [floor, wall])).toEqual([400, 100, 300, 0]);
    expect(pointAt('Build_PowerPoleWall_C', v(390, 130, 290), [floor, wall])).toEqual([400, 100, 300, 180]);
    expect(pointAt('Build_PowerPoleWall_C', v(-400, 0, 50), [floor])).toEqual([-370, 0, 50, 180]);
  });

  it('turns signs and ceiling mounts in finer steps with Ctrl, which stay when the key is let go', () => {
    const wall = place('Build_Wall_8x4_01_C', at(0, 0, 0));
    const signAt = (yaw: number) => rules.snap(place('Build_StandaloneWidgetSign_Medium_C', at(30, 100, 200, yaw)), { ...context({ parts: [wall] }), hit: { point: v(30, 100, 200), partId: wall.id } });
    const tiltOf = (yaw: number) => {
      const side = rotate(signAt(yaw).rotation, v(1, 0, 0));
      return Math.round((Math.atan2(side.z, side.y) * 180) / Math.PI);
    };
    expect([5, 355]).toContain(Math.abs(tiltOf(5) - tiltOf(0)));
    expect(tiltOf(2)).toBe(tiltOf(0));
    for (const name of ['Build_StandaloneWidgetSign_Medium_C', 'Build_ConveyorCeilingAttachment_C'])
      expect([rules.rotationStep(path(name)), rules.rotationStep(path(name), true)]).toEqual([45, 5]);
    expect(rules.rotationStep(path('Build_PowerPoleWall_C'), true)).toBe(45);
  });

  it('turns signs to face away from the wall', () => {
    const wall = place3('Build_Wall_8x4_01_C', 400, 0, 100);
    expect(pointAt('Build_StandaloneWidgetSign_Large_C', v(410, 0, 300), [wall])).toEqual([450, 0, 300, 270]);
    expect(pointAt('Build_StandaloneWidgetSign_Large_C', v(390, 0, 300), [wall])).toEqual([350, 0, 300, 90]);
    // Pipe supports sit 25 cm lower, so that the pipe ends up at its usual height.
    expect(pointAt('Build_PipelineSupportWall_C', v(410, 0, 290), [wall])).toEqual([400, 0, 275, 0]);
  });

  it('turns things on a wall with the wheel, but not what holds a belt', () => {
    const wall = place3('Build_Wall_8x4_01_C', 400, 0, 100);
    const up = (name: string, yaw: number) => {
      const own = place3(name, 410, 0, 300, yaw);
      const { rotation } = rules.snap(own, { ...context({ parts: [wall] }), hit: { point: own.transform.translation, partId: wall.id } });
      const { x, y, z } = rotate(rotation, v(0, 0, 1));
      return [x, y, z].map((value) => Math.round(value * 100) / 100 + 0);
    };
    expect(up('Build_PowerPoleWall_C', 0)).toEqual([0, 0, 1]);
    expect(up('Build_PowerPoleWall_C', 45)).toEqual([0, -0.71, 0.71]);
    expect(up('Build_StandaloneWidgetSign_Large_C', 90).map(Math.abs)).toEqual([0, 1, 0]);
    expect(up('Build_ConveyorPoleWall_C', 90)).toEqual([0, 0, 1]);
  });

  it('mounts fittings square on a leaning wall, but nothing that holds a belt', () => {
    const wall = place3('Build_Wall_Orange_Angular_8x8_C', 0, 0, 0);
    const point = v(425, 0, 400);
    const around = { ...context({ parts: [wall] }), hit: { point, partId: wall.id } };
    const { translation, rotation } = rules.snap(place('Build_PowerPoleWall_C', at(point.x, point.y, point.z)), around);
    // The wall leans 8 m over its height of 8 m, so its middle is as far out as it is high.
    expect(translation.x).toBeCloseTo(translation.z);
    const out = rotate(rotation, v(1, 0, 0));
    expect([out.x, out.z]).toEqual([expect.closeTo(Math.SQRT1_2), expect.closeTo(-Math.SQRT1_2)]);
    expect(rules.missingAt(place('Build_PowerPoleWall_C', at(425, 0, 400)), around)).toBeUndefined();
    expect(rules.missingAt(place('Build_ConveyorPoleWall_C', at(425, 0, 400)), around)).toBe('wall');
  });

  it('stands pumps and valves as high as junctions, and puts them on walls', () => {
    const wall = place3('Build_Wall_8x4_01_C', 400, 0, 100);
    for (const name of ['Build_PipelinePump_C', 'Build_Valve_C', 'Build_PipelineJunction_Cross_C']) {
      expect(pointAt(name, v(0, 0, 100), [floor])).toEqual([0, 0, 275, 0]);
      const own = place3(name, 425, 0, 300);
      const { translation, rotation } = rules.snap(own, { ...context({ parts: [wall] }), hit: { point: own.transform.translation, partId: wall.id } });
      expect(translation).toEqual(v(600, 0, 275));
      expect(Math.abs(rotate(rotation, v(1, 0, 0)).y)).toBeCloseTo(1);
    }
  });

  it('stacks fluid buffers in line', () => {
    const tank = place3('Build_PipeStorageTank_C', 0, 0, 100);
    expect(pointAt('Build_PipeStorageTank_C', v(0, 30, 890), [floor, tank], 90)).toEqual([0, 0, 900, 90]);
    const large = place3('Build_IndustrialTank_C', 0, 0, 100);
    expect(pointAt('Build_PipeStorageTank_C', v(200, 30, 1290), [floor, large])).toEqual([0, 0, 1300, 0]);
  });

  it('puts nothing on the sides where the game allows no fittings', () => {
    const corner = place3('Build_QuarterPipeMiddleOutCorner_Grip_4x4_C', 0, 0, 200);
    const missing = (x: number) => rules.missingAt(place('Build_PowerPoleWall_C', at(x, 0, 200)), { ...context({ parts: [corner] }), hit: { point: v(x, 0, 200), partId: corner.id } });
    expect(missing(200)).toBe('wall');
    expect(missing(-200)).toBeUndefined();
  });

  it('never hangs a wall below the ground', () => {
    expect(pointAt('Build_Wall_8x4_01_C', v(400, 0, 20), [floor])).toEqual([400, 0, 100, 0]);
    const high = place3('Build_Foundation_8x1_01_C', 0, 0, 1050);
    expect(pointAt('Build_Wall_8x4_01_C', v(400, 0, 1005), [high])).toEqual([400, 0, 600, 0]);
  });

  it('carries on along tilted walls, wide doors and roofs', () => {
    const tilted = place3('Build_Wall_Orange_Angular_8x4_C', 400, 0, 100);
    expect(pointAt('Build_Wall_Orange_Angular_8x4_C', v(1190, 0, 495), [tilted])).toEqual([1200, 0, 500, 0]);
    const second = place3('Build_Foundation_8x1_01_C', 0, 800, 50);
    expect(pointAt('Build_BigGarageDoor_16x8_C', v(347, 390, 100), [floor, second])).toEqual([400, 400, 100, 0]);
    const roof = place3('Build_Roof_Tar_02_C', 0, 0, 1000);
    expect(pointAt('Build_Roof_Tar_OutCorner_02_C', v(390, 0, 960), [roof]).slice(0, 2)).toEqual([800, 0]);
    const wall = place3('Build_Wall_8x4_01_C', 0, 0, 0);
    expect(pointAt('Build_QuarterPipeMiddle_Concrete_8x1_C', v(20, 0, 395), [wall], 90)).toEqual([400, 0, 450, 90]);
  });

  it('sees that a thicker foundation already fills a side', () => {
    const neighbour = place3('Build_Foundation_8x2_01_C', 800, 0, 0);
    expect(pointAt('Build_Foundation_8x1_01_C', v(390, 0, 100), [floor, neighbour])).toEqual([0, 0, 150, 0]);
  });

  it('turns foundations in 5 degree steps while fine', () => {
    const part = place('Build_Foundation_8x1_01_C', at(0, 0, 0, 5));
    const { rotation } = rules.snap(part, context({ parts: [floor], fine: true, hit: { point: v(0, 0, 100) } }));
    expect((Math.atan2(rotation.z, rotation.w) * 360) / Math.PI).toBeCloseTo(5);
  });

  it('joins walkways, also up a ramp', () => {
    const walkway = place3('Build_CatwalkCross_C', 0, 0, 250);
    expect(pointAt('Build_CatwalkCross_C', v(190, 0, 250), [walkway])).toEqual([400, 0, 250, 0]);
    const ramp = place3('Build_CatwalkRamp_C', 0, 0, 250);
    expect(pointAt('Build_CatwalkStraight_C', v(190, 0, 450), [ramp])).toEqual([400, 0, 450, 0]);
    // The side of a catwalk ramp has a railing, so nothing joins there.
    expect(pointAt('Build_CatwalkStraight_C', v(0, 190, 350), [ramp])[1]).toBe(0);
  });

  it('stacks poles, pillars and storage', () => {
    const pole = place3('Build_ConveyorPoleStackable_C', 100, 200, 0, 45);
    expect(pointAt('Build_ConveyorPoleStackable_C', v(100, 200, 190), [pole])).toEqual([100, 200, 200, 0]);
    const pillar = place3('Build_PillarMiddle_Concrete_C', 0, 0, 200);
    expect(pointAt('Build_PillarMiddle_Concrete_C', v(0, 50, 400), [pillar])).toEqual([0, 0, 600, 0]);
    const box = place3('Build_StorageContainerMk1_C', 0, 0, 0);
    expect(pointAt('Build_StorageContainerMk1_C', v(50, 90, 400), [box])).toEqual([0, 0, 400, 0]);
  });

  it('stands machines on top of a floor when the pointer is on its side', () => {
    expect(pointAt('Build_SmelterMk1_C', v(400, 0, 47), [floor])).toEqual([400, 0, 100, 0]);
    expect(pointAt('Build_SmelterMk1_C', v(0, 0, 3), [floor])).toEqual([0, 0, 100, 0]);
  });

  it('keeps the grid of a turned floor', () => {
    const turned = place3('Build_Foundation_8x1_01_C', 0, 0, 50, 45);
    const [x, y, z, turn] = pointAt('Build_SmelterMk1_C', v(70, 75, 100), [turned]);
    expect([x, y, z, turn! % 90]).toEqual([71, 71, 100, 45]);
  });

  it('turns with each step of the wheel on a foundation turned by 45 degrees', () => {
    const turned = place3('Build_Foundation_8x1_01_C', 0, 0, 50, 45);
    const turns = [0, 90, 180, 270].map((wheel) => pointAt('Build_SmelterMk1_C', v(0, 0, 100), [turned], wheel)[3]! % 360);
    expect(new Set(turns.map((turn) => (turn + 360) % 360)).size).toBe(4);
  });
});

describe('broken and oversized parts', () => {
  const line = (end: Vec3, tangent = end): SplinePoint[] => [
    { location: v(0, 0, 0), arriveTangent: tangent, leaveTangent: tangent },
    { location: end, arriveTangent: tangent, leaveTangent: tangent },
  ];

  it('refuses positions and curves that are not numbers', () => {
    const spline = line(v(500, 0, 0), v(NaN, 0, 0));
    expect(severities([place('Build_ConveyorBeltMk1_C', at(0, 0, 100), { spline })])).toEqual(['error']);
    expect(severities([place('Build_Machine_C', at(Infinity, 0, 0))])).toEqual(['error']);
  });

  it('limits tracks to 100 m and beams to 40 m', () => {
    const big = { designerSize: v(80000, 80000, 80000) };
    const track = (long: number) => place('Build_RailroadTrack_C', at(0, 0, 0), { spline: line(v(long, 0, 0)) });
    expect(severities([track(10000)], big)).toEqual([]);
    expect(severities([track(15000)], big)).toEqual(['error']);
    expect(severities([place('Build_Beam_C', at(0, 0, 0), { length: 4000 })], big)).toEqual([]);
    expect(severities([place('Build_Beam_C', at(0, 0, 0), { length: 4100 })], big)).toEqual(['error']);
  });

  it('follows beams and bends out of the designer', () => {
    expect(severities([place('Build_Beam_C', at(0, 0, 100), { length: 1600 })])).toEqual([]);
    expect(severities([place('Build_Beam_C', at(0, 0, 100), { length: 1700 })])).toEqual(['error']);
    const [bend] = [line(v(0, 1000, 0))];
    bend![0]!.leaveTangent = v(4000, 0, 0);
    bend![1]!.arriveTangent = v(-4000, 0, 0);
    expect(severities([place('Build_PipelineMK2_C', at(1500, -500, 100), { spline: bend! })])).toEqual(['error']);
    expect(severities([place('Build_ConveyorBeltMk1_C', at(1500, -500, 100), { spline: bend! })])).toContain('warning');
  });

  it('checks a large blueprint quickly', () => {
    const parts = Array.from({ length: 1000 }, (_, i) =>
      place('Build_Machine_C', at(0, (i % 32) * 900, Math.floor(i / 32) * 500)),
    );
    const start = performance.now();
    expect(severities(parts, { designerSize: v(80000, 80000, 80000) })).toEqual([]);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('the space belts and lifts take up', () => {
  it('warns when a machine stands in the way, but allows it', () => {
    const end = v(1000, 0, 0);
    const spline = [
      { location: v(0, 0, 0), arriveTangent: end, leaveTangent: end },
      { location: end, arriveTangent: end, leaveTangent: end },
    ];
    const belt = place('Build_ConveyorBeltMk1_C', at(-500, 0, 100), { spline });
    const machine = (y: number) => severities([place('Build_Machine_C', at(0, y, 0))], { parts: [belt] });
    expect(machine(0)).toEqual(['warning']);
    expect(machine(600)).toEqual([]);
    const lift = place('Build_ConveyorLiftMk1_C', at(0, 0, 100), { liftTop: at(0, 0, 800) });
    expect(severities([place('Build_Machine_C', at(0, 0, 0))], { parts: [lift] })).toEqual(['warning']);
  });
});

describe('belts, lifts and pipes', () => {
  const straight = (end: Vec3): SplinePoint[] => [
    { location: v(0, 0, 0), arriveTangent: end, leaveTangent: end },
    { location: end, arriveTangent: end, leaveTangent: end },
  ];
  const quarterTurn = (r: number): SplinePoint[] => {
    const t = r * 1.6568;
    return [
      { location: v(0, 0, 0), arriveTangent: v(t, 0, 0), leaveTangent: v(t, 0, 0) },
      { location: v(r, r, 0), arriveTangent: v(0, t, 0), leaveTangent: v(0, t, 0) },
    ];
  };
  const run = (name: string, spline: SplinePoint[]): string[] =>
    severities([place(name, at(0, 0, 0), { spline })], { designerSize: v(20000, 20000, 20000) });

  it('refuses hypertubes that bend tighter than the game bends pipes', () => {
    const bend = straight(v(0, 100, 0));
    bend[0]!.leaveTangent = v(100, 0, 0);
    bend[1]!.arriveTangent = v(-100, 0, 0);
    expect(run('Build_PipeHyper_C', bend)).toEqual(['error']);
    expect(run('Build_PipeHyper_C', straight(v(1000, 0, 0)))).toEqual([]);
  });

  it('limits belt length and climb', () => {
    expect(run('Build_ConveyorBeltMk1_C', straight(v(5600, 0, 0)))).toEqual([]);
    expect(run('Build_ConveyorBeltMk1_C', straight(v(5601, 0, 0)))).toEqual(['error']);
    expect(run('Build_ConveyorBeltMk1_C', straight(v(40, 0, 0)))).toEqual(['error']);
    expect(run('Build_ConveyorBeltMk1_C', straight(v(4500, 0, 3100)))).toEqual([]);
    expect(run('Build_ConveyorBeltMk1_C', straight(v(1000, 0, 750)))).toEqual(['error']);
  });

  it('accepts 2 m bends and flags tighter ones', () => {
    expect(run('Build_ConveyorBeltMk1_C', quarterTurn(199))).toEqual([]);
    expect(run('Build_ConveyorBeltMk1_C', quarterTurn(150))).toEqual(['warning']);
    expect(run('Build_PipelineMK2_C', quarterTurn(100))).toEqual([]);
    expect(run('Build_PipelineMK2_C', quarterTurn(70))).toEqual(['error']);
  });

  it('lets pipes go straight up', () => {
    expect(isPipe(path('Build_PipelineMK2_C'))).toBe(true);
    expect(run('Build_PipelineMK2_C', straight(v(0, 0, 1000)))).toEqual([]);
  });

  it('limits lift height unless both ends are floor holes', () => {
    const lift = (z: number, holeEnds: (0 | 1)[] = []): string[] =>
      severities([place('Build_ConveyorLiftMk1_C', at(0, 0, 0), { liftTop: at(0, 0, z), holeEnds })], {
        designerSize: v(3200, 3200, 9000),
      });
    expect(lift(4800)).toEqual([]);
    expect(lift(4900)).toEqual(['error']);
    expect(lift(4900, [0, 1])).toEqual([]);
    expect(lift(100)).toEqual(['warning']);
  });

  it('checks which way belts run and that each point is used once', () => {
    const spline = straight(v(400, 0, 0));
    const first = place('Build_ConveyorBeltMk1_C', at(0, 0, 0), { spline });
    const joined = (own: string, connection: string) =>
      place('Build_ConveyorBeltMk1_C', at(400, 0, 0), {
        spline,
        links: [{ own, to: { partId: first.id, connection } }],
      });
    expect(severities([joined('ConveyorAny0', 'ConveyorAny1')], { parts: [first] })).toEqual([]);
    expect(severities([joined('ConveyorAny1', 'ConveyorAny1')], { parts: [first] })).toEqual(['error']);
    const taken = joined('ConveyorAny0', 'ConveyorAny1');
    expect(severities([joined('ConveyorAny0', 'ConveyorAny1')], { parts: [first, taken] })).toContain('error');
  });
});

describe('power lines', () => {
  const big = { designerSize: v(80000, 80000, 80000) };
  const point = (part: PlacedPart) => (part.typePath.includes('Tower') ? 'PowerTowerConnection' : 'P');
  const line = (a: PlacedPart, b: PlacedPart): PlacedPart =>
    place('Build_PowerLine_C', a.transform, {
      wire: [
        { partId: a.id, connection: point(a) },
        { partId: b.id, connection: point(b) },
      ],
    });
  const pole = (x: number) => place('Build_PowerPoleMk1_C', at(x, 0, 0));
  const tower = (x: number) => place('Build_PowerTower_C', at(x, 0, 0));

  it('limits length to 100 m, or 300 m between towers', () => {
    const check = (a: PlacedPart, b: PlacedPart) => severities([line(a, b)], { ...big, parts: [a, b] });
    expect(check(pole(0), pole(10000))).toEqual([]);
    expect(check(pole(0), pole(10010))).toEqual(['error']);
    expect(check(tower(0), tower(30000))).toEqual([]);
    expect(check(tower(0), tower(30010))).toEqual(['error']);
    expect(check(tower(0), pole(10010))).toEqual(['error']);
  });

  it('limits wires per pole', () => {
    const hub = pole(0);
    const others = [1, 2, 3, 4, 5].map((n) => pole(n * 500));
    const lines = others.map((other) => line(hub, other));
    const parts = [hub, ...others, ...lines.slice(1)];
    expect(severities([lines[0]!], { ...big, parts })).toEqual(['error']);
    expect(severities([lines[0]!], { ...big, parts: parts.slice(0, -1) })).toEqual([]);
  });

  it('refuses a second line between the same two, a loop and a loose end', () => {
    const [a, b] = [pole(0), pole(500)];
    expect(severities([line(b, a)], { ...big, parts: [a, b, line(a, b)] })).toEqual(['error']);
    expect(severities([line(a, a)], { ...big, parts: [a] })).toEqual(['error']);
    expect(severities([line(a, b)], { ...big, parts: [a] })).toEqual(['error']);
  });

  it('joins the two sides of a double outlet, but not the top and foot of a tower', () => {
    const own = (name: string, ends: [string, string]) => {
      const part = { id: 'one', typePath: path(name), transform: at(0, 0, 0) };
      const wire = place('Build_PowerLine_C', part.transform, { wire: ends.map((connection) => ({ partId: 'one', connection })) as never });
      return rules.check([wire], context({ ...big, catalog: partCatalog, parts: [part] })).map(({ message }) => message);
    };
    expect(own('Build_PowerPoleWallDouble_C', ['PowerConnection1', 'PowerConnection2'])).toEqual([]);
    expect(own('Build_PowerTower_C', ['PowerConnection', 'PowerTowerConnection'])).toEqual(["A power tower can't be connected to itself."]);
  });
});
