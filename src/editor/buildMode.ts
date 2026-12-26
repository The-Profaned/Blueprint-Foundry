import { getParts } from '../blueprint/io';
import type { Blueprint, SaveEntity, Transform } from '../blueprint/types';
import { catalog, isSlopedRailing, levelRailing } from '../catalog';
import {
  act, BUILD_MODES, buildModesFor, buttonAction, choose, fly, hologramState, isAllowed, keyAction, lineOf, look, newSession, Sweep, wheelAction,
  type Action, type Aim, type HandItem, type HotbarItem, type MoveInput,
} from '../feel';
import { onSlope, rules, type RulesContext } from '../rules';
import { drawKind, type DrawAim, type Drawer } from './drawing';
import { multiply, yaw, yawOf } from './math';
import { partCategory, partName } from './names';
import { placePart } from './onLine';
import { makeTemplate, removeParts, type PartTemplate } from './operations';
import { changeMaterial, hasMaterial, inMaterial, materialId, materialOf, MATERIALS } from './materials';
import { paintPart, swatchName, swatchOf, takesPaint } from './paint';
import { BUILD_REACH, upright, type BlueprintView } from './view';

/** How long the button is held before the aimed parts are dismantled, in ms. */
const DISMANTLE_HOLD = 750;
/** How long R is held before it lists the build modes, in ms. A shorter press changes the mode. */
const MODE_HOLD = 180;
const DEGREES_PER_PIXEL = 0.12;

export interface BuildHost {
  blueprint(): Blueprint | undefined;
  context(blueprint: Blueprint): RulesContext;
  templates(): PartTemplate[];
  /** How to draw a belt, pipe or other line. Undefined for a part that is placed as a whole. */
  drawer(template: PartTemplate): Drawer | undefined;
  swatches(): string[];
  commit(blueprint: Blueprint): void;
  say(text: string): void;
}

const HINTS = {
  look: 'Q parts, X paint and materials, F dismantle, middle click picks a part, WASD with Space and C to fly',
  menu: 'Click an entry, or point at it and press Alt + a number to keep it in the hotbar',
  build: 'Click places, wheel turns, H locks so that arrows and Page Up / Down nudge, R changes mode, E takes the next size or kind, right click goes back',
  dismantle: 'Hold click to remove, hold Ctrl to mark what you point at, G keeps to one kind',
  customize: 'Click or hold to change parts, G keeps to one kind, E takes the next one, right click goes back',
} as const;

/** Building from inside the designer, with the game's controls. */
export class BuildMode {
  /** Pictures for parts, by class path. Parts without one show their name only. */
  icons: ReadonlyMap<string, string> = new Map();
  private active = false;
  private session = newSession();
  private readonly sweeping = new Sweep();
  private keys = new Set<string>();
  private menuItem: HotbarItem | undefined;
  private search = '';
  /** The part picked with the middle button, with its own settings. */
  private sampled: PartTemplate | undefined;
  private shown: PartTemplate | undefined;
  private drawer: Drawer | undefined;
  private target: Transform | undefined;
  /** The part that a click builds: the one in hand, or its version for a slope. */
  private made: PartTemplate | undefined;
  /** Where a line of parts begins, once the first click has set it. */
  private lineStart: Transform | undefined;
  /** The blueprint the line was begun in. Undo or any other change ends the line. */
  private lineFrom: Blueprint | undefined;
  /** Everything the next click places. */
  private row: Transform[] = [];
  private isBlocked = false;
  /** Where the hologram stood when it was locked. */
  private anchor: Transform | undefined;
  private holding = 0;
  private isPainting = false;
  /** Shows the list of build modes while R is held. */
  private modeTimer = 0;
  private isChoosingMode = false;
  /** How often in a row the browser refused to capture the mouse. */
  private refusals = 0;

