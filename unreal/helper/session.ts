import { mkdirSync, writeFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { BlueprintFolder, isPlainName } from '../../desktop/blueprints';
import { blueprintIO, getParts } from '../../src/blueprint/io';
import type { Blueprint, BlueprintFiles, SaveEntity, Transform, Vec3 } from '../../src/blueprint/types';
import { catalog } from '../../src/catalog';
import { PartLibrary } from '../../src/editor/library';
import { yaw } from '../../src/editor/math';
import { partName } from '../../src/editor/names';
import { placePart } from '../../src/editor/onLine';
import { hasSoundPlaces, removeParts } from '../../src/editor/operations';
import { allowed } from '../../src/editor/settle';
import { liftEnds, type Find } from '../../src/editor/pieces';
import { geometryKey } from '../../src/editor/shapes';
import { hologramState, type HologramState } from '../../src/feel/hologram';
import { designerSize, onSlope, rules, toPlacedParts, type RulesContext } from '../../src/rules';
import { isSwitchControl } from '../../src/rules/families';
import { deleting, fileKey, type DeletingReply, type DeletingRequest } from './deleting';
import { design, type DesignReply, type DesignRequest } from './design';
import type { Calls, Change, Changed, Host, Opened, Placed, Shapes, Status, Told } from './host';
import { labelsOf, list, Looks, stateOf } from './look';
import { hands, type HandsReply, type HandsRequest, type QuickReply, type QuickRequest } from './hands';
import { marker, type Marked } from './marks';
import { area, type AreaRequest } from './area';
import { isArea } from './room';
import { linking, type LinkReply, type LinkRequest } from './linking';
import { Recovery } from './recovery';
import { machines, type MachineReply, type MachineRequest } from './machines';
import { stamp, type StampReply, type StampRequest } from './stamp';
import { railkit, type KitReply, type KitRequest } from './railkit';
import { ride, type RideReply } from './ride';
import { forGame, whyNotSaved } from './saving';
import { costOf, screens, type ScreenReply, type ScreenRequest } from './screens';

export type { Change, Placed } from './host';

export type Request =
  | { do: 'open'; path: string }
  | { do: 'aim'; type: string; turns: number; point: number[]; part?: string; fine?: boolean }
  | { do: 'place' }
  | { do: 'remove'; ids: string[] }
  | { do: 'clear' }
  | { do: 'undo' }
  | { do: 'redo' }
  | { do: 'save'; path: string; replace?: boolean }
  /** Opens the unsaved work that was left behind when the program last ended. */
  | { do: 'recover' }
  /** The player doesn't want the unsaved changes, so they aren't brought back at the next start. */
  | { do: 'forget' }
  | DeletingRequest
  | HandsRequest
  | QuickRequest
  | DesignRequest
  | StampRequest
  | LinkRequest
  | AreaRequest
  | MachineRequest
  | { do: 'ride' }
  | KitRequest
  | ScreenRequest;

export type Reply =
  | Opened
  | Changed
  | { is: 'aimed'; type: string; name: string; ghosts: Placed[]; state: HologramState; shapes: Shapes }
  | ({ is: 'saved'; path: string } & Status)
  | { is: 'exists'; path: string }
  /** There was nothing to bring back, or `message` says why not. */
  | { is: 'nothing'; message?: string }
  | DeletingReply
  | (HandsReply & Marked)
  | QuickReply
  | DesignReply
  | StampReply
  | LinkReply
  | MachineReply
  | RideReply
  | KitReply
  | ScreenReply;

/** Blueprints from before the header had a size were all made in the Mk.1. */
const roomOf = ({ header }: Blueprint): Vec3 => designerSize(header.designerDimension ?? { x: 4, y: 4, z: 4 });

/** The game keeps one folder here for each world. */
const GAME_BLUEPRINTS = join(process.env.LOCALAPPDATA ?? homedir(), 'FactoryGame', 'Saved', 'SaveGames', 'blueprints');

interface Step {
  from: Blueprint;
  to: Blueprint;
  /** What Unreal had selected before and after, where the call said so. */
  before?: string[] | undefined;
  after?: string[] | undefined;
}

/** One open blueprint. The same reading, rules and editing code as the web editor. */
export class Session implements Host {
  readonly library = new PartLibrary();
  private current: Blueprint | undefined;
  /** The blueprint as it was opened or last saved. */
  private saved: Blueprint | undefined;
  /** The file it came from, or was last saved to. */
  private path = '';
  /** It was saved to `path`, now or before it was brought back. */
  private isOwn = false;
  private readonly recovery: Recovery;
  /** What it is called now. Saving under another name is no edit, so the blueprint itself keeps the old one. */
  name = '';
  /** When the files that may be replaced last changed: those saved here, or that the player was told about. */
  private readonly seen = new Map<string, number>();
  private past: Step[] = [];
  private future: Step[] = [];
  private watchers: ((isOpened: boolean) => void)[] = [];
  private readonly looks: Looks;
  /** What the last aim showed, so that a click places exactly that. */
  private aimed: { type: string; transform: Transform; state: HologramState } | undefined;
  private readonly calls: Calls<Reply>;

  private readonly closing = new AbortController();
  constructor(private readonly backups: string, gameBlueprints = GAME_BLUEPRINTS, modelsFolder?: string) {
    this.looks = new Looks(modelsFolder);
    this.library.learnSamples();
    this.recovery = new Recovery(join(dirname(backups), 'recovery'), () =>
      this.current && this.isChanged ? { blueprint: this.withParts(), name: this.name, path: this.path, isSaved: this.isOwn } : undefined);
    this.watch(() => (this.aimed = undefined));
    this.watch((isOpened) => this.recovery.changed(isOpened));
    const { hands: hold, ...held } = hands(this, join(dirname(this.backups), 'hotbars.json'));
    const mark = marker(this, modelsFolder);
    this.calls = {
      open: ({ path }: { path: string }) => this.open(path),
      save: ({ path, replace = false }: { path: string; replace?: boolean }) => this.save(path, replace),
      recover: () => this.recover(),
      forget: () => this.forget(),
      aim: (request) => this.aim(request),
      place: () => this.place(),
      remove: ({ ids }: { ids: string[] }) => this.commit(removeParts(this.blueprint, new Set(ids))),
      clear: () => this.clear(),
      undo: () => this.step(this.past, this.future, ({ from, before }) => [from, before]),
      redo: () => this.step(this.future, this.past, ({ to, after }) => [to, after]),
      ...deleting(gameBlueprints, (path) => this.lose(path)),
      hands: (request: HandsRequest) => mark(hold!(request) as HandsReply),
      ...(held as Calls<QuickReply>),
      ...design(this),
      ...stamp(this),
      ...linking(this),
      ...area(this, join(dirname(this.backups), 'area.json')),
      ...machines(this),
      ...ride(this),
      ...railkit(this, this.backups),
      ...screens(this, gameBlueprints, join(dirname(this.backups), 'categories.json'), this.closing.signal),
    };
  }

  /** Keeps unsaved work for the next time, and stops what still runs for the screens. */
  close(): void {
    this.closing.abort();
    this.recovery.close();
  }

  async handle(request: Request): Promise<Reply> {
    const call = Object.hasOwn(this.calls, request.do) ? this.calls[request.do] : undefined;
    if (!call) throw new Error(`Unknown request: ${JSON.stringify(request)}`);
    return call(request);
  }

  get blueprint(): Blueprint {
    if (!this.current) throw new Error('No blueprint is open.');
    return this.current;
  }
  get isOpen(): boolean {
    return this.current !== undefined;
  }
  get isChanged(): boolean {
    // The open area keeps itself.
    return this.current !== this.saved && !(this.current && isArea(this.current));
  }

  rename(name: string): void {
    if (this.path || name === this.name) return;
    this.name = name;
    this.recovery.changed();
  }

  watch(callback: (isOpened: boolean) => void): void {
    this.watchers.push(callback);
  }

  start(blueprint: Blueprint, path = '', isSaved = true): Opened {
    this.current = blueprint;
    this.saved = isSaved ? blueprint : undefined;
    this.path = path;
    this.isOwn = false;
    this.name = blueprint.name;
    this.past = [];
    this.future = [];
    this.looks.reset();
    this.tell(true);
    return {
      is: 'opened', name: blueprint.name, path, room: this.room(),
      ...this.difference(undefined, blueprint), ...this.status(),
    };
  }

  commit(edited: Blueprint, { from, ...told }: Told & { from?: string[] } = {}): Changed {
    const old = this.blueprint;
    const next = allowed(old, edited);
    if (next === old) return { ...this.show(old), ...told };
    if (isArea(old) !== isArea(next)) throw new Error('The open area has no size to choose.');
    this.past.push({ from: old, to: next, before: from, after: told.selected });
    this.future = [];
    const change = this.show(next);
    const ids = new Set(change.added.map(({ id }) => id));
    for (const id of change.removed) ids.delete(id);
    const cost = costOf(getParts(next).filter(({ instanceName }) => ids.has(instanceName)));
    return { ...change, ...(cost.length > 0 && { cost }), ...told };
  }

  /** The open blueprint, or how it was when it still had parts. An empty one is no work to bring back after a crash, but what was in it is. */
  private withParts(): Blueprint {
    const hasParts = ({ objects }: Blueprint) => objects.length > 0;
    return hasParts(this.blueprint) ? this.blueprint : [...this.past].reverse().find(({ from }) => hasParts(from))?.from ?? this.blueprint;
  }

  private clear(): Changed {
    const ids = getParts(this.blueprint).map(({ instanceName }) => instanceName);
    if (ids.length === 0) throw new Error('There are no parts to remove.');
    if (this.isChanged) this.backUp();
    return this.commit(removeParts(this.blueprint, new Set(ids)), { message: 'Removed all parts. Undo brings them back.' });
  }

  /** Beside the backups of files that were replaced. Undo has it too, but only until the program ends. */
  private backUp(): void {
    const name = isPlainName(this.name) ? this.name : 'New blueprint';
    const folder = join(this.backups, this.path ? basename(dirname(this.path)) : 'Never saved', name, new Date().toISOString().replace(/[:.]/g, '-'));
    try {
      const { sbp, sbpcfg } = forGame(this.blueprint);
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, `${name}.sbp`), sbp, { flush: true });
      writeFileSync(join(folder, `${name}.sbpcfg`), sbpcfg, { flush: true });
    } catch (error) {
      console.error(error);
      throw new Error("A copy of the parts couldn't be kept, so they weren't removed.");
    }
  }

  private step(
    source: Step[], target: Step[], goal: (step: Step) => [Blueprint, string[] | undefined],
  ): Changed {
    const step = source.pop();
    if (!step) return this.show(this.blueprint);
    target.push(step);
    const [blueprint, selected] = goal(step);
    return { ...this.show(blueprint), ...(selected && { selected }), isReplay: true };
  }

  /** Makes this the open blueprint, and says how it differs from the last one. */
  private show(next: Blueprint): Changed {
    const old = this.blueprint;
    const oldRoom = this.room();
    this.current = next;
    if (next !== old) this.tell();
    const room = this.room();
    return {
      is: 'changed',
      ...this.difference(old, next),
      ...this.status(),
      ...(room.some((side, i) => side !== oldRoom[i]) && { room }),
    };
  }

  private tell(isOpened = false): void {
    for (const callback of this.watchers) callback(isOpened);
  }

  private status(): Status {
    return { canUndo: this.past.length > 0, canRedo: this.future.length > 0, isChanged: this.isChanged };
  }

  private room(): number[] {
    return list(roomOf(this.blueprint));
  }

  async read(path: string): Promise<Blueprint> {
    const { folder, world, name } = this.locate(path);
    try {
      return blueprintIO.read(await folder.read(world, name));
    } catch (error) {
      console.error(error);
      const isMissing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      throw new Error(isMissing ? `"${name}" isn't there, or its .sbpcfg file is missing.` : `"${name}" couldn't be read safely, so it wasn't opened.`);
    }
  }

  private async open(path: string): Promise<Opened> {
    const blueprint = await this.read(path);
    this.library.learn(blueprint);
    return this.start(blueprint, path);
  }

  private recover(): Reply {
    const found = this.recovery.find();
    if (!found?.work) return { is: 'nothing', ...(found && { message: found.message }) };
    const { blueprint, path, isSaved } = found.work;
    this.library.learn(blueprint);
    const opened = this.start(blueprint, path, false);
    this.isOwn = isSaved;
    return { ...opened, message: found.message, ...(isSaved && { savePath: path }) };
  }

  private forget(): Reply {
    this.recovery.forget();
    return { is: 'nothing' };
  }

  private async save(path: string, replace: boolean): Promise<Reply> {
    const { blueprint } = this;
    if (isArea(blueprint)) throw new Error("The open area is only for trying blueprints out, so it isn't saved as one. It comes back as it is.");
    const { folder, world, name } = this.locate(path);
    // The game doesn't save a blueprint without buildings either.
    if (getParts(blueprint).length === 0) throw new Error('There are no parts to save yet.');
    const files = this.write(name);
    const file = fileKey(path);
    const seen = this.seen.get(file);
    const saved = await folder
      .save(world, files, !replace ? 'never' : seen === undefined ? 'always' : { modified: seen })
      .catch((error) => {
        console.error(error);
        throw new Error(whyNotSaved(error));
      });
    if (saved === 'tooLong') throw new Error('Windows allows no path that long.');
    if (saved === 'exists') {
      const info = await stat(path).catch(() => undefined);
      if (info) this.seen.set(file, info.mtimeMs);
      return { is: 'exists', path };
    }
    this.seen.set(file, saved.modified);
    this.saved = blueprint;
    this.name = name;
    this.path = path;
    this.isOwn = true;
    this.recovery.changed();
    return { is: 'saved', path, ...this.status() };
  }

  /** A file is gone. What was opened from it or saved to it has no other copy now, so it is unsaved work again. */
  private lose(path: string): boolean {
    if (!this.current || !this.path || fileKey(this.path) !== fileKey(path)) return false;
    // `seen` keeps the old time, so another file that takes the name isn't replaced without a question.
    this.saved = undefined;
    this.recovery.changed();
    return true;
  }

  private write(name: string): BlueprintFiles {
    const { blueprint } = this;
    if (!hasSoundPlaces(blueprint)) throw new Error('Some parts are too far away to save. Undo the last move, or remove them.');
    const files = { ...forGame(blueprint), name };
    // Reading the result back first keeps a broken file from ever reaching the game.
    if (blueprintIO.read(files).objects.length !== blueprint.objects.length) throw new Error('Some parts went missing, so nothing was saved.');
    return files;
  }

  private locate(path: string) {
    if (!/\.sbp$/i.test(path)) throw new Error(`Not a blueprint: ${path}`);
    const world = dirname(path);
    return { folder: new BlueprintFolder(dirname(world), this.backups), world: basename(world), name: basename(path).slice(0, -4) };
  }

  context(): RulesContext {
    return { parts: toPlacedParts(this.blueprint), catalog, designerSize: roomOf(this.blueprint) };
  }

  private place(): Changed {
    const { aimed } = this;
    if (!aimed || aimed.state === 'blocked') throw new Error("That part can't go there.");
    return this.commit(placePart(this.blueprint, this.template(aimed.type), aimed.transform).blueprint);
  }

  private template(type: string) {
    const template = this.library.all(this.blueprint).find(({ typePath }) => typePath === type);
    if (!template || !geometryKey(template.part)) throw new Error(`${partName(type)} can't be placed here.`);
    return template;
  }

  private aim({ type, turns, point: [x = 0, y = 0, z = 0], part, fine }: Extract<Request, { do: 'aim' }>): Reply {
    const shape = catalog.get(type)?.shape;
    const lift = shape && 'bounds' in shape ? -shape.bounds.min.z : 0;
    const wanted: Transform = {
      translation: { x, y, z: z + lift },
      rotation: yaw(turns * rules.rotationStep(type)),
      scale3d: { x: 1, y: 1, z: 1 },
    };
    const context = this.context();
    const hit = { point: { x, y, z }, ...(part && { partId: part }) };
    const snapped = rules.snap({ id: '', typePath: type, transform: wanted }, { ...context, hit, fine });
    const { typePath, transform } = onSlope({ typePath: type, transform: snapped }, context.parts) ?? { typePath: type, transform: snapped };
    const template = this.template(typePath);
    const state = hologramState(rules.check([{ id: '', typePath, transform }], context));
    this.aimed = { type: typePath, transform, state };
    const shapes: Shapes = {};
    const ghosts = [this.looks.placed({ ...template.part, transform } as SaveEntity, shapes)];
    return { is: 'aimed', type, name: partName(type), ghosts, state, shapes };
  }

  placed(part: SaveEntity, into: Shapes, blueprint = this.current): Placed {
    return this.looks.placed(part, into, blueprint && finder(blueprint));
  }

  /** Edits copy what they change, so a part that is the same object looks the same, unless it is a lift, an elevator or a railway switch. */
  private difference(before: Blueprint | undefined, after: Blueprint): Change {
    const [olds, news] = [before ? getParts(before) : [], getParts(after)];
    const old = new Set(olds);
    const isSame = (part: SaveEntity) =>
      old.has(part) && !(part.properties.mTopTransform && before && !sameEnds(part, before, after))
      && !(part.properties.mFloorStopInfos && before && !sameLabels(part, before, after))
      && !(isSwitchControl(part.typePath) && before && !sameArrow(part, before, after));
    const kept = new Set(news.filter(isSame));
    const shapes: Shapes = {};
    return {
      removed: olds.filter((part) => !kept.has(part)).map((part) => part.instanceName),
      added: news.filter((part) => !kept.has(part)).map((part) => this.looks.placed(part, shapes, finder(after))),
      shapes,
    };
  }
}

