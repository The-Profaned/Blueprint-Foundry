import {
  changeRecipe, changeTier, extentOf, isMachine, markOf, mirrorParts, recipeOf, recipesFor, repeatParts, suggestStep,
  tierFamilyOf, TIER_FAMILIES, type EditResult, type Note,
} from '../augment';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { ZERO } from './math';
import { partName } from './names';
import { isPart, isWire, withOwn } from './operations';

/** What the panel needs from the editor. */
export interface PanelHost {
  blueprint: Blueprint;
  /** The chosen parts without power lines. Empty means the whole blueprint. */
  selection: ReadonlySet<string>;
  /** Returns the blueprint as it is then, which is the old one if the game doesn't allow the change. */
  commit(blueprint: Blueprint, selection?: ReadonlySet<string>): Blueprint;
  select(ids: ReadonlySet<string>): void;
  refresh(): void;
}

type Axis = 'x' | 'y';
type Direction = `${'+' | '-'}${'x' | 'y' | 'z'}`;
const DIRECTIONS: [Direction, string][] = [
  ['+x', '+X'], ['-x', '-X'], ['+y', '+Y'], ['-y', '-Y'], ['+z', 'Up'], ['-z', 'Down'],
];

// What the person last chose, kept while the panel is drawn again.
let mirrorAxis: Axis = 'x';
let direction: Direction = '+x';
let copies = 1;
/** What the last edit had to say, shown until the blueprint changes again. */
let report: { blueprint: Blueprint; notes: Note[]; done: string; retry?: () => void } | undefined;

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]>,
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}
const label = (textContent: string) => make('span', { className: 'muted', textContent });
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function dropdown(name: string, options: readonly (readonly [value: string, text: string])[], value: string, onPick: (value: string) => void) {
  const select = make(
    'select',
    { ariaLabel: name },
    ...options.map(([id, text]) => make('option', { value: id, textContent: text, selected: id === value })),
  );
  select.onchange = () => onPick(select.value);
  return select;
}

