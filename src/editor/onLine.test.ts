import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint, SaveComponent, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { rules, toPlacedParts, type RulesContext } from '../rules';
import { addSpline, endOf } from './connect';
import { History } from './history';
import { PartLibrary } from './library';
import { distance, rotate, toWorld, translationOnly, yaw } from './math';
import { placePart } from './onLine';
import { moveParts, removeParts } from './operations';
import type { RoutePoint } from './routes';

const folder = new URL('../blueprint/fixtures/', import.meta.url);
const load = (name: string) => {
  const bytes = (file: string) => new Uint8Array(readFileSync(new URL(encodeURIComponent(file), folder)));
  return blueprintIO.read({ name, sbp: bytes(`${name}.sbp`), sbpcfg: bytes(`${name}.sbpcfg`) });
};
const library = new PartLibrary();
for (const file of readdirSync(folder)) if (file.endsWith('.sbp')) library.learn(load(file.slice(0, -4)));
library.learnSamples();

const empty = (() => {
  const blueprint = load('2Belt Platform');
  return removeParts(blueprint, new Set(getParts(blueprint).map(({ instanceName }) => instanceName)));
})();
const template = (type: string) => library.all(empty).find(({ typePath }) => typePath.endsWith(`.Build_${type}_C`))!;
const v = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const point = (location: Vec3, tangent: Vec3): RoutePoint => ({ location, arriveTangent: tangent, leaveTangent: tangent });
const straight = (from: Vec3, to: Vec3): RoutePoint[] => {
  const way = v(to.x - from.x, to.y - from.y, to.z - from.z);
  return [point(from, way), point(to, way)];
};
const context = (blueprint: Blueprint): RulesContext => ({
  parts: toPlacedParts(blueprint), catalog, designerSize: v(4800, 4800, 4800),
});
/** Points at a line and clicks, as the editors do. */
function click(blueprint: Blueprint, type: string, line: string, at: Vec3, turn = 0) {
  const { typePath } = template(type);
  const around = { ...context(blueprint), hit: { point: at, partId: line } };
  const transform = rules.snap(
    { id: '', typePath, transform: { translation: at, rotation: yaw(turn), scale3d: v(1, 1, 1) } },
    around,
  );
  const issues = rules.check([{ id: '', typePath, transform }], around).map(({ message }) => message);
  const { blueprint: after, ids } = placePart(blueprint, template(type), transform);
  return { transform, issues, after, id: ids[0]! };
}
const joined = (blueprint: Blueprint, component: string): string =>
  (blueprint.objects.find(({ instanceName }) => instanceName === component) as SaveComponent).properties.mConnectedComponent?.value.pathName ?? '';
const linesOf = (blueprint: Blueprint) => toPlacedParts(blueprint).filter(({ spline }) => spline);
const round = (n: number) => Math.round(n * 1e4) / 1e4 + 0;
const rounded = ({ x, y, z }: Vec3): Vec3 => v(round(x), round(y), round(z));
const ends = (blueprint: Blueprint) =>
  linesOf(blueprint).map(({ transform, spline }) =>
    [spline![0]!, spline!.at(-1)!].map(({ location }) => rounded(toWorld(transform, location))),
  );

