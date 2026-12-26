import { optionsOf, setOptions } from '../augment/options';
import { setSplitter, splitterOf } from '../augment/splitters';
import { changeClass, tierFamilyOf } from '../augment/tiers';
import type { Blueprint, SaveComponent, SaveEntity, Transform } from '../blueprint/types';
import { catalog } from '../catalog';
import { isLiftAttachment, placementOf, versionFor } from '../rules';
import { familyOf } from '../rules/families';
import { distance, multiply, yaw } from './math';
import { changeMaterial, painted } from './materials';
import { addPart, componentOwners, isPart, refersTo, removeParts, rewriteReferences, withObjects, type PartTemplate } from './operations';
import { isLeftHanded } from './shapes';
import { withHand } from './signals';

// Pointing with one part at a placed one of the same kind puts it in that one's place (TryUpgrade). Which holograms do
// so is in the game's public headers. That splitters, mergers and walls need Ctrl for it is on satisfactory.wiki.gg.
// Belts, lifts, pipes and power lines are in upgradeLine.ts.

const POLES = ['pole', 'outlet', 'double-outlet'];
const ALIKE = ['FGPowerSwitchHologram', 'FGRailroadSignalHologram'];
/** What joins a connection to belts and power lines. */
const JOINTS = ['mConnectedComponent', 'mWires'];

const isJoined = ({ properties }: SaveComponent): boolean => JOINTS.some((name) => refersTo(properties[name], Boolean));

/** Walls, windows, doors and gates that fill the same rectangle. Which sizes the game swaps is a guess. */
function flatSize(typePath: string): string | undefined {
  const { hologram, size } = placementOf(typePath) ?? {};
  if (hologram !== 'FGWallHologram' || !size || size.angularDepth || size.elevation || /Tris|Angular/.test(typePath)) return undefined;
  return `${size.width} ${size.height}`;
}

/** Whether every belt that is joined to the old part finds a connection at the same place, for items going the same way. */
function fitsBelts(blueprint: Blueprint, placed: SaveEntity, typePath: string): boolean {
  const points = placementOf(typePath)?.connections ?? [];
  return blueprint.objects.every((object) => {
    if (isPart(object) || object.parentEntityName !== placed.instanceName || !isJoined(object)) return true;
    const name = object.instanceName.slice(placed.instanceName.length + 1).toLowerCase();
    const old = placementOf(placed.typePath)?.connections.find((point) => point.name.toLowerCase() === name);
    return old && points.some((point) => point.name === old.name && point.direction === old.direction && distance(point.position, old.position) < 1);
  });
}

export const isFlatWall = (typePath: string): boolean => flatSize(typePath) !== undefined;

/** The class that takes the placed part's place when this one is pointed at it. Undefined if it is built beside it. */
export function replacementFor(blueprint: Blueprint, typePath: string, placed: SaveEntity, isCtrlHeld: boolean): string | undefined {
  const made = versionFor(typePath, isLiftAttachment(placed.typePath));
  if (made === placed.typePath) return undefined;
  const family = tierFamilyOf(made);
  if (family) return POLES.includes(family.id) && tierFamilyOf(placed.typePath) === family ? made : undefined;
  const [own, other] = [made, placed.typePath].map((path) => placementOf(path)?.hologram);
  if (own === undefined || own !== other) return undefined;
  if (ALIKE.includes(own)) return made;
  if (!isCtrlHeld) return undefined;
  if (own === 'FGConveyorAttachmentHologram') return fitsBelts(blueprint, placed, made) ? made : undefined;
  const size = flatSize(made);
  return size && size === flatSize(placed.typePath) ? made : undefined;
}

const TURNED_AROUND = yaw(180);

/** Sets a part to what the one whose place it takes was set to, as far as it has the same settings. That the game does so too is a guess. */
function withSettingsOf(blueprint: Blueprint, id: string, placed: SaveEntity): Blueprint {
  const own = new Set([id]);
  const outputs = splitterOf(placed)?.outputs ?? [];
  // A Smart Splitter lists center, left and right in this order.
  const sorted = [0, 2, 1].filter((output) => outputs[output]).reduce((result, output) => setSplitter(result, own, output, outputs[output]!).blueprint, blueprint);
  const options = optionsOf(placed);
  return options ? setOptions(sorted, own, options).blueprint : sorted;
}

export const placeOf = ({ transform }: SaveEntity, isTurned: boolean): Transform =>
  isTurned ? { ...transform, rotation: multiply(transform.rotation, TURNED_AROUND) } : transform;

/** Puts a new part in the place of another, joined as the old one was. Throws an error with the reason if it can't go there. */
export function replacePart(blueprint: Blueprint, placed: SaveEntity, template: PartTemplate, isTurned = false): Blueprint {
  const { typePath } = template;
  const id = placed.instanceName;
  if (tierFamilyOf(typePath)) {
    const { name, recipePath } = catalog.get(typePath)!;
    const { blueprint: changed, ids, notes } = changeClass(blueprint, new Set([id]), { typePath, recipePath: recipePath! }, name);
    if (ids.length === 0) throw new Error(notes[0]!.message);
    return changed;
  }
  if (isFlatWall(typePath)) return changeMaterial(blueprint, id, template, placeOf(placed, isTurned));

  const isSignal = familyOf(typePath) === 'signal';
  const added = addPart(blueprint, painted(placed, isSignal ? withHand(template, isLeftHanded(placed)) : template), placed.transform);
  const own = added.ids[0]!;
  const owners = componentOwners(added.blueprint);
  const renamed = new Map([[id, own]]);
  const joints = new Map<string, SaveComponent>();
  for (const object of added.blueprint.objects) {
    if (isPart(object) || object.parentEntityName !== own) continue;
    const old = added.blueprint.objects.find((other): other is SaveComponent =>
      !isPart(other) && other.parentEntityName === id && other.instanceName.slice(id.length).toLowerCase() === object.instanceName.slice(own.length).toLowerCase());
    if (!old) continue;
    renamed.set(old.instanceName, object.instanceName);
    joints.set(object.instanceName, old);
  }
  const isRenamed = (name: string) => renamed.has(name);
  const objects = added.blueprint.objects.map((object) => {
    if (owners.get(object.instanceName) === id) return object;
    const joint = joints.get(object.instanceName);
    if (!joint && !refersTo(object.properties, isRenamed) && !refersTo(object.specialProperties, isRenamed)) return object;
    const copy = structuredClone(object);
    for (const name of joint ? JOINTS : []) if (joint!.properties[name]) copy.properties[name] = structuredClone(joint!.properties[name]);
    rewriteReferences(copy.properties, (name) => renamed.get(name));
    rewriteReferences(copy.specialProperties, (name) => renamed.get(name));
    return copy;
  });
  return withSettingsOf(removeParts(withObjects(added.blueprint, objects), new Set([id])), own, placed);
}
