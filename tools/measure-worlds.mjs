// Counts in saved worlds what the building rules still guess (docs/differences.md, "Built on a guess").
//   node tools/measure-worlds.mjs <save.sav> [more saves]
//   node tools/measure-worlds.mjs --lengths <save.sav> [more saves]   only how long the lines are that Auto Connect made, and how far from the blueprint they go
//   node tools/measure-worlds.mjs --feet <folder with .sbp files> <save.sav> [more saves]   only by which point of a blueprint the game holds it, for those with a file there
//   node tools/measure-worlds.mjs --boxes <save.sav> [more saves]   only the box that the game keeps around each placed blueprint, and the parts that reach near or past it
// It only reads the files, and prints counts, distances and angles: no names, texts or places in the world, except the names of our own tests with --boxes.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Parser } from '@etothepii/satisfactory-file-parser';

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const shortName = (path = '') => path.slice(path.lastIndexOf('.') + 1).replace(/^Build_|_C$/g, '');
const placements = new Map(Object.entries(read('../src/rules/placement.json')).map(([path, value]) => [shortName(path), value]));
const known = new Set(Object.keys(read('../src/blueprint/buildables.json')).map(shortName));

const rotate = ({ x, y, z, w }, v) => {
  const [a, b, c] = [2 * (y * v.z - z * v.y), 2 * (z * v.x - x * v.z), 2 * (x * v.y - y * v.x)];
  return { x: v.x + w * a + y * c - z * b, y: v.y + w * b + z * a - x * c, z: v.z + w * c + x * b - y * a };
};
const multiply = (a, b) => ({
  x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
  z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w, w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
});
const conjugate = ({ x, y, z, w }) => ({ x: -x, y: -y, z: -z, w });
/** A place and a direction in the space of a part. */
const seenFrom = (host, part) => {
  const [p, q] = [part.transform.translation, host.transform.translation];
  const at = rotate(conjugate(host.transform.rotation), { x: p.x - q.x, y: p.y - q.y, z: p.z - q.z });
  const front = rotate(conjugate(host.transform.rotation), rotate(part.transform.rotation, { x: 1, y: 0, z: 0 }));
  return { at, yaw: turnOf(front.x, front.y) };
};
const turnOf = (x, y) => (Math.round((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
const near = (value, step) => Math.round(value / step) * step + 0;

/** How often each answer came up, most often first. */
class Tally {
  counts = new Map();
  add(answer) {
    this.counts.set(answer, (this.counts.get(answer) ?? 0) + 1);
  }
  get rows() {
    return Object.fromEntries([...this.counts].sort(([, a], [, b]) => b - a).slice(0, 100));
  }
}

/** Parts by where they are, so that each only meets the ones around it. */
class Grid {
  cells = new Map();
  constructor(parts) {
    for (const part of parts) {
      const key = this.keyOf(part.transform.translation);
      if (!this.cells.has(key)) this.cells.set(key, []);
      this.cells.get(key).push(part);
    }
  }
  keyOf({ x, y, z }, dx = 0, dy = 0, dz = 0) {
    return [Math.floor(x / 1600) + dx, Math.floor(y / 1600) + dy, Math.floor(z / 1600) + dz].join();
  }
  around({ transform: { translation } }) {
    const steps = [-1, 0, 1];
    return steps.flatMap((x) => steps.flatMap((y) => steps.flatMap((z) => this.cells.get(this.keyOf(translation, x, y, z)) ?? [])));
  }
}

/** Every built part. Foundations, walls and the like are in one list of their own, without a name. */
function partsIn(objects) {
  const parts = [];
  for (const { typePath, transform, properties = {}, components = [], instanceName, specialProperties } of objects) {
    if (transform && /\/Build_[^/]*$/.test(typePath)) parts.push({ name: shortName(typePath), transform, properties, components, id: instanceName, recipe: properties.mBuiltWithRecipe?.value?.pathName });
    for (const { typeReference, instances } of specialProperties?.buildables ?? [])
      for (const { transform: at, usedRecipe } of instances) parts.push({ name: shortName(typeReference.pathName), transform: at, properties: {}, components: [], recipe: usedRecipe?.pathName });
  }
  return parts;
}

const isRamp = ({ name }) => {
  const { hologram, size, noSnapOn = [] } = placements.get(name) ?? {};
  return hologram === 'FGRampHologram' && size?.elevation > 0 && noSnapOn.includes('top');
};
const isFoundation = ({ name }) => /^FG(Foundation|Ramp)Hologram$/.test(placements.get(name)?.hologram);
/** How far a part is from the box of another one. */
const gapTo = (host, part) => {
  const { at } = seenFrom(host, part);
  const { width = 800, depth = 0, height = 0 } = placements.get(host.name).size ?? {};
  // A wall stands on its origin and is thin along X. A foundation has its origin in the middle.
  const [x, y, z] = isWall(host) ? [Math.abs(at.x), Math.abs(at.y) - width / 2, Math.abs(at.z - height / 2) - height / 2] : [Math.abs(at.x) - depth / 2, Math.abs(at.y) - width / 2, Math.abs(at.z) - height / 2];
  return Math.hypot(...[x, y, z].map((out) => Math.max(0, out)));
};
const isWall = ({ name }) => placements.get(name)?.hologram === 'FGWallHologram' && placements.get(name).size?.height >= 400;

const QUESTIONS = {
  // The ramp climbs towards its -X. `uphill` is where the railing's +Y points: 1 up the ramp, -1 down.
  'sloped railings, on the nearest ramp': (parts) => {
    const ramps = new Grid(parts.filter(isRamp));
    const found = new Tally();
    for (const part of parts.filter(({ name }) => /^(FenceRamp|SM_RailingRamp)_/.test(name))) {
      const recipe = shortName(part.recipe);
      const side = ramps.around(part).map((ramp) => ({ ramp, ...seenFrom(ramp, part) })).find(({ at }) => Math.abs(at.x) < 5 && Math.abs(Math.abs(at.y) - 400) < 60);
      if (!side) found.add(`${part.name}, ${recipe}: no ramp beside it`);
      else {
        const { size } = placements.get(side.ramp.name);
        const out = side.at.y > 0 ? 90 : 270;
        found.add(`${part.name}, ${recipe}: climb of the ramp ${size.elevation}, uphill ${Math.sign(Math.round(Math.sin((side.yaw * Math.PI) / 180)))}, front ${side.yaw === out ? 'outside' : 'inside'}, `
          + `${near(Math.abs(side.at.y), 5)} from its middle, ${near(side.at.z + size.height / 2, 5)} above its bottom`);
      }
    }
    return found;
  },
  'level railings at the sloping side of a ramp': (parts) => {
    const ramps = new Grid(parts.filter(isRamp));
    const found = new Tally();
    for (const part of parts.filter(({ name }) => /^(Fence|Railing)_01$/.test(name)))
      for (const ramp of ramps.around(part)) {
        const { at } = seenFrom(ramp, part);
        if (Math.abs(at.x) < 401 && Math.abs(Math.abs(at.y) - 400) < 30 && Math.abs(at.z) < 500) found.add(`${part.name}: ${near(at.x, 50)} along it, ${near(at.z + placements.get(ramp.name).size.height / 2, 5)} above its bottom`);
      }
    return found;
  },
  // A walkway is 4 m, so against the wall its middle is about 2 m from it.
  'walkways against the face of a wall': (parts) => {
    const walls = new Grid(parts.filter(isWall));
    const found = new Tally();
    for (const part of parts.filter(({ name }) => /^(Walkway|Catwalk)/.test(name)))
      for (const wall of walls.around(part)) {
        const { at, yaw } = seenFrom(wall, part);
        const { width, height } = placements.get(wall.name).size;
        const out = Math.abs(at.x);
        if (out > 150 && out < 250 && Math.abs(at.y) < width / 2 && at.z > -20 && at.z < height + 20)
          found.add(`${near(out, 5)} out, ${near(at.z, 5)} up, ${near(Math.abs(at.y), 5)} aside, turned ${yaw % 90}`);
      }
    return found;
  },
  // Seen from the nearest wall or foundation within 4 m, whichever way the world has that turned. `roll` is how it is turned on a wall.
  'signs, ceiling mounts, wreaths and snow dispensers, turned off the 45 degrees of what they are on': (parts) => {
    const hosts = new Grid(parts.filter((part) => isWall(part) || isFoundation(part)));
    const found = new Tally();
    for (const part of parts.filter(({ name }) => /^(StandaloneWidgetSign|ConveyorCeilingAttachment|SnowDispenser|WreathDecor)/.test(name))) {
      const kind = part.name.replace(/_.*/, '');
      const [host] = hosts.around(part).map((one) => ({ one, gap: gapTo(one, part) })).filter(({ gap }) => gap < 400).sort((a, b) => a.gap - b.gap);
      if (!host) {
        found.add(`${kind}: on neither`);
        continue;
      }
      const [front, side] = [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }].map((way) => rotate(conjugate(host.one.transform.rotation), rotate(part.transform.rotation, way)));
      const on = isWall(host.one) ? 'wall' : 'foundation';
      // One that lies flat has no heading of its own, only that of its side.
      if (Math.abs(front.z) > 0.99) found.add(`${kind} on a ${on}: flat, heading ${turnOf(side.x, side.y) % 45}`);
      else found.add(`${kind} on a ${on}: heading ${turnOf(front.x, front.y) % 45}, roll ${turnOf(Math.hypot(side.x, side.y), side.z) % 45}`);
    }
    return found;
  },
  // Local to the wall: how far out the middle of the part is.
  'pumps, valves and junctions beside a wall': (parts) => {
    const walls = new Grid(parts.filter(isWall));
    const found = new Tally();
    for (const part of parts.filter(({ name }) => /^(PipelinePump|Valve|PipelineJunction|PipeHyper.*Junction)/.test(name)))
      for (const wall of walls.around(part)) {
        const { at } = seenFrom(wall, part);
        const { width, height } = placements.get(wall.name).size;
        const up = rotate(conjugate(wall.transform.rotation), rotate(part.transform.rotation, { x: 0, y: 0, z: 1 }));
        if (Math.abs(up.x) > 0.9 && Math.abs(at.x) < 300 && Math.abs(at.y) < width / 2 && at.z > 0 && at.z < height) found.add(`${part.name}: ${near(Math.abs(at.x), 5)} out`);
      }
    return found;
  },
  'signals, left-handed or not': (parts) => {
    const found = new Tally();
    // Yes and no are in bit 16 of the flags in new saves.
    for (const { name, properties: { mIsLeftHanded: hand } } of parts.filter(({ name }) => /^Railroad(Block|Path)Signal$/.test(name)))
      found.add(`${name}: ${hand ? `value ${hand.value}, flags ${hand.flags}` : 'not saved'}`);
    return found;
  },
  'snow cannons': (parts) => {
    const found = new Tally();
    for (const { properties } of parts.filter(({ name }) => name === 'SnowCannon')) found.add(`mCannonAngle ${properties.mCannonAngle?.value ?? 'not saved'}`);
    return found;
  },
  'buildings that the app has no data for': (parts) => {
    const found = new Tally();
    const drawn = /^(Conveyor(Belt|Lift)|Pipeline|PipeHyper$|RailroadTrack|PowerLine|XmassLightsLine)/;
    for (const { name } of parts) if (!known.has(name) && !drawn.test(name)) found.add(name);
    return found;
  },
};

/** For tracks: their lengths, and how many go on from an end. */
function tracksIn(objects) {
  const [lengths, joints] = [new Tally(), new Tally()];
  const facings = new Map();
  for (const { typePath = '', instanceName, transform, properties = {} } of objects) {
    if (!/\.Build_RailroadTrack(Integrated)?_C$/.test(typePath)) continue;
    const [first, last] = [properties.mSplineData?.values?.at(0), properties.mSplineData?.values?.at(-1)].map((point) => point?.properties);
    if (!first?.Location || !last?.Location) continue;
    const [a, b] = [first.Location.value, last.Location.value];
    if (!typePath.includes('Integrated')) lengths.add(`${Math.min(2000, near(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), 100))} cm from end to end`);
    // Each end points out of its track.
    if (first.LeaveTangent) facings.set(`${instanceName}.TrackConnection0`, rotate(transform.rotation, { x: -first.LeaveTangent.value.x, y: -first.LeaveTangent.value.y, z: -first.LeaveTangent.value.z }));
    if (last.LeaveTangent) facings.set(`${instanceName}.TrackConnection1`, rotate(transform.rotation, last.LeaveTangent.value));
  }
  const listed = new Map(objects.filter(({ instanceName = '', properties }) => /TrackConnection\d$/.test(instanceName) && properties?.mConnectedComponents)
    .map(({ instanceName, properties }) => [instanceName, properties.mConnectedComponents.values.flatMap(({ pathName }) => pathName || [])]));
  // Ends that point the same way lie side by side. No train goes from one to the other, though a few list each other.
  const isBeside = (one, other) => {
    const [a, b] = [facings.get(one), facings.get(other)];
    return Boolean(a && b) && a.x * b.x + a.y * b.y + a.z * b.z > 0;
  };
  const onward = (end) => (listed.get(end) ?? []).filter((other) => !isBeside(end, other));
  for (const end of listed.keys()) {
    const branches = onward(end);
    if (branches.length < 2) continue;
    const linked = branches.filter((one) => listed.get(one)?.some((other) => other !== one && branches.includes(other))).length;
    joints.add(`${branches.length} branches, ${Math.max(...branches.map((one) => onward(one).length))} on the other side, ${linked} of the branches list another one`);
  }
  return { 'lengths of tracks, up to 20 m': lengths, 'track ends with branches': joints };
}

/** Lengths in cm: how many there are, how many of each full metre up to 40, and the three longest. */
class Lengths {
  all = [];
  add(length) {
    this.all.push(length);
  }
  get rows() {
    const metres = {};
    // The numbers are rounded first, because a line of 16 m may be saved as 15.9999.
    for (const length of this.all) {
      const metre = Math.floor(Math.round(length) / 100);
      const key = metre < 40 ? `${metre} m` : '40 m and more';
      metres[key] = (metres[key] ?? 0) + 1;
    }
    return { count: this.all.length, 'longest three, in cm': this.all.toSorted((a, b) => b - a).slice(0, 3).map((length) => near(length, 0.1).toFixed(1)), 'by full metres': metres };
  }
}

/**
 * For belts, pipes and tracks: whether those that Auto Connect made belong to the placed blueprint. One that belongs to a
 * blueprint and reaches out of its box didn't come with it. One without a blueprint between two of them says that they don't belong.
 */
function blueprintLinesIn(objects) {
  const found = new Tally();
  // A save doesn't mark the lines that Auto Connect made, so they are told by where they are and what they join. Those
  // that were drawn by hand belong to no blueprint. They are here to compare: they should go on where the others stop.
  const [added, maybe, byHand] = [{}, {}, {}];
  // How far the added lines reach out of the box of their blueprint, and how near to it the parts are that they go to. If
  // the game looks for buildings near the box, a line can be longer than it looks.
  const [reaches, targets] = [{}, {}];
  const note = (group, { kind, length }) => (group[kind] ??= new Lengths()).add(length);
  const byName = new Map(objects.map((object) => [object.instanceName, object]));
  const blueprintOf = (name) => byName.get(name)?.properties?.mBlueprintProxy?.value?.pathName || undefined;
  const joined = new Map();
  for (const { instanceName = '', properties } of objects)
    for (const to of [properties?.mConnectedComponent?.value, ...(properties?.mConnectedComponents?.values ?? [])]) {
      if (!to?.pathName) continue;
      const own = instanceName.slice(0, instanceName.lastIndexOf('.'));
      joined.set(own, [...(joined.get(own) ?? []), to.pathName.slice(0, to.pathName.lastIndexOf('.'))]);
    }
  const within = (place, transform, value) => {
    const at = rotate(transform.rotation, value);
    const [p, q] = [transform.translation, place.translation];
    return rotate(conjugate(place.rotation), { x: p.x + at.x - q.x, y: p.y + at.y - q.y, z: p.z + at.z - q.z });
  };
  // How far a box has to grow on every side to hold this point.
  const outOf = ({ min, max }, at) => Math.max(0, ...['x', 'y', 'z'].flatMap((axis) => [min[axis] - at[axis], at[axis] - max[axis]]));
  // Where a part is: its middle and, for a line, its ends.
  const pointsOf = ({ properties }) => [{ x: 0, y: 0, z: 0 }, ...[0, -1].flatMap((i) => properties?.mSplineData?.values.at(i)?.properties.Location.value ?? [])];
  // The lines of blueprints, with their ends as the blueprint sees them.
  const lines = [];
  for (const { typePath = '', instanceName, transform, properties = {} } of objects) {
    const kind = /\.Build_(ConveyorBelt|Pipeline|PipeHyper|RailroadTrack)(Mk|MK|_)/.exec(typePath)?.[1];
    const points = properties.mSplineData?.values;
    if (!kind || !points) continue;
    // Straight from one end to the other.
    const [from, to] = [points.at(0), points.at(-1)].map(({ properties: { Location: { value } } }) => value);
    const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    const own = blueprintOf(instanceName);
    const others = (joined.get(instanceName) ?? []).map((name) => blueprintOf(name));
    const place = byName.get(own)?.transform;
    if (!own) {
      const count = new Set(others.filter(Boolean)).size;
      if (count) note(byHand, { kind, length });
      if (count) found.add(`${kind} of no blueprint, joined to ${count} of them`);
    } else if (place) {
      const ends = [from, to].map((value) => within(place, transform, value));
      lines.push({ kind, own, others, ends, length, name: instanceName });
    }
  }
  // A line that was saved in a blueprint is in the same place in all that were placed of it, unless it was taken away there.
  const placed = new Map();
  for (const { typePath = '', instanceName, properties } of objects)
    if (typePath.endsWith('.FGBlueprintProxy')) {
      const name = JSON.stringify(properties?.mBlueprintName?.value);
      placed.set(name, [...(placed.get(name) ?? []), instanceName]);
    }
  // Most places are whole steps of 5 cm, so 3 more keeps them clear of where rounding turns.
  const placeOf = ({ kind, own, ends }) => [kind, own, ...ends.map(({ x, y, z }) => [x, y, z].map((value) => near(value + 3, 10)).join()).sort()].join();
  const places = new Set(lines.map(placeOf));
  const numberOf = (name) => Number(/\d+$/.exec(name)?.[0]);
  for (const line of lines) {
    const { kind, length, own, others, ends } = line;
    const { mLocalBounds: box, mBlueprintName: name } = byName.get(own).properties ?? {};
    const out = box?.value?.min && Math.max(...ends.map((end) => outOf(box.value, end)));
    const reach = out === undefined ? 'box unknown' : out < 1 ? 'inside its box' : `${out < 200 ? 'under 2' : out < 1200 ? '2 to 12' : 'over 12'} m out of its box`;
    const twins = placed.get(JSON.stringify(name?.value)).filter((other) => other !== own);
    const same = twins.filter((other) => places.has(placeOf({ ...line, own: other }))).length;
    const repeats = twins.length === 0 ? 'the only one of it' : same === 0 ? 'in no other of it' : same === twins.length ? 'in all others of it' : 'in some others of it';
    // Joined to its own blueprint and to something else, out of its box, and not saved in the blueprint.
    if (out >= 1 && same === 0 && others.includes(own) && others.some((other) => other !== own)) {
      note(twins.length ? added : maybe, line);
      const group = `${kind}, ${length > 1601 ? 'over' : 'up to'} 16 m long`;
      note(reaches, { kind: group, length: out });
      const other = joined.get(line.name).map((name) => byName.get(name)).find((part) => part?.transform && blueprintOf(part.instanceName) !== own);
      if (other) note(targets, { kind: group, length: Math.min(...pointsOf(other).map((at) => outOf(box.value, within(byName.get(own).transform, other.transform, at)))) });
    }
    const another = others.find((other) => other && other !== own);
    // Which of the two blueprints got its name first. Whether numbers go up or down with time, the lopsidedness tells.
    const order = another ? `, its number ${numberOf(own) > numberOf(another) ? 'higher' : 'lower'}` : '';
    const names = others.map((other) => (other === own ? 'its own' : other ? 'another' : 'none')).sort().join(' and ') || 'nothing';
    found.add(`${kind} joined to ${names}${order}, ${reach}, ${repeats}`);
  }
  const lengths = { 'made by Auto Connect': added, 'likely made by it, of a blueprint that was placed once': maybe, 'drawn by hand to a blueprint': byHand,
    'how far it reaches out of the box of its blueprint': reaches, 'how far from that box the part is that it goes to': targets };
  return {
    'lines and the blueprints they belong to': found,
    ...Object.fromEntries(Object.entries(lengths).flatMap(([name, group]) => Object.entries(group).map(([kind, all]) => [`${kind}, ${name}`, all]))),
  };
}

/** Only what `blueprintLinesIn` finds, which takes less time and paper. */
export const measureLengths = (objects) => Object.fromEntries(Object.entries(blueprintLinesIn(objects)).filter(([, { all }]) => all).map(([name, { rows }]) => [name, rows]));

const tenth = (value) => Math.round(value * 10) / 10 + 0;
const AXES = ['x', 'y', 'z'];
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });

