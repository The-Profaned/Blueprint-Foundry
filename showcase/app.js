import kitA from './data/kit-a.json';
import kitB from './data/kit-b.json';
import smelters from './data/tools.json';
import { View, Ghost, Marks, Train } from './view.js';

const $ = (id) => document.getElementById(id);
const safe = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const many = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const views = [];

/* ---------- words that stand still ---------- */

const COLS = [
  ['Build', ['Snapping, clearance, build modes, zoop, locking and nudging as in Satisfactory 1.2', 'Belts, lifts, pipes, hypertubes, power lines and beams', 'Railways with switches, signals and stations', 'Saved blueprints in hand, with the game\'s four build modes and Auto Connect', 'Materials, swatches and finishes']],
  ['Set up', ['Recipes and clock speeds', 'Signs, lights, switches and stations', 'Smart and programmable splitters, also in the middle of a lift', 'Copy one machine\'s settings and paste them on others', 'Name, description, icon and category of the blueprint']],
  ['Walk through it', ['Walk, jump, slide and fly inside the designer', 'Ride belts, hypertubes, elevators and jump pads', 'Doors and gates open for you. With your own game\'s files, parts materialize and building has its sounds', 'Plays with keyboard and mouse or a controller, and the keys can be changed']],
  ['Test before you port', ['The link check shows which ends of two blueprints would connect, and why others stay open', 'The open area is 1.2 km of flat land for placing finished blueprints next to each other', '"End to End" sets a piece exactly onto an open end there', 'A file that wasn\'t changed is saved the same to the byte']],
];
$('cols').innerHTML = COLS.map(([title, items]) => `<div><h3>${title}</h3><ul>${items.map((one) => `<li>${one}</li>`).join('')}</ul></div>`).join('');

const SURE = [
  ['Tried in the game', ['All six test blueprints load and build: machines, belts, lifts, pipes, power and railways', 'Recipes, power lines and a smart splitter in a lift work', 'Auto Connect joins belts, pipes and tracks up to 16 m apart', 'Kit hills, 5° turns and hill starts that turn join a straight, with a nudge at times', 'The four-way crossing and the T junction from "Double rail" join, tried when each was still made of several blueprints']],
  ['Not tried there yet', ['The T junction and crossing from "Double rail" as one blueprint each', 'Splits and mergers from this kit tool', 'Designs changed by the tier, recipe, mirror and repeat tools', 'Most single building rules, one by one. They come from the game\'s data, its saved worlds and the wiki']],
  ['Missing or different', ['Custom colors, vehicle paths, and what is stored inside containers', 'Wall outlets in the middle of a power line, and the angle of a Snow Cannon', 'Walkways on the side of a wall', 'What belts, lifts, pipes and power lines cost isn\'t exact yet', 'The land around the designer is only a likeness', 'Moving items, live power and all else that needs a running world, on purpose']],
];
$('sure-cols').innerHTML = SURE.map(([title, items]) => `<div><h3>${title}</h3><ul>${items.map((one) => `<li>${one}</li>`).join('')}</ul></div>`).join('');

const VERSIONS = [
  ['What it is', 'The main one. You walk and fly through the designer and build with the game\'s usual keys', 'A lighter 3D editor for mouse and panel'],
  ['Open, edit and save blueprints', 'Yes', 'Yes'],
  ['Whole-design tools', 'Yes', 'Yes'],
  ['Railroad kit, link check, open area', 'Yes', 'No'],
  ['Runs on', 'Windows', 'Any modern browser, or as a Windows app'],
];
$('versions').innerHTML = `<thead><tr><th></th><th>Unreal version</th><th>Web editor</th></tr></thead><tbody>${VERSIONS.map(([a, b, c]) => `<tr><th>${a}</th><td data-l="Unreal version">${b}</td><td data-l="Web editor">${c}</td></tr>`).join('')}</tbody>`;
const KEYS = [['O', 'Your blueprints, and the open area'], ['Q', 'Build menu'], ['N', 'Quick search'], ['R', 'Next build mode, hold for the list'], ['E', 'Set up what you look at'], ['F', 'Dismantle'], ['H', 'Lock the hologram, then nudge it'], ['V, Tab', 'Select parts, whole-design tools, link check'], ['K', 'Railroad kit from the open blueprint'], ['T', 'Show or hide the help']];
$('keys').innerHTML = KEYS.map(([key, what]) => `<div><dt><kbd>${key}</kbd></dt><dd>${what}</dd></div>`).join('');

