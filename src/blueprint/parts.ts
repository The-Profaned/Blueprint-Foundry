import buildables from './buildables.json';
import gameFormat from './gameFormat.json';
import { newSign, withSign } from './signs';
import { swatchPath, SWATCHES } from './swatches';
import type { SaveComponent, SaveEntity, Vec3 } from './types';

/** One kind of part, from the game's own class data. tools/buildables.py writes the list. */
interface Buildable {
  /** The game's C++ class behind it. */
  native: string;
  recipe: string;
  /** Name, class and object flags of each component the game saves with the part. */
  components?: [name: string, className: string, flags: number][];
  /** The numbers of the feet that its legs stand on. */
  feet?: number[];
  /** The swatch new parts get, when it isn't the player's first one. */
  swatch?: string;
  /** Color slot that a saved part has when the file doesn't mention one. */
  colorSlot?: number;
  /** How many Somersloops fit the machine, when it isn't one. */
  boostSlotSize?: number;
  noBoost?: boolean;
  /** Belt and pipe connections of a production machine. */
  inputs?: number;
  outputs?: number;
}

// TypeScript reads the lists in the JSON as lists of any length.
const known = { ...buildables } as unknown as Record<string, Buildable | undefined>;

/** The piece of railway inside a train station or platform. It is a part of its own, which the player can't build. */
export const PLATFORM_TRACK = '/Game/FactoryGame/Buildable/Factory/Train/Track/Build_RailroadTrackIntegrated.Build_RailroadTrackIntegrated_C';
known[PLATFORM_TRACK] = {
  native: 'FGBuildableRailroadTrack',
  recipe: '/Game/FactoryGame/Recipes/Buildings/Recipe_RailroadTrackIntegrated.Recipe_RailroadTrackIntegrated_C',
  // The game saves them in this order.
  components: ['TrackConnection1', 'TrackConnection0'].map((name) => [name, 'FGRailroadTrackConnectionComponent', 262152]),
};

/** A new part with its components, at the origin. It has the shape of the editor's PartTemplate. */
export interface NewPart {
  typePath: string;
  part: SaveEntity;
  components: SaveComponent[];
  saveVersion: number;
  ue5Version: number;
  /**
   * True when parts of the same game class were compared with saved ones. The others follow the
   * game's class data too, but leave settings that no sample has shown, such as a container's slots.
   */
  proven: boolean;
}

const LEVEL = 'Persistent_Level';
const FIRST_SWATCH = swatchPath('Slot0');
const SCRIPT = '/Script/FactoryGame';

// The forms below are the parser's, for the way the game tags each property.

const tag = (name: string, ...children: object[]) => ({ name, children });
const structTag = (name: string, source = SCRIPT) => tag('StructProperty', tag(name, tag(source)));
const ref = (pathName: string) => ({ levelName: pathName.startsWith(LEVEL) ? LEVEL : '', pathName });
const NOTHING = { levelName: '', pathName: '' };

/** How the game types a choice from one of its own lists. */
export const enumTag = (name: string) => ({
  name: 'EnumProperty',
  children: [{ name, children: [{ name: '/Script/FactoryGame', children: [] }] }, { name: 'ByteProperty', children: [] }],
});

/** A choice from one of the game's own lists. */
export const enumProperty = (name: string, list: string, value: string) => ({
  type: 'EnumProperty', name, propertyTagType: enumTag(list), value: { name: list, value: `${list}::${value}` },
});

export const referenceTo = ref;
/** A list of references to other objects. */
export const listProperty = (name: string, values: object[]) => arrayProperty(name, tag('ObjectProperty'), values);

/** Which way each connection of a splitter or merger goes, in the game's own order. */
export const savedDirections = (ways: string[]) =>
  arrayProperty('mSavedDirections', enumTag('EFactoryConnectionDirection'), ways.map((way) => `EFactoryConnectionDirection::FCD_${way}`)) as any;

