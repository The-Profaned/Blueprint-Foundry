import { createBlueprint } from '../blueprint/create';
import { blueprintCost, withUpdatedHeader } from '../blueprint/costs';
import { DESIGNERS, designerOf, withDesigner } from '../blueprint/designers';
import { blueprintIO, getParts, inGameOrder } from '../blueprint/io';
import { getSettings, nameProblem, withSettings } from '../blueprint/settings';
import type { Blueprint, BlueprintFiles, SaveEntity, Transform, Vec3 } from '../blueprint/types';
import { catalog } from '../catalog';
import { desktop } from '../desktop/bridge';
import { DesktopFiles } from '../desktop/openPanel';
import { rules, toPlacedParts, type PlacementIssue, type RulesContext } from '../rules';
import { isBeam } from '../rules/families';
import { hologramState } from '../feel';
import { augmentPanel } from './augmentPanel';
import { BuildMode } from './buildMode';
import { fromHex, toHex } from './color';
import { download } from './download';
import { BeamDrawer } from './beams';
import { LineDrawer, type Drawer } from './drawing';
import { iconName, iconNamed, iconNames } from './iconNames';
import { History } from './history';
import { folderReader, readLocalModels, type ReadFile } from './localModels';
import { PartLibrary } from './library';
import { placePart } from './onLine';
import { NO_ROTATION, translationOnly, yaw, yawOf, ZERO, type RigidMove } from './math';
import { partCategory, partName } from './names';
import {
  duplicateParts, FARTHEST, hasSoundPlaces, isOccupied, isWire, LONGEST_BEAM, moveParts, removeParts, SHORTEST_BEAM, withOwn,
  withLength, type PartTemplate,
} from './operations';
import { BlueprintView, designerSize, upright, type GizmoMode } from './view';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const nameInput = $<HTMLInputElement>('name');
const stepSelect = $<HTMLSelectElement>('step');
const searchInput = $<HTMLInputElement>('search');
const fileInput = $<HTMLInputElement>('files');
const button = (id: string) => $<HTMLButtonElement>(id);

const library = new PartLibrary();
let history: History | undefined;
let mode: GizmoMode = 'translate';
let issues: PlacementIssue[] = [];
/** What the gizmo is doing to the selection right now. */
let dragging: RigidMove | undefined;
let placing: { template: PartTemplate; turn: number; at?: Transform; point?: Vec3 | undefined; partId?: string | undefined; normal?: Vec3 | undefined; fine?: boolean; drawer?: Drawer | undefined } | undefined;

const view = new BlueprintView($('view'), {
  pick(id, additive) {
    if (!history) return;
    const selection = new Set(additive ? history.selection : []);
    if (id !== undefined && !selection.delete(id)) selection.add(id);
    select(selection);
  },
  drag(offset, turn) {
    if (!history) return;
    const step = Number(stepSelect.value);
    const round = (value: number) => Math.round(value / step) * step;
    const turnStep = rotationStep();
    dragging =
      mode === 'translate'
        ? translationOnly({ x: round(offset.x), y: round(offset.y), z: round(offset.z) })
        : turnAroundPivot(Math.round(turn / turnStep) * turnStep);
    view.preview(movable(), dragging);
  },
  drop() {
    const move = dragging;
    dragging = undefined;
    if (move) moveSelection(move);
    else refresh();
  },
  hover(point, partId, ctrl, normal) {
    if (!placing) return;
    Object.assign(placing, { point, partId, normal, fine: ctrl });
    updateGhost();
  },
  place() {
    if (!history || !placing) return;
    if (placing.drawer) {
      const { blueprint, message } = placing.drawer.click(
        history.blueprint, view.drawAim(placing), rulesContext(history.blueprint),
      );
      if (message) say(message);
      if (blueprint) commit(blueprint, new Set());
      refresh();
      return;
    }
    if (!placing.at) return;
    if (isOccupied(history.blueprint, placing.template.typePath, placing.at)) {
      say('There is already one in that spot.');
      return;
    }
    const { blueprint, ids } = placePart(history.blueprint, placing.template, placing.at);
    commit(blueprint, new Set(ids));
    refresh();
  },
});

const buildMode = new BuildMode(
  view,
  {
    blueprint: () => history?.blueprint,
    context: rulesContext,
    templates: usableTemplates,
    drawer: drawerFor,
    swatches: () => [...library.swatches].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
    commit(next) {
      commit(next, new Set());
      refresh();
    },
    say,
  },
  $('build-overlay'),
);