/** From where to where parts go by their own sizes in the game's files, and by the points of lines. */
function reachOf(parts) {
  const points = parts.flatMap(({ typePath, transform, properties }) => {
    const { clearance = [] } = placements.get(shortName(typePath)) ?? {};
    const corners = clearance.flatMap(({ min, max, at, rotation: [x, y, z, w], scale }) =>
      [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
        const corner = [0, 1, 2].map((n) => ((i >> n) & 1 ? max : min)[n] * scale[n]);
        return add(rotate({ x, y, z, w }, { x: corner[0], y: corner[1], z: corner[2] }), { x: at[0], y: at[1], z: at[2] });
      }));
    const line = (properties?.mSplineData?.values ?? []).map(({ properties: { Location } }) => Location.value);
    return [...corners, ...line].map((point) => add(rotate(transform.rotation, point), transform.translation));
  });
  return Object.fromEntries(AXES.map((axis) => {
    const values = points.map((point) => point[axis]);
    return [axis, values.length ? [tenth(values.reduce((a, b) => Math.min(a, b))), tenth(values.reduce((a, b) => Math.max(a, b)))] : []];
  }));
}

/**
 * By which point the game holds a blueprint, seen from the floor of the designer it was made in. A placed blueprint keeps that
 * point and its box, and its parts tell how the two spaces lie. A blueprint that was changed after it was placed is left out.
 * `fileOf` gives the parts of a blueprint by its name.
 */