// The page alone, saved on a computer, has no video beside it.
if (location.protocol === 'file:') for (const name of ['src', 'poster']) $('demo')[name] = `https://the-profaned.github.io/Blueprint-Foundry/${$('demo').getAttribute(name)}`;

/* ---------- files ---------- */

const files = { a: kitA, b: kitB, tools: smelters };
const read = async (name) => files[name];
const kits = {};
const kitOf = (style) => (kits[style] ??= read(style).then((kit) => {
  kit.byId = new Map(kit.pieces.map((piece) => [piece.id, piece]));
  kit.rail = kit.types.findIndex(({ k }) => k === 'RailroadTrack');
  // The sample's own straight has no foundation to snap to, so the kit has it once more with that. The other one needs no second.
  if (!kit.byId.has('straight-long')) kit.byId.set('straight-long', kit.byId.get('straight'));
  return kit;
}));

/* ---------- laying a line ---------- */

const turned = (turn, [x, y, z], at) => [Math.cos(turn) * x - Math.sin(turn) * y + at[0], Math.sin(turn) * x + Math.cos(turn) * y + at[1], z + at[2]];
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const tracksOf = (kit, { piece, turn, at }) => piece.parts.filter(([type]) => type === kit.rail).map(([, list]) => {
  const out = [];
  for (let i = 0; i < list.length; i += 3) out.push(...turned(turn, [list[i], list[i + 1], list[i + 2]], at));
  return out;
});

/** A line is a list of [piece, which of its ends goes on, which open end it goes to]. This works out where all of it is. */
class Line {
  constructor(kit) { Object.assign(this, { kit, steps: [], placed: [], open: [], spots: [], active: 0 }); }
  /** Why a piece can't go there, or nothing once it is placed. */
  add([id, side = 0, to = this.active]) {
    const piece = this.kit.byId.get(id), first = !this.placed.length, end = this.open[to];
    if (!piece || (!first && !end)) return 'There is no open end left. Undo a piece to go on.';
    let turn = 0, at = [0, 0, 0];
    if (!first) {
      const own = piece.ends[side];
      if (own.up !== -end.up) return `${piece.name} doesn't go on from this slope.`;
      turn = end.a + Math.PI - own.a;
      const spot = turned(turn, [own.x, own.y, own.z], [0, 0, 0]);
      at = [end.x - spot[0], end.y - spot[1], end.z - spot[2]];
    }
    const ends = piece.ends.map((one) => { const [x, y, z] = turned(turn, [one.x, one.y, one.z], at); return { x, y, z, a: one.a + turn, up: one.up }; });
    const base = first ? Math.min(...ends.map(({ z }) => z)) : this.base;
    if (ends.some(({ z }) => z < base - 50)) return `${piece.name} would go under the ground here. Climb first.`;
    const placed = { piece, turn, at }, spots = [];
    for (const list of tracksOf(this.kit, placed)) for (let i = 0; i < list.length; i += 6) spots.push({ x: list[i], y: list[i + 1], z: list[i + 2] });
    const joints = ends.filter((one) => this.open.some((other) => gap(one, other) < 60));
    const hits = spots.some((spot) => !joints.some((joint) => gap(joint, spot) < 2100) && this.spots.some((other) => Math.abs(other.z - spot.z) < 800 && Math.hypot(other.x - spot.x, other.y - spot.y) < 700));
    if (hits) return `${piece.name} would run into the line that is there.`;
    const fresh = first ? ends : ends.filter((_, i) => i !== side);
    const open = first ? [] : this.open.filter((_, i) => i !== to);
    // An end that meets another open one closes a loop.
    const left = fresh.filter((one) => {
      const met = open.findIndex((other) => gap(one, other) < 60 && Math.cos(one.a - other.a) < -0.99 && one.up === -other.up);
      if (met >= 0) open.splice(met, 1);
      return met < 0;
    });
    this.before = [...(this.before ?? []), { open: this.open, spots: this.spots, active: this.active }];
    this.base = base;
    if (first) this.entry = ends[0];
    this.open = [...open, ...left];
    this.spots = [...this.spots, ...spots];
    this.placed.push(placed);
    this.steps.push([id, side, to]);
    const ahead = first ? 0 : end.a;
    const best = left.reduce((a, b) => (!a || Math.cos(b.a - ahead) > Math.cos(a.a - ahead) + 0.01 ? b : a), undefined);
    this.active = Math.max(0, best ? this.open.indexOf(best) : this.open.length - 1);
    return undefined;
  }
  undo() {
    if (this.placed.length < 2) return;
    Object.assign(this, this.before.pop());
    this.placed.pop();
    this.steps.pop();
  }
  drawn() { return this.placed.map(({ piece, turn, at }) => ({ parts: piece.parts, turn, at })); }
  tracks() { return this.placed.flatMap((one) => tracksOf(this.kit, one)); }
}
const laid = (kit, steps) => {
  const line = new Line(kit);
  for (const step of steps) { const why = line.add(step); if (why) { line.why = why; break; } }
  return line;
};

