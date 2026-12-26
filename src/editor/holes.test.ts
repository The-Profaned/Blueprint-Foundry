import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { joinTouching } from '../augment/connections';
import { mirrorParts } from '../augment/mirror';
import { changeTier } from '../augment/tiers';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint, SaveComponent, SaveEntity, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { rules, toPlacedParts, versionFor, type RulesContext } from '../rules';
import { join } from './connect';
import { freeConnectors, type Connector } from './connectors';
import { LineDrawer, type DrawAim } from './drawing';
import { PartLibrary } from './library';
import { NO_ROTATION, toWorld, translationOnly, yaw, yawOf } from './math';
import { placePart } from './onLine';
import { addPart, duplicateParts, moveParts, removeParts } from './operations';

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
const context = (blueprint: Blueprint): RulesContext => ({ parts: toPlacedParts(blueprint), catalog, designerSize: v(4800, 4800, 4800) });
const place = (blueprint: Blueprint, type: string, translation: Vec3) => {
  const { blueprint: after, ids } = addPart(blueprint, template(type), { translation, rotation: NO_ROTATION, scale3d: v(1, 1, 1) });
  return { blueprint: after, id: ids[0]! };
};
const ray = { origin: v(0, 0, 3000), direction: v(0, 0, -1) };
const on = (connector: Connector): DrawAim => ({ connector, ray, heightOver: () => connector.position.z });
const height = (z: number): DrawAim => ({ point: v(0, 0, z), ray, heightOver: () => z });
const reload = (blueprint: Blueprint) => blueprintIO.read(blueprintIO.write(blueprint));
const get = (blueprint: Blueprint, id: string) =>
  blueprint.objects.find(({ instanceName }) => instanceName.toLowerCase() === id.toLowerCase()) as SaveEntity | SaveComponent;
const ref = (blueprint: Blueprint, id: string, name: string): string => get(blueprint, id).properties[name]?.value?.pathName ?? '';
const holesOn = (blueprint: Blueprint, id: string): string[] =>
  get(blueprint, id).properties.mSnappedPassthroughs.values.map(({ pathName }: { pathName: string }) => pathName);
const errors = (blueprint: Blueprint) =>
  rules.check(context(blueprint).parts, context(blueprint)).filter(({ severity }) => severity === 'error');
const newest = (blueprint: Blueprint, type: string) =>
  getParts(blueprint).filter(({ typePath }) => typePath.endsWith(`.Build_${type}_C`)).map(({ instanceName }) => instanceName).at(-1)!;

/** A floor 10 m up with a hole in it, and what draws through it. */
function floor(kind: 'Lift' | 'Pipe', type: string, thickness: 1 | 2 | 4) {
  const slab = place(empty, `Foundation_8x${thickness}_01`, v(0, 0, 1000));
  const hole = place(slab.blueprint, `FoundationPassthrough_${kind}`, v(100, 0, 1000));
  const drawer = LineDrawer.for(template(type), library.all(empty))!;
  const draw = (blueprint: Blueprint, from: (c: Connector) => boolean, to: DrawAim) => {
    // A pipe carries on from its loose end.
    while (drawer.back());
    const start = drawer.targets(blueprint).find(from)!;
    expect(drawer.click(blueprint, on(start), context(blueprint))).toEqual({});
    const preview = drawer.preview(blueprint, to, context(blueprint));
    let { blueprint: after, message } = drawer.click(blueprint, to, context(blueprint));
    // The end on a floor first gets its pole.
    if (!after && !message) ({ blueprint: after, message } = drawer.click(blueprint, to, context(blueprint)));
    return { after: after!, message, preview, id: after ? newest(after, type) : '' };
  };
  return { ...hole, slab: slab.id, drawer, draw };
}