function toggleBuildMode(): void {
  if (!history) return;
  if (!buildMode.isActive) {
    startPlacing(undefined);
    history.selection = new Set();
  }
  buildMode.setActive(!buildMode.isActive);
  document.body.classList.toggle('building', buildMode.isActive);
  // Otherwise Space, which flies up, would press the button again.
  button('build').blur();
  refresh();
}

// Selection -----------------------------------------------------------------------------------

const selectedParts = (): SaveEntity[] =>
  history ? getParts(history.blueprint).filter((part) => history!.selection.has(part.instanceName)) : [];

/** Power lines follow what they are attached to, so they don't move by themselves. */
const movable = (): Set<string> =>
  history ? withOwn(history.blueprint, new Set(selectedParts().filter((part) => !isWire(part)).map((part) => part.instanceName))) : new Set();

function select(selection: ReadonlySet<string>): void {
  if (!history) return;
  history.selection = selection;
  refresh();
}

/** One part turns around its origin. A group turns around its middle, kept on the 1 m grid. */
function pivotPoint(): Vec3 | undefined {
  const points = selectedParts().filter((part) => !isWire(part)).map((part) => part.transform.translation);
  if (points.length <= 1) return points[0];
  const middle = (axis: 'x' | 'y' | 'z') => {
    const values = points.map((point) => point[axis]);
    return Math.round((Math.min(...values) + Math.max(...values)) / 200) * 100;
  };
  return { x: middle('x'), y: middle('y'), z: middle('z') };
}

/** A group turns by quarters, which keeps it on the grid. */
function rotationStep(): number {
  const parts = selectedParts().filter((part) => !isWire(part));
  return parts.length === 1 ? rules.rotationStep(parts[0]!.typePath) : 90;
}

const turnAroundPivot = (degrees: number): RigidMove => ({
  pivot: pivotPoint() ?? ZERO,
  rotation: degrees === 0 ? NO_ROTATION : yaw(degrees),
  translation: ZERO,
});

// Edits ---------------------------------------------------------------------------------------

/** False, with a message, if the game doesn't allow the edit. */
function commit(blueprint: Blueprint, selection?: ReadonlySet<string>): boolean {
  if (!history) return false;
  try {
    history.commit(blueprint, selection);
    return true;
  } catch (error) {
    say((error as Error).message, true);
    return false;
  }
}

function moveSelection(move: RigidMove): void {
  if (!history) return;
  const { blueprint, detached } = moveParts(history.blueprint, movable(), move);
  if (commit(blueprint) && detached > 0)
    say(`${detached} belt, pipe or rail ${detached === 1 ? 'joint' : 'joints'} came apart, because only one side moved.`);
  refresh();
}

function deleteSelection(): void {
  if (!history || history.selection.size === 0) return;
  commit(removeParts(history.blueprint, history.selection), new Set());
  refresh();
}

function duplicateSelection(): void {
  const ids = movable();
  if (!history || ids.size === 0) return;
  // Copies start in the same place, so that the next drag puts them exactly where they should go.
  const { blueprint, ids: copies } = duplicateParts(history.blueprint, ids, translationOnly(ZERO));
  if (commit(blueprint, new Set(copies))) say('Copied in place. Move the copy to where you want it.');
  refresh();
}

function nudge(axis: Vec3): void {
  const step = Number(stepSelect.value);
  moveSelection(translationOnly({ x: axis.x * step, y: axis.y * step, z: axis.z * step }));
}

// Placing new parts ---------------------------------------------------------------------------

function rulesContext(blueprint: Blueprint): RulesContext {
  return { parts: toPlacedParts(blueprint), catalog, designerSize: designerSize(blueprint) };
}

function usableTemplates(): PartTemplate[] {
  return library.all(history?.blueprint);
}

/** Draws the part if it is a beam, belt, pipe or other line. Undefined if it is placed as a whole. */
function drawerFor(template: PartTemplate): Drawer | undefined {
  if (isBeam(template.typePath)) return new BeamDrawer(template);
  return LineDrawer.for(template, usableTemplates());
}