const finders = new WeakMap<Blueprint, Find>();
/** Looks up objects by name. Blueprints never change, so each is listed once, and only when asked. */
function finder(blueprint: Blueprint): Find {
  let find = finders.get(blueprint);
  if (!find) {
    let objects: Map<string, ReturnType<Find>> | undefined;
    find = (name) => (objects ??= new Map(blueprint.objects.map((object) => [object.instanceName, object]))).get(name);
    finders.set(blueprint, find);
  }
  return find;
}

/** A lift looks different once something is joined to it. */
const sameEnds = (lift: SaveEntity, before: Blueprint, after: Blueprint): boolean =>
  before === after || JSON.stringify(liftEnds(lift, finder(before))) === JSON.stringify(liftEnds(lift, finder(after)));

/** A railway switch shows how many tracks part there, which are parts of their own. */
const sameArrow = (control: SaveEntity, before: Blueprint, after: Blueprint): boolean =>
  before === after || stateOf(control, finder(before))?.[0] === stateOf(control, finder(after))?.[0];

/** An elevator writes on its stops, which can turn without it. */
const sameLabels = (elevator: SaveEntity, before: Blueprint, after: Blueprint): boolean =>
  before === after || JSON.stringify(labelsOf(elevator, finder(before))) === JSON.stringify(labelsOf(elevator, finder(after)));