describe('lifts through a floor hole', () => {
  const { blueprint, id: hole, drawer, draw } = floor('Lift', 'ConveyorLiftMk1', 2);
  const isHole = (c: Connector) => c.partId === hole;
  const up = draw(blueprint, isHole, height(1520));

  it('starts in the middle of the floor and counts metres from its face', () => {
    const lift = get(up.after, up.id) as SaveEntity;
    expect(up.preview.issues).toEqual([]);
    expect(lift.transform.translation).toEqual(v(100, 0, 1000));
    expect(lift.properties.mTopTransform.value.properties.Translation.value.z).toBe(500);
    expect(holesOn(up.after, up.id)).toEqual([hole, '']);
    expect(ref(up.after, hole, 'mTopSnappedConnection')).toBe(`${up.id}.ConveyorAny0`);
    expect(ref(up.after, hole, 'mBottomSnappedConnection')).toBe('');
  });

  it('is offered instead of the end of the lift that is in it', () => {
    const ids = drawer.targets(up.after).map(({ id }) => id);
    expect(ids).toContain(`${hole}.Lift`);
    expect(ids).not.toContain(`${up.id}.ConveyorAny0`);
  });

  it('joins the lift on the other side, whichever way that one runs', () => {
    const down = draw(up.after, isHole, height(300));
    expect(down.preview.issues).toEqual([]);
    const saved = reload(down.after);
    expect(ref(saved, hole, 'mTopSnappedConnection')).toBe(`${up.id}.ConveyorAny0`);
    expect(ref(saved, hole, 'mBottomSnappedConnection')).toBe(`${down.id}.ConveyorAny1`);
    expect(ref(saved, `${down.id}.ConveyorAny1`, 'mConnectedComponent')).toBe(`${up.id}.ConveyorAny0`);
    expect(ref(saved, `${up.id}.ConveyorAny0`, 'mConnectedComponent')).toBe(`${down.id}.ConveyorAny1`);
    expect(holesOn(saved, down.id)).toEqual(['', hole]);
    const lower = get(saved, down.id) as SaveEntity;
    expect([lower.transform.translation.z, lower.properties.mTopTransform.value.properties.Translation.value.z]).toEqual([300, 700]);
    expect(errors(saved)).toEqual([]);
    // Both sides are taken now.
    expect(drawer.targets(saved).filter(isHole)).toEqual([]);
  });

  it('ends in a hole above, and stays clear of the lowest the game builds', () => {
    const start = place(blueprint, 'ConveyorAttachmentSplitter', v(0, 0, 100));
    const from = draw(start.blueprint, (c) => c.partId === start.id && c.facing.x > 0.9, on(drawer.targets(start.blueprint).find(isHole)!));
    // The lift stands 1 m out from the splitter, so not under this hole.
    expect(from.preview.part?.transform.translation.x).toBe(200);
    expect(holesOn(from.after, from.id)).toEqual(['', '']);
    const under = place(blueprint, 'ConveyorAttachmentSplitter', v(-100, 0, 100));
    const into = draw(under.blueprint, (c) => c.partId === under.id && c.facing.x > 0.9, on(drawer.targets(under.blueprint).find(isHole)!));
    expect(holesOn(into.after, into.id)).toEqual(['', hole]);
    expect(ref(into.after, hole, 'mBottomSnappedConnection')).toBe(`${into.id}.ConveyorAny1`);
    const low = (z: number) => (draw(blueprint, isHole, height(z)).preview.part!.properties.mTopTransform.value.properties.Translation.value.z);
    expect([low(1010), low(990)]).toEqual([200, -300]);
  });

  it('leaves a hole alone whose lift is already joined to another', () => {
    const { blueprint: more, id } = place(up.after, 'ConveyorLiftMk1', v(100, 0, 300));
    const joined = join(more, `${up.id}.ConveyorAny0`, `${id}.ConveyorAny1`);
    expect(drawer.targets(joined).filter(isHole)).toEqual([]);
  });

  it('stands square to a hole that is turned', () => {
    const rotation = yaw(30);
    const turned = {
      ...blueprint,
      objects: blueprint.objects.map((object) =>
        object.instanceName === hole ? ({ ...object, transform: { ...(object as SaveEntity).transform, rotation } } as SaveEntity) : object),
    };
    drawer.rotate(1);
    const lift = draw(turned, isHole, height(1500));
    expect(yawOf((get(lift.after, lift.id) as SaveEntity).transform.rotation)).toBeCloseTo(30);
    while (drawer.back());
    drawer.targets(turned);
    drawer.rotate(1);
    const target = drawer.targets(turned).find(isHole)!;
    drawer.click(turned, on(target), context(turned));
    const { part } = drawer.preview(turned, height(1500), context(turned));
    expect(yawOf(part!.transform.rotation)).toBeCloseTo(120);
    drawer.back();
  });
});

