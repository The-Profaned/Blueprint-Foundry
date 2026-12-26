import buildables from '../blueprint/buildables.json';
import { getParts } from '../blueprint/io';
import { enumProperty } from '../blueprint/parts';
import { editedBy } from '../blueprint/signs';
import type { Blueprint, SaveEntity } from '../blueprint/types';
import { isPart } from '../editor/operations';
import { inOrder } from './clock';
import type { EditResult } from './result';

/** What a priority merger, valve, power switch, station, light, light panel, door, portal or machine is set to. A part has only its own ones. */
export interface PartOptions {
  /** Priority merger: 0 for low to 2 for high, for its inputs by the game's numbers: center, right, left. */
  priorities?: number[];
  /** Valve: the most it lets through, in m³ a minute. */
  flow?: number;
  /** Power switch, light and light panel. */
  isOn?: boolean;
  /** Power switch: the name on its sign. Empty while the sign is off. */
  tag?: string;
  /** Priority power switch: what turns off together when power runs short, group 8 first. Group 0 never does. */
  group?: number;
  /** Station: whether it fills vehicles or empties them. */
  isLoading?: boolean;
  /** Truck station: whether vehicles get its fuel in place of another kind that they have. */
  replacesFuel?: boolean;
  /** Light and light panel: one of the colors that a world has for its lights, from 0. */
  color?: number;
  /** Light and light panel: how bright, in percent. */
  intensity?: number;
  /** Light and light panel: whether it's off during the day. */
  isNightOnly?: boolean;
  /** Machine, generator and the like: whether it's on standby. The clock speed has its own place, in clock.ts. */
  isPaused?: boolean;
  /** Door in a wall: 0 for automatic, 1 for always closed, 2 for always open. */
  door?: number;
  /** Portal: empty while it has the usual name. */
  name?: string;
}

const DOORS = ['DC_Auto', 'DC_Closed', 'DC_Open'];

/** The highest of each, and how long a name can be. The flow is what the best pipe carries, the rest is the game's class data. */
export const OPTION_LIMITS = { priority: 2, flow: 600, group: 8, tag: 20, color: 6, leastIntensity: 10, intensity: 100 };

/** The parser's property types are a wide union, so the values built here are untyped. */
type Properties = Record<string, any>;
const tag = (name: string, ...children: object[]) => ({ name, children });
const property = (type: string, name: string, value: unknown) => ({ type, name, propertyTagType: tag(type), value });
const numbers = (name: string, values: number[]) => ({ type: 'ArrayProperty', name, propertyTagType: tag('ArrayProperty', tag('IntProperty')), values });

/** The file has a yes in the flags. */
const bool = (name: string, value: boolean) => ({ ...property('BoolProperty', name, value), ...(value && { flags: 0x10 }) });

const nameOf = (part: SaveEntity) => /\/Build_(\w+)\.\w+$/.exec(part.typePath)?.[1] ?? '';
const isMerger = (name: string) => name.startsWith('ConveyorAttachmentMergerPriority');
export const isPanel = (part: SaveEntity): boolean => nameOf(part) === 'LightsControlPanel';
const isLight = (name: string) => /^(CeilingLight|StreetLight|FloodlightPole|FloodlightWall)$/.test(name);
/** Lights that the game changes only through a light panel. */
export const needsPanel = (part: SaveEntity): boolean => /^(CeilingLight|FloodlightWall)$/.test(nameOf(part));
const natives = buildables as unknown as Record<string, { native: string } | undefined>;
/** The parts whose screen has the game's standby button. */
const hasStandby = ({ typePath }: SaveEntity) =>
  /^FGBuildable(Manufacturer(VariablePower)?|Generator(Fuel|Nuclear|GeoThermal)|ResourceExtractor|WaterPump|FrackingActivator|DroneStation|ResourceSink)$/.test(natives[typePath]?.native ?? '');
/** Garage doors and automated gates only open by themselves. */
const isDoor = (name: string) => /^Wall_(Concrete_[CS]Door_8x4|Door_8x4_0[13](_Steel)?)$/.test(name);
const isStation = (name: string) => /^(TrainDockingStation|TrainDockingStationLiquid|TruckStation|FluidTruckStation)$/.test(name);