export const objectProperty = (name: string, pathName: string) => ({
  type: 'ObjectProperty',
  name,
  propertyTagType: tag('ObjectProperty'),
  value: ref(pathName),
});
/** Which of its tracks a switch is set to, counted from 0. */
export const switchData = (position: number) => ({
  type: 'StructProperty',
  name: 'mSwitchData',
  propertyTagType: structTag('SwitchData'),
  value: {
    type: 'SwitchData',
    properties: { Position: { type: 'ByteProperty', name: 'Position', propertyTagType: tag('ByteProperty'), value: { type: 'None', value: position } } },
  },
}) as any;

const arrayProperty = (name: string, of: object, values: unknown[]) => ({
  type: 'ArrayProperty',
  name,
  propertyTagType: tag('ArrayProperty', of),
  values,
});

const builtBy = {
  type: 'StructProperty',
  name: 'BuiltBy',
  propertyTagType: structTag('PlayerInfoHandle'),
  flags: 8,
  value: { serviceProvider: 6, playerInfoTableIndex: 0 },
};

const vector = (name: string, value: Vec3) => ({
  type: 'StructProperty', name, propertyTagType: structTag('Vector', '/Script/CoreUObject'), flags: 8, value,
});

/** A line from the part's own place straight to `end`, as belts, pipes and tracks save theirs. */
export const straightSpline = (end: Vec3, tangent: Vec3) =>
  arrayProperty('mSplineData', structTag('SplinePointData', '/Script/Engine'), [{ x: 0, y: 0, z: 0 }, end].map((location) => ({
    type: 'SplinePointData',
    properties: {
      Location: vector('Location', { ...location }),
      ArriveTangent: vector('ArriveTangent', { ...tangent }),
      LeaveTangent: vector('LeaveTangent', { ...tangent }),
    },
  })));

const customization = (swatch: string) => ({
  type: 'StructProperty',
  name: 'mCustomizationData',
  propertyTagType: structTag('FactoryCustomizationData'),
  value: { type: 'FactoryCustomizationData', properties: { SwatchDesc: objectProperty('SwatchDesc', swatch) } },
});

const colorSlot = (value: number) => ({
  type: 'ByteProperty',
  name: 'mColorSlot',
  propertyTagType: tag('ByteProperty'),
  value: { value },
});

/**
 * The colour slot that goes with a swatch, as the game saves it. Undefined where the game leaves
 * it out: for metal finishes, and where it is the part's own default.
 */
export function colorSlotFor(typePath: string, swatch: string): object | undefined {
  const slot = swatch === swatchPath('Custom') ? 255 : SWATCHES.find(({ id }) => id === swatch)?.slot;
  const { native = '', colorSlot: own = 0 } = known[typePath] ?? {};
  // In every sample, pillars and walls (which include fences) have a swatch but no slot.
  if (/^FGBuildable(Pillar|Wall|CornerWall)Lightweight$/.test(native)) return undefined;
  return slot === undefined || slot === own ? undefined : colorSlot(slot);
}

const emptyStack = () => ({
  type: 'InventoryStack',
  properties: {
    Item: {
      type: 'StructProperty',
      name: 'Item',
      propertyTagType: structTag('InventoryItem'),
      flags: 8,
      value: { itemReference: NOTHING, itemState: { hasValidStruct: false } },
    },
    NumItems: { type: 'IntProperty', name: 'NumItems', propertyTagType: tag('IntProperty'), value: 0 },
  },
});

/** Empty inventory slots. A size of 0 means the item's normal stack size. The game leaves the list of allowed items out of some. */
const inventory = (sizes: number[], isLimited: boolean) => ({
  mInventoryStacks: arrayProperty('mInventoryStacks', structTag('InventoryStack'), sizes.map(emptyStack)),
  mArbitrarySlotSizes: arrayProperty('mArbitrarySlotSizes', tag('IntProperty'), sizes),
  ...(isLimited && { mAllowedItemDescriptors: listProperty('mAllowedItemDescriptors', sizes.map(() => NOTHING)) }),
});

const WATER = '/Game/FactoryGame/Resource/RawResources/Water/Desc_Water.Desc_Water_C';
const COUPON = '/Game/FactoryGame/Resource/Parts/ResourceSinkCoupon/Desc_ResourceSinkCoupon.Desc_ResourceSinkCoupon_C';
const slotsOf = (count: number) => Array<number>(count).fill(0);

