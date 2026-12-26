import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { getParts } from '../../src/blueprint/io';
import { partLength } from '../../src/blueprint/costs';
import { PLATFORM_TRACK, swatchGroup, type SwatchGroup } from '../../src/blueprint/parts';
import type { Blueprint, SaveEntity, Transform, Vec3 } from '../../src/blueprint/types';
import { catalog, levelRailing, slopedRailings, type ItemAmount } from '../../src/catalog';
import { drawKind } from '../../src/editor/drawing';
import { changeMaterial, hasMaterial, inMaterial, materialOf } from '../../src/editor/materials';
import { elevatorParts, withStops } from '../../src/editor/elevators';
import { withFeet, type Foot } from '../../src/editor/feet';
import { add, multiply, yaw, yawOf } from '../../src/editor/math';
import { partName } from '../../src/editor/names';
import { componentOwners, isOccupied, isWire, makeTemplate, removeParts, takenAlong, throughFloor, wireOwners, type PartTemplate } from '../../src/editor/operations';
import { placePart } from '../../src/editor/onLine';
import { ELEVATOR_FLOOR } from '../../src/rules/limits';
import { FIRST_SWATCHES, paintPart, swatchName, swatchOf, takesPaint, withPaintOf, withSwatch } from '../../src/editor/paint';
import { isLeftHanded } from '../../src/editor/shapes';
import { withHand } from '../../src/editor/signals';
import { hangs, ownPole, poleSpot, signLaidFlat, signOnPole, signPoleOf, thickened } from '../../src/editor/signs';
import { insertInWire, placeInWire } from '../../src/editor/intoWire';
import { isFlatWall, placeOf, replacementFor, replacePart } from '../../src/editor/replace';
import { settle } from '../../src/editor/settle';
import { nearestTo, settingOf, tilted, turned, type Setting } from '../../src/editor/setting';
import {
  act, BUILD_MODES, buildModesFor, choose, current, DISMANTLE_MODES, hologramState, idOf, isAllowed, lineOf, modeGroup, newSession, quickWheel, Sweep,
  type Action, type Aim, type HandItem, type HologramState, type HotbarItem, type Mode, type QuickWheel, type Session,
} from '../../src/feel';
import {
  aside, guide, onSlope, outlines, placementOf, rollOnLine, rules, toPlacedParts, versionFor, type Guide, type Need, type Outline, type RulesContext,
} from '../../src/rules';
import { familyOf, isBeam, isFoundation, isLift, isSwitchControl, isTrack, isWire as isPowerLine } from '../../src/rules/families';
import { onFace } from '../../src/rules/snap';
import { ladderWays } from '../../src/rules/special';
import { groupsIn } from './groups';
import { flat } from './look';
import { isSwatchChoice, knownHotbars, knownSwatches, type NewSwatches } from './hotbars';
import { Kept } from './kept';
import { heightOver, Line, type LineAim, type LineLook } from './lines';
import { linesAt, type PoleLines } from './poles';
import { gameWords, needWords } from './reasons';
import { costOf, lookOf, type BlueprintInfo } from './screens';
import type { Calls, Changed, Host, Placed, Shapes } from './host';

/** A key or button. The menu itself is Unreal's, so it says which entry was chosen or pointed at. */
export type HandsAction =
  | Exclude<Action, { type: 'hotbarAssign' | 'sample' }>
  /** With empty hands and no item, a material in the slot goes on the other parts of the row. */
  | { type: 'hotbarAssign'; slot: number; item?: HotbarItem }
  /** Puts the parts of the hotbar's row in this material, where they come in it. */
  | { type: 'hotbarMaterial'; material: string }
  /** The swatch that new parts of a group get from now on. */
  | { type: 'newSwatch'; group: SwatchGroup; swatch: string }
  /** The game's options Sample Copy Settings and Sample Copy Customization. Both are on unless they are false. */
  | { type: 'sample'; settings?: boolean; colors?: boolean }
  | { type: 'choose'; item: HandItem }
  /** Empties the hands, for tools of another kind. */
  | { type: 'putAway' }
  /** The mouse button is let go. With the game's option One-Click Build that is the second click. */
  | { type: 'release' };

export interface HandsAim {
  /** Where the camera is, in cm, and the unit vector it looks along. */
  origin: number[];
  direction: number[];
  /** What the ray hits. Missing when nothing is in reach. */
  point?: number[];
  /** The way the surface faces there. */
  normal?: number[];
  part?: string;
  /** The way the camera faces, as a yaw in degrees. */
  heading: number;
  /** Ctrl is held: lines up with other parts, turns foundations in small steps and keeps lines straight. */
  fine?: boolean;
  /** Ctrl is held: marks every part pointed at for dismantling. */
  multi?: boolean;
  /** The game's option Automatic Clearance Separation: parts move out of each other's space without Ctrl too. */
  apart?: boolean;
  /** The game's option Controlled X Axis Rotation is off: looking up or down tilts a pipe support without Ctrl, and sets its height with it. */
  freeTilt?: boolean;
  /** The game's option Hologram Rotation Mode: turned with the player when it is taken, or all the time. */
  facing?: 'spawn' | 'always';
  /** Its Relative Rotation to Player in degrees: 0 for the side towards the player, 90 for the front. */
  offset?: number;
}

export interface HandsRequest {
  do: 'hands';
  action?: HandsAction;
  aim: HandsAim;
  /** Holograms that Unreal shows, by their place, and the feet under which it found the ground at another height. */
  feet?: { at: number[]; feet: Foot[] }[];
}

export interface HandsReply {
  is: 'hands';
  mode: Mode['kind'];
  tab?: 'build' | 'customize';
  /** The class path in hand. */
  type?: string;
  /** While the customizer's menu is open: the swatch that new parts of each group get. */
  newSwatches?: Record<SwatchGroup, string>;
  /** The file of the placed blueprint that was just picked with the middle button, to take in hand with `hold`. */
  blueprint?: string;
  /** Of the part in hand, or of the swatch or material. */
  name?: string;
  swatch?: string;
  locked: boolean;
  buildMode: number;
  buildModes: string[];
  /** True once a line or belt has its first end. */
  started: boolean;
  /** Of a line that has its first end, in cm. */
  length?: number;
  hint?: string;
  /** With a power line in hand: the lines at the pole, wall outlet or power tower that is pointed at. */
  pole?: PoleLines;
  /** Parts marked for dismantling, or the placed blueprints in the mode for those. `along` has the parts of these. */
  marked: string[];
  /** What comes down with the marked parts, or with the one pointed at: a sign's pole, an elevator's stops, a pole's power lines, a track's switch control. */
  along: string[];
  /** The dismantle filter leaves the part pointed at alone. */
  skips?: true;
  /** The middle click takes the placed blueprint that is pointed at in hand. */
  takesBlueprint?: true;
  /** The only kind that is dismantled or painted, or the name of the only blueprint. */
  onlyType?: string;
  /** While painting: the parts that already have the chosen swatch or material. */
  alike?: string[];
  /** Exactly what the next click places. */
  ghosts: Placed[];
  /** The placed part that the next click changes or replaces, which the ghost stands in for. */
  replaces?: string;
  state: HologramState;
  /** What the part in hand lines up with, while Ctrl is held. `kind` is that of its own connection, or `center`. */
  guides: { kind: Guide['kind']; line: number[] }[];
  /** The space that the hologram and the buildings near it take up, each as the place of a cube of 1 m. */
  clearance: { at: number[]; blocks: boolean }[];
  issues: string[];
  /** What the next click takes to build, also when it is blocked, or gives back when dismantling. */
  cost: ItemAmount[];
  /** Where the line being drawn can be clicked on next, as x, y, z, x, y, z and so on. */
  targets: number[];
  hotbar: number;
  slots: (Slot | null)[];
  message?: string;
  /** What the action did to the blueprint. Its shapes come before those below. */
  change?: Changed;
  /** Shapes for the ghosts, as in Change. One under a ghost's own id replaces the last. */
  shapes: Shapes;
}