/** Undefined for any other part. */
export function optionsOf(part: SaveEntity): PartOptions | undefined {
  const name = nameOf(part);
  const p = part.properties as Properties;
  if (isMerger(name)) return { priorities: [0, 1, 2].map((input) => p.mInputPriorities?.values[input] ?? 0) };
  if (name === 'Valve') {
    const limit: number = p.mUserFlowLimit?.value ?? -1;
    // The file has m³ a second in single precision. Below zero, the valve is fully open.
    return { flow: limit < 0 ? OPTION_LIMITS.flow : Math.round(limit * 600) / 10 };
  }
  if (name === 'PowerSwitch' || name === 'PriorityPowerSwitch')
    return {
      isOn: p.mIsSwitchOn?.value ?? false,
      tag: p.mHasBuildingTag?.value ? p.mBuildingTag?.value ?? '' : '',
      ...(name === 'PriorityPowerSwitch' && { group: p.mPriority?.value ?? 0 }),
    };
  if (isStation(name))
    return { isLoading: p.mIsInLoadMode?.value ?? true, ...(name.includes('Truck') && { replacesFuel: p.mForceVehicleFuelType?.value ?? true }) };
  if (isLight(name) || isPanel(part)) {
    const light = p.mLightControlData?.value.properties ?? {};
    return {
      isOn: p.mIsEnabled?.value ?? true,
      color: light.ColorSlotIndex?.value ?? 0,
      // The file has it in single precision.
      intensity: Math.round((light.Intensity?.value ?? 1) * 1000) / 10,
      isNightOnly: light.IsTimeOfDayAware?.value ?? false,
    };
  }
  if (isDoor(name)) return { door: Math.max(0, DOORS.indexOf(p.mDoorConfiguration?.value.value.split('::')[1])) };
  if (/^Portal(Satellite)?$/.test(name)) return { name: p.mPortalName?.value.value ?? '' };
  if (hasStandby(part)) return { isPaused: p.mIsProductionPaused?.value ?? false };
  return undefined;
}

/** The properties with these set. As the game does, it leaves out what is as on a new part. */
function withOptions(part: SaveEntity, { priorities, flow, isOn, tag: words, group, isLoading, replacesFuel = true, color, intensity, isNightOnly, isPaused, door, name }: PartOptions): Properties {
  if (name !== undefined) {
    const { mPortalName, mLastEditedBy: by, ...others } = part.properties as Properties;
    // As the game saves the names that players give to train stations.
    const value = { flags: 18, historyType: -1, hasCultureInvariantString: true, value: name };
    return { ...(name && { mPortalName: property('TextProperty', 'mPortalName', value), mLastEditedBy: by ?? editedBy }), ...others };
  }
  if (door !== undefined) {
    const { mDoorState, mDoorConfiguration, ...others } = part.properties as Properties;
    return {
      ...(DOORS[door] === 'DC_Open' && { mDoorState: enumProperty('mDoorState', 'EDoorState', 'DS_Open') }),
      ...(door > 0 && { mDoorConfiguration: enumProperty('mDoorConfiguration', 'EDoorConfiguration', DOORS[door]!) }),
      ...others,
    };
  }
  if (isPaused !== undefined) {
    const { mIsProductionPaused, ...others } = part.properties as Properties;
    return isPaused ? inOrder(others, bool('mIsProductionPaused', true)) : others;
  }
  if (intensity !== undefined) {
    const { mFixtureAngle, mIsEnabled: _, mLightControlData: __, ...others } = part.properties as Properties;
    const light = {
      ...(color && { ColorSlotIndex: property('IntProperty', 'ColorSlotIndex', color) }),
      ...(intensity !== 100 && { Intensity: property('FloatProperty', 'Intensity', Math.fround(intensity / 100)) }),
      ...(isNightOnly && { IsTimeOfDayAware: bool('IsTimeOfDayAware', true) }),
    };
    const isEnabled = !isOn && { mIsEnabled: bool('mIsEnabled', false) };
    const isUsual = !Object.keys(light).length;
    const mLightControlData = {
      type: 'StructProperty', name: 'mLightControlData', propertyTagType: tag('StructProperty', tag('LightSourceControlData', tag('/Script/FactoryGame'))),
      value: { type: 'LightSourceControlData', properties: light },
    };
    // The two are the other way around in a panel.
    return {
      ...(mFixtureAngle && { mFixtureAngle }),
      ...(!isPanel(part) && isEnabled), ...(!isUsual && { mLightControlData }), ...(isPanel(part) && isEnabled),
      ...others,
    };
  }
  const { mInputPriorities, mCurrentInputIndices, mCurrentInputPriorityGroupIndex, mUserFlowLimit, mPriority, mIsSwitchOn,
    mHasBuildingTag, mBuildingTag, mLastEditedBy, mIsInLoadMode, mForceVehicleFuelType, ...rest } = part.properties as Properties;
  if (priorities)
    // Inputs of the same priority take turns, and the second list has whose turn it is for each priority in use.
    return { mInputPriorities: numbers('mInputPriorities', priorities), mCurrentInputIndices: numbers('mCurrentInputIndices', [...new Set(priorities)].map(() => 0)), ...rest };
  if (flow !== undefined)
    return { mUserFlowLimit: property('FloatProperty', 'mUserFlowLimit', Math.fround(flow / 60)), ...rest };
  if (isOn !== undefined)
    return {
      ...(group && { mPriority: property('IntProperty', 'mPriority', group) }),
      ...(isOn && { mIsSwitchOn: bool('mIsSwitchOn', true) }),
      ...(words && { mHasBuildingTag: bool('mHasBuildingTag', true), mBuildingTag: property('StrProperty', 'mBuildingTag', words), mLastEditedBy: mLastEditedBy ?? editedBy }),
      ...rest,
    };
  const station = {
    ...(!isLoading && { mIsInLoadMode: bool('mIsInLoadMode', false) }),
    ...(!replacesFuel && { mForceVehicleFuelType: bool('mForceVehicleFuelType', false) }),
  };
  const names = Object.keys(rest);
  const before = nameOf(part).includes('Truck') ? ['mHasDockedActor'] : ['mInventory', 'mHasDockedActor'];
  const at = Math.max(...before.map((name) => names.indexOf(name))) + 1;
  const all = Object.entries(rest);
  return Object.fromEntries([...all.slice(0, at), ...Object.entries(station), ...all.slice(at)]);
}