export function measureFeet(objects, fileOf) {
  const [found, skipped, under] = [new Tally(), new Tally(), new Tally()];
  const all = new Map();
  const floors = [];
  const note = (name, typePath, transform) => {
    if (!transform) return;
    const host = placements.get(shortName(typePath));
    // Those that lean have no level top.
    if (host?.size?.height && isFoundation({ name: shortName(typePath) }) && !host.size.elevation && rotate(transform.rotation, { x: 0, y: 0, z: 1 }).z > 0.999)
      floors.push({ from: name, transform, top: transform.translation.z + host.size.height / 2 });
    if (!name) return;
    if (!all.has(name)) all.set(name, []);
    all.get(name).push({ typePath, transform });
  };
  for (const { typePath, transform, properties, specialProperties } of objects) {
    if (/\/Build_[^/]*$/.test(typePath ?? '')) note(properties?.mBlueprintProxy?.value?.pathName, typePath, transform);
    for (const { typeReference, instances } of specialProperties?.buildables ?? [])
      for (const each of instances) note(each.blueprintProxy?.pathName, typeReference.pathName, each.transform);
  }
  const grounds = new Grid(floors);
  // Which foundations that aren't its own lie under it, or as high as its lowest part, and how high their tops are.
  const lookUnder = (name, transform, foot, [low]) => {
    const isClose = (value) => value > -1010 && value < Math.max(foot, low) + 1010 - foot;
    const heights = grounds.around({ transform }).filter(({ from }) => from !== name)
      .filter(({ transform: { translation: { x, y } } }) => Math.hypot(x - transform.translation.x, y - transform.translation.y) < 1200)
      .map(({ top }) => near(top - transform.translation.z, 1)).filter(isClose);
    for (const height of new Set(heights)) under.add(`parts begin ${near(low - foot, 1)} above the held point, a foundation's top is ${height} above it`);
  };
  for (const { typePath = '', instanceName, transform, properties } of objects) {
    if (!typePath.endsWith('.FGBlueprintProxy')) continue;
    const saved = fileOf(properties?.mBlueprintName?.value);
    if (!saved) {
      skipped.add('no file with its name');
      continue;
    }
    const own = (all.get(instanceName) ?? []).map((part) => {
      const [p, q] = [part.transform.translation, transform.translation];
      return { ...part, at: rotate(conjugate(transform.rotation), { x: p.x - q.x, y: p.y - q.y, z: p.z - q.z }) };
    });
    // Every pair of the same kind votes for where the held point is. The right one gets a vote from each part.
    const votes = new Map();
    for (const part of saved)
      for (const { typePath: kind, at } of own) {
        if (kind !== part.typePath) continue;
        const foot = AXES.map((axis) => part.transform.translation[axis] - at[axis]);
        const key = foot.map((value) => near(value, 2)).join();
        if (!votes.has(key)) votes.set(key, []);
        votes.get(key).push(foot);
      }
    const best = [...votes.values()].reduce((a, b) => (b.length > a.length ? b : a), []);
    if (best.length < saved.length * 0.9) {
      skipped.add(own.length ? 'its file has changed since' : 'its parts are gone');
      continue;
    }
    const [x, y, z] = [0, 1, 2].map((i) => tenth(best.reduce((sum, foot) => sum + foot[i], 0) / best.length));
    const box = properties.mLocalBounds?.value;
    const boxOf = Object.fromEntries(AXES.map((axis) => [axis, box?.min ? [tenth(box.min[axis]), tenth(box.max[axis])] : []]));
    const reach = reachOf(saved);
    found.add(JSON.stringify({ 'held by': { x, y, z }, 'box around that': boxOf, 'parts reach': reach }));
    lookUnder(instanceName, transform, z, reach.z);
  }
  return { 'in cm from the middle of the designer floor': found.rows, 'foundations around it': under.rows, 'left out': skipped.rows };
}