function startPlacing(template: PartTemplate | undefined): void {
  const drawer = template && drawerFor(template);
  placing = template && { template, turn: 0, drawer };
  view.showGhost(drawer ? undefined : template?.part);
  if (template && history) history.selection = new Set();
  refresh();
}

function updateGhost(): void {
  if (!history || !placing) return;
  const { template, turn, point, partId, normal, fine = false, drawer } = placing;
  if (drawer) {
    const { part, also, issues: found } = drawer.preview(history.blueprint, view.drawAim({ point, partId, normal, fine }), rulesContext(history.blueprint));
    view.showLine(part, hologramState(found), also);
    return;
  }
  if (!point) {
    delete placing.at;
    view.hideGhost();
    return;
  }
  const shape = catalog.get(template.typePath)?.shape;
  // Rest the part's underside on whatever is below the pointer.
  const lift = shape && 'bounds' in shape ? -shape.bounds.min.z : 0;
  const wanted = upright({ ...point, z: point.z + lift }, turn);
  const context = { ...rulesContext(history.blueprint), hit: { point, ...(partId && { partId }), ...(normal && { normal }) }, fine };
  const part = { id: '', typePath: template.typePath };
  placing.at = rules.snap({ ...part, transform: wanted }, context);
  view.moveGhost([placing.at], hologramState(rules.check([{ ...part, transform: placing.at }], context)));
}

// Files ---------------------------------------------------------------------------------------

/** False if it wasn't opened. */
function openBlueprint(files: BlueprintFiles): boolean {
  if (history?.isChanged && !leaveConfirmed()) return false;
  let blueprint: Blueprint;
  try {
    blueprint = blueprintIO.read(files);
  } catch (error) {
    console.error(error);
    say(`"${files.name}" couldn't be read safely, so it wasn't opened.`, true);
    return false;
  }
  library.learn(blueprint);
  // A new name keeps the copy in the game's folder from being overwritten.
  edit(blueprint, `${files.name} (edited)`);
  return true;
}

function startNew(blueprint: Blueprint): void {
  if (history?.isChanged && !leaveConfirmed()) return;
  edit(blueprint, blueprint.name);
}

function edit(blueprint: Blueprint, name: string): void {
  $('message').hidden = true;
  history = new History(blueprint);
  nameInput.value = name;
  showWelcome(false);
  if (buildMode.isActive) toggleBuildMode();
  startPlacing(undefined);
  view.frame(designerSize(blueprint));
}

function showWelcome(isShown: boolean): void {
  $('welcome').hidden = !isShown;
  button('new').ariaExpanded = String(isShown);
}

let confirming = false;
/** Asks once in the page: the first try warns, the second goes ahead. */
function leaveConfirmed(): boolean {
  if (confirming) {
    confirming = false;
    return true;
  }
  say('You have unsaved changes. Choose again to drop them.', true);
  confirming = true;
  return false;
}

async function openFiles(list: Iterable<File>): Promise<void> {
  const files = [...list];
  if (files.filter((file) => /\.sbp$/i.test(file.name)).length > 1) {
    say('Open one blueprint at a time.', true);
    return;
  }
  const main = files.find((file) => /\.sbp$/i.test(file.name));
  const name = main?.name.replace(/\.sbp$/i, '');
  const config = files.find((file) => file.name.toLowerCase() === `${name?.toLowerCase()}.sbpcfg`);
  if (!main || !name || !config) {
    say('A blueprint is two files. Choose the .sbp and the .sbpcfg with the same name together.', true);
    return;
  }
  const bytes = async (file: File) => new Uint8Array(await file.arrayBuffer());
  openBlueprint({ name, sbp: await bytes(main), sbpcfg: await bytes(config) });
}

async function openModels(read: ReadFile): Promise<void> {
  try {
    const { models, icons, failed } = await readLocalModels(read);
    view.useModels(models);
    buildMode.icons = icons;
    refresh();
    const missing = failed.length > 0 ? ` ${failed.length} files were missing or unreadable.` : '';
    say(`Showing ${models.size} part models and ${icons.size} icons from your folder.${missing}`, failed.length > 0);
  } catch (error) {
    console.error(error);
    say("That folder couldn't be used. It needs a parts.json that lists each part's files.", true);
  }
}