/** The slots of empty inventories in saved worlds. A fluid's is in liters. */
const SLOTS: Record<string, Record<string, number[]> | undefined> = {
  Build_StorageContainerMk1_C: { StorageInventory: slotsOf(24) },
  Build_StorageContainerMk2_C: { StorageInventory: slotsOf(48) },
  Build_CentralStorage_C: { StorageInventory: slotsOf(1) },
  Build_ResourceSinkShop_C: { ShopInventory: slotsOf(30) },
  Build_TrainDockingStation_C: { inventory: slotsOf(48) },
  Build_TrainDockingStationLiquid_C: { inventory: [2_400_000] },
  Build_GeneratorIntegratedBiomass_C: { FuelInventory: slotsOf(1) },
  Build_GeneratorCoal_C: { FuelInventory: [0, 50_000] },
  Build_GeneratorFuel_C: { FuelInventory: [50_000] },
  Build_TruckStation_C: { Inventory: slotsOf(48), FuelInventory: slotsOf(1) },
  Build_DroneStation_C: { InputInventory: slotsOf(18), OutputInventory: slotsOf(18), FuelInventory: slotsOf(1) },
};
/** Kinds without power shards that still save how many go in each slot, seen in worlds or blueprints. */
const SHARD_SIZES =
  /^Build_(StorageContainerMk[12]|CentralStorage|ResourceSink(Shop)?|AlienPowerBuilding|Generator(Coal|Fuel|IntegratedBiomass)|TruckStation|DroneStation|PipeStorageTank|IndustrialTank|RadarTower|PowerStorageMk1|Elevator|HyperTubeJunction|HypertubeTJunction|PipeHyperStart)_C$/;

/**
 * How far below or above its own height each foot of a machine stands. The game measures it once,
 * when the machine is built, and saves it: 0 on a flat floor.
 */
const feetOnTheFloor = (feet: number[]) => ({
  mCachedFeetOffset: arrayProperty('mCachedFeetOffset', structTag('FeetOffset'), feet.map((foot) => ({
    type: 'FeetOffset',
    properties: {
      FeetIndex: { type: 'ByteProperty', name: 'FeetIndex', propertyTagType: tag('ByteProperty'), value: { value: foot } },
      OffsetZ: { ...floatProperty, name: 'OffsetZ', value: 0 },
    },
  }))),
});

/** What an empty inventory, or a connection inside the part, saves when the part is new. */
function newComponent(className: string, buildable: Buildable, component: string): object {
  if (buildable.feet && LEGS.test(component)) return feetOnTheFloor(buildable.feet);
  const machine = machineSlots(buildable, component);
  if (machine) return inventory(machine, component !== 'InventoryPotential' || !buildable.noBoost);
  if (component === 'InventoryPotential' && SHARD_SIZES.test(className))
    return { mArbitrarySlotSizes: arrayProperty('mArbitrarySlotSizes', tag('IntProperty'), [1, 1, 1]) };
  if (component === 'StorageInventory' && ATTACHMENT.test(buildable.native)) return inventory(slotsOf(9), true);
  if (className === 'Build_ResourceSink_C' && component === 'CouponInventory')
    return { mAllowedItemDescriptors: listProperty('mAllowedItemDescriptors', [ref(COUPON)]) };
  const slots = SLOTS[className]?.[component];
  if (!slots) return {};
  if (className !== 'Build_GeneratorCoal_C') return inventory(slots, true);
  const { mInventoryStacks, mArbitrarySlotSizes } = inventory(slots, false);
  return {
    mAdjustedSizeDiff: { type: 'IntProperty', name: 'mAdjustedSizeDiff', propertyTagType: tag('IntProperty'), value: 1 },
    mInventoryStacks,
    mArbitrarySlotSizes,
    mAllowedItemDescriptors: listProperty('mAllowedItemDescriptors', [NOTHING, ref(WATER)]),
  };
}

const LEGS = /^(FG)?FactoryLegs$/;

