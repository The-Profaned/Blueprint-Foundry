import { blueprintIO } from '../blueprint/io';
import type { Blueprint, BlueprintFiles } from '../blueprint/types';
import { catalog } from '../catalog';
import { isLiftAttachment, versionFor } from '../rules';
import { isForbiddenInDesigner, isWire } from '../rules/families';
import { swatchesIn } from './paint';
import { settingOf } from './setting';
import { newPart, newPartTypes, savedDirections } from '../blueprint/parts';
import { SWATCHES } from '../blueprint/swatches';
import { canUseTemplate, isPart, makeTemplate, type PartTemplate } from './operations';

// New parts are copied from real ones where possible, so the game gets exactly the data it wrote
// itself. The library starts with the sample blueprints and learns from every blueprint opened.
// The rest are made from the game's class data.

const samples = import.meta.glob('../blueprint/fixtures/*.{sbp,sbpcfg}', {
  query: '?url&inline',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** The bytes in a base64 data URL. */
const decode = (url: string): Uint8Array =>
  Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (character) => character.charCodeAt(0));

/** Pieces of other buildings, which the player never places. */
const NOT_BUILT_ALONE = /Integrated_C$|Build_(Storage)?Blueprint_C$/;

/** How long a new beam is, in cm. The inspector changes it. */
const NEW_BEAM = 400;

/** What the player or a running factory sets in a splitter, merger, valve, switch, light or platform. */
const SETTINGS = ['mSortRules', 'mItemToLastOutputMap', 'mLastItem', 'mLastOutputIndex', 'mCurrentInputIndices', 'mCurrentInputPriorityGroupIndex', 'mUserFlowLimit', 'mSwitchData', 'mIsInLoadMode', 'mForceVehicleFuelType',
  'mInputPriorities', 'mPriority', 'mIsSwitchOn', 'mHasBuildingTag', 'mBuildingTag', 'mLastEditedBy', 'mIsEnabled', 'mLightControlData', 'mSongID', 'mIsLeftHanded', 'mDoorState', 'mDoorConfiguration', 'mPortalName'];

/** What a sign shows. A new one has the look that `newPart` gives it, if any. */
const SIGN = /^m(SoftActivePrefabLayout|ActivePrefabLayout|(Global)?Prefab(Text|Icon)ElementSaveData|(Foreground|Background|Auxilary)Color|Emissive|Glossiness|LastEditedBy)$/;

/** The saved part as it was when it was just built: default paint and length, and nothing in it. */
function asNew(template: PartTemplate): PartTemplate {
  const { part, components } = template;
  for (const { properties } of components) {
    // The number of the pipes it was joined to. The game gives out its own when it loads.
    delete properties.mPipeNetworkID;
    for (const stack of properties.mInventoryStacks?.values ?? []) {
      const { Item, NumItems } = stack.properties;
      if (Item) Item.value = { itemReference: { levelName: '', pathName: '' }, itemState: { hasValidStruct: false } };
      if (NumItems) NumItems.value = 0;
    }
  }
  for (const name of SETTINGS) delete part.properties[name];
  // The game always has it in an elevator.
  if (!template.typePath.endsWith('.Build_Elevator_C')) delete part.properties.mIsProductionPaused;
  if (part.properties.mLength) part.properties.mLength.value = NEW_BEAM;
  const paint = newPart(template.typePath)?.part.properties;
  if (/\.Build_StandaloneWidgetSign_/.test(template.typePath)) {
    const only = (properties: object, isOfSign: boolean) => Object.fromEntries(Object.entries(properties).filter(([name]) => SIGN.test(name) === isOfSign));
    part.properties = { ...only(paint ?? {}, true), ...only(part.properties, false) } as typeof part.properties;
  }
  if (paint?.mInputPriorities) part.properties.mInputPriorities = paint.mInputPriorities;
  if (paint)
    for (const name of ['mColorSlot', 'mCustomizationData']) {
      if (paint[name]) part.properties[name] = paint[name];
      else delete part.properties[name];
    }
  return template;
}

/** What the connections of a splitter or merger are called on a lift. The bottom and top take the place of those in line. */
const ON_LIFT = {
  Splitter: { Input1: 'BottomConnection', Output1: 'TopConnection', Output2: 'Output1', Output3: 'Output2' },
  Merger: { Input1: 'BottomConnection', Output1: 'TopConnection', Input2: 'Input1', Input3: 'Input2' },
} as Record<string, Record<string, string>>;

/** A splitter or merger as the game saves it on a lift, which is the same way under other names. */
function onLift(template: PartTemplate): PartTemplate | undefined {
  const typePath = versionFor(template.typePath, true);
  const recipe = catalog.get(typePath)?.recipePath;
  const [, kind = ''] = /Attachment(Splitter|Merger)/.exec(typePath) ?? [];
  if (!recipe || typePath === template.typePath) return undefined;
  const { instanceName } = template.part;
  const newName = instanceName.replace(/Build_\w+_C/, typePath.slice(typePath.lastIndexOf('.') + 1));
  const rename = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (value === template.typePath) return typePath;
      if (!value.startsWith(instanceName)) return value;
      return newName + value.slice(instanceName.length).replace(/\w+$/, (name) => ON_LIFT[kind]![name] ?? name);
    }
    if (Array.isArray(value)) return value.map(rename);
    if (value === null || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rename(child)]));
  };
  const made = rename(template) as PartTemplate;
  const { properties } = made.part;
  properties.mBuiltWithRecipe.value.pathName = recipe;
  // Its rules name sides that aren't the same ones here.
  delete properties.mSortRules;
  // shortcut: the order was seen on splitters going up and a merger going down: into it, out of it, then the sides.
  const side = kind === 'Splitter' ? 'OUTPUT' : 'INPUT';
  properties.mSavedDirections = savedDirections(['INPUT', 'OUTPUT', side, side]);
  // Not seen on a lift.
  delete properties.mInputPriorities;
  return made;
}