/**
 * What carries power along railways. A train station feeds every railway that is joined to its own, and with that every
 * other station there. Freight platforms have no part in that: they get power from the station that they stand in a row with.
 */
function railPower(blueprint: Blueprint): [string, string][] {
  return blueprint.objects.flatMap((object): [string, string][] => {
    const { instanceName, properties } = object;
    if (!isPart(object)) {
      const others: { pathName: string }[] = /\.TrackConnection\d$/.test(instanceName) ? (properties.mConnectedComponents?.values ?? [])
        : /\.PlatformConnection\d$/.test(instanceName) ? [properties.mConnectedTo?.value ?? { pathName: '' }] : [];
      return others.flatMap(({ pathName }) => (pathName ? [[instanceName, pathName]] : []));
    }
    const own = object.components.map(({ pathName }) => pathName);
    const ends = own.filter((name) => /\.(Track|Platform)Connection\d$/.test(name));
    if (!ends.length) return [];
    const power = own.filter((name) => /\.(FG)?PowerConnection$/.test(name));
    const track: string | undefined = nameOf(object) === 'TrainStation' ? properties.mRailroadTrack?.value?.pathName : undefined;
    return [...ends.slice(1), ...power, ...(track ? [`${track}.TrackConnection0`] : [])].map((name) => [ends[0]!, name]);
  });
}

/** The connectors that wires join to these, as far as the next light panel or power switch. With `bridges`, power also goes through panels, switches that are on, and railways between train stations. */
export function circuitFrom(blueprint: Blueprint, from: readonly string[], bridges = false): Set<string> {
  const parts = getParts(blueprint);
  const next = new Map<string, string[]>();
  const join = (a: string, b: string) => next.set(a, [...(next.get(a) ?? []), b]);
  for (const { specialProperties: wire } of parts)
    if (wire.type === 'PowerLineSpecialProperties') {
      join(wire.source.pathName, wire.target.pathName);
      join(wire.target.pathName, wire.source.pathName);
    }
  // The two sides of a double wall outlet are one circuit, which its file doesn't say.
  for (const part of parts)
    if (nameOf(part).startsWith('PowerPoleWallDouble')) {
      join(`${part.instanceName}.PowerConnection1`, `${part.instanceName}.PowerConnection2`);
      join(`${part.instanceName}.PowerConnection2`, `${part.instanceName}.PowerConnection1`);
    }
  // The two connections of a power tower, for example.
  for (const { instanceName, properties } of blueprint.objects)
    for (const { pathName } of (properties as Properties).mHiddenConnections?.values ?? []) join(instanceName, pathName);
  for (const part of bridges ? parts : [])
    if (isPanel(part) || /^(Priority)?PowerSwitch$/.test(nameOf(part)) && optionsOf(part)!.isOn) {
      const [a, b] = (isPanel(part) ? ['UpstreamConnection', 'DownstreamConnection'] : ['PowerConnection1', 'PowerConnection2']).map((name) => `${part.instanceName}.${name}`);
      join(a!, b!);
      join(b!, a!);
    }
  if (bridges) for (const [a, b] of railPower(blueprint)) {
    join(a, b);
    join(b, a);
  }
  const reached = new Set(from);
  for (const at of reached) for (const other of next.get(at) ?? []) reached.add(other);
  return reached;
}