/**
 * The box of each placed blueprint, and how far the parts reach that come near its sides or go past them, by their clearance and
 * by the points of their lines. Seen from the point that it is held by. It needs no files. Parts that were
 * dismantled since are missing. Only our own test blueprints are named.
 */
export function measureBoxes(objects) {
  const all = new Map();
  const note = (name, typePath, transform, properties) => {
    if (!name || !transform) return;
    if (!all.has(name)) all.set(name, []);
    all.get(name).push({ typePath, transform, properties });
  };
  for (const { typePath, transform, properties, specialProperties } of objects) {
    if (/\/Build_[^/]*$/.test(typePath ?? '')) note(properties?.mBlueprintProxy?.value?.pathName, typePath, transform, properties);
    for (const { typeReference, instances } of specialProperties?.buildables ?? [])
      for (const each of instances) note(each.blueprintProxy?.pathName, typeReference.pathName, each.transform);
  }
  const found = new Tally();
  for (const { typePath = '', instanceName, transform, properties } of objects) {
    const box = properties?.mLocalBounds?.value;
    if (!typePath.endsWith('.FGBlueprintProxy') || !box?.min) continue;
    const back = conjugate(transform.rotation);
    const kinds = new Map();
    for (const { typePath: kind, transform: { translation: p, rotation, scale3d }, properties: own } of all.get(instanceName) ?? []) {
      const q = transform.translation;
      const at = { translation: rotate(back, { x: p.x - q.x, y: p.y - q.y, z: p.z - q.z }), rotation: multiply(back, rotation), scale3d };
      const name = shortName(kind);
      if (!kinds.has(name)) kinds.set(name, []);
      kinds.get(name).push({ typePath: kind, transform: at, properties: own });
    }
    const reach = [...kinds].flatMap(([kind, parts]) => [
      [kind, reachOf(parts.map((part) => ({ ...part, properties: undefined })))],
      [`${kind}, line`, reachOf(parts.map((part) => ({ ...part, typePath: '' })))],
    ]).filter(([, spans]) => spans.x.length);
    const row = { box: Object.fromEntries(AXES.map((axis) => [axis, [near(box.min[axis], 1), near(box.max[axis], 1)]])), parts: all.get(instanceName)?.length ?? 0 };
    for (const axis of AXES) {
      const far = ([, spans]) => (axis === 'z' ? spans.z[1] : Math.max(-spans[axis][0], spans[axis][1]));
      row[axis] = reach.filter((one) => far(one) > box.max[axis] - 110).sort((a, b) => far(b) - far(a)).slice(0, 6).map(([kind, spans]) => `${kind} ${spans[axis].map((value) => near(value, 1)).join('..')}`);
    }
    const title = JSON.stringify(properties.mBlueprintName?.value ?? '').match(/(?:Kit|Designer) test[^"\\]*/)?.[0];
    found.add(JSON.stringify({ ...(title && { title }), ...row }));
  }
  return { 'in cm from the point it is held by': found.rows };
}

/** The parts of the blueprints in a folder and in the folders in it, by name. */
export function filesIn(folder) {
  const paths = new Map(readdirSync(folder, { recursive: true }).filter((path) => path.endsWith('.sbp')).map((path) => [path.split(/[\\/]/).at(-1).slice(0, -4), join(folder, path)]));
  const bytesOf = (path) => {
    const bytes = readFileSync(path);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  };
  const known = new Map();
  const load = (name) => {
    const path = paths.get(name);
    if (!path || !existsSync(`${path}cfg`)) return undefined;
    return Parser.ParseBlueprintFiles(name, bytesOf(path), bytesOf(`${path}cfg`)).objects.filter(({ typePath, transform }) => transform && /\/Build_[^/]*$/.test(typePath));
  };
  return (text) => {
    // The game keeps the name as a text, which can be written in more than one way.
    const name = (JSON.stringify(text ?? '').match(/"(?:[^"\\]|\\.)*"/g) ?? []).map((each) => JSON.parse(each)).find((each) => paths.has(each));
    if (name && !known.has(name)) known.set(name, load(name));
    return known.get(name);
  };
}

export function measure(objects) {
  const parts = partsIn(objects);
  const tallies = { ...Object.fromEntries(Object.entries(QUESTIONS).map(([question, ask]) => [question, ask(parts)])), ...tracksIn(objects), ...blueprintLinesIn(objects) };
  return { parts: parts.length, ...Object.fromEntries(Object.entries(tallies).map(([question, tally]) => [question, tally.rows])) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const mode = args[0]?.startsWith('--') ? args.shift() : undefined;
  const fileOf = mode === '--feet' ? filesIn(args.shift()) : undefined;
  const ask = fileOf ? (objects) => measureFeet(objects, fileOf) : mode === '--boxes' ? measureBoxes : mode === '--lengths' ? measureLengths : measure;
  args.forEach((path, i) => {
    const bytes = readFileSync(path);
    const save = Parser.ParseSave('world', bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const objects = Object.values(save.levels).flatMap((level) => level.objects);
    console.log(`World ${i + 1}, save version ${save.header.saveVersion}: ${JSON.stringify(ask(objects), null, 2)}`);
  });
}