const START = {
  'A bend over a hill': [['straight-long'], ['turn-left-15-long'], ['turn-left-15-long'], ['hill-up-start'], ['hill-up-left-15'], ['hill-up-end'], ['straight-long'], ['hill-down-start'], ['hill-down-right-15'], ['hill-down-end'], ['turn-right-15-long']],
  'A four-way crossing': [['crossing'], ['straight-long'], ['turn-left-15-long', 0, 0], ['turn-right-15-long', 0, 0], ['straight-long', 0, 0]],
  'A loop': [['straight-long'], ['turn-left-90'], ['turn-left-90'], ['straight-long'], ['turn-left-90'], ['turn-left-90']],
  'Just one straight': [['straight-long']],
};
const HERO = [['crossing'], ['hill-up-start'], ['hill-up'], ['hill-up-end'], ['straight-long'],
  ['turn-right-15-long', 0, 0], ['turn-right-15-long'], ['straight-long'],
  ['straight-long', 0, 0], ['turn-left-90'],
  ['straight-long', 0, 0], ['turn-right-15-long'], ['turn-left-15-long']];

const stopping = (button, view) => {
  const state = { on: !calm };
  const say = () => { button.textContent = state.on ? 'Stop the train' : 'Start the train'; view()?.wake(); };
  button.addEventListener('click', () => { state.on = !state.on; say(); });
  say();
  return state;
};

/* The first picture */
{
  let view;
  const state = stopping($('hero-train'), () => view);
  (async () => {
    const wait = $('hero-wait');
    try {
      const kit = await kitOf('a');
      const line = laid(kit, HERO);
      if (line.why) console.warn('hero', line.why);
      let train;
      view = new View($('hero-view'), { fov: 30, onFrame: (dt) => (state.on || !dt ? train?.step(state.on ? dt : 0) && state.on : false) });
      views.push(view);
      view.az = 2.35;
      view.el = 0.5;
      view.offset = (w, h) => (w > 900 ? [-w * 0.205, -h * 0.02] : [0, -h * 0.24]);
      const fit = () => {
        view.room = view.canvas.clientWidth > 900 ? [0.56, 0.9] : [1, 0.5];
        view.fit({ margin: 1.02, glide: false });
      };
      view.show(line.drawn(), kit.types);
      fit();
      addEventListener('resize', fit);
      view.refit = fit;
      train = new Train(view, 5);
      train.on(line.tracks(), line.open, line.entry);
      train.go = 9000;
      train.look();
      train.step(0);
      view.wake();
    } catch (error) {
      console.error(error);
      wait.hidden = false;
      wait.textContent = 'The 3D picture can\'t be drawn in this browser.';
    }
  })();
}

