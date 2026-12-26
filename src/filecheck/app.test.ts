import { expect, it } from 'vitest';
import { clockOf, setClock } from '../augment/clock';
import { mirrorParts } from '../augment/mirror';
import { changeRecipe } from '../augment/recipes';
import { repeatParts } from '../augment/repeat';
import { changeTier, TIER_FAMILIES } from '../augment/tiers';
import { withUpdatedHeader } from '../blueprint/costs';
import { createBlueprint } from '../blueprint/create';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import type { Blueprint } from '../blueprint/types';
import { catalog, recipes } from '../catalog';
import type { Connector } from '../editor/connectors';
import { drawKind, LineDrawer, type DrawAim, type DrawKind } from '../editor/drawing';
import { PartLibrary } from '../editor/library';
import { yaw } from '../editor/math';
import { addPart, type PartTemplate } from '../editor/operations';
import { settingOf } from '../editor/setting';
import { settle } from '../editor/settle';
import { toPlacedParts, type RulesContext } from '../rules';
import { checkFiles } from './check';

// Everything the app can build, judged as if the game had saved it.

const library = new PartLibrary();
library.learnSamples();
const templates = library.all();
const empty = createBlueprint('Everything', 3);
const problems = (blueprint: Blueprint) => checkFiles(blueprintIO.write(inGameOrder(withUpdatedHeader(settle(empty, blueprint)))));
const put = (blueprint: Blueprint, template: PartTemplate, x: number, turn = 0) =>
  addPart(blueprint, template, { translation: { x, y: 0, z: 0 }, rotation: yaw(turn), scale3d: { x: 1, y: 1, z: 1 } });

it('saves every kind of part, with every height and angle, as the game does', () => {
  // The two parts of an elevator are put up together, which the tests of its own do.
  const placed = templates.filter((template) => !drawKind(template) && !/Elevator/.test(template.typePath));
  expect(placed.length).toBeGreaterThan(500);
  const all = placed.flatMap((template) => {
    const setting = settingOf(template.typePath);
    return [template, ...(setting?.values.map((value) => setting.save(template, value)) ?? [])];
  });
  for (let i = 0; i < all.length; i += 100)
    expect(problems(all.slice(i, i + 100).reduce((blueprint, template, k) => put(blueprint, template, k * 1000).blueprint, empty))).toEqual([]);
});

const context = (blueprint: Blueprint): RulesContext => ({ parts: toPlacedParts(blueprint), catalog, designerSize: { x: 8000, y: 8000, z: 8000 } });
const ray = { origin: { x: 0, y: 0, z: 5000 }, direction: { x: 0, y: 0, z: -1 } };

/** Draws from the first part to the second, or to the floor. Undefined where there is no way. */
function drawn(line: LineDrawer, blueprint: Blueprint, start: Connector, ends: DrawAim[]): Blueprint | undefined {
  line.click(blueprint, { connector: start, ray, heightOver: () => start.position.z }, context(blueprint));
  for (const aim of ends) {
    // The second click sets the height of a pole.
    for (let i = 0; i < 2; i++) {
      const result = line.click(blueprint, aim, context(blueprint));
      if (result.blueprint) return result.blueprint;
    }
  }
  return undefined;
}

it.each<[DrawKind, string, number]>([
  ['belt', 'belt', 30], ['lift', 'belt', 25], ['pipe', 'pipe', 20], ['hyper', 'hyper', 3], ['rail', 'rail', 1], ['power', 'power', 80],
])('saves every joint of a %s, and what the tools make of it, as the game does', { timeout: 60_000 }, (kind, connection, least) => {
  const lines = templates.filter((template) => drawKind(template) === kind);
  const hosts = templates.filter(({ typePath, ...template }) =>
    !drawKind({ typePath, ...template }) && !/Elevator/.test(typePath) && catalog.get(typePath)?.connections?.some((point) => point.kind === connection));
  let count = 0;
  hosts.forEach((host, i) => {
    const other = hosts[(i * 7 + 1) % hosts.length]!;
    const one = put(empty, host, -1500);
    const two = put(one.blueprint, other, 2500, (i % 2) * 180);
    const newLine = () => {
      const line = LineDrawer.for(lines[i % lines.length]!, templates)!;
      for (let k = i % 3; k > 0; k--) line.nextMode();
      return line;
    };
    const targets = newLine().targets(two.blueprint);
    const start = targets.filter(({ partId }) => partId === one.ids[0])[0];
    if (!start) return;
    const { position: p, facing: f } = start;
    const joint = targets.filter(({ partId }) => partId === two.ids[0]).map((connector): DrawAim => ({ connector, ray, heightOver: () => connector.position.z }));
    const high = p.z + (i % 2 ? 800 : -800);
    const loose: DrawAim[] = [900, 500].map((far) => ({ ...(kind !== 'lift' && { point: { x: p.x + f.x * far, y: p.y + f.y * far, z: 0 } }), ray, heightOver: () => (kind === 'lift' ? high : 400) }));
    for (const ends of [joint, loose]) {
      const blueprint = drawn(newLine(), two.blueprint, start, ends);
      if (!blueprint) continue;
      count++;
      const ids = new Set(getParts(blueprint).map(({ instanceName }) => instanceName));
      expect(problems(blueprint), host.typePath).toEqual([]);
      expect(problems(mirrorParts(blueprint, { axis: 'x', at: 4000, copy: count % 2 === 0, skipBlocked: true }).blueprint), host.typePath).toEqual([]);
      expect(problems(repeatParts(blueprint, { ids, step: { x: 0, y: 4000, z: 0 }, count: 2 }).blueprint), host.typePath).toEqual([]);
      for (const { id, tiers } of TIER_FAMILIES)
        for (const { mark } of tiers) {
          const changed = changeTier(blueprint, undefined, id, mark);
          if (changed.ids.length > 0) expect(problems(changed.blueprint), `${host.typePath}, ${id} Mk.${mark}`).toEqual([]);
        }
    }
  });
  expect(count).toBeGreaterThanOrEqual(least);
});

it('saves every recipe and clock speed as the game does', () => {
  let machines = 0;
  for (const template of templates) {
    let { blueprint, ids } = put(empty, template, 0);
    const own = recipes.filter(({ producedIn }) => producedIn.includes(template.typePath));
    const clock = clockOf(blueprint, ids[0]!);
    if (!clock && own.length === 0) continue;
    machines++;
    for (const { path } of own) {
      blueprint = changeRecipe(blueprint, new Set(ids), path).blueprint;
      expect(problems(blueprint), path).toEqual([]);
    }
    for (const percent of [1, 133.3333, 150, 250, 100])
      for (let sloops = 0; sloops <= (clock?.maxSloops ?? 0); sloops++) {
        blueprint = setClock(blueprint, new Set(ids), { percent, sloops }).blueprint;
        expect(problems(blueprint), `${template.typePath} at ${percent}%`).toEqual([]);
      }
  }
  expect(machines).toBeGreaterThan(15);
});
