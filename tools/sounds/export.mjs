// Writes the game's sounds for the Unreal designer to <models>/unreal/sounds: sounds.json and one .wav for each sound.
//   node export.mjs [folder]
// sounds.json has a list for each event of what it starts. db is the volume, cents the pitch, lowPass and highPass the
// game's own scale from 0 to 100, delay and fade are in ms, and a range is added at random each time.
// built has the event of each part that has another than the usual one when it is built, surfaces what each part is made of.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = fileURLToPath(new URL('.', import.meta.url));
const models = process.env.SATISFACTORY_MODELS;
if (!models || !process.env.SATISFACTORY_GAME) throw Error('Set SATISFACTORY_MODELS and SATISFACTORY_GAME. README.md says what they are.');
const to = process.argv[2] ?? join(models, 'unreal/sounds');
const run = (...a) => execFileSync(process.env.DOTNET ?? 'dotnet', [here + 'bin/v1/SoundExport.dll', ...a], { maxBuffer: 2 ** 30, encoding: 'utf8' });
const names = readFileSync(here + 'events.txt', 'utf8')
  .trim()
  .split(/\s+/);
const docs = run('hirc', 'Init', ...names)
  .split(/\r?\n(?=\{)/)
  .map((x) => JSON.parse(x));
const hash = (s) => {
  let h = 2166136261;
  for (const c of s.toLowerCase()) h = ((Math.imul(h, 16777619) >>> 0) ^ c.charCodeAt(0)) >>> 0;
  return h;
};
const init = docs.find((d) => +d.Header.SoundBankId === hash('Init'));
/** From which number on a switch has which case, for those that follow one. */
const limits = new Map(
  init.GlobalSettings.SwitchGroups.filter((g) => g.RtpcType === 'GameParameter').map((g) => [g.SwitchGroupId, g.GraphPoints.map((p) => [p.From, p.To])]),
);
const buses = new Map(init.Hierarchies.map((h) => [+h.Id, h.Data]));
const HAPTICS = hash('Haptics'),
  FOOT = hash('FootstepState'),
  SURFACE = hash('Footstep_Surface'),
  BOOTS = hash('Boots');
// The names of a switch's cases are only in the game as numbers.
// Surfaces have the names of the game's physical materials (PhysMat_...).
const surfaces =
  'Coral Metal Sand_Cracked Rock SAM Grass_High Tree Concrete_Foundations Moist Metal_Grate Pipes Panel Soil Solid_Foundation Grass Sand Water Glass Rock_Gravel Cement Gravel Snow'.split(
    ' ',
  );
const named = new Map([
  ...surfaces.flatMap((m) => [
    [hash('Surface_' + m), m],
    [hash('Surface_' + m.replace('_', '')), m],
  ]),
  [463272494, 'Metal_Grate'],
  [46250776, 'Default'],
  [hash('Walking'), 'Walking'],
  [hash('Sprinting'), 'Sprinting'],
  // The game sets these two by a number: BuildEffect_Size_RTPC and JumpPad_RTPC.
  ...['Low', 'Medium', 'High', 'Extreme'].map((n) => [hash(n), n]),
]);
const SPEED = 2240958409,
  RAIN = 674118214;
const prop = (b, i) => (b ?? []).find((p) => p.Id === i)?.Value ?? 0;
/** The volume of a bus and all it goes through, or undefined when it ends in a controller's motors. */
function bus(id) {
  let db = 0;
  for (; id; id = buses.get(id)?.OverrideBusId) {
    if (id === HAPTICS) return;
    const p = buses.get(id)?.Props;
    db += prop(p, 0) + prop(p, 4);
  }
  return db;
}
const used = new Set(),
  out = {},
  skipped = [];
for (const name of names) {
  const d = docs.find((d) => +d.Header.SoundBankId === hash(name));
  const by = new Map(d.Hierarchies.map((h) => [+h.Id, h]));
  const own = (h) => {
    const b = h.Data.BaseParams?.PropBundle ?? {};
    const r = (i) => {
      const x = b.PropRanges?.find((p) => p.Id === i);
      return x && (x.Min || x.Max) ? [x.Min, x.Max] : undefined;
    };
    return {
      db: prop(b.Props, 0) + prop(b.Props, 5) || undefined,
      cents: prop(b.Props, 1) || undefined,
      lowPass: prop(b.Props, 2) || undefined,
      highPass: prop(b.Props, 3) || undefined,
      dbRange: r(0),
      centsRange: r(1),
    };
  };
  const node = (id) => {
    const h = by.get(id);
    if (!h) throw Error(`${name}: ${id} is not in the bank`);
    const n = own(h),
      D = h.Data;
    if (h.Type === 'SoundSfxVoice') {
      if (D.Source.Plugin?.Type === 'Source') return { silence: true };
      used.add(D.Source.SourceId);
      const loop = (D.BaseParams.PropBundle.Props ?? []).some((p) => p.Id === 74 && p.Value === 0);
      return { ...n, play: D.Source.SourceId, loop: loop || undefined };
    }
    if (h.Type === 'RandomSequenceContainer') {
      const list = D.Playlist.map((p) => node(p.PlayId));
      const goesOn = /IsContinuous/.test(D.PlaylistFlags);
      return {
        ...n,
        [D.Mode === 'Random' ? 'random' : 'sequence']: list,
        ...(goesOn && { continues: true, times: D.LoopCount, gap: D.TransitionMode === 'Delay' ? D.TransitionTime : 0 }),
      };
    }
    if (h.Type === 'LayerContainer') return { ...n, all: D.ChildIds.map(node) };
    if (h.Type === 'SwitchContainer') {
      const g = D.GroupId;
      // The blade runners are equipment, which the designer has none of.
      const of = (p) => {
        const k = p.NodeIds.map(node);
        return k.length === 1 ? k[0] : { all: k };
      };
      if (g === FOOT) return { ...n, all: [of(D.SwitchPackages.find((p) => p.SwitchId === BOOTS))] };
      return {
        ...n,
        switch: g === SURFACE ? 'surface' : g === SPEED ? 'speed' : String(g),
        ...(g !== SPEED && limits.has(g) && { limits: limits.get(g).map(([from, to]) => [from, named.get(to) ?? String(to)]) }),
        otherwise: named.get(D.DefaultSwitch) ?? String(D.DefaultSwitch),
        cases: Object.fromEntries(D.SwitchPackages.filter((p) => p.NodeIds.length).map((p) => [named.get(p.SwitchId) ?? String(p.SwitchId), of(p)])),
      };
    }
    throw Error(`${name}: ${h.Type}`);
  };
  const event = [...by.values()].find((h) => h.Type === 'Event');
  out[name] = [];
  for (const a of event.Data.EventActionIds.map((a) => by.get(+a).Data)) {
    const props = a.PropBundle.Props;
    if (a.EventActionType === 'Stop') {
      out[name].push({ stop: a.ReferencedId, fade: prop(props, 59) || undefined });
      continue;
    }
    if (a.EventActionType !== 'Play') {
      skipped.push(`${name} ${a.EventActionType}`);
      continue;
    }
    let db = 0,
      cents = 0,
      to;
    for (let h = by.get(+by.get(+a.ReferencedId).Data.BaseParams.DirectParentId); h; h = by.get(+h.Data.BaseParams.DirectParentId)) {
      const n = own(h);
      db += n.db ?? 0;
      cents += n.cents ?? 0;
      to ??= h.Data.BaseParams.OverrideBusId || undefined;
    }
    if (by.get(+a.ReferencedId).Data.GroupId === RAIN) continue;
    to = by.get(+a.ReferencedId).Data.BaseParams.OverrideBusId || to;
    const through = bus(to);
    if (through === undefined) continue;
    out[name].push({
      id: a.ReferencedId,
      delay: prop(props, 58) || undefined,
      fade: prop(props, 59) || undefined,
      db: db + through || undefined,
      cents: cents || undefined,
      start: node(+a.ReferencedId),
    });
  }
}
mkdirSync(to, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), 'sounds-'));
run('media', temp, ...[...used].map(String));
const missing = [...used].filter((id) => !existsSync(join(temp, id + '.wem')));
for (const f of readdirSync(temp))
  execFileSync(join(models, 'export/.data/vgmstream-cli.exe'), ['-i', '-o', join(to, f.replace('.wem', '.wav')), join(temp, f)], { stdio: 'ignore' });