/** A saved blueprint comes with what a menu shows of it. */
export type Slot = HotbarItem & Look;
type Look = Partial<Pick<BlueprintInfo, 'name' | 'icon' | 'color'>>;

export interface QuickRequest {
  do: 'quick';
  /** Shows the parts in this material instead of the one in hand. */
  material?: string;
}

/** `type` is what a hotbar item holds: a class path, or the id of a swatch or material. */
export type QuickReply = { is: 'quick'; groups: { type: string; name: string }[][] } & Omit<QuickWheel, 'groups'>;

/** How far away the game lets you build, in cm. */
const REACH = 10_000;
/** On the edge of a foundation a wall can only turn around, as the game's `mUse180RotationStep` says. */
const WALL_FLIP = 180;

const vector = ([x = 0, y = 0, z = 0]: number[]): Vec3 => ({ x, y, z });

/** `hotbars` is the file that the hotbar rows are kept in. The swatches for new parts are beside it. */
export const hands = (host: Host, hotbars: string): Calls<HandsReply | QuickReply> => {
  const own = new Hands(host, hotbars);
  return {
    hands: (request: HandsRequest) => own.handle(request),
    quick: ({ material }: QuickRequest) => own.quick(material),
  };
};

/** Leaves out the part that the hologram stands in for. */
const without = (context: RulesContext, part: string | undefined): RulesContext =>
  part === undefined ? context : { ...context, parts: context.parts.filter(({ id }) => id !== part) };

/** How long the picture of a blueprint in the hotbar is used, in ms, before its file is read again. */
const LOOK_LASTS = 3000;

/** Building from inside the designer. The same behaviour as src/editor/buildMode.ts, without a page. */
class Hands {
  private session: Session;
  private aim: HandsAim = { origin: [], direction: [], heading: 0 };
  private feet: NonNullable<HandsRequest['feet']> = [];
  /** Which way the player looked when they took what is in hand. */
  private takenAt = 0;
  /** The part picked with the middle button, with its own settings. */
  private sampled: PartTemplate[] = [];
  private shown: PartTemplate | undefined;
  /** Set while the part in hand is a belt, pipe, beam or other part drawn from end to end. */
  private line: Line | undefined;
  private lineLook: LineLook | undefined;
  /** Where the player pointed when the end of the line in hand was locked. */
  private lockedAim: LineAim | undefined;
  /** The mode last used for each kind of line, as its place in the list. */
  private readonly lineModes = new Map<string, number>();
  /** What a second click sets on the part in hand, and what it is now: its height or angle, and how far it tilts. */
  private setting: Setting | undefined;
  private value = 0;
  private tilt = 0;
  /** How far up the player looked at the first click, or with Ctrl since. Until the look leaves it, nothing tilts without Ctrl. */
  private levelLook?: number;
  /** How far the wheel has turned the upper stop of an elevator. */
  private turn = 0;
  /** The part in hand as the next click builds it. */
  private made: PartTemplate | undefined;
  /** The class it is built as. Splitters and mergers have another one on a lift. */
  private madeAs = '';
  /** The pole that a sign in hand gets here, as the next click builds it. The place of the hologram is then the pole's. */
  private pole: PartTemplate | undefined;
  /** The floor stops that an elevator in hand is built with. */
  private stop: PartTemplate | undefined;
  /** The placed floor stop that the one in hand turns. */
  private turned: SaveEntity | undefined;
  /** The placed part whose place the one in hand takes, and the design after that or why it can't. */
  private swap: { from: Blueprint; placed: SaveEntity; template: PartTemplate; isTurned: boolean; to?: Blueprint | string } | undefined;
  /** The power line that the pole in hand goes in, and the design after that. */
  private inWire: { wire: SaveEntity; to?: Blueprint } | undefined;
  /** The two lines that it makes of that one. */
  private halves: SaveEntity[] = [];
  /** Where a row of parts begins, or a part with a second click stands, once the first click has set it. */
  private rowStart: Transform | undefined;
  /** The blueprint the row was begun in. Undo or any other change ends the row. */
  private rowFrom: Blueprint | undefined;
  /** A pump or hypertube junction set on its pipe, which the wheel now turns around it until the next click. */
  private turning: { at: Transform; steps: number; blueprint: Blueprint } | undefined;
  /** Where the hologram stood when it was locked. */
  private anchor: Transform | undefined;
  /** What the part in hand can't be built without, and doesn't have where it is. */
  private missing: Need | undefined;
  /** Every place the next click puts the part in hand. */
  private row: Transform[] = [];
  private guides: Guide[] = [];
  private ghosts: Placed[] = [];
  private clearance: Outline[] = [];
  private state: HologramState = 'valid';
  private issues: string[] = [];
  private known: { blueprint: Blueprint; parts: Map<string, SaveEntity>; wires: Map<string, string[]>; controls: string[]; templates: Map<string, PartTemplate> } | undefined;
  private lost: { blueprint: Blueprint; key: string; controls: string[] } | undefined;
  private last: { aim: string; blueprint: Blueprint; reply: HandsReply } | undefined;
  private readonly sweeping = new Sweep();
  private readonly groups: ReturnType<typeof groupsIn>;
  private readonly hotbarFile: Kept<Session['hotbars']>;
  private readonly swatchFile: Kept<NewSwatches>;
  private newSwatches: NewSwatches;
  /** The saved blueprints in the hotbar, by file. */
  private readonly looks = new Map<string, { until: number; look?: Look }>();
  /** Templates with the swatch chosen for them. */
  private painted = new WeakMap<PartTemplate, PartTemplate>();
  /** Not sent yet. */
  private news: Pick<HandsReply, 'message' | 'change' | 'shapes' | 'blueprint'> = { shapes: {} };

  constructor(private readonly host: Host, hotbarFile: string) {
    this.groups = groupsIn(host);
    this.hotbarFile = new Kept(hotbarFile, knownHotbars);
    this.swatchFile = new Kept(join(dirname(hotbarFile), 'swatches.json'), knownSwatches);
    this.session = { ...newSession(), hotbars: this.hotbarFile.read() };
    this.newSwatches = this.swatchFile.read();
    host.watch((isOpened) => isOpened && this.reset());
  }

  /** For another blueprint. The hotbar stays. */
  private reset(): void {
    this.session = { ...this.session, mode: { kind: 'look' } };
    this.hold(undefined);
    this.sampled = [];
    this.last = undefined;
    this.news = { shapes: {} };
  }