/** Slot sizes for a production machine's inventories, which depend on its connections. */
function machineSlots(buildable: Buildable, component: string): number[] | undefined {
  const { inputs, outputs, noBoost, boostSlotSize } = buildable;
  if (inputs === undefined || outputs === undefined) return undefined;
  if (component === 'InventoryPotential') return [1, 1, 1, ...(noBoost ? [] : [boostSlotSize ?? 1])];
  if (component === 'InputInventory') return Array<number>(inputs).fill(0);
  if (component === 'OutputInventory') return Array<number>(outputs + 1).fill(0);
  return undefined;
}

/** How many input slots a production machine has, whatever its recipe. */
export const inputSlots = (typePath: string): number | undefined => known[typePath]?.inputs;

/** The shortest height of poles that don't come in the usual 100 cm, which the game leaves out. */
const POLE_HEIGHT: Record<string, number> = { Build_PipelineSupport_C: 175, Build_PipeHyperSupport_C: 175 };
/** How long a beam is until the player sets it, in cm. */
const NEW_BEAM = 400;
const floatProperty = { type: 'FloatProperty', propertyTagType: tag('FloatProperty') };

/** Components that these classes keep without saving where, by their SaveGame marks in the game's headers. */
const NOT_NAMED: [native: RegExp, component: RegExp][] = [
  [/^FGBuildable(LightSource|Floodlight)$/, /^powerInfo$/],
  [/^FGBuildable(ResourceExtractor|WaterPump|FrackingExtractor)$/, /^OutputInventory$/],
  [/^FGBuildableDockingStation$/, /^(Fuel)?Inventory$/],
];

/** The property of the part that names this component of its own, if it saves one. */
function ownReference(native: string, component: string, type: string): string | undefined {
  if (!/^FG(Inventory|PowerInfo)Component/.test(type)) return undefined;
  if (NOT_NAMED.some(([natives, names]) => natives.test(native) && names.test(component))) return undefined;
  if (component === 'StorageInventory' && ATTACHMENT.test(native)) return 'mBufferInventory';
  return `m${component[0]!.toUpperCase()}${component.slice(1)}`;
}

const ATTACHMENT = /^FGBuildable(Attachment|Splitter|Merger)/;
/** These name an inventory for power shards, but have none. */
const NO_SHARDS = /^FGBuildable(RailroadStation|TrainPlatform(Cargo|Empty)|PipelinePump)$/;
const TOWER_TWINS: Record<string, string> = { PowerConnection: 'PowerTowerConnection', PowerTowerConnection: 'PowerConnection' };

const PROVEN = /^FGBuildable(Manufacturer|PowerPole|PoleConveyor|PolePipe)$|^FGPipeHyperStart$/;
const PLAIN = /Lightweight$|^FGBuildable(Beam|FactoryBuilding)?$/;

/**
 * A new part of any kind the game can build, or undefined for unknown kinds. Belts, lifts, pipes,
 * rails and power lines are not covered either, because their data is the line the player drew.
 */