/** Sounds from all around (4 channels, of which the first two are the whole and left against right) become left and right. */
for (const id of used) {
  const file = join(to, id + '.wav');
  const from = existsSync(file) ? readFileSync(file) : undefined;
  if (from?.readUInt16LE(22) !== 4) continue;
  const count = Math.floor((from.length - 44) / 8);
  const both = Buffer.concat([from.subarray(0, 44), Buffer.alloc(count * 4)]);
  for (let i = 0; i < count; i++) {
    const whole = from.readInt16LE(44 + i * 8);
    const side = from.readInt16LE(46 + i * 8);
    both.writeInt16LE(Math.trunc((whole + side) / 2), 44 + i * 4);
    both.writeInt16LE(Math.trunc((whole - side) / 2), 46 + i * 4);
  }
  both.writeUInt32LE(both.length - 8, 4);
  both.writeUInt16LE(2, 22);
  both.writeUInt32LE(from.readUInt32LE(24) * 4, 28);
  both.writeUInt16LE(4, 32);
  both.writeUInt32LE(count * 4, 40);
  writeFileSync(file, both);
}
const last = (p) => p.split('.').pop();
const built = Object.fromEntries(
  run('built', 'Play_F_Construction_ConveyorBelt', 'Play_F_PowerPole_Placement')
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(' '))
    .map(([p, e]) => [last(p), e]),
);
// A wire has its sound in its build effect, BP_BuildEffect_Wire.
for (const w of ['Build_PowerLine_C', 'Build_XmassLightsLine_C']) built[w] = 'Play_F_PowerConnection';
const { parts } = JSON.parse(readFileSync(join(models, 'unreal/parts.json'), 'utf8'));
writeFileSync(join(temp, 'meshes.txt'), [...new Set(Object.values(parts).flatMap((p) => (p.draws ?? []).map((d) => d.mesh)))].join('\n'));
// The game has one kind of surface for both materials of foundations.
const made = new Map(
  run('physical', join(temp, 'meshes.txt'))
    .trim()
    .split(/\r?\n/)
    .map((l) => l.split(' '))
    .map(([m, body, own]) => [
      m,
      [body, ...(own ?? '').split(',')]
        .find((x) => x.startsWith('PhysMat_'))
        ?.slice(8)
        .replace('Concrete_Foundations', 'Solid_Foundation'),
    ]),
);
const madeOf = Object.fromEntries(
  Object.entries(parts)
    .map(([p, v]) => [last(p), (v.draws ?? []).map((d) => made.get(d.mesh)).find(Boolean)])
    .filter(([, m]) => m),
);
rmSync(temp, { recursive: true });
writeFileSync(join(to, 'sounds.json'), JSON.stringify({ events: out, built, surfaces: madeOf }, null, 1));
console.log(`${names.length} events, ${used.size} sounds, missing: ${missing.join(' ') || 'none'}, left out: ${skipped.join(', ') || 'nothing'}`);