/** Two lines through a hole of a 1 m floor, joined there: a pair of lifts or a pair of pipes. */
const pairs = (['Lift', 'Pipe'] as const).map((kind) => {
  const [mark, faster, family] = kind === 'Lift' ? ['ConveyorLiftMk1', 'ConveyorLiftMk4', 'lift'] : ['Pipeline', 'PipelineMK2', 'pipe'];
  const { blueprint, id: hole, draw } = floor(kind, mark!, 1);
  const side = (way: number) => (c: Connector) => c.partId === hole && (kind === 'Lift' || c.facing.z === way);
  const aim = (z: number): DrawAim => ({ point: v(1000, 0, z), ray, heightOver: () => z });
  const above = draw(blueprint, side(1), aim(1500));
  const below = draw(above.after, side(-1), aim(300));
  return { kind, faster: faster!, family: family!, hole, upper: above.id, lower: below.id, blueprint: below.after };
});

/** Every tie at a hole as line ends, with what each line says back. Empty where a tie is missing on either side. */
function tiesAt(blueprint: Blueprint, hole: string) {
  return ['mTopSnappedConnection', 'mBottomSnappedConnection'].map((name) => {
    const end = ref(blueprint, hole, name);
    if (!end) return '';
    const line = end.slice(0, end.lastIndexOf('.'));
    return holesOn(blueprint, line).includes(hole) ? line : 'one-sided';
  });
}
const namesNoOne = (blueprint: Blueprint) => {
  const known = new Set(blueprint.objects.map(({ instanceName }) => instanceName));
  const ties = blueprint.objects.flatMap(({ properties: p }) => [
    ...(p.mSnappedPassthroughs?.values ?? []), p.mTopSnappedConnection?.value, p.mBottomSnappedConnection?.value, p.mConnectedComponent?.value,
  ]);
  return ties.filter((tie) => tie?.pathName && !known.has(tie.pathName));
};

describe.each(pairs)('edits of a $kind pair in a floor hole', ({ kind, faster, family, hole, upper, lower, blueprint }) => {
  const all = new Set(getParts(blueprint).map(({ instanceName }) => instanceName));
  const joint = (b: Blueprint, line: string) =>
    ref(b, ref(b, hole, line === upper ? 'mTopSnappedConnection' : 'mBottomSnappedConnection') || `${line}.none`, 'mConnectedComponent');

  it('starts out tied on both sides', () => {
    expect(tiesAt(blueprint, hole)).toEqual([upper, lower]);
    expect(joint(blueprint, upper).startsWith(`${lower}.`)).toBe(true);
  });

  it('moves and mirrors as a whole', () => {
    for (const after of [
      moveParts(blueprint, all, translationOnly(v(0, 800, 0))).blueprint,
      mirrorParts(blueprint, { axis: 'x', at: 0 }).blueprint,
      mirrorParts(blueprint, { axis: 'y', at: 400 }).blueprint,
    ]) {
      expect(after).not.toBe(blueprint);
      expect(tiesAt(after, hole)).toEqual([upper, lower]);
      expect(joint(after, upper).startsWith(`${lower}.`)).toBe(true);
    }
  });

  it('gives a copy its own ties, and none to what was not copied', () => {
    for (const { blueprint: after } of [
      duplicateParts(blueprint, all, translationOnly(v(0, 800, 0))),
      mirrorParts(blueprint, { axis: 'y', at: 800, copy: true }),
    ]) {
      const copied = newest(after, `FoundationPassthrough_${kind}`);
      expect(copied).not.toBe(hole);
      expect(tiesAt(after, copied)).toHaveLength(2);
      for (const line of tiesAt(after, copied)) expect(['', 'one-sided', upper, lower]).not.toContain(line);
      expect(tiesAt(after, hole)).toEqual([upper, lower]);
      expect(namesNoOne(after)).toEqual([]);
    }
    const alone = duplicateParts(blueprint, new Set([upper]), translationOnly(v(0, 800, 0)));
    expect(holesOn(alone.blueprint, alone.ids[0]!)).toEqual(['', '']);
  });

  it('lets go when only the line or only the hole is moved or mirrored', () => {
    for (const ids of [new Set([upper]), new Set([hole])]) {
      for (const after of [
        moveParts(blueprint, ids, translationOnly(v(0, 100, 0))).blueprint,
        mirrorParts(blueprint, { ids, axis: 'y', at: 400 }).blueprint,
      ]) {
        expect(tiesAt(after, hole)[0]).toBe('');
        expect(holesOn(after, upper)).toEqual(['', '']);
        if (ids.has(upper)) expect(tiesAt(after, hole)[1]).toBe(lower);
      }
    }
  });

  it('leaves no name behind when a line or the hole is removed', () => {
    const without = removeParts(blueprint, new Set([upper]));
    expect(tiesAt(without, hole)).toEqual(['', lower]);
    const lines = removeParts(blueprint, new Set([hole]));
    expect([...holesOn(lines, upper), ...holesOn(lines, lower)]).toEqual(['', '', '', '']);
    expect([...namesNoOne(without), ...namesNoOne(lines)]).toEqual([]);
  });

  it('stays tied when the lines change marks', () => {
    const mark = kind === 'Lift' ? 4 : 2;
    const after = changeTier(blueprint, undefined, family, mark).blueprint;
    const lines = tiesAt(after, hole);
    expect(lines.map((line) => get(after, line).typePath.endsWith(`.Build_${faster}_C`))).toEqual([true, true]);
    expect(namesNoOne(after)).toEqual([]);
  });
});

