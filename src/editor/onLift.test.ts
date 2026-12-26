import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { joinTouching } from '../augment/connections';
import { mirrorForm, mirrorParts } from '../augment/mirror';
import { changeTier } from '../augment/tiers';
import { blueprintIO, getParts } from '../blueprint/io';
import type { Blueprint, SaveComponent, SaveEntity, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { rules, toPlacedParts, versionFor, type RulesContext } from '../rules';
import { edit } from './connect';
import type { Connector } from './connectors';
import { LineDrawer, type DrawAim } from './drawing';
import { PartLibrary } from './library';
import { NO_ROTATION, translationOnly, yaw, yawOf } from './math';
import { placePart } from './onLine';
import { addPart, duplicateParts, moveParts, removeParts } from './operations';
import { liftEnds } from './pieces';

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
const ray = { origin: v(0, 0, 3000), direction: v(0, 0, -1) };
const on = (connector: Connector): DrawAim => ({ connector, ray, heightOver: () => connector.position.z });
const height = (z: number): DrawAim => ({ point: v(0, 0, z), ray, heightOver: () => z });
const get = (blueprint: Blueprint, id: string) => blueprint.objects.find(({ instanceName }) => instanceName === id) as SaveEntity | SaveComponent;
const joined = (blueprint: Blueprint, id: string): string => get(blueprint, id).properties.mConnectedComponent?.value?.pathName ?? '';
const check = (blueprint: Blueprint) => rules.check(context(blueprint).parts, context(blueprint)).map(({ message }) => message);
const reload = (blueprint: Blueprint) => blueprintIO.read(blueprintIO.write(blueprint));
const lifts = (blueprint: Blueprint) => getParts(blueprint).filter(({ typePath }) => typePath.includes('ConveyorLift'));
/** Where a lift begins and how far it rises. */
const span = (blueprint: Blueprint, id: string) => {
  const lift = get(blueprint, id) as SaveEntity;
  return [lift.transform.translation.z, lift.properties.mTopTransform.value.properties.Translation.value.z];
};

/** A lift 2 m from the middle. */
function lift(from: number, to: number, change: (part: SaveEntity) => void = () => {}) {
  const { blueprint, ids } = addPart(empty, template('ConveyorLiftMk1'), { translation: v(200, 0, from), rotation: yaw(180), scale3d: v(1, 1, 1) });
  const [id] = ids as [string];
  return {
    id,
    blueprint: edit(blueprint, id, (part) => {
      const top = part.properties.mTopTransform.value.properties;
      top.Translation.value = v(0, 0, to - from);
      top.Rotation.value = yaw(180);
      delete part.properties.mOutputMeshDisplayMode;
      change(part as SaveEntity);
    }),
  };
}

/** Points a part from the menu at a lift and clicks, as the hands do. */
function click(blueprint: Blueprint, type: string, line: string, z: number, turn = 0) {
  const typePath = versionFor(template(type).typePath, true);
  const around = { ...context(blueprint), hit: { point: v(200, 0, z), partId: line } };
  const transform = rules.snap({ id: '', typePath, transform: { translation: v(200, 0, z), rotation: yaw(turn), scale3d: v(1, 1, 1) } }, around);
  const issues = rules.check([{ id: '', typePath, transform }], around).map(({ message }) => message);
  const held = library.all(empty).find((it) => it.typePath === typePath)!;
  const { blueprint: after, ids } = placePart(blueprint, held, transform);
  return { transform, issues, after, id: ids[0]! };
}

describe('a splitter or merger on a lift', () => {
  it('has a version of each kind, saved as the game does', () => {
    for (const type of ['Merger', 'MergerPriority', 'Splitter', 'SplitterSmart', 'SplitterProgrammable']) {
      const { typePath } = template(`ConveyorAttachment${type}`);
      const version = versionFor(typePath, true);
      expect(version).toMatch(/Lift_C$/);
      expect(versionFor(version, false)).toBe(typePath);
      const { part, components } = library.all(empty).find((it) => it.typePath === version)!;
      expect(part.properties.mBuiltWithRecipe.value.pathName).toBe(catalog.get(version)!.recipePath);
      const names = components.map(({ instanceName }) => instanceName.split('.').at(-1)).sort();
      expect(names).toEqual(catalog.get(version)!.components!.map(({ name }) => name).sort());
      expect(part.components.every(({ pathName }) => pathName.startsWith(`${part.instanceName}.`))).toBe(true);
      expect(JSON.stringify([part, components])).not.toContain(typePath);
    }
    expect(versionFor(template('ConveyorLiftMk1').typePath, true)).toBe(template('ConveyorLiftMk1').typePath);
  });

  it('cuts a lift going up, and is joined to both pieces', () => {
    const { blueprint, id: line } = lift(100, 1300);
    const { after, id, issues, transform } = click(blueprint, 'ConveyorAttachmentSplitter', line, 730);
    expect(issues).toEqual([]);
    expect(transform.translation).toEqual(v(200, 0, 730));
    const saved = reload(after);
    const [lower, upper] = lifts(saved).map(({ instanceName }) => instanceName) as [string, string];
    expect([span(saved, lower), span(saved, upper)]).toEqual([[100, 630], [730, 570]]);
    expect(joined(saved, `${id}.BottomConnection`)).toBe(`${lower}.ConveyorAny1`);
    expect(joined(saved, `${lower}.ConveyorAny1`)).toBe(`${id}.BottomConnection`);
    expect(joined(saved, `${id}.TopConnection`)).toBe(`${upper}.ConveyorAny0`);
    expect(get(saved, id).properties.mSavedDirections.values[0]).toMatch(/INPUT$/);
    expect(check(saved)).toEqual([]);
    // Neither piece has a head inside it.
    expect(lifts(saved).map((part) => liftEnds(part, (name) => get(saved, name)))).toEqual([[{ bellow: 100 }, { floor: 200 }], [{ floor: 200 }, { bellow: 100 }]]);
  });

  // What the game (1.2.6) saved for a smart splitter in the middle of a lift: both halves end at its middle, and have no head there.
  it('cuts a lift the way the game did', () => {
    const { blueprint } = lift(100, 1400);
    const typePath = versionFor(template('ConveyorAttachmentSplitterSmart').typePath, true);
    const place = { translation: v(200, 0, 910), rotation: yaw(0), scale3d: v(1, 1, 1) };
    const after = reload(placePart(blueprint, library.all(empty).find((it) => it.typePath === typePath)!, place).blueprint);
    const [lower, upper] = lifts(after) as [SaveEntity, SaveEntity];
    const { instanceName: id, properties, transform } = getParts(after).find((part) => part.typePath === typePath)!;
    expect(transform).toEqual(place);
    expect([span(after, lower.instanceName), span(after, upper.instanceName)]).toEqual([[100, 810], [910, 490]]);
    const headsOf = (part: SaveEntity) => ['mInputMeshDisplayMode', 'mOutputMeshDisplayMode'].map((name) => part.properties[name]?.value.value);
    const NONE = 'EFGBuildableConveyorLiftMeshDisplayMode::MDM_Empty';
    expect([headsOf(lower), headsOf(upper)]).toEqual([[undefined, NONE], [NONE, undefined]]);
    expect(properties.mSavedDirections.values).toEqual(['INPUT', 'OUTPUT', 'OUTPUT', 'OUTPUT'].map((way) => expect.stringMatching(new RegExp(`${way}$`))));
    expect(joined(after, `${id}.BottomConnection`)).toBe(`${lower.instanceName}.ConveyorAny1`);
    expect(joined(after, `${id}.TopConnection`)).toBe(`${upper.instanceName}.ConveyorAny0`);
    expect(joined(after, `${upper.instanceName}.ConveyorAny1`)).toBe('');
  });

  it('cuts a lift going down, also one saved in reverse', () => {
    const reversed = lift(100, 1300, ({ properties }) => {
      properties.mIsReversed = { type: 'BoolProperty', name: 'mIsReversed', propertyTagType: { name: 'BoolProperty', children: [] }, value: true };
    });
    for (const { blueprint, id: line } of [lift(1300, 100), reversed]) {
      const { after, id, issues } = click(blueprint, 'ConveyorAttachmentMerger', line, 700);
      expect(issues).toEqual([]);
      const [upper, lower] = lifts(after).map(({ instanceName }) => instanceName) as [string, string];
      expect([span(after, upper), span(after, lower)]).toEqual([[1300, -600], [700, -600]]);
      expect(joined(after, `${id}.TopConnection`)).toBe(`${upper}.ConveyorAny1`);
      expect(joined(after, `${id}.BottomConnection`)).toBe(`${lower}.ConveyorAny0`);
      expect(check(after)).toEqual([]);
    }
  });

  it('keeps clear of the ends, goes on a free one, and turns with the wheel', () => {
    const { blueprint, id: line } = lift(100, 1300);
    const on = (z: number, turn = 0) => click(blueprint, 'ConveyorAttachmentSplitter', line, z, turn);
    // 50 is how high its top and bottom connections are.
    const top = on(1290);
    expect(top.transform.translation.z).toBe(1250);
    expect(lifts(top.after)).toHaveLength(1);
    expect(joined(top.after, `${top.id}.BottomConnection`)).toBe(`${line}.ConveyorAny1`);
    const bottom = on(110);
    expect(joined(bottom.after, `${bottom.id}.TopConnection`)).toBe(`${line}.ConveyorAny0`);
    expect(check(bottom.after)).toEqual([]);
    // Another one on the same end has no end to go on.
    const again = click(top.after, 'ConveyorAttachmentSplitter', line, 1290);
    expect(again.transform.translation.z).toBe(1100);
    const turns = [0, 90, 180].map((turn) => Math.round(yawOf(on(700, turn).transform.rotation)));
    expect(turns.map((turn) => (turn + 360) % 360)).toEqual([90, 180, 270]);
    const short = lift(100, 400);
    const cut = placePart(short.blueprint, library.all(empty).find((it) => it.typePath.endsWith('SplitterLift_C'))!, { translation: v(200, 0, 250), rotation: NO_ROTATION, scale3d: v(1, 1, 1) });
    expect(cut.ids).toHaveLength(1);
  });

  it('lets a lift go on from its free end, only one way', () => {
    const { blueprint, id: line } = lift(100, 1300);
    const { after, id } = click(blueprint, 'ConveyorAttachmentSplitter', line, 1290);
    const drawer = LineDrawer.for(template('ConveyorLiftMk1'), library.all(empty))!;
    const start = drawer.targets(after).find((c) => c.id === `${id}.TopConnection`)!;
    expect([start.flow, start.position.z]).toEqual(['output', 1300]);
    drawer.click(after, on(start), context(after));
    // Pointing down still goes up.
    expect(drawer.preview(after, height(300), context(after)).part!.properties.mTopTransform.value.properties.Translation.value.z).toBe(200);
    const { blueprint: more } = drawer.click(after, height(1810), context(after));
    const next = lifts(more!).at(-1)!.instanceName;
    expect(span(more!, next)).toEqual([1300, 500]);
    expect(joined(more!, `${next}.ConveyorAny0`)).toBe(`${id}.TopConnection`);
    expect(check(more!)).toEqual([]);
    const belts = LineDrawer.for(template('ConveyorBeltMk1'), library.all(empty))!.targets(after).filter((c) => c.partId === id);
    expect(belts.map((c) => c.id.split('.').at(-1)).sort()).toEqual(['Output1', 'Output2']);
  });

  it('keeps the belts on its sides when it is mirrored', () => {
    for (const type of ['Merger', 'MergerPriority', 'Splitter', 'SplitterSmart', 'SplitterProgrammable']) {
      const form = mirrorForm(versionFor(template(`ConveyorAttachment${type}`).typePath, true));
      expect('swaps' in form && form.swaps.size, type).toBe(4);
    }
  });

  it('stays joined through a move, a mirror, a copy and an upgrade, and comes apart when it is deleted', () => {
    const { blueprint, id: line } = lift(100, 1300);
    const { after, id } = click(blueprint, 'ConveyorAttachmentSplitter', line, 700);
    const all = new Set(getParts(after).map(({ instanceName }) => instanceName));
    const kept = (next: Blueprint, attachment = id) => {
      const ends = ['BottomConnection', 'TopConnection'].map((name) => joined(next, `${attachment}.${name}`));
      expect(ends.map((name) => name.split('.').at(-1))).toEqual(['ConveyorAny1', 'ConveyorAny0']);
      expect(ends.map((name) => joined(next, name))).toEqual([`${attachment}.BottomConnection`, `${attachment}.TopConnection`]);
      expect(check(next)).toEqual([]);
    };
    kept(moveParts(after, all, { ...translationOnly(v(300, 0, 0)), rotation: yaw(90) }).blueprint);
    kept(mirrorParts(after, { axis: 'x', at: 0 }).blueprint);
    const copy = duplicateParts(after, all, translationOnly(v(0, 800, 0)));
    kept(copy.blueprint, copy.ids.find((name) => name.includes('Attachment'))!);
    kept(changeTier(after, undefined, 'lift', 2).blueprint);
    const back = moveParts(moveParts(after, new Set([id]), translationOnly(v(0, 900, 0))).blueprint, new Set([id]), translationOnly(v(0, -900, 0))).blueprint;
    expect(joined(back, `${id}.TopConnection`)).toBe('');
    kept(joinTouching(back, new Set([id])));
    const without = removeParts(after, new Set([id]));
    expect(lifts(without).map(({ instanceName }) => [joined(without, `${instanceName}.ConveyorAny0`), joined(without, `${instanceName}.ConveyorAny1`)])).toEqual([['', ''], ['', '']]);
    expect(check(without)).toEqual([]);
  });
});
