import { inputSlots } from '../blueprint/parts';
import type { Blueprint, SaveComponent } from '../blueprint/types';
import { isPart, ownerOf } from '../editor/operations';
import { itemAt, recipeAt, recipesFor, type Recipe, type ItemAmount } from './gameData';
import { Notes, type EditResult } from './result';

/** The parser's property types are a wide union, so the values built here are untyped. */
type Properties = Record<string, any>;

const reference = (pathName: string) => ({ levelName: '', pathName });
const typed = (type: string, name: string, children: unknown[] = []) => ({
  type,
  name,
  propertyTagType: { name: type, children },
});
const plain = (name: string, ...children: unknown[]) => ({ name, children });
const GAME = plain('/Script/FactoryGame');

const ANY_ITEM = '/Script/FactoryGame.FGItemDescriptor';
/** What the game saves as the room for one fluid (its SS_FLUID stack, in litres). */
const FLUID_ROOM = 50_000;

const isFluid = ({ itemPath }: ItemAmount): boolean => (itemAt(itemPath)?.form ?? 'solid') !== 'solid';

/** An empty inventory slot set aside for one item, as the game saves it. */
const emptySlot = (pathName: string) => ({
  type: 'InventoryStack',
  properties: {
    Item: {
      ...typed('StructProperty', 'Item', [plain('InventoryItem', GAME)]),
      flags: 8,
      value: { itemReference: reference(pathName), itemState: { hasValidStruct: false } },
    },
    NumItems: { ...typed('IntProperty', 'NumItems'), value: 0 },
  },
});

/** Sets an inventory's slots aside for these items. Slots past the last item accept anything. */
function setSlots(inventory: SaveComponent, amounts: readonly ItemAmount[], slots: number): void {
  const all = Array.from({ length: Math.max(slots, amounts.length) }, (_, i) => amounts[i]);
  Object.assign(inventory.properties as Properties, {
    mInventoryStacks: {
      ...typed('ArrayProperty', 'mInventoryStacks', [plain('StructProperty', plain('InventoryStack', GAME))]),
      values: all.map((amount) => emptySlot(amount?.itemPath ?? '')),
    },
    mArbitrarySlotSizes: {
      ...typed('ArrayProperty', 'mArbitrarySlotSizes', [plain('IntProperty')]),
      values: all.map((amount) => (amount && isFluid(amount) ? FLUID_ROOM : 0)),
    },
    mAllowedItemDescriptors: {
      ...typed('ArrayProperty', 'mAllowedItemDescriptors', [plain('ObjectProperty')]),
      values: all.map((amount) => reference(amount?.itemPath ?? ANY_ITEM)),
    },
  });
}

const count = (amount: number, one: string) => `${amount} ${one}${amount === 1 ? '' : 's'}`;

/** Compares what the recipe needs with what is attached to the machine. */
function describeFit(recipe: Recipe, components: readonly SaveComponent[]): string[] {
  const attached = (kind: 'belt' | 'pipe', side: 'Input' | 'Output') =>
    components.filter(
      (component) =>
        component.typePath.endsWith(kind === 'belt' ? '.FGFactoryConnectionComponent' : '.FGPipeConnectionFactory') &&
        new RegExp(side, 'i').test(component.instanceName.slice(component.instanceName.lastIndexOf('.') + 1)) &&
        component.properties.mConnectedComponent?.value?.pathName,
    ).length;
  const messages: string[] = [];
  for (const [side, amounts] of [['Input', recipe.ingredients], ['Output', recipe.products]] as const) {
    const verb = side === 'Input' ? 'takes in' : 'puts out';
    const fluids = amounts.filter(isFluid).length;
    const solids = amounts.length - fluids;
    const belts = attached('belt', side);
    const pipes = attached('pipe', side);
    // Several items can share a belt, so only a missing belt is worth a warning.
    if (solids > 0 && belts === 0) messages.push(`${recipe.name} ${verb} ${count(solids, 'solid item')}, but no belt is attached for that.`);
    if (solids === 0 && belts > 0) messages.push(`${recipe.name} ${verb} no solid items, so the attached belt has nothing to do.`);
    if (fluids > pipes) messages.push(`${recipe.name} ${verb} ${count(fluids, 'fluid')}, but ${count(pipes, 'pipe')} ${pipes === 1 ? 'is' : 'are'} attached for that.`);
    if (pipes > fluids) messages.push(`${recipe.name} ${verb} ${count(fluids, 'fluid')}, so an attached pipe has nothing to do.`);
  }
  return messages;
}