async function save(): Promise<void> {
  if (!history) return;
  const saved = history;
  const { blueprint } = saved;
  const name = nameInput.value.trim();
  // Browsers change such names while downloading.
  const problem = /^[.~]/.test(name) ? `A name can't start with ${name[0]}` : nameProblem(name);
  if (problem) {
    say(problem, true);
    return;
  }
  let result: Awaited<ReturnType<typeof download>> | 'game';
  let world: string | undefined;
  try {
    const files = blueprintIO.write(inGameOrder(withUpdatedHeader({ ...blueprint, name })));
    // Read the result back before handing it over, so a broken file never reaches the game.
    const check = blueprintIO.read(files);
    if (check.objects.length !== blueprint.objects.length) throw new Error('Parts went missing');
    if (!hasSoundPlaces(check)) {
      say('Some parts are too far away to save. Undo the last move, or delete them.', true);
      return;
    }
    if (desktopFiles?.hasWorlds) {
      world = await desktopFiles.save(files, saved);
      if (!world) return;
      result = 'game';
    } else result = await download(files);
  } catch (error) {
    console.error(error);
    say("The blueprint wasn't saved. Please try again.", true);
    return;
  }
  saved.markSaved(blueprint);
  if (result === 'game') {
    say(`Saved "${name}" to the game, in ${world}.`);
    refresh();
    return;
  }
  const what = result === 'zip' ? 'a zip to your downloads. Extract both files into' : 'two files to your downloads. Put both in';
  say(`Saved ${what} your world's folder under SaveGames\\blueprints.`);
  refresh();
}

// Page ----------------------------------------------------------------------------------------

let messageTimer = 0;
function say(text: string, isError = false): void {
  // The question is only open while it can be read.
  confirming = false;
  const message = $('message');
  message.textContent = text;
  message.classList.toggle('error', isError);
  message.hidden = false;
  clearTimeout(messageTimer);
  messageTimer = window.setTimeout(() => {
    message.hidden = true;
    confirming = false;
  }, 8000);
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]>,
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function refresh(): void {
  confirming = false;
  const isOpen = history !== undefined;
  button('undo').disabled = !history?.canUndo;
  button('redo').disabled = !history?.canRedo;
  button('save').disabled = nameInput.disabled = searchInput.disabled = !isOpen;
  button('build').disabled = !isOpen;
  button('build').ariaPressed = String(buildMode.isActive);
  button('translate').ariaPressed = String(mode === 'translate');
  button('rotate').ariaPressed = String(mode === 'rotate');
  $('hint').hidden = !placing;
  if (placing) {
    const name = partName(placing.template.typePath);
    $('hint').textContent = placing.drawer
      ? `${name}: ${placing.drawer.hint} ${placing.drawer.mode ? `Mode: ${placing.drawer.mode}, M changes it. ` : ''}R turns the end, Esc goes back.`
      : `Click to place ${name}. R turns it, Ctrl places it freely, Esc stops.`;
    if (placing.template.proven === false)
      $('hint').textContent += ' This kind of part has not been checked against one saved by the game.';
  }
  showLibrary();
  if (!history) return;

  const { blueprint, selection } = history;
  const context = rulesContext(blueprint);
  issues = rules.check(context.parts, context);
  view.show(blueprint);
  if (!buildMode.isActive) {
    view.showConnectors(placing?.drawer?.targets(blueprint));
    updateGhost();
  }
  view.mark(selection, new Set(issues.filter(({ severity }) => severity === 'error').map(({ partId }) => partId)));
  buildMode.mark();
  view.showGizmo(placing || buildMode.isActive ? undefined : pivotPoint(), mode);
  // Rebuilding the fields would otherwise send the next key press to the parts.
  const focused = document.activeElement?.closest('#details') ? document.activeElement.ariaLabel : null;
  showInspector();
  if (focused) $('details').querySelector<HTMLElement>(`[aria-label="${focused}"]`)?.focus();
  showProblems();
}

function showLibrary(): void {
  const search = searchInput.value.trim().toLowerCase();
  const groups = new Map<string, PartTemplate[]>();
  for (const template of usableTemplates()) {
    if (!partName(template.typePath).toLowerCase().includes(search)) continue;
    const category = partCategory(template.typePath);
    groups.set(category, [...(groups.get(category) ?? []), template]);
  }
  const sorted = [...groups].sort(([a], [b]) => a.localeCompare(b));
  $('parts').replaceChildren(
    ...sorted.flatMap(([category, templates]) => [
      element('h3', { textContent: category }),
      ...templates
        .sort((a, b) => partName(a.typePath).localeCompare(partName(b.typePath)))
        .map((template) =>
          element('button', {
            textContent: partName(template.typePath),
            disabled: !history,
            ariaPressed: String(placing?.template === template),
            onclick: () => startPlacing(placing?.template === template ? undefined : template),
          }),
        ),
    ]),
  );
}