/* Small drawings of pieces, from above, or from the side for plain hills */
function drawing(kit, piece, wide = 52, high = 40, pad = 6) {
  const fromSide = piece.group === 'Hills';
  const lists = piece.parts.filter(([type]) => type === kit.rail).map(([, list]) => {
    const at = [];
    for (let i = 0; i < list.length; i += 3) at.push(fromSide ? [list[i], -list[i + 2] * 1.6] : [list[i + 1], -list[i]]);
    return at;
  });
  const xs = lists.flat().map(([x]) => x), ys = lists.flat().map(([, y]) => y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const size = Math.min((wide - 2 * pad) / Math.max(1200, x1 - x0), (high - 2 * pad) / Math.max(1200, y1 - y0));
  const at = ([x, y]) => `${((x - (x0 + x1) / 2) * size + wide / 2).toFixed(1)} ${((y - (y0 + y1) / 2) * size + high / 2).toFixed(1)}`;
  return lists.map((list) => `<path class="t" stroke-width="2" d="M${list.map(at).join('L')}"/>`).join('');
}

/* The steps */
kitOf('a').then((kit) => {
  const of = (id, w, h, pad) => drawing(kit, kit.byId.get(id), w, h, pad);
  const fan = ['turn-left-90', 'turn-left-15-long', 'straight-long', 'turn-right-15-long', 'turn-right-90'];
  const spread = (ids, w = 40) => ids.map((id, i) => `<g transform="translate(${10 + i * w} 32)">${of(id, 38, 40, 4)}</g>`).join('');
  const files = [0, 1, 2].map((i) => `<path class="t" stroke-width="2" d="M${52 + i * 40} 30h20l10 10v36h-30zM${72 + i * 40} 30v10h10"/>`).join('');
  const both = `<g transform="translate(18 26)">${of('turn-left-15-long', 84, 52, 2)}</g><path d="M108 40l12 12-12 12z" fill="#ff5b36"/><g transform="translate(116 26)">${of('straight-long', 84, 52, 2)}</g>`;
  const steps = [
    ['Draw one straight', 'Tracks from end to end, 12 m or longer, with whatever edges, supports and lights you like. "Double rail" is there to try.', `<g transform="rotate(90 105 52)">${of('straight', 210, 104, 4)}</g>`],
    ['Press K', 'The kit screen lists every piece by group. Choose how steep hills are, which turns you want and which designer it is for.', spread(fan)],
    ['Save them', 'Tick the pieces, pick the folder of your world and press Ctrl+S. If you change the straight later, K and Ctrl+S make them all again.', files],
    ['Try them together', '"Try them together" opens a wide flat area, where you place the finished files and see which ends join.', both],
    ['Place them in the game', 'Choose the build mode Auto Connect and point at the half foundation at the open end. Where a piece needs aiming aside, its description says how far.', `<g transform="translate(53 0)">${of('crossing', 104, 104, 10)}</g>`],
  ];
  $('steps').innerHTML = steps.map(([title, text, picture]) => `<li><svg viewBox="0 0 210 104" aria-hidden="true">${picture}</svg><h3>${title}</h3><p>${text}</p></li>`).join('');
  $('bars').innerHTML = Object.entries(kit.by).map(([group, n]) => `<div${group === 'Junctions' ? ' class="hot"' : ''}>${safe(group)}<span style="--n:${n}">${n}</span></div>`).join('');
}).catch(console.error);

/* The builder */
{
  const KEY = 'designer-showcase-line';
  let kit, line, view, train, marks, group, busy, style = 'a';
  const state = stopping($('lay-train'), () => view);
  const say = (text, no = false) => { $('lay-say').textContent = text; $('lay-say').className = no ? 'no' : ''; };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ style, steps: line.steps, active: line.active })); } catch { /* It just isn't remembered. */ } };

  /** What can go to the chosen end, each with the end of it that goes there. */
  const fitting = () => {
    const end = line.open[line.active];
    if (!end) return [];
    return kit.pieces.filter(({ id }) => id !== 'straight' || !kit.pieces.some((one) => one.id === 'straight-long')).flatMap((piece) => {
      if (piece.id === 't-junction') return piece.ends.map((own, side) => ({ piece, side, name: `T junction, ${Math.abs(own.a) < 1 ? 'foot to the left' : Math.abs(own.a) > 3 ? 'foot to the right' : 'by its foot'}` })).filter(() => end.up === 0);
      return piece.ends[0].up === -end.up ? [{ piece, side: 0, name: piece.name }] : [];
    });
  };
  const palette = () => {
    const all = fitting(), groups = kit.groups.filter((one) => all.some(({ piece }) => piece.group === one));
    if (!groups.includes(group)) group = groups.includes('Turns') ? 'Turns' : groups[0];
    $('lay-groups').innerHTML = groups.map((one) => `<button data-g="${safe(one)}" aria-pressed="${one === group}">${safe(one)}</button>`).join('');
    $('lay-pal').innerHTML = all.length ? all.filter(({ piece }) => piece.group === group).map(({ piece, side, name }) =>
      `<button data-id="${piece.id}" data-side="${side}"><svg viewBox="0 0 52 40" aria-hidden="true"><g transform="rotate(${Math.round(180 - ((piece.ends[side].a * 180) / Math.PI))} 26 20)">${drawing(kit, piece)}</g></svg>${safe(name)}</button>`).join('') : '<p class="soft" style="grid-column:1/-1">The line has no open end. Undo a piece, or begin with another one.</p>';
  };
  const numbers = () => {
    const parts = line.placed.reduce((sum, { piece }) => sum + piece.count, 0), track = line.placed.reduce((sum, { piece }) => sum + piece.track, 0);
    $('lay-sum').innerHTML = [[line.placed.length, line.placed.length === 1 ? 'blueprint to place' : 'blueprints to place'], [parts, 'parts that they build'], [`${track.toLocaleString('en-US')} m`, 'of track, both ways together']]
      .map(([n, what]) => `<div><b>${n.toLocaleString('en-US')}</b>${what}</div>`).join('');
    $('list').innerHTML = line.placed.map(({ piece }, i) => {
      const more = i ? piece.aim : '';
      return `<li><i>${i + 1}</i><div>${safe(`${kit.prefix} ${piece.name}`)}${more ? `<small>${safe(more)}</small>` : ''}</div></li>`;
    }).join('');
    $('lay-undo').disabled = line.placed.length < 2;
  };
  const pointed = () => { marks.set(line.open, line.active); view.wake(); };
  const draw = (glide) => {
    view.show(line.drawn(), kit.types, { glide, margin: 1.12 });
    train.on(line.tracks(), line.open, line.entry);
    train.go = 3000;
    train.look();
    train.step(0);
    pointed();
    palette();
    numbers();
    save();
  };
  const ready = () => say(line.open.length ? `${many(line.open.length, 'open end')}. The next piece joins the orange-red arrow.` : 'The line is closed, so the train can go round and round.');
  const begin = (steps, active) => {
    line = laid(kit, steps);
    if (!line.placed.length) line = laid(kit, START['Just one straight']);
    if (line.open[active]) line.active = active;
    draw(false);
    if (line.why) say(`Only the first ${many(line.placed.length, 'piece')} fit with this straight. ${line.why}`, true);
    else ready();
  };
  const restyle = async (next) => {
    if (busy || next === style) return;
    busy = true;
    try {
      const steps = line.steps, active = line.active;
      kit = await kitOf(next);
      style = next;
      for (const one of ['a', 'b']) $(`style-${one}`).setAttribute('aria-pressed', one === style);
      begin(steps, active);
    } catch (error) { console.error(error); say('That kit couldn\'t be loaded. Try again.', true); }
    busy = false;
  };

  $('lay-start').innerHTML = Object.keys(START).map((name) => `<option>${name}</option>`).join('');
  const start = async () => {
    try {
      let was;
      try { was = JSON.parse(localStorage.getItem(KEY)); } catch { /* Nothing was kept. */ }
      style = was?.style === 'b' ? 'b' : 'a';
      kit = await kitOf(style);
      $('style-a').setAttribute('aria-pressed', style === 'a');
      $('style-b').setAttribute('aria-pressed', style === 'b');
      view = new View($('lay-view'), { onFrame: (dt) => (state.on ? train?.step(dt) : false) });
      views.push(view);
      view.az = 2.2;
      view.el = 0.72;
      view.room = [0.84, view.canvas.clientHeight < 450 ? 0.58 : 0.72];
      marks = new Marks(view);
      train = new Train(view);
      view.repaint = pointed;
      view.onPick = (event) => {
        const area = view.canvas.getBoundingClientRect();
        const near = line.open.map((end, i) => {
          const [x, y] = view.screen(end.x + Math.cos(end.a) * 750, end.y + Math.sin(end.a) * 750, end.z + 90);
          return [Math.hypot(x - event.clientX + area.left, y - event.clientY + area.top), i];
        }).sort((a, b) => a[0] - b[0])[0];
        if (!near || near[0] > 44) return;
        line.active = near[1];
        pointed();
        palette();
        save();
        ready();
      };
      const steps = Array.isArray(was?.steps) && was.steps.every((one) => Array.isArray(one) && kit.byId.has(one[0])) && was.steps.length ? was.steps : Object.values(START)[0];
      begin(steps, was?.active);
      // For looking into it from outside.
      window.showcase = { get line() { return line; }, view, train, add: (...step) => { const why = line.add(step); if (!why) draw(false); return why; } };
    } catch (error) { console.error(error); say('The pieces couldn\'t be drawn in this browser.', true); }
  };
  $('lay-start').addEventListener('change', (e) => { if (line) begin(START[e.target.value]); });
  $('lay-undo').addEventListener('click', () => { if (!line) return; line.undo(); draw(true); ready(); });
  $('style-a').addEventListener('click', () => line && restyle('a'));
  $('style-b').addEventListener('click', () => line && restyle('b'));
  $('lay-groups').addEventListener('click', (e) => { const one = e.target.closest('[data-g]'); if (one) { group = one.dataset.g; palette(); $('lay-groups').querySelector('[aria-pressed=true]')?.focus(); } });
  $('lay-pal').addEventListener('click', (e) => {
    const one = e.target.closest('[data-id]');
    if (!one) return;
    const why = line.add([one.dataset.id, Number(one.dataset.side), line.active]);
    if (why) return say(why, true);
    draw(true);
    ready();
  });
  $('lay-in').addEventListener('click', () => view?.zoom(0.8));
  $('lay-out').addEventListener('click', () => view?.zoom(1.25));
  $('lay-fit').addEventListener('click', () => view?.fit());
  $('lay-copy').addEventListener('click', async (e) => {
    const text = line.placed.map(({ piece }, i) => `${i + 1}. ${kit.prefix} ${piece.name}${i && piece.aim ? ` (${piece.aim})` : ''}`).join('\n');
    try { await navigator.clipboard.writeText(text); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copying isn\'t allowed here'; }
    setTimeout(() => { e.target.textContent = 'Copy the list'; }, 1800);
  });
  start();
}