  handle({ action, aim, feet = [] }: HandsRequest): HandsReply {
    const key = JSON.stringify(aim);
    // Most frames change nothing.
    if (!action && this.last?.aim === key && this.last.blueprint === this.host.blueprint) return this.last.reply;
    this.aim = aim;
    this.feet = feet;
    const { part } = this;
    if (part && aim.point) {
      const { x, y, z } = onFace({ ...part, id: part.instanceName }, vector(aim.point), aim.normal && vector(aim.normal));
      this.aim = { ...aim, point: [x, y, z] };
    }
    this.update();
    if (action) {
      const late = action.type.startsWith('hotbar') && this.hotbarFile.late();
      if (late) this.session = { ...this.session, hotbars: late };
      this.run(action);
      this.update();
    }
    const reply = this.describe();
    this.last = { aim: key, blueprint: this.host.blueprint, reply };
    const { news } = this;
    this.news = { shapes: {} };
    return { ...reply, ...news };
  }

  /** What the wheel of the quick switch offers. */
  quick(material?: string): QuickReply {
    const item = current(this.session.mode);
    const { groups, ...rest } = item ? quickWheel(item, this.isAvailable, material) : { groups: [] };
    const named = (entry: HandItem) => ({ type: idOf(entry), name: nameOf(entry) });
    return { is: 'quick', groups: groups.map((group) => group.map(named)), ...rest };
  }

  private readonly isAvailable = (typePath: string) => this.template(typePath) !== undefined;

  private lookup() {
    const blueprint = this.host.blueprint;
    if (this.known?.blueprint !== blueprint) {
      const parts = getParts(blueprint);
      const [owners, wires] = [componentOwners(blueprint), new Map<string, string[]>()];
      for (const part of parts) for (const owner of wireOwners(part, owners) ?? []) if (owner) wires.set(owner, [...(wires.get(owner) ?? []), part.instanceName]);
      this.known = {
        blueprint,
        parts: new Map(parts.map((part) => [part.instanceName, part])),
        // The power lines at each part.
        wires,
        controls: parts.filter(({ typePath }) => isSwitchControl(typePath)).map(({ instanceName }) => instanceName),
        templates: new Map(this.host.library.all(this.host.blueprint).map((template) => [template.typePath, this.asChosen(template)])),
      };
    }
    return this.known;
  }

  /** The part pointed at. One that was just removed may still be named. */
  private get part(): SaveEntity | undefined {
    const { parts } = this.lookup();
    const { part: id = '' } = this.aim;
    // The track of a train platform is a part of its own in the file, and not to the player.
    const part = [...(parts.get(id)?.typePath === PLATFORM_TRACK ? parts.values() : [])].find((one) => takenAlong(one).includes(id)) ?? parts.get(id);
    if (!part || !this.aim.point || familyOf(part.typePath) !== 'elevator') return part;
    // An elevator's walls are as far out as those of its stops, which are what the player sees there.
    const { z } = vector(this.aim.point);
    const isAt = (stop?: SaveEntity) => stop && z >= stop.transform.translation.z && z <= stop.transform.translation.z + ELEVATOR_FLOOR;
    return takenAlong(part).map((id) => parts.get(id)).find(isAt) ?? part;
  }

  /** What dismantling and painting work on: the part pointed at, or the placed blueprint that it came with. */
  private get target(): Aim['part'] {
    const { part, session: { mode } } = this;
    if (mode.kind !== 'dismantle' || !mode.whole) {
      // It only comes down with its tracks.
      if (!part || (mode.kind === 'dismantle' && isSwitchControl(part.typePath))) return undefined;
      return { id: part.instanceName, typePath: part.typePath };
    }
    const group = this.groups.with(part?.instanceName);
    return group && { id: group.id, typePath: group.name };
  }

  /** The file of the placed blueprint that is pointed at, while whole ones are dismantled. */
  private get wholeFile(): string | undefined {
    const { part, session: { mode } } = this;
    return mode.kind === 'dismantle' && mode.whole ? this.groups.with(part?.instanceName)?.path : undefined;
  }

  /** The parts that these ids of `target` stand for. */
  private partsOf(mode: Extract<Mode, { kind: 'dismantle' }>, ids: Iterable<string>): string[] {
    return mode.whole ? [...ids].flatMap((id) => [...(this.groups.get(id)?.parts.keys() ?? [])]) : [...ids];
  }

  private get lineAim(): LineAim {
    const { mode } = this.session;
    const nudge = mode.kind === 'build' ? mode.lock : undefined;
    if (!this.line || !nudge) return this.pointing;
    this.lockedAim ??= this.pointing;
    return { ...this.lockedAim, nudge };
  }

  private get pointing(): LineAim {
    const { origin, direction, point, normal, fine } = this.aim;
    return {
      ray: { origin: vector(origin), direction: vector(direction) },
      point: point && vector(point),
      part: this.part?.instanceName,
      normal: normal && vector(normal),
      fine,
    };
  }

  /** New parts have the swatch that the player chose for their group. */
  private asChosen(template: PartTemplate): PartTemplate {
    const swatch = this.newSwatches[swatchGroup(template.typePath)];
    if (!swatch) return template;
    const made = this.painted.get(template) ?? { ...template, part: withSwatch(template.part, swatch) };
    this.painted.set(template, made);
    return made;
  }

  private chooseSwatch(group: SwatchGroup, swatch: string): void {
    if (!isSwatchChoice(group, swatch)) return;
    const { [group]: _, ...others } = this.swatchFile.late() ?? this.newSwatches;
    // The game's own needs no choice. Some foundations start with a swatch of the same colors under another name.
    this.newSwatches = swatch === FIRST_SWATCHES[group] ? others : { ...others, [group]: swatch };
    this.painted = new WeakMap();
    this.known = undefined;
    try {
      this.swatchFile.write(this.newSwatches);
    } catch {
      this.news.message = "The swatch couldn't be saved. It works until you close the designer.";
    }
  }

  /** A row holds each part once, so one that it already has in this material stays the only one. */
  private changeRow(material: string): void {
    const { hotbars, hotbar } = this.session;
    const row = [...hotbars[hotbar]!];
    let changed = 0;
    for (const [slot, item] of row.entries()) {
      const typePath = item?.kind === 'part' ? inMaterial(item.typePath, material) : undefined;
      if (!typePath || !this.isAvailable(typePath) || row.some((other) => other && idOf(other) === typePath)) continue;
      row[slot] = { kind: 'part', typePath };
      changed++;
    }
    this.news.message = changed ? `Changed ${changed} ${changed > 1 ? 'parts' : 'part'} in the hotbar to ${material}.` : `Nothing in this row of the hotbar changes to ${material}.`;
    if (!changed) return;
    this.session = { ...this.session, hotbars: hotbars.map((bar, i) => (i === hotbar ? row : bar)) };
    this.keepHotbars(this.session.hotbars);
  }

  /** The slot of a blueprint looks empty while its file is away. */
  private inSlot(item: HotbarItem): Slot | null {
    if (item.kind !== 'blueprint') return item;
    let known = this.looks.get(item.id);
    if (!known || known.until < Date.now()) {
      const look = existsSync(item.id) ? { name: basename(item.id, '.sbp') } : undefined;
      known = { until: Date.now() + LOOK_LASTS, look };
      try {
        const { icon, color } = lookOf(readFileSync(`${item.id}cfg`));
        known.look = look && { ...look, icon, color };
      } catch {
        // The name is still useful. Taking it in hand says what is wrong.
      }
      this.looks.set(item.id, known);
    }
    return known.look ? { ...item, ...known.look } : null;
  }