describe('pipes through a floor hole', () => {
  it.each([[1, 25], [2, 75]] as const)('end 25 cm inside the faces of a %i m floor, and join', (thickness, away) => {
    const { blueprint, id: hole, draw } = floor('Pipe', 'Pipeline', thickness);
    const side = (way: number) => (c: Connector) => c.partId === hole && c.facing.z === way;
    const above = draw(blueprint, side(1), { point: v(1000, 0, 1500), ray, heightOver: () => 1500 });
    expect(above.message).toBeUndefined();
    const below = draw(above.after, side(-1), { point: v(1000, 0, 0), ray, heightOver: () => 0 });
    expect(below.message).toBeUndefined();
    const saved = reload(below.after);
    const ends = [above.id, below.id].map((id) => {
      const { transform, spline } = toPlacedParts(saved).find((part) => part.id === id)!;
      return toWorld(transform, spline![0]!.location);
    });
    expect(ends).toEqual([v(100, 0, 1000 + away), v(100, 0, 1000 - away)]);
    expect(ref(saved, hole, 'mTopSnappedConnection')).toBe(`${above.id}.PipelineConnection0`);
    expect(ref(saved, hole, 'mBottomSnappedConnection')).toBe(`${below.id}.PipelineConnection0`);
    expect(ref(saved, `${above.id}.PipelineConnection0`, 'mConnectedComponent')).toBe(`${below.id}.PipelineConnection0`);
    expect([holesOn(saved, above.id), holesOn(saved, below.id)]).toEqual([[hole, ''], [hole, '']]);
    expect(errors(saved)).toEqual([]);
  });

  it('keep their hole when a junction cuts them', () => {
    const { blueprint: ground, id: hole, drawer, draw } = floor('Pipe', 'Pipeline', 1);
    const { blueprint, id: next } = place(place(ground, 'Foundation_8x1_01', v(0, 0, 2000)).blueprint, 'FoundationPassthrough_Pipe', v(100, 0, 2000));
    const above = drawer.targets(blueprint).find((c) => c.partId === next && c.facing.z === -1)!;
    const pipe = draw(blueprint, (c) => c.partId === hole && c.facing.z === 1, on(above));
    expect(holesOn(pipe.after, pipe.id)).toEqual([hole, next]);
    const { transform, spline } = toPlacedParts(pipe.after).find(({ id }) => id === pipe.id)!;
    const middle = toWorld(transform, { ...spline!.at(-1)!.location, z: spline!.at(-1)!.location.z / 2 });
    const at = rules.snap(
      { id: '', typePath: template('PipelineJunction_Cross').typePath, transform: { ...transform, translation: middle } },
      { ...context(pipe.after), hit: { point: middle, partId: pipe.id } },
    );
    const { blueprint: cut } = placePart(pipe.after, template('PipelineJunction_Cross'), at);
    const lower = ref(cut, hole, 'mTopSnappedConnection').split('.PipelineConnection')[0]!;
    expect(lower).not.toBe(pipe.id);
    expect(holesOn(cut, lower)).toEqual([hole, '']);
    const upper = ref(cut, next, 'mBottomSnappedConnection').split('.PipelineConnection')[0]!;
    expect(holesOn(cut, upper)).toEqual(['', next]);
    expect(errors(cut)).toEqual([]);
  });

  it('take nothing else on an end that is in a hole', () => {
    const { blueprint, id: hole, draw } = floor('Pipe', 'Pipeline', 1);
    const pipe = draw(blueprint, (c) => c.partId === hole && c.facing.z === 1, height(1800));
    const line = toPlacedParts(pipe.after).find(({ id }) => id === pipe.id)!;
    const end = ref(pipe.after, hole, 'mTopSnappedConnection');
    for (const type of ['PipelinePump', 'Valve', 'PipelineJunction_Cross']) {
      const { typePath } = template(type);
      const point = toWorld(line.transform, line.spline!.at(end.endsWith('0') ? 0 : -1)!.location);
      const at = rules.snap(
        { id: '', typePath, transform: { translation: point, rotation: NO_ROTATION, scale3d: v(1, 1, 1) } },
        { ...context(pipe.after), hit: { point, partId: pipe.id } },
      );
      const { blueprint: after } = placePart(pipe.after, template(type), at);
      expect(ref(after, ref(after, hole, 'mTopSnappedConnection'), 'mConnectedComponent')).toBe('');
    }
  });
});