/** Everything reachable from these parts through pipes. */
function pipeNetwork(blueprint: Blueprint, start: ReadonlySet<string>): Set<string> {
  const owners = new Map(blueprint.objects.map((object) => [object.instanceName, ownerOf(object)]));
  const machines = new Set(
    blueprint.objects.filter((object) => object.typePath.endsWith('.FGPipeConnectionFactory')).map(ownerOf),
  );
  const next = new Map<string, string[]>();
  for (const object of blueprint.objects) {
    if (isPart(object) || !/\.FGPipeConnection(Component|Factory)$/.test(object.typePath)) continue;
    const other = owners.get(object.properties.mConnectedComponent?.value?.pathName ?? '');
    if (other) next.set(ownerOf(object), [...(next.get(ownerOf(object)) ?? []), other]);
  }
  const found = new Set(start);
  const queue = [...start];
  for (let part = queue.pop(); part !== undefined; part = queue.pop()) {
    // Fluid doesn't pass through a machine to its other pipes.
    if (machines.has(part) && !start.has(part)) continue;
    for (const other of next.get(part) ?? []) {
      if (found.has(other)) continue;
      found.add(other);
      queue.push(other);
    }
  }
  return found;
}

const currentRecipe = (part: Blueprint['objects'][number]): string =>
  part.properties.mCurrentRecipe?.value?.pathName ?? '';

/** Whether this kind of part makes things from recipes the person can choose. */
export const isMachine = (typePath: string): boolean => recipesFor(typePath).length > 0;

/** The recipe a machine is set to, or undefined if none is. */
export const recipeOf = (part: Blueprint['objects'][number]): Recipe | undefined => recipeAt(currentRecipe(part));

/**
 * Sets a recipe on every machine among `ids` (or in the whole blueprint) that can make it.
 * Leftover items and fluids of the old recipe are cleared. Clock speed and power shards stay.
 */
export function changeRecipe(blueprint: Blueprint, ids: ReadonlySet<string> | undefined, recipePath: string): EditResult {
  const recipe = recipeAt(recipePath);
  if (!recipe) throw new Error(`Unknown recipe: ${recipePath}`);
  const notes = new Notes();
  const changed = new Set<string>();
  for (const part of blueprint.objects) {
    if (!isPart(part) || (ids && !ids.has(part.instanceName))) continue;
    if (!recipe.producedIn.includes(part.typePath)) continue;
    if (currentRecipe(part) !== recipePath) changed.add(part.instanceName);
  }
  if (changed.size === 0) return { blueprint, ids: [], notes: [] };

  const drained = pipeNetwork(blueprint, changed);
  const components = new Map<string, SaveComponent[]>();
  /** Every input of the machine has a slot, also those that the recipe doesn't use. */
  const inputsOf = new Map(blueprint.objects.map(({ instanceName, typePath }) => [instanceName, inputSlots(typePath)]));
  const objects = blueprint.objects.map((object) => {
    const owner = ownerOf(object);
    const isChanged = changed.has(owner);
    if (!isChanged && !(drained.has(owner) && object.properties.mFluidBox)) return object;
    const copy = structuredClone(object);
    // The game doesn't save that there is none.
    delete copy.properties.mFluidBox;
    if (!isChanged) return copy;
    if (isPart(copy)) {
      (copy.properties as Properties).mCurrentRecipe = {
        ...typed('ObjectProperty', 'mCurrentRecipe'),
        value: reference(recipePath),
      };
      return copy;
    }
    components.set(owner, [...(components.get(owner) ?? []), copy]);
    const slots = copy.properties.mInventoryStacks?.values?.length ?? 0;
    if (copy.instanceName.endsWith('.InputInventory')) setSlots(copy, recipe.ingredients, inputsOf.get(owner) ?? slots);
    if (copy.instanceName.endsWith('.OutputInventory')) setSlots(copy, recipe.products, slots);
    return copy;
  });
  for (const id of changed)
    for (const message of describeFit(recipe, components.get(id) ?? [])) notes.add('warning', message, id);
  return { blueprint: { ...blueprint, objects }, ids: [...changed], notes: notes.list() };
}