  private template(typePath: string): PartTemplate | undefined {
    return this.sampled.find((sampled) => sampled.typePath === typePath) ?? this.lookup().templates.get(typePath);
  }

  private commit(next: Blueprint): void {
    if (next === this.host.blueprint) return;
    const change = this.host.commit(next);
    // Unreal takes the change first, so it needs the shapes that were made for the holograms of this same answer.
    this.news.change = { ...change, shapes: { ...this.news.shapes, ...change.shapes } };
  }

  private run(action: HandsAction): void {
    if (action.type === 'putAway') {
      this.hold(undefined);
      this.session = { ...this.session, mode: { kind: 'look' } };
      return;
    }
    if (action.type === 'choose') {
      this.hold(undefined);
      this.sampled = [];
      this.takenAt = this.aim.heading;
      this.session = choose(this.session, action.item);
      return;
    }
    if (action.type === 'newSwatch') return this.chooseSwatch(action.group, action.swatch);
    if (action.type === 'hotbarMaterial') return this.changeRow(action.material);
    if (action.type === 'hotbarAssign' && !action.item && this.session.mode.kind === 'look') {
      const inSlot = this.session.hotbars[this.session.hotbar]![action.slot];
      const material = inSlot && materialOf(idOf(inSlot));
      return material ? this.changeRow(material) : undefined;
    }
    if (action.type === 'release') {
      const isSetting = this.line ? this.line.isRaising : this.rowStart && this.setting;
      if (!isSetting) return;
      action = { type: 'primary' };
    }
    const blueprint = this.host.blueprint;
    const { mode } = this.session;
    let { part } = this;
    if (action.type === 'sample') {
      const path = this.wholeFile;
      if (path !== undefined) {
        this.session = { ...this.session, mode: { kind: 'look' } };
        this.news.blueprint = path;
        return;
      }
      // Tracks bring it, so nobody builds one alone.
      if (part && isSwitchControl(part.typePath)) return;
    }
    // The one that goes in hand is the one from the menu.
    if (action.type === 'sample' && part) part = { ...part, typePath: levelRailing(versionFor(part.typePath, false)) } as SaveEntity;
    if (action.type === 'rotate' && mode.kind === 'build') {
      // Turns are counted in whole steps of the part, so a small step is a part of one.
      const { type, steps } = action;
      const step = part && familyOf(mode.typePath) === 'wall' && isFoundation(part.typePath) ? WALL_FLIP : rules.rotationStep(mode.typePath, this.aim.fine);
      if (!this.swap) action = { type, steps: (steps * step) / rules.rotationStep(mode.typePath) };
    }
    if (action.type === 'sample' && part && !this.template(part.typePath)) {
      this.news.message = `${partName(part.typePath)} can't be placed by itself yet.`;
      return;
    }
    if (mode.kind === 'build') {
      if (this.line && this.draws(this.line, blueprint, action)) return;
      if (this.swap) {
        // It goes where the old one was. Only a wall can turn around there.
        if (action.type === 'rotate' && isFlatWall(this.swap.template.typePath) && action.steps % 2) this.swap = { ...this.swap, isTurned: !this.swap.isTurned, to: undefined };
        if (['rotate', 'nudge', 'toggleLock'].includes(action.type)) return;
      }
      const [target] = this.row;
      if (action.type === 'primary' && (!target || this.state === 'blocked')) return;
      if (this.turning) {
        if (action.type === 'rotate') this.turning.steps += action.steps;
        if (action.type === 'cancel') this.turning = undefined;
        if (['rotate', 'cancel', 'nudge', 'toggleLock', 'nextBuildMode'].includes(action.type)) return;
      } else if (action.type === 'primary' && target && rowMode(mode) === 0 && this.rolled(mode.typePath, target, 0)) {
        this.turning = { at: target, steps: 0, blueprint };
        return;
      }
      if (action.type === 'primary' && (rowMode(mode) > 0 || this.setting) && !this.rowStart) {
        this.rowStart = target;
        this.levelLook = this.lookPitch;
        this.rowFrom = blueprint;
        // The row sets out from here, so the pointer has to be free again.
        this.unlock();
        return;
      }
      if (action.type === 'cancel' && this.rowStart) {
        this.rowStart = undefined;
        return;
      }
      if (action.type === 'nextBuildMode') this.rowStart = undefined;
      if (this.rowStart && this.setting && action.type === 'rotate') {
        this.adjust(this.setting, action.steps, mode.typePath);
        return;
      }
      // Once a row has begun, its parts keep the direction and height of the first.
      if (this.rowStart && ['rotate', 'nudge', 'toggleLock'].includes(action.type)) return;
      // Nothing is shown to lock or move while pointing at the sky.
      if (!target && !this.line && ['nudge', 'toggleLock'].includes(action.type)) return;
      // A locked hologram keeps its place, so turning it turns the anchor.
      if (action.type === 'rotate' && this.anchor) {
        const turn = yaw(action.steps * rules.rotationStep(mode.typePath));
        this.anchor = { ...this.anchor, rotation: multiply(turn, this.anchor.rotation) };
      }
    }
    // The part itself is what the middle button picks, also from a blueprint.
    const aimed = action.type === 'sample' ? part && { id: part.instanceName, typePath: part.typePath } : this.target;
    const { session, effect } = act(this.session, action, {
      ...(aimed && { part: aimed }),
      ...(action.type === 'hotbarAssign' && { menuItem: action.item }),
      ...(mode.kind === 'build' && { buildModes: modeNames(mode.typePath).length }),
      ...(mode.kind === 'dismantle' && { buildModes: DISMANTLE_MODES.length }),
      heading: this.aim.heading,
      ...(this.anchor && { facing: yawOf(this.anchor.rotation) }),
      isAvailable: this.isAvailable,
    });
    // An empty slot leaves what is in hand as it is.
    const isTaken = ['hotbarUse', 'quickSwitch'].includes(action.type) && session !== this.session;
    if (session.hotbars !== this.session.hotbars) this.keepHotbars(session.hotbars);
    if (session.mode.kind === 'build' && (isTaken || mode.kind !== 'build' || session.mode.typePath !== mode.typePath)) this.takenAt = this.aim.heading;
    this.session = session;
    if (action.type === 'toggleFilter' && 'onlyType' in mode && mode.onlyType) this.news.message = 'The filter is off.';
    // Taking a part this way starts afresh, also when it is the same part.
    if (isTaken) this.anchor = this.rowStart = this.turning = undefined;
    if (action.type === 'sample' && part && mode.kind !== 'menu') {
      this.sampled = this.copiesOf(blueprint, part, action);
      // It comes in the build mode that it was built in (SampleBuildGunMode).
      const { mode: held } = this.session;
      if (held.kind === 'build' && isSignal(held.typePath)) {
        const buildMode = isLeftHanded(part) ? 1 : 0;
        this.session = { ...this.session, mode: { ...held, buildMode }, buildModes: { ...this.session.buildModes, [held.typePath]: buildMode } };
      }
    }
    // Anything else that puts a part in hand starts with a plain one.
    else if (isTaken || session.mode.kind === 'menu') this.sampled = [];
    if (session.mode.kind !== 'build') this.rowStart = undefined;
    if (effect?.type === 'place' && this.made) {
      this.rowStart = undefined;
      this.commit(this.row.reduce((result, at) => this.build(result, at), blueprint));
    }
    if (effect?.type === 'paint' && part) this.paint(blueprint, part, effect.swatch);
    if (effect?.type === 'dismantle' && mode.kind === 'dismantle') this.commit(removeParts(blueprint, new Set(this.partsOf(mode, effect.ids))));
  }