describe('older lifts, whose items go in at the far end', () => {
  const { blueprint, id: hole, draw } = floor('Lift', 'ConveyorLiftMk1', 1);
  /** Turns a drawn lift into one that is saved in reverse, with the same ends in the same places. */
  const reverse = (from: Blueprint, id: string): Blueprint => ({
    ...from,
    objects: from.objects.map((object) => {
      const copy = structuredClone(object);
      if (copy.instanceName === id) {
        copy.properties.mIsReversed = { type: 'BoolProperty', name: 'mIsReversed', propertyTagType: { name: 'BoolProperty', children: [] }, value: true };
        return copy;
      }
      const swap = (name: string) => name.replace(new RegExp(`^(${id}\\.ConveyorAny)([01])$`), (_, own, end) => own + (1 - Number(end)));
      return JSON.parse(JSON.stringify(copy, (_, value) => (typeof value === 'string' ? swap(value) : value)));
    }),
  });
  const up = draw(blueprint, (c) => c.partId === hole, height(1550));
  const old = reverse(up.after, up.id);
  const line = toPlacedParts(old).find(({ id }) => id === up.id)!;

  it('are in the hole with their output, and take a line on the other side', () => {
    expect([line.liftReversed, line.holeEnds]).toEqual([true, [1]]);
    expect(ref(old, hole, 'mTopSnappedConnection')).toBe(`${up.id}.ConveyorAny1`);
    const down = draw(old, (c) => c.partId === hole, height(300));
    expect(ref(down.after, hole, 'mBottomSnappedConnection')).toBe(`${down.id}.ConveyorAny0`);
    expect(ref(down.after, `${up.id}.ConveyorAny1`, 'mConnectedComponent')).toBe(`${down.id}.ConveyorAny0`);
    expect(errors(down.after)).toEqual([]);
  });

  it('move and copy with their hole, and come out of it alone', () => {
    const both = new Set([hole, up.id]);
    const moved = moveParts(old, both, translationOnly(v(0, 800, 0))).blueprint;
    expect([holesOn(moved, up.id), ref(moved, hole, 'mTopSnappedConnection')]).toEqual([[hole, ''], `${up.id}.ConveyorAny1`]);
    const copy = duplicateParts(old, both, translationOnly(v(0, 800, 0)));
    const [newHole, newLift] = ['Passthrough', 'ConveyorLift'].map((name) => copy.ids.find((id) => id.includes(name))!) as [string, string];
    expect([holesOn(copy.blueprint, newLift), ref(copy.blueprint, newHole, 'mTopSnappedConnection')]).toEqual([[newHole, ''], `${newLift}.ConveyorAny1`]);
    const alone = moveParts(old, new Set([up.id]), translationOnly(v(0, 800, 0))).blueprint;
    expect([holesOn(alone, up.id), ref(alone, hole, 'mTopSnappedConnection')]).toEqual([['', ''], '']);
    // Put back, it is in the hole again.
    const back = joinTouching(moveParts(alone, new Set([up.id]), translationOnly(v(0, -800, 0))).blueprint, new Set([up.id]));
    expect([holesOn(back, up.id), ref(back, hole, 'mTopSnappedConnection')]).toEqual([[hole, ''], `${up.id}.ConveyorAny1`]);
  });

  it('keep the hole when a splitter cuts them', () => {
    const typePath = versionFor(template('ConveyorAttachmentSplitter').typePath, true);
    const splitter = library.all(empty).find((it) => it.typePath === typePath)!;
    const { blueprint: cut, ids } = placePart(old, splitter, { translation: v(100, 0, 1250), rotation: NO_ROTATION, scale3d: v(1, 1, 1) });
    // Items come from above, so the piece in the hole is the second one.
    const [upper, lower] = getParts(cut).filter(({ typePath: type }) => type.includes('ConveyorLift')).map(({ instanceName }) => instanceName) as [string, string];
    expect(ref(cut, `${ids[0]}.TopConnection`, 'mConnectedComponent')).toBe(`${upper}.ConveyorAny1`);
    expect([holesOn(cut, upper), holesOn(cut, lower)]).toEqual([['', ''], ['', hole]]);
    expect(ref(cut, hole, 'mTopSnappedConnection')).toBe(`${lower}.ConveyorAny1`);
    expect(errors(cut)).toEqual([]);
  });
});