function numberField(label: string, value: number, apply: (value: number) => void) {
  const input = element('input', { type: 'number', step: 'any', value: String(Number(value.toFixed(3))), ariaLabel: label });
  input.onchange = () => {
    // In metres this is as far as a part can be saved, and no other field needs more.
    if (Math.abs(input.valueAsNumber) <= FARTHEST / 100) apply(input.valueAsNumber);
    else refresh();
  };
  return [element('span', { className: 'muted', textContent: label }), input];
}

/** Shown while nothing is selected: what the files say about the blueprint as a whole. */
function blueprintSettings(blueprint: Blueprint): Node[] {
  const { description, iconId, color } = getSettings(blueprint);
  const change = (next: Blueprint) => {
    commit(next);
    refresh();
  };
  const label = (text: string, className = 'muted') => element('span', { className, textContent: text });

  const current = designerOf(blueprint);
  const designer = element(
    'select',
    { ariaLabel: 'Designer' },
    ...DESIGNERS.map(({ mark, foundations }) =>
      element('option', { value: String(mark), textContent: `Mk.${mark}, ${foundations * 8} m`, selected: mark === current?.mark }),
    ),
  );
  designer.onchange = () => {
    change(withDesigner(blueprint, DESIGNERS[designer.selectedIndex]!.mark));
    view.frame(designerSize(history!.blueprint));
  };
  const about = element('textarea', { value: description, className: 'wide', ariaLabel: 'Description', placeholder: 'Description' });
  about.onchange = () => change(withSettings(blueprint, { description: about.value }));
  const paint = element('input', { type: 'color', value: toHex(color), ariaLabel: 'Colour' });
  paint.onchange = () => change(withSettings(blueprint, { color: { ...fromHex(paint.value), a: color.a } }));

  const icon = element('input', { type: 'search', value: iconName(iconId), ariaLabel: 'Icon', title: 'Type to search the game\'s icons' });
  icon.setAttribute('list', 'icons');
  // The list only offers what fits the text, so make room for a new search.
  icon.onfocus = () => icon.select();
  icon.onchange = () => {
    const chosen = iconNamed(icon.value);
    if (chosen) change(withSettings(blueprint, { iconId: chosen.id }));
    else {
      say(`No icon is called "${icon.value}".`, true);
      refresh();
    }
  };

  return [
    element('h2', { textContent: 'Blueprint' }),
    element(
      'div',
      { className: 'fields' },
      about,
      label('Designer'), designer,
      label('Colour'), paint,
      label('Icon'), icon,
    ),
    ...costList(blueprint),
  ];
}