/** The lights behind a panel: those that wires join to its light connector, as far as the next panel or power switch. */
export function lightsBehind(blueprint: Blueprint, panel: string): string[] {
  const reached = circuitFrom(blueprint, [`${panel}.DownstreamConnection`]);
  return getParts(blueprint).filter((part) => isLight(nameOf(part)) && part.components.some(({ pathName }) => reached.has(pathName))).map(({ instanceName }) => instanceName);
}

/** Changes what the parts are set to. Leaves out what a part doesn't have. A light panel sets all its lights as itself. */
export function setOptions(blueprint: Blueprint, ids: ReadonlySet<string>, change: PartOptions): EditResult {
  const panels = getParts(blueprint).filter((part) => ids.has(part.instanceName) && isPanel(part));
  const first = setEach(blueprint, ids, change);
  return panels.filter(({ instanceName }) => first.ids.includes(instanceName)).reduce((result, { instanceName }) => {
    const panel = getParts(result.blueprint).find((part) => part.instanceName === instanceName)!;
    const { blueprint: next, ids: lights } = setEach(result.blueprint, new Set(lightsBehind(result.blueprint, instanceName)), optionsOf(panel)!);
    return { ...result, blueprint: next, ids: [...new Set([...result.ids, ...lights])] };
  }, first);
}

function setEach(blueprint: Blueprint, ids: ReadonlySet<string>, change: PartOptions): EditResult {
  const within = (value: number, most: number, least = 0) => Math.min(most, Math.max(least, value));
  const changed: string[] = [];
  const objects = blueprint.objects.map((object) => {
    const old = isPart(object) && ids.has(object.instanceName) && optionsOf(object);
    if (!old || !isPart(object)) return object;
    const next: PartOptions = {
      ...(old.priorities && { priorities: old.priorities.map((was, input) => within(Math.round(change.priorities?.[input] ?? was), OPTION_LIMITS.priority)) }),
      ...(old.flow !== undefined && { flow: within(change.flow ?? old.flow, OPTION_LIMITS.flow) }),
      ...(old.isOn !== undefined && { isOn: change.isOn ?? old.isOn }),
      ...(old.tag !== undefined && { tag: change.tag === undefined ? old.tag : [...change.tag].slice(0, OPTION_LIMITS.tag).join('') }),
      ...(old.group !== undefined && { group: within(Math.round(change.group ?? old.group), OPTION_LIMITS.group) }),
      ...(old.isLoading !== undefined && { isLoading: change.isLoading ?? old.isLoading }),
      ...(old.replacesFuel !== undefined && { replacesFuel: change.replacesFuel ?? old.replacesFuel }),
      ...(old.color !== undefined && { color: within(Math.round(change.color ?? old.color), OPTION_LIMITS.color) }),
      // An old file can have more than what can be chosen today.
      ...(old.intensity !== undefined && { intensity: change.intensity === undefined ? old.intensity : within(change.intensity, OPTION_LIMITS.intensity, OPTION_LIMITS.leastIntensity) }),
      ...(old.isNightOnly !== undefined && { isNightOnly: change.isNightOnly ?? old.isNightOnly }),
      ...(old.door !== undefined && { door: within(Math.round(change.door ?? old.door), DOORS.length - 1) }),
      ...(old.name !== undefined && { name: change.name?.trim() ?? old.name }),
      ...(old.isPaused !== undefined && { isPaused: change.isPaused ?? old.isPaused }),
    };
    if (JSON.stringify(next) === JSON.stringify(old)) return object;
    changed.push(object.instanceName);
    return { ...object, properties: withOptions(object, next) } as SaveEntity;
  });
  return { blueprint: changed.length ? { ...blueprint, objects } : blueprint, ids: changed, notes: [] };
}