function group<T, K>(list: readonly T[], keyOf: (item: T) => K | undefined): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of list) {
    const key = keyOf(item);
    if (key !== undefined) groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

/** The one value they all share, or '' when they differ. */
const shared = (values: readonly (string | undefined)[]): string =>
  values.every((value) => value === values[0]) ? (values[0] ?? '') : '';

/** Tools that change a design as a whole: tiers, recipes, mirroring and repeating. */
export function augmentPanel(host: PanelHost): Node[] {
  const { blueprint, selection } = host;
  if (report && report.blueprint !== blueprint) report = undefined;
  const chosen = withOwn(blueprint, selection);
  const parts = blueprint.objects.filter(
    (object): object is SaveEntity =>
      isPart(object) && !isWire(object) && (selection.size === 0 || chosen.has(object.instanceName)),
  );
  if (parts.length === 0) return [];
  const ids = new Set(parts.map(({ instanceName }) => instanceName));

  const apply = (result: EditResult, done: string, next?: ReadonlySet<string>, retry?: () => void) => {
    const wanted = result.blueprint !== blueprint;
    const now = wanted ? host.commit(result.blueprint, next) : blueprint;
    const isDone = now !== blueprint;
    report = { blueprint: now, notes: wanted && !isDone ? [] : result.notes, done: isDone ? done : '', ...(retry && { retry }) };
    host.refresh();
  };

  return [
    make('h2', { textContent: selection.size ? 'Change the selected parts' : 'Change the whole design' }),
    ...reportNodes(host),
    make('div', { className: 'fields' }, ...tierFields(), ...recipeFields()),
    ...mirrorTools(),
    ...repeatTools(),
  ];

  function tierFields(): Node[] {
    const byFamily = group(parts, ({ typePath }) => tierFamilyOf(typePath)?.id);
    return TIER_FAMILIES.flatMap(({ id, name, tiers }) => {
      const members = byFamily.get(id);
      if (!members) return [];
      const current = shared(members.map(({ typePath }) => String(markOf(typePath))));
      const options = tiers.map(({ mark }) => [String(mark), `Mk.${mark}`] as const);
      return [
        label(name),
        dropdown(name, current ? options : [['', 'Mixed'], ...options], current, (value) => {
          if (!value) return;
          const result = changeTier(blueprint, ids, id, Number(value));
          apply(result, `Changed ${count(result.ids.length, 'part')} to Mk.${value}.`, selection.size ? selectionAfter(result) : undefined);
        }),
      ];
    });
  }

  /** Changing a tier renames parts, so the same places in the list give the new names. */
  function selectionAfter({ blueprint: next }: EditResult): ReadonlySet<string> {
    const names = new Set<string>();
    blueprint.objects.forEach(({ instanceName }, i) => {
      if (selection.has(instanceName)) names.add(next.objects[i]!.instanceName);
    });
    return names;
  }

  function recipeFields(): Node[] {
    const byMachine = group(parts, ({ typePath }) => (isMachine(typePath) ? typePath : undefined));
    return [...byMachine].flatMap(([typePath, machines]) => {
      const name = `${partName(typePath)} recipe`;
      const current = shared(machines.map((machine) => recipeOf(machine)?.path));
      const options = recipesFor(typePath)
        .map(({ path, name: recipe }) => [path, recipe] as const)
        .sort(([, a], [, b]) => a.localeCompare(b));
      const isListed = options.some(([path]) => path === current);
      const none = machines.some((machine) => recipeOf(machine)) ? 'Mixed' : 'None';
      return [
        label(name),
        dropdown(name, isListed ? options : [['', none], ...options], current, (path) => {
          if (!path) return;
          const members = new Set(machines.map(({ instanceName }) => instanceName));
          const result = changeRecipe(blueprint, members, path);
          apply(result, `Changed the recipe of ${count(result.ids.length, 'machine')}.`);
        }),
      ];
    });
  }

  function mirrorTools(): Node[] {
    const { low, high } = extentOf(blueprint, ids, mirrorAxis);
    // Without a selection the design turns over around the middle of the designer.
    const middle = selection.size ? (low + high) / 2 : 0;
    const run = (at: number, copy: boolean, skipBlocked = false) => {
      const result = mirrorParts(blueprint, { ids, axis: mirrorAxis, at, copy, skipBlocked });
      const canSkip = !skipBlocked && result.notes.some(({ severity }) => severity === 'blocked');
      const isPartial = canSkip && new Set(result.notes.flatMap(({ partIds }) => partIds)).size < ids.size;
      apply(
        result,
        copy ? `Added a mirrored copy of ${count(result.ids.length, 'part')}.` : `Mirrored ${count(result.ids.length, 'part')}.`,
        copy ? new Set(result.ids) : undefined,
        isPartial ? () => run(at, copy, true) : undefined,
      );
    };
    return [
      make('h3', { textContent: 'Mirror' }),
      make(
        'div',
        { className: 'fields' },
        label('Direction'),
        dropdown('Mirror direction', [['x', 'Along X'], ['y', 'Along Y']], mirrorAxis, (value) => {
          mirrorAxis = value as Axis;
          host.refresh();
        }),
      ),
      make(
        'div',
        { className: 'actions' },
        make('button', { textContent: 'Mirror', onclick: () => run(middle, false) }),
        make('button', { textContent: 'Add mirrored copy', title: 'Puts it right beside the original', onclick: () => run(high, true) }),
      ),
    ];
  }

  function repeatTools(): Node[] {
    const axis = direction[1] as 'x' | 'y' | 'z';
    const step = make('input', {
      type: 'number', step: 'any', min: '0', ariaLabel: 'Spacing in metres', value: String(suggestStep(blueprint, ids, axis) / 100),
    });
    const amount = make('input', { type: 'number', step: '1', min: '1', max: '50', ariaLabel: 'Copies', value: String(copies) });
    amount.onchange = () => (copies = Math.min(50, Math.max(1, Math.round(amount.valueAsNumber) || 1)));
    const run = () => {
      const length = step.valueAsNumber * 100;
      if (!(length > 0)) return;
      const shift = { ...ZERO, [axis]: direction.startsWith('-') ? -length : length };
      const result = repeatParts(blueprint, { ids, step: shift, count: copies });
      apply(result, `Added ${result.added} ${result.added === 1 ? 'copy' : 'copies'}.`, new Set(result.ids));
    };
    return [
      make('h3', { textContent: 'Repeat' }),
      make(
        'div',
        { className: 'fields' },
        label('Direction'),
        dropdown('Repeat direction', DIRECTIONS, direction, (value) => {
          direction = value as Direction;
          host.refresh();
        }),
        label('Spacing (m)'), step,
        label('Copies'), amount,
      ),
      make('div', { className: 'actions' }, make('button', { textContent: 'Repeat', onclick: run })),
    ];
  }
}

function reportNodes(host: PanelHost): Node[] {
  if (!report) return [];
  const { notes, done, retry } = report;
  const text = ({ message, partIds }: Note) => (partIds.length > 1 ? `${partIds.length} parts: ${message}` : message);
  return [
    ...(done ? [make('p', { role: 'status', textContent: done })] : []),
    make(
      'div',
      { className: 'notes' },
      ...notes.map((note) =>
        make('button', {
          className: note.severity === 'blocked' ? 'error' : 'warning',
          textContent: text(note),
          title: 'Select these parts',
          onclick: () => host.select(new Set(note.partIds)),
        }),
      ),
    ),
    ...(retry ? [make('div', { className: 'actions' }, make('button', { textContent: 'Mirror without them', onclick: retry }))] : []),
  ];
}