function costList(blueprint: Blueprint): Node[] {
  const { items, unknown } = blueprintCost(blueprint, catalog);
  if (items.length === 0) return [];
  const name = (path: string) => path.replace(/^.*\.(?:Desc|BP)_|_C$/g, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  return [
    element('h2', { textContent: 'Cost' }),
    element(
      'div',
      { className: 'fields' },
      ...items.flatMap(({ itemPath, amount }) => [
        element('span', { className: 'muted', textContent: name(itemPath) }),
        element('span', { textContent: amount.toLocaleString() }),
      ]),
    ),
    ...(unknown.length ? [element('p', { className: 'muted', textContent: `The cost of ${unknown.length} kinds of part isn't known yet.` })] : []),
  ];
}

function showInspector(): void {
  const parts = selectedParts();
  const [first] = parts;
  $('selected').textContent =
    parts.length === 1 ? partName(first!.typePath) : parts.length ? `${parts.length} parts selected` : 'Nothing selected';
  const details = $('details');
  if (!first) {
    const total = getParts(history!.blueprint).length;
    details.replaceChildren(
      element('p', { className: 'muted', textContent: `${total} ${total === 1 ? 'part' : 'parts'} in this blueprint. Click one to select it, or Ctrl+click to select more.` }),
      ...blueprintSettings(history!.blueprint),
      ...designChanges(),
    );
    return;
  }
  const nodes: Node[] = [];
  if (parts.length === 1 && !isWire(first)) {
    const { translation, rotation } = first.transform;
    const heading = yawOf(rotation);
    const axis = (key: 'x' | 'y' | 'z', label: string) =>
      numberField(label, translation[key] / 100, (metres) =>
        moveSelection(translationOnly({ ...ZERO, [key]: metres * 100 - translation[key] })),
      );
    nodes.push(
      element(
        'div',
        { className: 'fields' },
        ...axis('x', 'X (m)'),
        ...axis('y', 'Y (m)'),
        ...axis('z', 'Height (m)'),
        ...numberField('Heading (°)', heading, (degrees) => moveSelection(turnAroundPivot(degrees - heading))),
        ...(first.properties.mLength
          ? numberField('Length (m)', first.properties.mLength.value / 100, (metres) => {
              const length = Math.min(LONGEST_BEAM, Math.max(SHORTEST_BEAM, metres * 100));
              commit(withLength(history!.blueprint, first.instanceName, length));
              refresh();
            })
          : []),
      ),
    );
  } else if (parts.length === 1) {
    nodes.push(element('p', { className: 'muted', textContent: 'A power line follows the parts it connects.' }));
  }
  const canMove = movable().size > 0;
  nodes.push(
    element(
      'div',
      { className: 'actions' },
      element('button', { textContent: 'Copy', title: 'Ctrl+D', disabled: !canMove, onclick: duplicateSelection }),
      element('button', { textContent: 'Delete', title: 'Delete', onclick: deleteSelection }),
      element('button', {
        textContent: 'Select all of this kind',
        onclick: () => {
          const kinds = new Set(parts.map((part) => part.typePath));
          select(new Set(getParts(history!.blueprint).filter((part) => kinds.has(part.typePath)).map((part) => part.instanceName)));
        },
      }),
    ),
  );
  details.replaceChildren(...nodes, ...designChanges());
}

function designChanges(): Node[] {
  const selection = movable();
  // An empty selection stands for everything, which a lone power line shouldn't.
  if (selection.size === 0 && history!.selection.size > 0) return [];
  return augmentPanel({
    blueprint: history!.blueprint,
    selection,
    commit(next, ids) {
      commit(next, ids);
      return history!.blueprint;
    },
    select,
    refresh,
  });
}

function showProblems(): void {
  const names = new Map(getParts(history!.blueprint).map((part) => [part.instanceName, partName(part.typePath)]));
  $('problems').replaceChildren(
    ...(issues.length === 0
      ? [element('p', { className: 'muted', textContent: "None found." })]
      : issues.map(({ partId, message, severity }) =>
          element('button', { className: severity, textContent: `${names.get(partId)}: ${message}`, onclick: () => select(new Set([partId])) }),
        )),
  );
}

function setMode(next: GizmoMode): void {
  mode = next;
  refresh();
}

function undo(): void {
  history?.undo();
  refresh();
}
function redo(): void {
  history?.redo();
  refresh();
}

function onKey(event: KeyboardEvent): void {
  const target = event.target as HTMLElement;
  if (dragging && event.key === 'Escape') {
    dragging = undefined;
    view.cancelDrag();
    refresh();
    return;
  }
  if (history && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    // Holding the keys down is one save, not many.
    if (event.repeat) return;
    // A field hands over what was typed when it loses the focus.
    target.blur();
    void save();
    return;
  }
  if (!history || !$('welcome').hidden || target.matches('input, select, textarea') || dragging) return;
  const key = event.key.toLowerCase();
  const turn = () => {
    const direction = event.shiftKey ? -1 : 1;
    if (placing?.drawer) {
      placing.drawer.rotate(direction);
      updateGhost();
    } else if (placing) {
      placing.turn += direction * rules.rotationStep(placing.template.typePath);
      updateGhost();
    } else moveSelection(turnAroundPivot(direction * rotationStep()));
  };
  const back = (axis: Vec3): Vec3 => ({ x: -axis.x, y: -axis.y, z: -axis.z });
  const actions: Record<string, () => void> =
    event.ctrlKey || event.metaKey
      ? {
          z: event.shiftKey ? redo : undo,
          y: redo,
          d: duplicateSelection,
          a: () => select(new Set(getParts(history!.blueprint).map((part) => part.instanceName))),
        }
      : {
          delete: deleteSelection,
          backspace: deleteSelection,
          escape: () => {
            if (!$('welcome').hidden) showWelcome(false);
            else if (placing?.drawer?.back()) refresh();
            else if (placing) startPlacing(undefined);
            else select(new Set());
          },
          r: turn,
          m: () => {
            placing?.drawer?.nextMode();
            refresh();
          },
          b: toggleBuildMode,
          g: () => setMode('translate'),
          t: () => setMode('rotate'),
          f: () =>
            view.frame(designerSize(history!.blueprint), history!.selection.size ? history!.selection : undefined),
          arrowright: () => nudge(view.screenAxis('right')),
          arrowleft: () => nudge(back(view.screenAxis('right'))),
          arrowup: () => nudge(view.screenAxis('away')),
          arrowdown: () => nudge(back(view.screenAxis('away'))),
          pageup: () => nudge({ x: 0, y: 0, z: 1 }),
          pagedown: () => nudge({ x: 0, y: 0, z: -1 }),
        };
  // Build mode has its own keys. Only undo, redo and leaving work in both.
  if (buildMode.isActive && !((event.ctrlKey || event.metaKey) && 'zy'.includes(key)) && key !== 'b') return;
  const action = actions[key];
  if (!action) return;
  event.preventDefault();
  action();
}

const desktopFiles = desktop && new DesktopFiles(desktop, { open: openBlueprint, say });

button('open').onclick = () => {
  if (!desktopFiles) return fileInput.click();
  if (buildMode.isActive) toggleBuildMode();
  // Without an open blueprint there is nothing to go back to.
  showWelcome(!history || $('welcome').hidden === true);
};
button('open-files').onclick = () => fileInput.click();
button('new').onclick = () => {
  if (buildMode.isActive) toggleBuildMode();
  // Before anything is open there is nothing to go back to.
  showWelcome(!history || $('welcome').hidden === true);
};
fileInput.onchange = async () => {
  await openFiles(fileInput.files ?? []);
  fileInput.value = '';
};
const modelsInput = $<HTMLInputElement>('models-folder');
button('models').onclick = async () => {
  if (!desktop) return modelsInput.click();
  if (await desktop.chooseArtFolder()) await openModels(desktop.readArt);
};
// The desktop app remembers the folder, so its models are there from the start.
if (desktop) {
  const { info, readArt } = desktop;
  void info().then(({ artFolder }) => (artFolder ? openModels(readArt) : undefined));
}
modelsInput.onchange = async () => {
  if (modelsInput.files?.length) await openModels(folderReader([...modelsInput.files]));
  modelsInput.value = '';
};
button('save').onclick = () => void save();
button('build').onclick = toggleBuildMode;
button('undo').onclick = undo;
button('redo').onclick = redo;
button('translate').onclick = () => setMode('translate');
button('rotate').onclick = () => setMode('rotate');
searchInput.oninput = showLibrary;
$('details').addEventListener('keydown', (event) => {
  if (event.key !== 'Tab') return;
  const fields = [...$('details').querySelectorAll<HTMLElement>('input, select, textarea')];
  const next = fields[fields.indexOf(event.target as HTMLElement) + (event.shiftKey ? -1 : 1)];
  if (!next?.ariaLabel) return;
  // Leaving a changed field rebuilds them all, so the browser would lose its place.
  event.preventDefault();
  (event.target as HTMLElement).blur();
  $('details').querySelector<HTMLElement>(`[aria-label="${next.ariaLabel}"]`)?.focus();
});
// Otherwise the arrow keys would keep changing the step.
stepSelect.onchange = () => stepSelect.blur();
addEventListener('keydown', onKey);
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => {
  event.preventDefault();
  void openFiles(event.dataTransfer?.files ?? []);
});
addEventListener('beforeunload', (event) => {
  if (history?.isChanged) event.preventDefault();
});

$('icons').replaceChildren(...iconNames().map((value) => element('option', { value })));
$('designers').replaceChildren(
  ...DESIGNERS.map(({ mark, foundations }) =>
    element('button', {
      textContent: `Mk.${mark}, ${foundations * 8} m`,
      onclick: () => startNew(createBlueprint('New blueprint', mark)),
    }),
  ),
);
$('samples').replaceChildren(
  ...library
    .learnSamples()
    .map((files) => element('button', { textContent: files.name, onclick: () => openBlueprint(files) })),
);
refresh();