  /** What one click builds here, with its place. A sign brings its pole, and an elevator its stops. */
  private partsAt(at: Transform): [PartTemplate, Transform][] {
    const made = this.made!;
    if (this.pole) return [[this.pole, at], [made, this.signAt(at)]];
    if (this.stop) return elevatorParts(made, this.stop, at, this.value, this.turn);
    // A ladder that goes down has its foot at the other end.
    if (this.value < 0 && this.isLadder(made)) return [[made, { ...at, translation: add(at.translation, { x: 0, y: 0, z: this.value }) }]];
    return [[made, at]];
  }

  /** The ground that Unreal found under a part here. The pointer may have moved on since, and then it knows nothing of this place. */
  private feetAt(place: Transform): Foot[] {
    const numbers = flat(place);
    return this.feet.find(({ at }) => at.every((value, i) => Math.abs(value - numbers[i]!) < 0.01))?.feet ?? [];
  }

  private build(blueprint: Blueprint, at: Transform): Blueprint {
    const { turned, swap, inWire } = this;
    if (swap) return swap.to as Blueprint;
    if (inWire) return inWire.to!;
    if (turned) return { ...blueprint, objects: blueprint.objects.map((object) => (object === turned ? { ...turned, transform: at } as SaveEntity : object)) };
    const ids: string[] = [];
    for (const [template, place] of this.partsAt(at)) {
      const feet = this.feetAt(place);
      const added = placePart(blueprint, feet.length ? withFeet(template, feet) : template, place);
      blueprint = added.blueprint;
      ids.push(...added.ids);
    }
    const [first, ...others] = ids as [string, ...string[]];
    return this.pole ? ownPole(blueprint, others[0]!, first) : blueprint;
  }

  /** The wheel, once a part with a second click stands. Steps are whole ones of the part, as in `run`. */
  private adjust(setting: Setting, steps: number, typePath: string): void {
    const clicks = Math.round((steps * rules.rotationStep(typePath)) / rules.rotationStep(typePath, this.aim.fine));
    if (setting.by === 'wheel') this.value = turned(setting, this.value, clicks, this.aim.fine);
    else if (setting.turnsEnd) this.turn += steps * rules.rotationStep(typePath);
    else this.rowStart = { ...this.rowStart!, rotation: multiply(yaw(steps * rules.rotationStep(typePath)), this.rowStart!.rotation) };
  }

  private keepHotbars(hotbars: Session['hotbars']): void {
    try {
      this.hotbarFile.write(hotbars);
    } catch {
      this.news.message = "The hotbar couldn't be saved. It works until you close the designer.";
    }
  }

  /** A part with its settings and paint. Belts, pipes and wires are drawn anew, so they have none to copy. */
  private copiesOf(blueprint: Blueprint, part: SaveEntity, { settings = true, colors = true }: { settings?: boolean; colors?: boolean }): PartTemplate[] {
    const { templates } = this.lookup();
    const plain = templates.get(part.typePath);
    if (!plain || drawKind(plain) || (!settings && !colors)) return [];
    const copy = makeTemplate(blueprint, part.instanceName, true);
    // A splitter or merger is another part on a lift, and a railing on a ramp. The outputs have the same numbers there, so
    // it keeps its settings by those.
    const railing = levelRailing(copy.typePath);
    const versions = new Set([...[true, false].map((onLift) => versionFor(copy.typePath, onLift)), railing, ...slopedRailings(railing)]);
    versions.delete(copy.typePath);
    const kept = Object.fromEntries(Object.entries(copy.part.properties).filter(([name]) => SHARED.includes(name)));
    const others = [...versions].flatMap((typePath) => templates.get(typePath) ?? []);
    const copies = [copy, ...others.map((other) => ({ ...other, part: { ...other.part, properties: { ...other.part.properties, ...kept } } as SaveEntity }))];
    if (settings && colors) return copies;
    return copies.flatMap((copied) => {
      const clean = templates.get(copied.typePath);
      if (!clean) return [];
      const [from, to] = colors ? [copied, clean] : [clean, copied];
      return [{ ...to, part: withPaintOf(from.part, to.part) }];
    });
  }

  /** Gives the action to the line being drawn. Returns false if it means something else. */
  private draws(line: Line, blueprint: Blueprint, action: Action): boolean {
    if (action.type === 'primary') {
      const { blueprint: changed, message } = line.click(blueprint, this.lineAim, this.host.context());
      if (message) this.news.message = gameWords(message);
      else this.unlock();
      if (changed) this.commit(changed);
    } else if (action.type === 'rotate') line.rotate(action.steps);
    else if (action.type === 'cancel') {
      if (!line.back()) return false;
      this.unlock();
    }
    // Nothing is shown to lock while pointing at the sky.
    else if (action.type === 'nextBuildMode') this.stepLineMode(line, action.steps ?? 1);
    else return action.type === 'toggleLock' && !this.lineLook?.parts.length;
    return true;
  }

  private unlock(): void {
    const { mode } = this.session;
    if (mode.kind === 'build' && mode.lock) this.session = act(this.session, { type: 'toggleLock' }).session;
  }

  private stepLineMode(line: Line, steps: 1 | -1): void {
    const { modes = [], mode = '' } = this.lineLook ?? {};
    if (modes.length === 0) return;
    const forward = (steps + modes.length) % modes.length;
    for (let i = 0; i < forward; i++) line.nextMode();
    this.lineModes.set(modeGroup(this.shown!.typePath), (modes.indexOf(mode) + forward) % modes.length);
  }

  private paint(blueprint: Blueprint, part: SaveEntity, swatch: string): void {
    const material = materialOf(swatch);
    if (material) {
      const typePath = inMaterial(part.typePath, material);
      const template = typePath && this.template(typePath);
      if (template) this.commit(changeMaterial(blueprint, part.instanceName, template));
      else if (!hasMaterial(part.typePath, material))
        this.news.message = `${material} doesn't fit ${partName(part.typePath)}.`;
      return;
    }
    if (!takesPaint(part.typePath)) this.news.message = `${partName(part.typePath)} can't be painted.`;
    const painted = paintPart(blueprint, part.instanceName, swatch);
    if (painted === blueprint) return;
    this.commit(painted);
    this.news.message = `Painted with ${swatchName(swatch)}.`;
  }

  private hold(template: PartTemplate | undefined): void {
    if (template === this.shown) return;
    this.shown = template;
    this.anchor = this.rowStart = this.turning = undefined;
    this.pole = this.turned = this.swap = this.inWire = undefined;
    this.stop = template && familyOf(template.typePath) === 'elevator' ? this.template(FLOOR_STOP) : undefined;
    this.setting = template && settingOf(template.typePath);
    this.line = template && Line.for(template, [...this.lookup().templates.values()]);
    if (this.line && template) for (let left = this.lineModes.get(modeGroup(template.typePath)) ?? 0; left > 0; left--) this.line.nextMode();
  }