/* ---------- whole designs, and where a part fits ---------- */

const tools = read('tools');
tools.then((data) => {
  const { scenes, types } = data;
  const TABS = [
    ['one', 'Start: one smelter', 'One module of 14 parts', 'A smelter between a splitter and a merger, with belts, a power pole and three foundations.'],
    ['repeat', 'Repeat it 5 times', `${scenes.repeat.added} copies added, ${scenes.repeat.step / 100} m apart`, 'Their belts are joined, and each smelter is wired to its own pole. The program says: "Only 3 of 5 copies fit. The next one: This is outside the Blueprint Designer."'],
    ['tier', 'Upgrade to Mk.5 belts', `${scenes.tier.belts} belts are Mk.5 now, and ${scenes.tier.poles} poles Mk.2`, 'Joints and power lines stay as they were. It works for belts, lifts, pipes, pumps, power poles and wall outlets.'],
    ['recipe', 'Switch to copper', `${scenes.recipe.changed} smelters make Copper Ingots now`, 'Every machine of the kind changes at once, and leftover iron is taken out of its slots.'],
    ['mirror', 'Add a mirrored copy', '13 parts and a power line, turned over beside the original', 'The power pole stands on the other side in the copy, and the belts run the other way.'],
    ['refuse', 'Mirror two refineries', 'Nothing was changed', `The program says about the refineries: "${scenes.refuse.notes[0][1]}" You can go on without them.`],
    ['link+x0', 'Link check: one after the other', scenes['link+x0'].done, `${scenes['link+x0'].lines[0][1]}.`],
    ['link+y3', 'Link check: a quarter turn', scenes['link+y3'].done, `${scenes['link+y3'].lines[0][1]}. The other two mergers stay open, as each belt goes to the end that is best in line.`],
    ['link+x2', 'Link check: turned round', scenes['link+x2'].done, 'Belt ends are opposite each other, but items come out of both. So nothing would join.'],
  ];
  const view = new View($('tool-view'), { grid: 800 });
  views.push(view);
  view.az = 0.85;
  view.el = 0.62;
  const pick = (key, glide) => {
    const [, , title, text] = TABS.find(([one]) => one === key), scene = scenes[key];
    $('tool-tabs').innerHTML = TABS.map(([one, name]) => `<button data-t="${one}" aria-pressed="${one === key}">${name}</button>`).join('');
    $('tool-ans').innerHTML = `<b>${safe(title)}</b><p>${safe(text)}</p>`;
    view.show([...(key.startsWith('link') ? [{ parts: scenes.repeat.parts }] : []), { parts: scene.parts }], types, { margin: 1.06, glide });
  };
  $('tool-tabs').addEventListener('click', (e) => {
    const key = e.target.closest('[data-t]')?.dataset.t;
    if (!key) return;
    pick(key, true);
    $('tool-tabs').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
  });
  $('tool-in').addEventListener('click', () => view.zoom(0.8));
  $('tool-out').addEventListener('click', () => view.zoom(1.25));
  pick('repeat', false);
  view.pick = pick;

  /* Where a part fits */
  const HAND = [['ConstructorMk1', 'Constructor'], ['StorageContainerMk1', 'Storage Container'], ['Foundation_8x1_01', 'Foundation (1 m)']];
  const COLORS = ['#00d4ff', '#ffe100', '#ff7070'], WORDS = ['It fits', 'Allowed, with a warning', 'Refused'];
  const room = new View($('rule-view'), { grid: 800 });
  views.push(room);
  room.az = 0.7;
  room.el = 0.85;
  room.show([{ parts: scenes.host.parts }], types);
  const half = data.size.x / 200;
  room.points = [-half, half].flatMap((a) => [-half, half].flatMap((b) => [0, 6].map((up) => View.point(a, up, b))));
  room.frameOn(View.span([-data.size.x / 2, -data.size.y / 2, 0], [data.size.x / 2, data.size.y / 2, 300]), { fit: true, margin: 1.06, glide: false });
  room.edge(half);
  const ghost = new Ghost(room);
  let [part, turns, x, y] = [HAND[0][0], 0, 8, 1];
  const put = () => {
    const [px, py, pz, yaw, state, ...said] = data.place[part].rows[turns * 1225 + (y + 17) * 35 + x + 17];
    ghost.put(px, py, pz, yaw, COLORS[state]);
    $('rule-ans').innerHTML = `<b><span class="tag" style="background:${COLORS[state]}"></span>${WORDS[state]}</b><p>${said.length ? said.map((i) => data.msgs[i]).sort((a, b) => /allows it/.test(a) - /allows it/.test(b)).map(safe).join('<br>') : 'Nothing is in the way here.'}</p>`;
  };
  const take = (next) => {
    part = next;
    ghost.set(types[data.place[part].t]);
    $('rule-parts').innerHTML = HAND.map(([k, name]) => `<button data-p="${k}" aria-pressed="${k === part}">${name}</button>`).join('');
    put();
  };
  const near = (e) => {
    const spot = room.floorAt(e, 100);
    if (!spot) return;
    [x, y] = spot.map((value) => Math.max(-17, Math.min(17, Math.round(value / 100))));
    put();
  };
  room.onHover = near;
  room.onPick = near;
  room.onKey = (e) => {
    const by = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
    [x, y] = [x + by[0], y + by[1]].map((value) => Math.max(-17, Math.min(17, value)));
    put();
    return true;
  };
  $('rule-turn').addEventListener('click', () => { turns = (turns + 1) % 4; put(); });
  $('rule-parts').addEventListener('click', (e) => {
    const next = e.target.closest('[data-p]')?.dataset.p;
    if (!next) return;
    take(next);
    $('rule-parts').querySelector('[aria-pressed=true]').focus({ preventScroll: true });
  });
  take(part);
}).catch((error) => { console.error(error); $('tool-ans').textContent = 'These pictures can\'t be drawn in this browser.'; });

const repaint = () => views.forEach((view) => { view.paint(); view.repaint?.(); });
new MutationObserver(repaint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', repaint);