it('a line that is moved out of a hole and back is in it again, and joined to the one on the other side', () => {
  for (const [kind, type] of [['Lift', 'ConveyorLiftMk1'], ['Pipe', 'Pipeline']] as const) {
    const { blueprint, id: hole, draw } = floor(kind, type, 2);
    const up = draw(blueprint, (c) => c.partId === hole && c.facing.z > 0, height(1800));
    const down = draw(up.after, (c) => c.partId === hole, height(200));
    const move = (from: Blueprint, id: string, y: number) => joinTouching(moveParts(from, new Set([id]), translationOnly(v(0, y, 0))).blueprint, new Set([id]));
    const same = (after: Blueprint) => {
      for (const side of ['Top', 'Bottom']) {
        const end = ref(down.after, hole, `m${side}SnappedConnection`);
        expect(end).not.toBe('');
        expect(ref(after, hole, `m${side}SnappedConnection`)).toBe(end);
        expect(ref(after, end, 'mConnectedComponent')).toBe(ref(down.after, end, 'mConnectedComponent'));
      }
      for (const id of [up.id, down.id]) expect(holesOn(after, id)).toEqual(holesOn(down.after, id));
    };
    for (const id of [up.id, down.id]) {
      const away = move(down.after, id, 900);
      expect([ref(away, hole, 'mTopSnappedConnection'), ref(away, hole, 'mBottomSnappedConnection')]).toContain('');
      same(move(away, id, -900));
    }
  }
});

it('a copy that touches the end of a line in a hole is not joined to it', () => {
  const { blueprint, id: hole, draw } = floor('Lift', 'ConveyorLiftMk1', 1);
  const up = draw(blueprint, (c) => c.partId === hole, height(1550));
  const down = draw(up.after, (c) => c.partId === hole, height(500));
  // Lifts meet where they face each other, a little out from their columns.
  const loose = moveParts(down.after, new Set([down.id]), translationOnly(v(0, 1600, 0))).blueprint;
  const endOn = (id: string) => freeConnectors(loose, 'belt').find((c) => c.id === `${id}.ConveyorAny${id === up.id ? 0 : 1}`)!;
  const [a, b] = [endOn(up.id), endOn(down.id)];
  const wayOf = ({ facing }: Connector) => (Math.atan2(facing.y, facing.x) * 180) / Math.PI;
  const touching = moveParts(loose, new Set([down.id]), {
    pivot: b.position,
    rotation: yaw(wayOf(a) + 180 - wayOf(b)),
    translation: v(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z),
  }).blueprint;
  expect(ref(joinTouching(touching, new Set([down.id])), `${up.id}.ConveyorAny0`, 'mConnectedComponent')).toBe('');
  // The same end takes it once the hole is gone.
  const free = removeParts(touching, new Set([hole]));
  expect(ref(joinTouching(free, new Set([down.id])), `${up.id}.ConveyorAny0`, 'mConnectedComponent')).toBe(`${down.id}.ConveyorAny1`);
});