  /** Held Ctrl marks what the pointer comes across. */
  private sweep(): void {
    const { mode } = this.session;
    if (mode.kind !== 'dismantle') return;
    const next = this.sweeping.over(mode, this.aim.multi === true, this.host.blueprint, this.target);
    if (next === mode) return;
    this.session = { ...this.session, mode: next };
    this.dropMissingMarks();
  }

  /** Undo can take away a part that was marked. */
  private dropMissingMarks(): void {
    const { mode } = this.session;
    if (mode.kind !== 'dismantle') return;
    const { parts } = this.lookup();
    const marked = new Set([...mode.marked].filter((id) => (mode.whole ? this.groups.get(id) !== undefined : parts.has(id))));
    if (marked.size < mode.marked.size) this.session = { ...this.session, mode: { ...mode, marked } };
  }

  private update(): void {
    this.dropMissingMarks();
    this.sweep();
    const before = { parts: this.lineLook?.parts ?? [], ghosts: this.ghosts };
    this.lineLook = undefined;
    this.clearGhosts('valid', []);
    const { mode } = this.session;
    this.hold(mode.kind === 'build' ? this.template(mode.typePath) : undefined);
    if (mode.kind !== 'build' || !mode.lock) this.lockedAim = undefined;
    if (mode.kind !== 'build' || !this.shown) return;
    try {
      if (this.line) this.showLine(this.line, before);
      else this.showRow(mode, this.shown);
    } catch (error) {
      // A part that can't be shown must not hold back the answer, which may carry a change.
      console.error(error);
      this.clearGhosts('blocked', [error instanceof Error ? error.message : String(error)]);
    }
  }

  private clearGhosts(state: HologramState, issues: string[]): void {
    this.halves = [];
    this.row = [];
    this.guides = [];
    this.ghosts = [];
    this.clearance = [];
    this.state = state;
    this.issues = issues;
  }

  private showLine(line: Line, before: { parts: SaveEntity[]; ghosts: Placed[] }): void {
    const context = this.host.context();
    const look = line.look(this.host.blueprint, this.lineAim, context);
    this.lineLook = look;
    this.state = look.state;
    this.issues = look.message ? [look.message] : [];
    this.guides = look.guides;
    // The shape of the same part as last time was sent already.
    this.ghosts = look.parts.map((part, i) => (part === before.parts[i] && before.ghosts[i]) || this.ghost(part, i));
    this.clearance = outlines(toPlacedParts({ ...this.host.blueprint, objects: look.parts }), without(context, look.replaces));
  }

  private showRow(mode: Extract<Mode, { kind: 'build' }>, template: PartTemplate): void {
    const context = this.host.context();
    if (this.rowStart && this.rowFrom !== this.host.blueprint) this.rowStart = undefined;
    const { lock } = mode;
    if (!lock) this.anchor = undefined;
    if (this.turning?.blueprint !== this.host.blueprint) this.turning = undefined;
    if (!this.rowStart && !this.turning && !this.anchor) {
      this.swap = rowMode(mode) === 0 && !lock ? this.swapFor(mode.typePath) : undefined;
      this.madeAs = this.swap?.template.typePath ?? versionFor(mode.typePath, isLift(this.part?.typePath ?? ''));
    }
    const isPlaced = this.rowStart || this.turning || this.anchor;
    let wanted = isPlaced ? undefined : this.wanted(this.madeAs, mode.turns, context);
    const sloped = wanted && !this.swap && onSlope({ typePath: this.madeAs, transform: wanted }, context.parts);
    if (sloped) [this.madeAs, wanted] = [sloped.typePath, sloped.transform];
    const typePath = this.madeAs;
    if (typePath !== template.typePath) template = this.template(typePath) ?? template;
    if (isSignal(typePath)) template = withHand(template, this.swap ? isLeftHanded(this.swap.placed) : this.isLeft(typePath));
    this.made = template;
    const base = this.rowStart || this.turning ? undefined : (this.anchor ?? wanted);
    const pole = signPoleOf(typePath);
    // A row of signs has them all on poles of the usual height.
    const height = this.pole && settingOf(pole!.typePath);
    if (pole) this.setting = mode.buildMode === 0 ? height : undefined;
    if (this.pole && height) this.pole = this.setting ? this.set(height, this.pole) : height.save(this.pole, (this.value = height.start));
    else if (this.setting) this.made = this.set(this.setting, template);
    if (this.turning) {
      const { at, steps } = this.turning;
      this.row = [this.rolled(typePath, at, steps * rules.rotationStep(typePath)) ?? at];
    } else if (this.rowStart && this.setting) this.row = [this.rowStart];
    else if (this.rowStart) {
      const def = catalog.get(typePath);
      this.row = def ? lineOf(def, this.rowStart, this.lineAim.ray, REACH, mode.buildMode, this.pole && ['x']) : [this.rowStart];
    } else {
      if (lock) this.guides = [];
      if (lock) this.anchor = base;
      if (base) this.row = [lock ? { ...base, translation: add(base.translation, lock) } : base];
    }
    const next = this.row.flatMap((at) => this.partsAt(at))
      .map(([{ part }, transform], i) => throughFloor(this.host.blueprint, { ...part, transform, instanceName: `hologram-${i}` } as SaveEntity));
    const placing = next.map((part) => {
      const { instanceName: id, typePath, transform } = part;
      const height = this.heightOf(part);
      return { id, typePath, transform, ...(height && { height }) };
    });
    if (this.inWire && !this.lookup().parts.has(this.inWire.wire.instanceName)) this.inWire = undefined;
    const replaced = this.turned ?? this.swap?.placed ?? this.inWire?.wire;
    const around = without(context, replaced?.instanceName);
    const issues = rules.check(placing, around);
    this.clearance = outlines(placing, around);
    // Where it isn't on what it needs, its place means nothing, so there is no more to say about it.
    this.state = this.missing ? 'blocked' : hologramState(issues);
    this.issues = this.missing ? [needWords(this.missing)] : issues.map(({ message }) => message);
    if (this.swap) {
      this.swap.to ??= this.swapped(this.swap);
      if (typeof this.swap.to === 'string') [this.state, this.issues] = ['blocked', [this.swap.to]];
    }
    if (this.turned && this.row[0] && isOccupied(this.host.blueprint, typePath, this.row[0])) {
      this.state = 'blocked';
      this.issues = ['Invalid Placement - Floor Stop rotation is identical'];
    }
    if (this.inWire && this.row[0]) {
      const { blueprint } = this.host;
      const to = insertInWire(blueprint, this.inWire.wire, template, this.row[0]).blueprint;
      this.inWire.to = to;
      const old = new Set(blueprint.objects.map(({ instanceName }) => instanceName));
      this.halves = to.objects.filter((object): object is SaveEntity => isWire(object) && !old.has(object.instanceName));
      next.push(...this.halves);
    }
    const [first, ...others] = next;
    // An elevator's shaft leaves room for its stops, so it has to know them.
    const shown = this.stop && first && withStops({ ...this.host.blueprint, objects: next }, first.instanceName, others.map(({ instanceName }) => instanceName));
    this.ghosts = (shown?.objects as SaveEntity[] ?? next).map((part, i) => (isWire(part) ? this.ghost(part, i) : this.host.placed(part, this.news.shapes, shown)));
  }