  constructor(
    private view: BlueprintView,
    private host: BuildHost,
    private overlay: HTMLElement,
  ) {
    const { canvas } = view;
    addEventListener('keydown', (event) => this.onKey(event));
    addEventListener('keyup', (event) => this.onKeyUp(event));
    addEventListener('blur', () => this.release());
    addEventListener('mouseup', () => {
      clearTimeout(this.holding);
      this.isPainting = false;
    });
    addEventListener('mousemove', ({ movementX, movementY }) => {
      if (this.active && document.pointerLockElement === canvas)
        view.steer((flight) => look(flight, movementX * DEGREES_PER_PIXEL, -movementY * DEGREES_PER_PIXEL));
    });
    canvas.addEventListener('mousedown', (event) => this.onPress(event));
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('wheel', (event) => {
      if (!this.active) return;
      // Ctrl and the wheel would zoom the page.
      event.preventDefault();
      const delta = event.deltaY || event.deltaX;
      if (!this.isChoosingMode) this.run(wheelAction(delta, event.altKey));
      // The list reads downwards.
      else if (delta) this.run({ type: 'nextBuildMode', steps: delta > 0 ? 1 : -1 });
    }, { passive: false });
  }

  get isActive(): boolean {
    return this.active;
  }

  setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    this.release();
    this.session = { ...this.session, mode: { kind: 'look' } };
    this.view.setFlying(active ? (dt) => this.frame(dt) : undefined);
    if (active) this.capture();
    else {
      this.setGhost(undefined);
      document.exitPointerLock();
    }
    this.draw();
  }

  /** Colours what is marked for dismantling. Call after the view has been redrawn. */
  mark(): void {
    const { mode } = this.session;
    if (!this.active) return;
    if (mode.kind === 'dismantle') this.dropMissingMarks();
    // While painting, light up what already has the chosen swatch.
    const blueprint = this.host.blueprint();
    const same = mode.kind === 'customize' && blueprint
      ? getParts(blueprint).filter((part) => looksLike(part, mode.swatch)).map((part) => part.instanceName)
      : [];
    const { mode: now } = this.session;
    this.view.mark(new Set(same), now.kind === 'dismantle' ? now.marked : new Set());
  }

  /** Undo can take away a part that was marked. */
  private dropMissingMarks(): void {
    const { mode } = this.session;
    const blueprint = this.host.blueprint();
    if (mode.kind !== 'dismantle' || !blueprint || mode.marked.size === 0) return;
    const present = new Set(getParts(blueprint).map((part) => part.instanceName));
    const marked = new Set([...mode.marked].filter((id) => present.has(id)));
    if (marked.size === mode.marked.size) return;
    this.session = { ...this.session, mode: { ...mode, marked } };
    // The title counts the marks.
    this.draw();
  }

  /** Held Ctrl marks what the pointer comes across. */
  private sweep(isHeld: boolean): void {
    const { mode } = this.session;
    if (mode.kind !== 'dismantle') return;
    const { part } = this.view.aim();
    const next = this.sweeping.over(mode, isHeld, this.host.blueprint(), part && { id: part.instanceName, typePath: part.typePath });
    if (next === mode) return;
    this.session = { ...this.session, mode: next };
    // This also drops marks of parts that undo took away.
    this.mark();
    this.draw();
  }

  private capture(): void {
    // The browser may refuse, for example right after Esc. The next click tries again.
    void Promise.resolve(this.view.canvas.requestPointerLock()).then(
      () => (this.refusals = 0),
      () => this.refusals++,
    );
  }

  private release(): void {
    this.keys.clear();
    clearTimeout(this.holding);
    clearTimeout(this.modeTimer);
    this.isPainting = this.isChoosingMode = false;
  }

  private onKey(event: KeyboardEvent): void {
    if (!this.active) return;
    if ((event.target as HTMLElement).matches('input, select, textarea')) {
      if (event.code === 'Escape') this.run({ type: 'cancel' });
      // Alt and a number keeps the part under the pointer, also while searching.
      const action = event.altKey ? keyAction(event) : undefined;
      if (action?.type === 'hotbarAssign') {
        event.preventDefault();
        this.run(action);
      }
      return;
    }
    const isCommand = (event.ctrlKey || event.metaKey) && ['KeyS', 'KeyZ', 'KeyY'].includes(event.code);
    if (!isCommand) this.keys.add(event.code);
    const action = keyAction(event);
    if (!action) {
      // Flying with Ctrl held must not bookmark the page. The browser keeps Ctrl+W for itself.
      if (['Space', 'KeyW', 'KeyA', 'KeyD'].includes(event.code)) event.preventDefault();
      return;
    }
    event.preventDefault();
    if (action.type === 'nextBuildMode') {
      // A tap changes the mode, which is only certain once the key is let go.
      if (!event.repeat) this.modeTimer = window.setTimeout(() => this.chooseMode(true), MODE_HOLD);
      return;
    }
    if (!event.repeat || action.type === 'nudge') this.run(action);
  }

  private onKeyUp(event: KeyboardEvent): void {
    const wasHeld = this.keys.delete(event.code);
    if (!this.active || !wasHeld || event.code !== 'KeyR') return;
    clearTimeout(this.modeTimer);
    if (this.isChoosingMode) this.chooseMode(false);
    else this.run({ type: 'nextBuildMode' });
  }

  private chooseMode(isChoosing: boolean): void {
    const { mode } = this.session;
    this.isChoosingMode = isChoosing && mode.kind === 'build' && this.modeNames(mode.typePath).length > 1;
    this.draw();
  }

  private onPress(event: MouseEvent): void {
    if (!this.active) return;
    event.preventDefault();
    // Otherwise keys would keep going to the field that was used last.
    (document.activeElement as HTMLElement | null)?.blur();
    if (document.pointerLockElement !== this.view.canvas) {
      this.capture();
      // This click only takes the mouse back, unless this browser never lets it be captured.
      if (this.refusals < 2) return;
    }
    const action = buttonAction(event.button);
    if (this.session.mode.kind === 'dismantle' && action?.type === 'primary')
      this.holding = window.setTimeout(() => {
        if (this.session.mode.kind === 'dismantle') this.run(action);
      }, DISMANTLE_HOLD);
    else {
      this.isPainting = this.session.mode.kind === 'customize' && action?.type === 'primary';
      this.run(action);
    }
  }

  private template(typePath: string): PartTemplate | undefined {
    if (this.sampled?.typePath === typePath) return this.sampled;
    return this.host.templates().find((template) => template.typePath === typePath);
  }

  private run(action: Action | undefined): void {
    const blueprint = this.host.blueprint();
    if (!action || !blueprint) return;
    if (action.type !== 'primary' && action.type !== 'rotate') clearTimeout(this.holding);
    // The part in hand or the blueprint may have changed since the last frame.
    if (this.session.mode.kind === 'build') this.updateHologram();
    this.dropMissingMarks();
    const { mode } = this.session;
    const { heading, part: pointed } = this.view.aim();
    // The one that goes in hand is the one from the menu.
    const part = pointed && action.type === 'sample' ? { ...pointed, typePath: levelRailing(pointed.typePath) } as SaveEntity : pointed;
    const aim: Aim = {
      ...(part && { part: { id: part.instanceName, typePath: part.typePath } }),
      heading,
      ...(this.anchor && { facing: yawOf(this.anchor.rotation) }),
      menuItem: this.menuItem,
      ...(mode.kind === 'build' && { buildModes: buildModesFor(catalog.get(mode.typePath)) }),
      isAvailable: (typePath) => this.template(typePath) !== undefined,
    };
    if (action.type === 'sample' && part && !this.template(part.typePath)) {
      this.host.say(`${partName(part.typePath)} can't be placed by itself yet.`);
      return;
    }
    if (mode.kind === 'build' && this.drawer && this.draws(this.drawer, blueprint, action)) {
      this.draw();
      return;
    }
    if (mode.kind === 'build') {
      if (action.type === 'primary' && (!this.target || this.isBlocked)) return;
      if (action.type === 'primary' && mode.buildMode > 0 && !this.lineStart) {
        this.lineStart = this.target;
        this.lineFrom = blueprint;
        // The line sets out from here, so the pointer has to be free again.
        if (mode.lock) this.session = act(this.session, { type: 'toggleLock' }).session;
        this.draw();
        return;
      }
      if (action.type === 'cancel' && this.lineStart) {
        this.lineStart = undefined;
        this.draw();
        return;
      }
      if (action.type === 'nextBuildMode') this.lineStart = undefined;
      // Once a line has begun, its parts keep the direction and height of the first.
      if (this.lineStart && ['rotate', 'nudge', 'toggleLock'].includes(action.type)) return;
      // Nothing is shown to lock or move while pointing at the sky.
      if (!this.target && ['nudge', 'toggleLock'].includes(action.type)) return;
      // A locked hologram keeps its place, so turning it turns the anchor.
      if (action.type === 'rotate' && this.anchor) {
        const turn = yaw(action.steps * rules.rotationStep(mode.typePath));
        this.anchor = { ...this.anchor, rotation: multiply(turn, this.anchor.rotation) };
      }
    }
    const { session, effect } = act(this.session, action, aim);
    // An empty slot leaves what is in hand as it is.
    const isTaken = ['hotbarUse', 'quickSwitch'].includes(action.type) && session !== this.session;
    this.session = session;
    if (mode.kind === 'menu' && session.mode.kind !== 'menu') this.capture();
    // Taking a part this way starts afresh, also when it is the same part.
    if (isTaken) this.anchor = this.lineStart = undefined;
    if (action.type === 'sample' && part && mode.kind !== 'menu')
      this.sampled = this.copyOf(blueprint, part);
    // Anything else that puts a part in hand starts with a plain one.
    else if (isTaken || session.mode.kind === 'menu') this.sampled = undefined;
    if (effect?.type === 'place' && this.made) {
      const template = this.made;
      this.lineStart = undefined;
      this.host.commit(this.row.reduce((result, at) => placePart(result, template, at).blueprint, blueprint));
    }
    if (session.mode.kind !== 'build') this.lineStart = undefined;
    if (effect?.type === 'paint') this.paint(blueprint, effect.id, effect.swatch);
    if (effect?.type === 'dismantle') this.host.commit(removeParts(blueprint, new Set(effect.ids)));
    this.draw();
  }

  /** A part with its settings. Belts, pipes and wires are drawn anew, so they have none to copy. */
  private copyOf(blueprint: Blueprint, part: SaveEntity): PartTemplate | undefined {
    const plain = this.template(part.typePath);
    if (!plain || drawKind(plain)) return undefined;
    const copy = makeTemplate(blueprint, part.instanceName, true);
    // Railings on ramps keep no settings but their paint.
    return copy.typePath === part.typePath ? copy : { ...plain, part: { ...plain.part, properties: copy.part.properties } as SaveEntity };
  }

  /** Gives the action to the line being drawn. Returns false if it means something else. */
  private draws(drawer: Drawer, blueprint: Blueprint, action: Action): boolean {
    if (action.type === 'primary') {
      const aim = this.drawAim();
      const { blueprint: changed, message } = drawer.click(blueprint, aim, this.host.context(blueprint));
      if (message) this.host.say(message);
      if (changed) this.host.commit(changed);
    } else if (action.type === 'rotate') drawer.rotate(action.steps);
    else if (action.type === 'cancel') return drawer.back();
    // A line has two ends, so there is no one place to lock or nudge.
    else if (action.type === 'nextBuildMode')
      for (let left = action.steps === -1 ? drawer.modes.length - 1 : 1; left > 0; left--) drawer.nextMode();
    else return action.type === 'toggleLock' || action.type === 'nudge';
    return true;
  }

  private paint(blueprint: Blueprint, id: string, swatch: string, isSweep = false): void {
    const material = materialOf(swatch);
    const part = getParts(blueprint).find((candidate) => candidate.instanceName === id);
    if (material) {
      const typePath = part && inMaterial(part.typePath, material);
      const template = typePath && this.template(typePath);
      if (template) this.host.commit(changeMaterial(blueprint, id, template));
      // Sweeping across other parts shouldn't repeat this for each of them.
      else if (part && !isSweep && !hasMaterial(part.typePath, material))
        this.host.say(`${material} doesn't fit ${partName(part.typePath)}.`);
      return;
    }
    if (part && !isSweep && !takesPaint(part.typePath)) this.host.say(`${partName(part.typePath)} can't be painted.`);
    const painted = paintPart(blueprint, id, swatch);
    if (painted !== blueprint) {
      this.host.commit(painted);
      this.host.say(`Painted with ${swatchName(swatch)}.`);
    }
  }

  private pick(item: HandItem): void {
    this.session = choose(this.session, item);
    this.menuItem = undefined;
    this.capture();
    this.draw();
  }

  private setGhost(template: PartTemplate | undefined): void {
    if (template === this.shown) return;
    this.shown = this.made = template;
    this.anchor = this.target = this.lineStart = undefined;
    this.drawer = template && this.host.drawer(template);
    this.view.showConnectors(undefined);
    this.view.showGhost(this.drawer ? undefined : template?.part, 'valid');
    // What the controls do depends on the part.
    if (template) this.draw();
  }

  private frame(dt: number): void {
    const held = (code: string) => (this.keys.has(code) ? 1 : 0);
    const isMenu = this.session.mode.kind === 'menu';
    const input: MoveInput = {
      forward: isMenu ? 0 : held('KeyW') - held('KeyS'),
      right: isMenu ? 0 : held('KeyD') - held('KeyA'),
      up: isMenu ? 0 : held('Space') - held('KeyC'),
      sprint: this.keys.has('ShiftLeft'),
    };
    this.view.steer((flight) => fly(flight, input, dt));
    this.updateHologram();
    this.sweep(held('ControlLeft') > 0);
    const { mode } = this.session;
    const blueprint = this.host.blueprint();
    const { part } = this.isPainting ? this.view.aim() : {};
    if (part && blueprint && mode.kind === 'customize' && isAllowed(mode, part)) this.paint(blueprint, part.instanceName, mode.swatch, true);
  }

  private updateHologram(): void {
    const { mode } = this.session;
    const blueprint = this.host.blueprint();
    this.setGhost(mode.kind === 'build' ? this.template(mode.typePath) : undefined);
    this.target = undefined;
    if (mode.kind !== 'build' || !this.shown || !blueprint) return;
    const context = this.host.context(blueprint);
    if (this.drawer) {
      this.view.showConnectors(this.drawer.targets(blueprint));
      const { part, also, issues } = this.drawer.preview(blueprint, this.drawAim(), context);
      this.view.showLine(part, hologramState(issues), also);
      return;
    }
    if (this.lineStart && this.lineFrom !== blueprint) {
      this.lineStart = undefined;
      this.draw();
    }
    const { lock } = mode;
    if (!lock) this.anchor = undefined;
    if (this.lineStart) {
      this.target = this.lineStart;
      const { typePath } = this.made!;
      const def = catalog.get(typePath);
      const { ray } = this.view.aim();
      this.showRow(def ? lineOf(def, this.lineStart, ray, BUILD_REACH * 100, mode.buildMode) : [this.lineStart], typePath, context);
      return;
    }
    const base = this.anchor ?? this.aimed(this.shown, mode.turns, context);
    if (lock) this.anchor = base;
    this.target = base && lock
      ? {
          ...base,
          translation: {
            x: base.translation.x + lock.x,
            y: base.translation.y + lock.y,
            z: base.translation.z + lock.z,
          },
        }
      : base;
    if (!this.target) {
      this.view.hideGhost();
      return;
    }
    this.showRow([this.target], this.made!.typePath, context);
  }

  private showRow(row: Transform[], typePath: string, context: RulesContext): void {
    this.row = row;
    const state = hologramState(rules.check(row.map((transform, i) => ({ id: `${i}`, typePath, transform })), context));
    this.isBlocked = state === 'blocked';
    this.view.moveGhost(row, state);
  }

  /** Where the part in hand goes. A railing at the side of a ramp becomes a sloped one. */
  private aimed(inHand: PartTemplate, turns: number, context: RulesContext): Transform | undefined {
    const { typePath } = inHand;
    const transform = this.wanted(typePath, turns, context);
    const sloped = transform && onSlope({ typePath, transform }, context.parts);
    const made = (sloped && this.template(sloped.typePath)) ?? inHand;
    if (made !== this.made) {
      this.made = made;
      this.view.showGhost(made.part, 'valid');
    }
    return sloped && made !== inHand ? sloped.transform : transform;
  }

  private wanted(typePath: string, turns: number, context: RulesContext): Transform | undefined {
    const { point, part, normal } = this.view.aim();
    if (!point) return undefined;
    const shape = catalog.get(typePath)?.shape;
    const lift = shape && 'bounds' in shape ? -shape.bounds.min.z : 0;
    const transform = upright({ ...point, z: point.z + lift }, turns * rules.rotationStep(typePath));
    const hit = { point, ...(part && { partId: part.instanceName }), ...(normal && { normal }) };
    return rules.snap({ id: '', typePath, transform }, { ...context, hit, fine: this.isFine });
  }

  private get isFine(): boolean {
    return this.keys.has('ControlLeft') || this.keys.has('ControlRight');
  }

  private drawAim(): DrawAim {
    const { point, part, normal } = this.view.aim();
    return this.view.drawAim({ point, partId: part?.instanceName, normal, fine: this.isFine });
  }

  // Overlay -------------------------------------------------------------------------------------

  private draw(): void {
    this.overlay.hidden = !this.active;
    if (!this.active) return;
    const { mode, hotbars, hotbar } = this.session;
    const nameOf = (item: HotbarItem | undefined) =>
      !item ? '' : item.kind === 'part' ? partName(item.typePath) : customName(item.id);
    const title = {
      look: 'Looking around',
      menu: mode.kind === 'menu' && mode.tab === 'customize' ? 'Choose paint or a material' : 'Choose a part',
      build: mode.kind === 'build' ? `${partName(mode.typePath)}${mode.lock ? ' (locked)' : ''}${this.modeName(mode)}` : '',
      dismantle: mode.kind === 'dismantle' ? `Dismantling, ${mode.marked.size} marked${mode.onlyType ? `, only ${partName(mode.onlyType)}` : ''}` : '',
      customize: mode.kind === 'customize' ? `Applying ${customName(mode.swatch)}${mode.onlyType ? `, only ${partName(mode.onlyType)}` : ''}` : '',
    }[mode.kind];

    const hint = this.drawer && mode.kind === 'build'
      ? `${this.drawer.hint} The wheel turns the end, right click goes back.`
      : HINTS[mode.kind];
    const status = make('div', 'status', make('b', '', title), make('span', '', hint));
    const slots = hotbars[hotbar]!.map((item, i) =>
      make('div', 'slot', make('b', '', String((i + 1) % 10)), ...this.icon(item), nameOf(item)),
    );
    const bar = make('div', 'hotbar', make('b', 'row', String(hotbar + 1)), ...slots);
    this.overlay.replaceChildren(make('div', 'cross'), status, bar);
    if (this.isChoosingMode && mode.kind === 'build') {
      const current = this.drawer ? this.drawer.mode : BUILD_MODES[mode.buildMode];
      const names = this.modeNames(mode.typePath).map((name) => make('div', name === current ? 'chosen' : '', name));
      this.overlay.append(make('div', 'modes', make('span', '', 'Turn the wheel, then let go of R'), ...names));
    }
    if (mode.kind === 'menu') {
      this.release();
      document.exitPointerLock();
      this.overlay.append(mode.tab === 'build' ? this.menu() : this.paintMenu());
    }
    this.mark();
  }

  private modeNames(typePath: string): readonly string[] {
    return this.drawer ? this.drawer.modes : BUILD_MODES.slice(0, buildModesFor(catalog.get(typePath)));
  }

  private modeName({ typePath, buildMode }: { typePath: string; buildMode: number }): string {
    if (this.drawer) return this.drawer.mode ? `, ${this.drawer.mode} (R changes)` : '';
    if (buildModesFor(catalog.get(typePath)) === 1) return '';
    return this.lineStart ? ', click where the line ends' : `, ${BUILD_MODES[buildMode]!.toLowerCase()} (R changes)`;
  }

  private icon(item: HotbarItem | undefined): HTMLElement[] {
    const src = item?.kind === 'part' ? this.icons.get(item.typePath) : undefined;
    return src ? [Object.assign(make('img', ''), { src, alt: '' })] : [];
  }

  private menu(): HTMLElement {
    const list = make('div', 'list');
    const fill = () => {
      // The entry under the pointer goes away without saying so.
      this.menuItem = undefined;
      const groups = new Map<string, PartTemplate[]>();
      for (const template of this.host.templates()) {
        if (isSlopedRailing(template.typePath)) continue;
        if (!partName(template.typePath).toLowerCase().includes(this.search.trim().toLowerCase())) continue;
        const category = partCategory(template.typePath);
        groups.set(category, [...(groups.get(category) ?? []), template]);
      }
      list.replaceChildren(
        ...[...groups].sort(([a], [b]) => a.localeCompare(b)).flatMap(([category, templates]) => [
          make('h3', '', category),
          make('div', 'items', ...templates.map(({ typePath }) => this.entry({ kind: 'part', typePath }))),
        ]),
      );
    };
    const input = make('input', '');
    Object.assign(input, { type: 'search', placeholder: 'Search parts', value: this.search, ariaLabel: 'Search parts' });
    input.oninput = () => {
      this.search = input.value;
      fill();
    };
    fill();
    return make('div', 'menu', input, list);
  }

  private paintMenu(): HTMLElement {
    const swatches = this.host.swatches().map((id) => this.entry({ kind: 'swatch', id }));
    const note = 'The colours of a swatch come from the world you build in, so they are not shown here.';
    const materials = MATERIALS.map((material) => this.entry({ kind: 'swatch', id: materialId(material) }));
    return make(
      'div', 'menu',
      make('h3', '', 'Paint'), make('p', 'muted', note), make('div', 'items', ...swatches),
      make('h3', '', 'Materials for foundations, walls and roofs'), make('div', 'items', ...materials),
    );
  }

  private entry(item: HandItem): HTMLButtonElement {
    const name = item.kind === 'part' ? partName(item.typePath) : customName(item.id);
    const button = make('button', '', ...this.icon(item), name);
    button.onpointerenter = () => (this.menuItem = item);
    button.onpointerleave = () => (this.menuItem = undefined);
    button.onclick = () => this.pick(item);
    return button;
  }
}

const customName = (id: string): string => materialOf(id) ?? swatchName(id);

/** Whether the part already has this swatch or material. */
function looksLike(part: SaveEntity, id: string): boolean {
  const material = materialOf(id);
  return material ? hasMaterial(part.typePath, material) : swatchOf(part) === id;
}

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}
