import type { Blueprint, SaveEntity } from '../blueprint/types';
import { isPart } from '../editor/operations';
import { items } from '../catalog';
import type { EditResult } from './result';

// What smart and programmable splitters let through. The game keeps a list of rules, each with an item and the output
// that the item may leave through.

/** Outputs as the game numbers them, from left to right. Its own screen has them in this order too. */
export const OUTPUTS = [{ output: 2, side: 'Left' }, { output: 0, side: 'Center' }, { output: 1, side: 'Right' }] as const;

const rulePath = (name: string) => `/Game/FactoryGame/Resource/FilteringRules/Desc_${name}.Desc_${name}_C`;
/** What a rule can have in place of an item. The words are the designer's own. */
export const RULES = [
  { path: rulePath('Wildcard'), name: 'Any', about: 'Everything' },
  { path: rulePath('None'), name: 'None', about: 'Nothing' },
  { path: rulePath('AnyUndefined'), name: 'Any undefined', about: 'Every item that no other output names' },
  { path: rulePath('Overflow'), name: 'Overflow', about: "What the other outputs have no room for" },
] as const;
const [ANY, NONE] = RULES.map(({ path }) => path) as [string, string];

const known = new Set<string>([...RULES.map(({ path }) => path), ...items.filter(({ form }) => (form ?? 'solid') === 'solid').map(({ path }) => path)]);

interface Rule {
  item: string;
  output: number;
}

/** The rules of a new splitter, from the game's class data, and how many it can have. */
const KINDS = {
  smart: { rules: [{ item: ANY, output: 0 }, { item: NONE, output: 2 }, { item: NONE, output: 1 }], most: 3 },
  programmable: { rules: [{ item: ANY, output: 0 }], most: 64 },
};
const kindOf = (typePath: string) =>
  typePath.includes('/Build_ConveyorAttachmentSplitterSmart') ? KINDS.smart
  : typePath.includes('/Build_ConveyorAttachmentSplitterProgrammable') ? KINDS.programmable
  : undefined;

/** The parser's property types are a wide union, so the values built here are untyped. */
type Properties = Record<string, any>;
const tag = (name: string, ...children: object[]) => ({ name, children });
const property = (type: string, name: string, value: unknown) => ({ type, name, propertyTagType: tag(type), value });

function rulesIn(part: SaveEntity): Rule[] | undefined {
  const saved = (part.properties as Properties).mSortRules?.values;
  // The game leaves the list out while it's the one of a new splitter.
  return saved?.map(({ properties }: any) => ({ item: properties.ItemClass?.value.pathName ?? '', output: properties.OutputIndex?.value ?? 0 }))
    ?? kindOf(part.typePath)?.rules;
}

export interface SplitterState {
  /** The items or rules of each output, by the output's number. */
  outputs: string[][];
  /** Whether an output can have several, or none at all. */
  isProgrammable: boolean;
}

/** Undefined for any other part. */
export function splitterOf(part: SaveEntity): SplitterState | undefined {
  const kind = kindOf(part.typePath);
  if (!kind) return undefined;
  const rules = rulesIn(part)!;
  return {
    outputs: [0, 1, 2].map((output) => rules.filter((rule) => rule.output === output).map(({ item }) => item)),
    isProgrammable: kind === KINDS.programmable,
  };
}

/** Sets what may leave through one output. */
export function setSplitter(blueprint: Blueprint, ids: ReadonlySet<string>, output: number, wanted: readonly string[]): EditResult {
  const changed: string[] = [];
  const objects = blueprint.objects.map((object) => {
    const kind = isPart(object) && ids.has(object.instanceName) && kindOf(object.typePath);
    if (!kind || !OUTPUTS.some((each) => each.output === output)) return object;
    const old = rulesIn(object as SaveEntity)!;
    const others = old.filter((rule) => rule.output !== output).length;
    const valid = [...new Set(wanted)].filter((item) => known.has(item) || old.some((rule) => rule.item === item)).slice(0, kind === KINDS.smart ? 1 : kind.most - others);
    const mine = (valid.length || kind === KINDS.programmable ? valid : [NONE]).map((item) => ({ item, output }));
    // They stay where they were in the list, because the game has an order for the outputs.
    const first = old.findIndex((rule) => rule.output === output);
    const at = first < 0 ? old.length : first;
    const rules = [...old.slice(0, at), ...mine, ...old.slice(at).filter((rule) => rule.output !== output)];
    if (JSON.stringify(rules) === JSON.stringify(old)) return object;
    changed.push(object.instanceName);
    const { mSortRules: _, ...rest } = object.properties as Properties;
    if (JSON.stringify(rules) === JSON.stringify(kind.rules)) return { ...object, properties: rest } as SaveEntity;
    const mSortRules = {
      type: 'ArrayProperty',
      name: 'mSortRules',
      propertyTagType: tag('ArrayProperty', tag('StructProperty', tag('SplitterSortRule', tag('/Script/FactoryGame')))),
      values: rules.map((rule) => ({
        type: 'SplitterSortRule',
        properties: {
          ItemClass: property('ObjectProperty', 'ItemClass', { levelName: '', pathName: rule.item }),
          OutputIndex: property('IntProperty', 'OutputIndex', rule.output),
        },
      })),
    };
    return { ...object, properties: { mSortRules, ...rest } } as unknown as SaveEntity;
  });
  return { blueprint: changed.length ? { ...blueprint, objects } : blueprint, ids: changed, notes: [] };
}