  /** Of ladders and elevators, for the rules. */
  private heightOf({ typePath, properties }: SaveEntity): number | undefined {
    const family = familyOf(typePath);
    return family === 'ladder' ? this.setting!.heightAt!(this.value) : family === 'elevator' ? properties.mHeight?.value : undefined;
  }

  /** Whether a signal is in the build mode for the left side of the track. */
  private isLeft(typePath: string): boolean {
    const { mode } = this.session;
    return isSignal(typePath) && mode.kind === 'build' && mode.buildMode === 1;
  }

  private isLadder({ typePath }: PartTemplate): boolean {
    return familyOf(typePath) === 'ladder';
  }

  private signAt(pole: Transform): Transform {
    return signOnPole(signPoleOf(this.made!.typePath)!, pole, this.value);
  }

  /** The part as high as the player looks, or at the angle that the wheel has set. */
  private set(setting: Setting, template: PartTemplate): PartTemplate {
    if (!this.rowStart) [this.value, this.tilt, this.turn] = [setting.start, 0, 0];
    else if (setting.tilts && this.aim.freeTilt && !this.aim.fine) {
      if (this.levelLook !== undefined && Math.abs(this.lookPitch - this.levelLook) >= TILT / 2) this.levelLook = undefined;
      if (this.levelLook === undefined) this.tilt = this.tiltOf(this.rowStart);
    } else if (setting.tilts && this.aim.fine && !this.aim.freeTilt) this.tilt = this.tiltOf(this.rowStart);
    else if (setting.by === 'looking') {
      this.levelLook = this.lookPitch;
      const height = heightOver(this.rowStart.translation, this.lineAim.ray) - this.rowStart.translation.z;
      const ways = this.isLadder(template) ? ladderWays(this.rowStart, this.host.context().parts) : { up: true, down: true };
      const values = setting.values.filter((value) => value === setting.start || (value > 0 ? ways.up : ways.down));
      this.value = nearestTo({ ...setting, values }, hangs(this.rowStart) ? -height : height);
    }
    const made = setting.save(template, this.value);
    return this.tilt ? tilted(made, this.tilt) : made;
  }

  /** How far a pipe support tilts: as steep as the player looks, towards where they look. */
  private tiltOf({ rotation }: Transform): number {
    const { x, y } = this.lineAim.ray.direction;
    const facing = (yawOf(rotation) * Math.PI) / 180;
    const along = x * Math.cos(facing) + y * Math.sin(facing);
    return Math.round(this.lookPitch / TILT) * TILT * (along < -1e-6 ? -1 : 1) || 0;
  }