describe('a part on a belt or pipe', () => {
  const belt = addSpline(empty, template('ConveyorBeltMk1'), straight(v(-1000, 100, 100), v(1000, 100, 100)), [undefined, undefined]);
  const pipe = addSpline(empty, template('Pipeline'), straight(v(-1000, 0, 200), v(1000, 0, 200)), [undefined, undefined]);

  it('cuts the belt around a splitter and joins both pieces', () => {
    const { after, id, issues, transform } = click(belt.blueprint, 'ConveyorAttachmentSplitter', belt.id, v(30, 140, 120), 90);
    expect(issues).toEqual([]);
    expect(distance(transform.translation, v(30, 100, 100))).toBeLessThan(1e-6);
    expect(ends(after)).toEqual([[v(-1000, 100, 100), v(-70, 100, 100)], [v(130, 100, 100), v(1000, 100, 100)]]);
    const [before, behind] = linesOf(after);
    expect(joined(after, endOf(after, before!.id, 1))).toBe(`${id}.Input1`);
    expect(joined(after, `${id}.Output1`)).toBe(endOf(after, behind!.id, 0));
    expect(rules.check(toPlacedParts(after), context(after))).toEqual([]);
    expect(ends(blueprintIO.read(blueprintIO.write(after)))).toEqual(ends(after));
  });

  it('keeps what the outer ends were joined to', () => {
    const first = click(belt.blueprint, 'ConveyorAttachmentSplitter', belt.id, v(-500, 100, 100));
    const [, long] = linesOf(first.after);
    const second = click(first.after, 'ConveyorAttachmentMerger', long!.id, v(500, 100, 100));
    const middle = linesOf(second.after).find(({ links }) => links?.length === 2)!;
    expect(Object.fromEntries(middle.links!.map(({ own, to }) => [own, to.partId]))).toEqual({ ConveyorAny0: first.id, ConveyorAny1: second.id });
    expect(linesOf(second.after)).toHaveLength(3);
  });

  it('follows a slope and goes the way the belt runs', () => {
    const sloped = addSpline(empty, template('ConveyorBeltMk1'), straight(v(1000, 0, 700), v(-1000, 0, 100)), [undefined, undefined]);
    const { after, issues } = click(sloped.blueprint, 'ConveyorAttachmentSplitter', sloped.id, v(0, 0, 420));
    expect(issues).toEqual([]);
    const [[, stop], [start]] = ends(after) as [[Vec3, Vec3], [Vec3, Vec3]];
    expect(stop.x).toBeGreaterThan(start.x);
    expect(stop.z - start.z).toBeCloseTo((200 * 600) / Math.hypot(2000, 600), 3);
    expect(distance(stop, start)).toBeCloseTo(200, 3);
  });

  it('goes on the free end of a belt, and moves in from an end that is taken', () => {
    const atEnd = click(belt.blueprint, 'ConveyorAttachmentMerger', belt.id, v(960, 100, 100));
    expect(atEnd.transform.translation.x).toBeCloseTo(1100);
    expect(linesOf(atEnd.after)).toHaveLength(1);
    expect(joined(atEnd.after, endOf(atEnd.after, belt.id, 1))).toBe(`${atEnd.id}.Input1`);
    const taken = click(atEnd.after, 'ConveyorAttachmentSplitter', belt.id, v(960, 100, 100));
    expect(taken.transform.translation.x).toBeCloseTo(850);
    expect(taken.issues.filter((issue) => !issue.includes('allows it'))).toEqual([]);
  });

  it('is refused in a bend, and on a line without room for it', () => {
    const bent = addSpline(
      empty, template('ConveyorBeltMk1'),
      [point(v(0, 0, 100), v(900, 0, 0)), point(v(600, 600, 100), v(0, 900, 0))], [undefined, undefined],
    );
    expect(click(bent.blueprint, 'ConveyorAttachmentSplitter', bent.id, v(424, 176, 100)).issues).toContain('The bend is too sharp here.');
    const left = click(belt.blueprint, 'ConveyorAttachmentSplitter', belt.id, v(-600, 100, 100));
    const right = click(left.after, 'ConveyorAttachmentSplitter', linesOf(left.after)[1]!.id, v(-250, 100, 100));
    const short = linesOf(right.after).find(({ links }) => links?.length === 2)!;
    expect(click(right.after, 'ConveyorAttachmentSplitter', short.id, v(-400, 100, 100)).issues).toContain('There is no room for it here.');
  });

  it('puts pumps, valves and junctions on a pipe, and the wheel turns a pump round', () => {
    const pump = click(pipe.blueprint, 'PipelinePump', pipe.id, v(0, 40, 220));
    expect(pump.issues).toEqual([]);
    expect(ends(pump.after)).toEqual([[v(-1000, 0, 200), v(-150, 0, 200)], [v(195, 0, 200), v(1000, 0, 200)]]);
    const turned = click(pipe.blueprint, 'PipelinePump', pipe.id, v(0, 40, 220), 90);
    expect(ends(turned.after).flat().map(({ x }) => Math.round(x))).toEqual([-1000, -195, 150, 1000]);
    expect(joined(turned.after, endOf(turned.after, linesOf(turned.after)[0]!.id, 1))).toBe(`${turned.id}.Connection1`);
    for (const type of ['PipelinePumpMk2', 'Valve', 'PipelineJunction_T', 'PipelineJunction_Cross']) {
      const { after, issues } = click(pipe.blueprint, type, pipe.id, v(0, 40, 220));
      expect([type, issues, linesOf(after).map(({ links }) => links?.length)]).toEqual([type, [], [1, 1]]);
    }
  });

  it('leaves 5 m of a hypertube out for its junction, as the game saves it', () => {
    const tube = addSpline(empty, template('PipeHyper'), straight(v(-1000, 0, 300), v(1000, 0, 300)), [undefined, undefined]);
    const { after, issues } = click(tube.blueprint, 'HypertubeTJunction', tube.id, v(0, 0, 380));
    expect(issues).toEqual([]);
    expect(ends(after).flat().map(({ x }) => Math.round(x))).toEqual([-1000, -250, 250, 1000]);
    const onEnd = click(tube.blueprint, 'HyperTubeJunction', tube.id, v(900, 0, 380));
    expect(linesOf(onEnd.after).map(({ links }) => links?.length)).toEqual([1]);
  });

  it('puts a hypertube entrance on the end of a tube, on the support there and on a junction', () => {
    const tube = addSpline(empty, template('PipeHyper'), straight(v(-1000, 0, 175), v(1000, 0, 175)), [undefined, undefined]);
    const at = { ...tube, issues: [] as string[] };
    const isJoined = (after: Blueprint, id: string) => joined(after, `${id}.PipeHyperStartConnection`);
    // As the game saves it: turned back along the tube, with its origin 1.91 m from the end.
    const entrance = click(at.blueprint, 'PipeHyperStart', tube.id, v(900, 0, 260));
    expect([entrance.issues, rounded(entrance.transform.translation)]).toEqual([[], v(809, 0, 75)]);
    expect(isJoined(entrance.after, entrance.id)).toBe(endOf(entrance.after, tube.id, 1));

    const support = placePart(tube.blueprint, template('PipeHyperSupport'), { ...translationOnly(v(1000, 0, 0)), scale3d: v(1, 1, 1) });
    const onSupport = click(support.blueprint, 'PipeHyperStart', support.ids[0]!, v(1000, -40, 20));
    expect([onSupport.issues, onSupport.transform]).toEqual([[], entrance.transform]);
    const above = addSpline(support.blueprint, template('PipeHyper'), straight(v(-1000, 0, 875), v(1000, 0, 875)), [undefined, undefined]);
    const upper = placePart(above.blueprint, template('PipeHyperSupport'), { ...translationOnly(v(1000, 0, 700)), scale3d: v(1, 1, 1) });
    const heightOn = (id: string, z: number) => click(upper.blueprint, 'PipeHyperStart', id, v(1000, -40, z)).transform.translation.z;
    expect([heightOn(support.ids[0]!, 20), heightOn(upper.ids[0]!, 720)].map(Math.round)).toEqual([75, 775]);

    const branch = click(tube.blueprint, 'HypertubeTJunction', tube.id, v(0, 0, 260));
    const on = click(branch.after, 'PipeHyperStart', branch.id, v(-60, 150, 175));
    expect([on.issues, isJoined(on.after, on.id)]).toEqual([[], `${branch.id}.Connection2`]);
    const back = click(entrance.after, 'HypertubeTJunction', entrance.id, v(809, 0, 75));
    expect(back.issues).not.toContain('This stands on a line without being joined to it. Build it there instead of moving it.');
    const alone = placePart(empty, template('PipeHyperStart'), { ...translationOnly(v(0, 0, 75)), scale3d: v(1, 1, 1) });
    const junction = click(alone.blueprint, 'HypertubeTJunction', alone.ids[0]!, v(0, 0, 175));
    expect([junction.issues, isJoined(junction.after, alone.ids[0]!)]).toEqual([[], `${junction.id}.Connection0`]);
  });

  it('joins a hypertube entrance to the end of a tube and tilts it along, as in saved worlds', () => {
    const [low, high] = [v(-1000, 0, 300), v(1000, 0, 1300)];
    const tube = addSpline(empty, template('PipeHyper'), straight(low, high), [undefined, undefined]);
    // The wheel doesn't change it.
    for (const turn of [0, 90]) {
      const { after, id, issues, transform } = click(tube.blueprint, 'PipeHyperStart', tube.id, v(800, 0, 1280), turn);
      expect(issues).toEqual([]);
      expect(joined(after, `${id}.PipeHyperStartConnection`)).toBe(`${tube.id}.PipeHyperConnection1`);
      // Its own X axis goes back into the tube, and it doesn't lean sideways.
      expect(rounded(rotate(transform.rotation, v(1, 0, 0)))).toEqual(rounded(v(-2 / Math.sqrt(5), 0, -1 / Math.sqrt(5))));
      expect(round(rotate(transform.rotation, v(0, 1, 0)).z)).toBe(0);
      // Its other end is still free, and a second click goes there.
      expect(linesOf(click(after, 'PipeHyperStart', tube.id, v(800, 0, 1280)).after)[0]!.links).toHaveLength(2);
    }
  });

  it('puts a monitor on a belt without cutting it, and keeps it when the belt is cut', () => {
    const { after, id, issues } = click(belt.blueprint, 'ConveyorMonitor', belt.id, v(600, 100, 120));
    expect(issues).toEqual([]);
    const watched = (blueprint: Blueprint) => {
      const { mSnappedSplineBuildable, mOffsetAlongConveyor } = getParts(blueprint).find(({ instanceName }) => instanceName === id)!.properties;
      return [mSnappedSplineBuildable.value.pathName, Math.round(mOffsetAlongConveyor.value)];
    };
    expect(watched(after)).toEqual([belt.id, 1600]);
    const cut = click(after, 'ConveyorAttachmentSplitter', belt.id, v(0, 100, 100)).after;
    expect(watched(blueprintIO.read(blueprintIO.write(cut)))).toEqual([linesOf(cut)[1]!.id, 500]);
    expect(click(after, 'ConveyorAttachmentSplitter', belt.id, v(560, 100, 100)).issues).toContain('A throughput monitor is in the way.');
    expect(click(belt.blueprint, 'ConveyorMonitor', '', v(0, 1000, 0)).issues).toContain('This has to be on a conveyor belt.');
  });

  it('finds its spot again on a fast curve, and cuts the belt there', () => {
    // One long piece with uneven speed, so its samples are far apart.
    const long = addSpline(
      empty, template('ConveyorBeltMk1'),
      [point(v(-2000, 0, 100), v(12000, 0, 0)), point(v(2000, 300, 100), v(12000, 0, 0))], [undefined, undefined],
    );
    for (let x = -1500; x <= 1500; x += 130) {
      const { after, issues } = click(long.blueprint, 'ConveyorAttachmentSplitter', long.id, v(x, 150, 100));
      if (!issues.includes('The bend is too sharp here.')) expect([x, linesOf(after).length]).toEqual([x, 2]);
    }
  });

  it('leaves pieces that are just long enough, on a slope too', () => {
    const sloped = addSpline(empty, template('ConveyorBeltMk1'), straight(v(-900, 33, 100), v(711, 407, 613)), [undefined, undefined]);
    const merger = click(sloped.blueprint, 'ConveyorAttachmentMerger', sloped.id, v(711, 407, 613));
    const { after, issues } = click(merger.after, 'ConveyorAttachmentSplitter', sloped.id, v(700, 400, 610));
    expect(issues.filter((issue) => !issue.includes('allows it'))).toEqual([]);
    expect(linesOf(after)).toHaveLength(2);
    expect(rules.check(linesOf(after), context(after)).filter(({ severity }) => severity === 'error')).toEqual([]);
  });

  it('is refused where the tube bends before the junction ends', () => {
    const tube = addSpline(
      empty, template('PipeHyper'),
      [point(v(-1000, 0, 300), v(1160, 0, 0)), point(v(160, 0, 300), v(1160, 0, 0)), point(v(700, 540, 300), v(0, 850, 0))], [undefined, undefined],
    );
    expect(click(tube.blueprint, 'HypertubeTJunction', tube.id, v(0, 0, 300)).issues).toContain('The bend is too sharp here.');
    expect(click(tube.blueprint, 'HypertubeTJunction', tube.id, v(-300, 0, 300)).issues).toEqual([]);
  });

  it('says so when a splitter that was built elsewhere is moved onto a belt', () => {
    const loose = click(belt.blueprint, 'ConveyorAttachmentSplitter', '', v(0, 900, 100));
    const { blueprint: moved } = moveParts(loose.after, new Set([loose.id]), translationOnly(v(0, 100 - loose.transform.translation.y, 100 - loose.transform.translation.z)));
    const splitter = toPlacedParts(moved).filter(({ id }) => id === loose.id);
    expect(rules.check(splitter, context(moved)).map(({ message }) => message)).toContainEqual(expect.stringContaining('without being joined'));
  });

  it('lets a monitor follow the belt it is on after every edit', () => {
    const { after, id } = click(belt.blueprint, 'ConveyorMonitor', belt.id, v(600, 100, 120));
    const history = new History(after);
    const watched = () => {
      const { mSnappedSplineBuildable, mOffsetAlongConveyor } = getParts(history.blueprint).find(({ instanceName }) => instanceName === id)!.properties;
      return [mSnappedSplineBuildable.value.pathName, Math.round(mOffsetAlongConveyor.value)];
    };
    const move = (x: number, y: number) => history.commit(moveParts(history.blueprint, new Set([id]), translationOnly(v(x, y, 0))).blueprint);
    move(-200, 0);
    expect(watched()).toEqual([belt.id, 1400]);
    move(0, 500);
    expect(watched()).toEqual(['', 0]);
    move(0, -500);
    expect(watched()).toEqual([belt.id, 1400]);
    history.commit(removeParts(history.blueprint, new Set([belt.id])));
    expect(watched()[0]).toBe('');
  });
});