export function newPart(typePath: string): NewPart | undefined {
  const buildable = known[typePath];
  if (!buildable) return undefined;
  const className = typePath.slice(typePath.lastIndexOf('.') + 1);
  const instanceName = `${LEVEL}:PersistentLevel.${className}_1`;
  const parts = buildable.components ?? [];
  const swatch = buildable.swatch ?? FIRST_SWATCH;
  const slot = colorSlotFor(typePath, swatch);

  const properties: Record<string, object> = {};
  if (buildable.native === 'FGCentralStorageContainer') properties['mUploadTimer'] = { ...floatProperty, name: 'mUploadTimer', value: -1 };
  // The version on a lift isn't in any world that was read.
  if (/MergerPriority_C$/.test(className))
    properties['mInputPriorities'] = arrayProperty('mInputPriorities', tag('IntProperty'), [0, 0, 0]);
  for (const [name, type] of parts) {
    const own = ownReference(buildable.native, name, type);
    if (own) properties[own] = objectProperty(own, `${instanceName}.${name}`);
  }
  if (NO_SHARDS.test(buildable.native)) properties['mInventoryPotential'] = { ...objectProperty('mInventoryPotential', ''), value: NOTHING };
  if (ATTACHMENT.test(buildable.native) && !/Lift_C$/.test(className))
    properties['mSavedDirections'] = savedDirections(/Merger/.test(className) ? ['INPUT', 'OUTPUT', 'INPUT', 'INPUT'] : ['OUTPUT', 'INPUT', 'OUTPUT', 'OUTPUT']);
  if (POLE_HEIGHT[className])
    properties['mHeight'] = { ...floatProperty, name: 'mHeight', value: POLE_HEIGHT[className] };
  if (buildable.native === 'FGBuildableBeam') properties['mLength'] = { ...floatProperty, name: 'mLength', value: NEW_BEAM };
  const sign = newSign(typePath);
  if (sign) Object.assign(properties, withSign({}, sign));
  properties['BuiltBy'] = builtBy;
  if (slot) properties['mColorSlot'] = slot;
  properties['mCustomizationData'] = customization(swatch);
  properties['mBuiltWithRecipe'] = objectProperty('mBuiltWithRecipe', buildable.recipe);

  const common = {
    rootObject: LEVEL,
    specialProperties: { type: 'EmptySpecialProperties' },
    saveCustomVersion: 0,
    shouldMigrateObjectRefsToPersistent: false,
  };
  const part = {
    ...common,
    typePath,
    instanceName,
    flags: 8,
    properties,
    trailingData: [],
    parentEntityName: '',
    type: 'SaveEntity',
    needTransform: true,
    wasPlacedInLevel: false,
    parentObject: ref(`${LEVEL}:PersistentLevel.BuildableSubsystem`),
    transform: {
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      translation: { x: 0, y: 0, z: 0 },
      scale3d: { x: 1, y: 1, z: 1 },
    },
    components: parts.map(([name]) => ref(`${instanceName}.${name}`)),
  };
  const components = parts.map(([name, type, flags]) => {
    const twin = TOWER_TWINS[name] && parts.some(([other]) => other === TOWER_TWINS[name]) ? TOWER_TWINS[name] : undefined;
    return {
      ...common,
      typePath: `${SCRIPT}.${type}`,
      instanceName: `${instanceName}.${name}`,
      flags,
      properties: {
        ...newComponent(className, buildable, name),
        // The two connections of a power tower are on one circuit.
        ...(twin && { mHiddenConnections: listProperty('mHiddenConnections', [ref(`${instanceName}.${twin}`)]) }),
      },
      trailingData: [0, 0, 0, 0],
      parentEntityName: instanceName,
      type: 'SaveComponent',
    };
  });

  // Copied so that the parts don't share the constants above.
  return structuredClone({
    typePath,
    part: part as unknown as SaveEntity,
    components: components as unknown as SaveComponent[],
    saveVersion: gameFormat.header.saveVersion,
    ue5Version: gameFormat.header.objectVersionData.packageFileVersion.ue5Version,
    proven: PROVEN.test(buildable.native) || PLAIN.test(buildable.native),
  });
}

/** The kinds of parts that a player chooses a swatch for, as the game groups them (mSwatchGroup). */
export type SwatchGroup = 'factory' | 'foundation' | 'concreteFoundation' | 'coatedFoundation' | 'concreteWall' | 'pipe';

/**
 * Which group a part is in. The game's data names it for 196 parts, and all of those agree with this. The
 * others follow the swatch that they start with.
 */
export function swatchGroup(typePath: string): SwatchGroup {
  const { native = '', swatch = FIRST_SWATCH } = known[typePath] ?? {};
  // Pipes themselves aren't in the list, because they are drawn.
  if (swatch === swatchPath('Slot17') || /\.Build_Pipeline/.test(typePath)) return 'pipe';
  if (swatch === swatchPath('Slot16') || swatch === swatchPath('FoundationOverride')) return 'foundation';
  if (swatch !== swatchPath('Concrete')) return 'factory';
  if (!/^FGBuildable(Foundation|Ramp)/.test(native)) return 'concreteWall';
  // The game has the coated stairs and quarter pipes with plain concrete.
  return /Polished/.test(typePath) && !/Stair|QuarterPipe/.test(typePath) ? 'coatedFoundation' : 'concreteFoundation';
}

/** Every kind that `newPart` can make. */
export const newPartTypes = (): string[] => Object.keys(buildables);