export class PartLibrary {
  private templates = new Map<string, PartTemplate>();
  private made: PartTemplate[] | undefined;
  /** The game's colour swatches and finishes, and any others seen in a blueprint. */
  readonly swatches = new Set<string>(SWATCHES.map(({ id }) => id));

  learn(blueprint: Blueprint): void {
    for (const swatch of swatchesIn(blueprint)) this.swatches.add(swatch);
    for (const object of blueprint.objects) {
      if (!isPart(object)) continue;
      const known = this.templates.get(object.typePath);
      if (known?.saveVersion === blueprint.header.saveVersion) continue;
      this.templates.set(object.typePath, asNew(makeTemplate(blueprint, object.instanceName)));
    }
    this.addOtherMarks();
  }

  /**
   * A belt, lift or pipe of another mark is saved the same way under its own name, so one real
   * Mk.4 is enough to make the others. The FICSMAS lights are a power line with another mesh.
   */
  private addOtherMarks(): void {
    const familyOf = (typePath: string) =>
      isWire(typePath) ? 'Wire' : /\.Build_(ConveyorBelt|ConveyorLift|Pipeline)(Mk\d|(MK2)?(_NoIndicator)?)_C$/.exec(typePath)?.[1];
    const className = (typePath: string) => typePath.slice(typePath.lastIndexOf('.') + 1);
    for (const { typePath, recipePath } of catalog.all()) {
      const family = familyOf(typePath);
      if (!family || !recipePath || this.templates.has(typePath)) continue;
      const known = [...this.templates.values()].find((template) => familyOf(template.typePath) === family);
      if (!known) continue;
      const rename = (value: unknown): unknown => {
        if (typeof value === 'string')
          return value.replace(known.typePath, typePath).replace(className(known.typePath), className(typePath));
        if (Array.isArray(value)) return value.map(rename);
        if (value === null || typeof value !== 'object') return value;
        return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, rename(child)]));
      };
      const template = rename(known) as PartTemplate;
      template.part.properties.mBuiltWithRecipe.value.pathName = recipePath;
      // Pipes with a flow indicator may save more than the clean ones do, and no lights have been seen in a save.
      if (family === 'Pipeline' || family === 'Wire') template.proven = false;
      this.templates.set(typePath, template);
    }
    for (const template of [...this.templates.values()]) {
      const version = onLift(template);
      if (version && !this.templates.has(version.typePath)) this.templates.set(version.typePath, version);
    }
  }

  /** Learns the bundled samples and returns them. */
  learnSamples(): BlueprintFiles[] {
    const loaded = Object.keys(samples)
      .filter((file) => file.endsWith('.sbp'))
      .sort()
      .map((file) => ({
        name: file.replace(/^.*\/|\.sbp$/g, ''),
        sbp: decode(samples[file]!),
        sbpcfg: decode(samples[`${file}cfg`]!),
      }));
    for (const files of loaded) this.learn(blueprintIO.read(files));
    return loaded;
  }

  get(typePath: string): PartTemplate | undefined {
    return this.templates.get(typePath);
  }
  /** Everything that can go into this blueprint, or into a new one. Real parts come first. */
  all(blueprint?: Blueprint): PartTemplate[] {
    const fits = (template: PartTemplate) => !blueprint || canUseTemplate(blueprint, template);
    const real = [...this.templates.values()].filter(fits);
    const covered = new Set(real.map(({ typePath }) => typePath));
    this.made ??= newPartTypes()
      .filter((typePath) => !isForbiddenInDesigner(typePath) && !NOT_BUILT_ALONE.test(typePath))
      .map((typePath): PartTemplate => {
        if (isLiftAttachment(typePath)) return onLift(newPart(versionFor(typePath, false))!)!;
        // Without its setting, the game would load a ladder of no pieces.
        const [part, setting] = [newPart(typePath)!, settingOf(typePath)];
        return setting ? setting.save(part, setting.start) : part;
      });
    return [...real, ...this.made.filter((template) => !covered.has(template.typePath) && fits(template))];
  }
}