  /** How far up the player looks, in degrees. */
  private get lookPitch(): number {
    const { x, y, z } = this.lineAim.ray.direction;
    return (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI;
  }

  /** What the part in hand does to the one pointed at, when it takes that one's place. */
  private swapFor(typePath: string): Hands['swap'] {
    const { part: placed, swap } = this;
    const { blueprint } = this.host;
    if (!placed || !this.aim.point || !placementOf(typePath)) return undefined;
    const isSame = swap?.placed === placed && swap.from === blueprint;
    const template = this.template(replacementFor(blueprint, typePath, placed, this.aim.fine === true) ?? '');
    if (!template) return undefined;
    return isSame && swap.template === template ? swap : { from: blueprint, placed, template, isTurned: false };
  }

  private swapped({ from, placed, template, isTurned }: NonNullable<Hands['swap']>): Blueprint | string {
    try {
      return replacePart(from, placed, template, isTurned);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  private rolled(typePath: string, transform: Transform, degrees: number): Transform | undefined {
    return rollOnLine({ id: '', typePath, transform }, this.host.context().parts, degrees);
  }

  /** A line's shape goes by its name, and a real part may later get the name it has now. */
  private ghost(part: SaveEntity, i: number): Placed {
    return this.host.placed({ ...part, instanceName: `hologram-${i}` } as SaveEntity, this.news.shapes);
  }

  private wanted(typePath: string, turns: number, context: RulesContext): Transform | undefined {
    this.missing = this.pole = this.turned = this.inWire = undefined;
    if (!this.aim.point) return undefined;
    if (this.swap) return placeOf(this.swap.placed, this.swap.isTurned);
    const point = vector(this.aim.point);
    const pole = signPoleOf(typePath);
    const step = rules.rotationStep(typePath);
    const { facing, heading, offset = 0 } = this.aim;
    // On a wall, only the wheel turns things.
    const turn = turns * step + (facing && familyOf(typePath) !== 'wallMount' ? Math.round(((facing === 'always' ? heading : this.takenAt) + offset) / step) * step : 0);
    const spot = pole && poleSpot(point, this.part?.instanceName, turn, context, this.aim.normal && vector(this.aim.normal));
    if (pole && spot) {
      const template = this.template(pole.typePath);
      if (this.aim.fine || !template) return signLaidFlat(typePath, spot);
      this.pole = thickened(template, pole);
      return spot;
    }
    const shape = catalog.get(typePath)?.shape;
    const lift = shape && 'bounds' in shape ? -shape.bounds.min.z : 0;
    const transform: Transform = {
      translation: { ...point, z: point.z + lift },
      rotation: yaw(turn),
      scale3d: { x: 1, y: 1, z: 1 },
    };
    const { part } = this;
    if (part && familyOf(typePath) === 'elevatorStop' && part.typePath === typePath) {
      this.turned = part;
      const { rotation } = rules.snap({ id: part.instanceName, typePath, transform }, { ...context, hit: { point, partId: part.instanceName } });
      return { ...part.transform, rotation };
    }
    const inWire = part && isWire(part) ? placeInWire(this.host.blueprint, part, typePath, point, turn) : undefined;
    if (inWire) {
      this.inWire = { wire: part! };
      return inWire;
    }
    const { normal } = this.aim;
    const around = { ...context, hit: { point, ...(part && { partId: part.instanceName }), ...(normal && { normal: vector(normal) }) } };
    this.missing = rules.missingAt({ id: '', typePath, transform }, around);
    const snapped = rules.snap({ id: '', typePath, transform }, { ...around, fine: this.aim.fine && hasFine(typePath) });
    const guided = this.aim.fine && guide({ id: '', typePath, transform: snapped }, point, around);
    const clear = (this.aim.fine || this.aim.apart) && aside({ id: '', typePath, transform: guided ? guided.transform : snapped }, around, this.aim.fine === true);
    if (clear) this.missing = undefined;
    const found = clear || guided;
    if (!found) return this.isLeft(typePath) ? { ...snapped, rotation: multiply(snapped.rotation, yaw(180)) } : snapped;
    this.guides = found.guides;
    return found.transform;
  }

  /** The parts that the next click builds or takes away. */
  private atStake(mode: Mode): SaveEntity[] {
    if (mode.kind === 'build') return this.lineLook?.parts ?? (this.turned ? [] : [...this.row.flatMap((at) => this.partsAt(at)).map(([{ part }]) => part), ...this.halves]);
    if (mode.kind !== 'dismantle') return [];
    const { parts, wires } = this.lookup();
    const { target } = this;
    const chosen = this.partsOf(mode, mode.marked.size > 0 ? mode.marked : target && isAllowed(mode, target) ? [target.id] : []);
    const all = new Set(chosen.flatMap((id) => [id, ...takenAlong(parts.get(id)!)]).flatMap((id) => [id, ...(wires.get(id) ?? [])]));
    return [...new Set([...all, ...this.controlsLostWith([...all])])].flatMap((id) => parts.get(id) ?? []);
  }

  /** The switch controls that go when these parts do, because their tracks don't part any more. */
  private controlsLostWith(ids: string[]): string[] {
    const { blueprint, parts, controls } = this.lookup();
    if (controls.length === 0 || !ids.some((id) => isTrack(parts.get(id)?.typePath ?? ''))) return [];
    // The crosshair moves far more often than it finds something else.
    const key = ids.join();
    if (this.lost?.blueprint !== blueprint || this.lost.key !== key) {
      const left = new Set(settle(blueprint, removeParts(blueprint, new Set(ids))).objects.map(({ instanceName }) => instanceName));
      this.lost = { blueprint, key, controls: controls.filter((id) => !left.has(id)) };
    }
    return this.lost.controls;
  }

  private describe(): HandsReply {
    const { mode, hotbars, hotbar } = this.session;
    const { lineLook } = this;
    const isBuilding = mode.kind === 'build';
    const isWhole = mode.kind === 'dismantle' && mode.whole === true;
    const { target } = this;
    const atStake = this.atStake(mode);
    const length = lineLook?.started && lineLook.parts[0] && partLength(lineLook.parts[0]);
    const point = this.aim.point && vector(this.aim.point);
    const pole = isBuilding && lineLook && isPowerLine(mode.typePath) && this.part && point
      && linesAt(this.part, point, (this.lookup().wires.get(this.part.instanceName) ?? []).flatMap((id) => this.lookup().parts.get(id) ?? []));
    const replaces = lineLook?.replaces ?? (this.turned ?? this.swap?.placed ?? this.inWire?.wire)?.instanceName;
    const rowModes = isBuilding && !this.line ? modeNames(mode.typePath) : [];
    const hint = lineLook
      ? lineLook.hint
      : this.turning
        ? 'The wheel turns it around the pipe. Click to build it, right click goes back.'
        : this.rowStart && (this.setting ? hintFor(this.setting, this.value, this.aim.freeTilt) : 'Click where the line ends.');
    return {
      is: 'hands',
      mode: mode.kind,
      ...(mode.kind === 'menu' && { tab: mode.tab, ...(mode.tab === 'customize' && { newSwatches: { ...FIRST_SWATCHES, ...this.newSwatches } }) }),
      ...(isBuilding && { type: mode.typePath, name: nameOf({ kind: 'part', typePath: mode.typePath }) }),
      ...(mode.kind === 'customize' && {
        swatch: mode.swatch,
        name: nameOf({ kind: 'swatch', id: mode.swatch }),
        alike: [...this.lookup().parts.values()].filter((part) => looksLike(part, mode.swatch)).map((part) => part.instanceName),
      }),
      locked: isBuilding && mode.lock !== undefined,
      buildMode: isWhole ? 1 : lineLook ? Math.max(0, lineLook.modes.indexOf(lineLook.mode ?? '')) : isBuilding ? mode.buildMode : 0,
      buildModes: [...(mode.kind === 'dismantle' ? DISMANTLE_MODES : (lineLook?.modes ?? rowModes))],
      started: lineLook?.started ?? (this.rowStart ?? this.turning) !== undefined,
      ...(length && { length }),
      ...(hint && { hint }),
      ...(pole && { pole }),
      marked: mode.kind === 'dismantle' ? [...mode.marked] : [],
      along: [...new Set([...(mode.kind === 'dismantle' ? atStake.map(({ instanceName }) => instanceName) : []), ...(isWhole && target && isAllowed(mode, target) ? this.partsOf(mode, [target.id]) : [])])],
      ...(mode.kind === 'dismantle' && this.part && !(target && isAllowed(mode, target)) && { skips: true as const }),
      ...(this.wholeFile !== undefined && { takesBlueprint: true as const }),
      ...((mode.kind === 'dismantle' || mode.kind === 'customize') && mode.onlyType && { onlyType: mode.onlyType }),
      ghosts: this.ghosts,
      state: this.state,
      guides: this.guides.map(({ kind, from, to }) => ({ kind, line: [from, to].flatMap(({ x, y, z }) => [x, y, z]) })),
      clearance: this.clearance.map(({ transform: { translation: t, rotation: r, scale3d: s }, blocks }) => ({
        at: [t.x, t.y, t.z, r.x, r.y, r.z, r.w, s.x, s.y, s.z], blocks,
      })),
      issues: [...new Set(this.issues.map(gameWords))],
      cost: costOf(atStake),
      ...(replaces !== undefined && { replaces }),
      targets: (lineLook?.targets ?? []).flatMap(({ x, y, z }) => [x, y, z]),
      hotbar,
      slots: hotbars[hotbar]!.map((item) => (item ? this.inSlot(item) : null)),
      shapes: {},
    };
  }
}

/** What a splitter or merger takes along between the floor and a lift: its rules, priorities and paint. */
const SHARED = ['mSortRules', 'mInputPriorities', 'mCustomizationData', 'mColorSlot'];

const isSignal = (typePath: string): boolean => familyOf(typePath) === 'signal';
/** The sides of the track that a signal stands on. */
const SIDES = ['Right Side', 'Left Side'];
const modeNames = (typePath: string): readonly string[] =>
  isSignal(typePath) ? SIDES : BUILD_MODES.slice(0, buildModesFor(catalog.get(typePath)));
/** Which of BUILD_MODES it is in. Those of signals build no rows. */
const rowMode = ({ typePath, buildMode }: Extract<Mode, { kind: 'build' }>): number => (isSignal(typePath) ? 0 : buildMode);

/** Parts that Ctrl itself places another way. The others keep to the grid and line up with parts near them. */
const hasFine = (typePath: string): boolean => isFoundation(typePath) || isBeam(typePath);

/** The steps in which a pipe support tilts. Tilted ones in real saves stand at 22.5 degrees. */
const TILT = 22.5;

const FLOOR_STOP = '/Game/FactoryGame/Buildable/Factory/Elevator/Build_ElevatorFloorStop.Build_ElevatorFloorStop_C';

const hintFor = ({ by, tilts, turnsEnd, heightAt = (value) => value }: Setting, value: number, freeTilt?: boolean): string =>
  by === 'wheel'
    ? `Turn the wheel to set the angle, now ${value}°. Click to build.`
    : tilts && freeTilt
    ? `Look up or down to tilt it, or with Ctrl held to set the height, now ${heightAt(value) / 100} m. The wheel turns it. Click to build.`
    : `Look up or down to set the height, now ${heightAt(value) / 100} m. The wheel turns ${turnsEnd ? 'the other end' : 'it'}${tilts ? ', and Ctrl tilts it instead' : ''}. Click to build.`;

const nameOf = (item: HandItem): string =>
  item.kind === 'part' ? partName(item.typePath) : (materialOf(item.id) ?? swatchName(item.id));

/** Whether the part already has this swatch or material. */
function looksLike(part: SaveEntity, id: string): boolean {
  const material = materialOf(id);
  return material ? hasMaterial(part.typePath, material) : swatchOf(part) === id;
}
