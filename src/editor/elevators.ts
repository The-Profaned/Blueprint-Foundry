import { listProperty, referenceTo } from '../blueprint/parts';
import { editedBy } from '../blueprint/signs';
import type { Blueprint, SaveComponent, SaveEntity, Transform } from '../blueprint/types';
import { toPlacedParts } from '../rules';
import { familyOf } from '../rules/families';
import { elevatorAt } from '../rules/special';
import { ELEVATOR_FLOOR } from '../rules/limits';
import { add, distance, multiply, rotate, toLocal, yaw } from './math';
import { isPart, type PartTemplate } from './operations';

// The game builds an elevator with a floor stop at both ends. The stops are parts of their own, and the elevator
// keeps the list of them, with their names and icons. Its cabin is left out: the game makes one when it loads.

/** The elevator and its two stops, for a second stop this far above or below the first, turned by so many degrees. */
export function elevatorParts(elevator: PartTemplate, stop: PartTemplate, first: Transform, rise: number, turn: number): [PartTemplate, Transform][] {
  const second = {
    ...first,
    translation: add(first.translation, rotate(first.rotation, { x: 0, y: 0, z: rise })),
    rotation: multiply(first.rotation, yaw(turn)),
  };
  return [[elevator, rise < 0 ? { ...second, rotation: first.rotation } : first], [stop, first], [stop, second]];
}

const tag = (name: string, ...children: object[]) => ({ name, children });
const property = (type: string, name: string, value: unknown) => ({ type, name, propertyTagType: tag(type), value });

const heightName = (height: number) => `${Math.round(height / 100)}m`;

/** A stop as the game adds it to the list, named after its height. Saves from before version 60 say less. */
function stopInfo(id: string, height: number, isNew: boolean) {
  const struct = (name: string, type: string, source: string, value: object) => ({
    type: 'StructProperty', name, value,
    propertyTagType: tag('StructProperty', isNew ? tag(type, tag(source)) : tag(type)),
    ...(isNew && { flags: 8 }),
  });
  return {
    type: 'ElevatorFloorStopInfo',
    properties: {
      FloorStop: property('ObjectProperty', 'FloorStop', { levelName: 'Persistent_Level', pathName: id }),
      FloorName: property('StrProperty', 'FloorName', heightName(height)),
      IconID: property('IntProperty', 'IconID', -1),
      IconColor: struct('IconColor', 'LinearColor', '/Script/CoreUObject', { r: 1, g: 1, b: 1, a: 1 }),
      ...(isNew && { lastEditedBy: struct('lastEditedBy', 'PlayerInfoHandle', '/Script/FactoryGame', { serviceProvider: 0, playerInfoTableIndex: -1 }) }),
    },
  };
}

type StopInfo = { properties: Record<string, any> };
const listOf = ({ properties }: SaveEntity): StopInfo[] => properties.mFloorStopInfos?.values ?? [];
const nameOf = ({ properties }: StopInfo): string => properties.FloorStop?.value.pathName ?? '';

/** A stop that is on the list already keeps its icon, and its name unless that was its height. */
function atHeight(info: StopInfo, height: number): StopInfo {
  const { FloorName } = info.properties;
  const name = heightName(height);
  if (!/^-?\d+m$/.test(FloorName?.value ?? '') || FloorName.value === name) return info;
  return { ...info, properties: { ...info.properties, FloorName: { ...FloorName, value: name } } };
}

/** Gives the elevator these stops, in a list that goes from low to high. `known` has what was saved about them. */
export function withStops(blueprint: Blueprint, elevatorId: string, ids: readonly string[], known: ReadonlyMap<string, StopInfo> = new Map()): Blueprint {
  const parts = new Map(blueprint.objects.filter(isPart).map((part) => [part.instanceName, part]));
  const elevator = parts.get(elevatorId)!;
  const heightOf = (id: string) => toLocal(elevator.transform, parts.get(id)!.transform.translation).z;
  const { mHeight, ...rest } = elevator.properties;
  const isNew = Boolean(rest.mCustomizationData?.propertyTagType?.children[0]?.children.length);
  const values = ids
    .map((id) => ({ height: heightOf(id), info: known.get(id) ?? stopInfo(id, heightOf(id), isNew) }))
    .sort((a, b) => a.height - b.height)
    .map(({ height, info }) => atHeight(info, height));
  const listed = listOf(elevator);
  if (listed.length === values.length && values.every((info, i) => info === listed[i])) return blueprint;
  const list = {
    type: 'ArrayProperty', name: 'mFloorStopInfos', values,
    propertyTagType: tag('ArrayProperty', tag('StructProperty', isNew ? tag('ElevatorFloorStopInfo', tag('/Script/FactoryGame')) : tag('ElevatorFloorStopInfo'))),
  };
  const changed = { ...elevator, properties: { ...(mHeight && { mHeight }), ...('mFloorStopInfos' in rest ? {} : { mFloorStopInfos: list }), ...rest, mFloorStopInfos: list } } as SaveEntity;
  return { ...blueprint, objects: blueprint.objects.map((object) => (object === elevator ? changed : object)) } as Blueprint;
}

export interface Floor {
  /** The stop. */
  id: string;
  name: string;
  /** One of the game's icons, or -1 for none. */
  icon: number;
  /** Red, green, blue and opacity, as the game counts them. */
  color: number[];
}

/** The music in the cabin, by the game's numbers and in its order. */
export const SONGS = [
  [0, 'Ficsanova'], [1, 'Fantastic Lift'], [3, 'Hiss Hiss'], [4, 'PElevating Music'], [5, 'OdeToElevator'], [6, 'PElevation Of Consciousness'],
  [7, 'Personnel Elevator'], [8, 'PLifts And Chill'], [9, 'Tactical Elevator Action'], [10, 'Shuffle'], [11, 'No music'],
] as const;

export interface ElevatorState {
  id: string;
  song: number;
  /** From bottom to top. */
  floors: Floor[];
}

/** The elevator that this is, or that has this stop. Undefined for other parts. */
export function elevatorOf(blueprint: Blueprint, id: string): ElevatorState | undefined {
  const elevator = blueprint.objects.filter(isPart).find((part) =>
    familyOf(part.typePath) === 'elevator' && (part.instanceName === id || listOf(part).some((info) => nameOf(info) === id)));
  if (!elevator) return undefined;
  const floors = listOf(elevator).map((info) => {
    const { FloorName, IconID, IconColor } = info.properties;
    const { r = 1, g = 1, b = 1, a = 1 } = IconColor?.value ?? {};
    return { id: nameOf(info), name: FloorName?.value ?? '', icon: IconID?.value ?? -1, color: [r, g, b, a] };
  });
  return { id: elevator.instanceName, song: (elevator.properties as StopInfo['properties']).mSongID?.value.value ?? 0, floors };
}

/** Changes the music, and what the floor at a stop is called and shows. Without a name, it gets the one of its height again. */
export function setElevator(blueprint: Blueprint, id: string, change: { song?: number; floor?: Partial<Floor> & Pick<Floor, 'id'> }): Blueprint {
  const old = elevatorOf(blueprint, id);
  const elevator = blueprint.objects.filter(isPart).find(({ instanceName }) => instanceName === old?.id);
  if (!old || !elevator) return blueprint;
  const { song = old.song, floor } = change;
  const { mFloorStopInfos: list, mSongID: _, ...rest } = elevator.properties as StopInfo['properties'];
  const values = list.values.map((info: StopInfo) => {
    const was = old.floors.find((each) => each.id === nameOf(info));
    if (!floor || !was || nameOf(info) !== floor.id) return info;
    const height = () => toLocal(elevator.transform, blueprint.objects.filter(isPart).find(({ instanceName }) => instanceName === floor.id)!.transform.translation).z;
    const now = {
      ...was, ...floor, name: floor.name === undefined ? was.name : floor.name.trim() || heightName(height()),
      // The file has it in single precision.
      color: (floor.color ?? was.color).map(Math.fround),
    };
    if (JSON.stringify(now) === JSON.stringify(was)) return info;
    const { FloorName, IconID, IconColor, lastEditedBy } = info.properties;
    const [r, g, b, a] = now.color;
    return {
      ...info,
      properties: {
        ...info.properties,
        FloorName: { ...FloorName, value: now.name }, IconID: { ...IconID, value: now.icon }, IconColor: { ...IconColor, value: { r, g, b, a } },
        ...(lastEditedBy && { lastEditedBy: { ...lastEditedBy, value: editedBy.value } }),
      },
    };
  });
  if (song === old.song && values.every((info: StopInfo, i: number) => info === list.values[i])) return blueprint;
  // It comes before the settings that every machine has.
  const { mElevatorCabin, mHeight, mHeightOfCabin, ...others } = rest;
  const properties = {
    ...(mElevatorCabin && { mElevatorCabin }), ...(mHeight && { mHeight }), mFloorStopInfos: { ...list, values }, ...(mHeightOfCabin && { mHeightOfCabin }),
    ...(song && { mSongID: property('ByteProperty', 'mSongID', { type: 'None', value: song }) }), ...others,
  };
  return { ...blueprint, objects: blueprint.objects.map((object) => (object === elevator ? { ...elevator, properties } : object)) } as unknown as Blueprint;
}

/** Lets elevators list the stops that stand on them after an edit. What the edit didn't touch stays as the game saved it. */
export function settleStops(from: Blueprint, to: Blueprint): Blueprint {
  const isFamily = (family: string) => (object: Blueprint['objects'][number]): object is SaveEntity =>
    isPart(object) && familyOf(object.typePath) === family;
  const elevators = to.objects.filter(isFamily('elevator'));
  if (elevators.length === 0 || from === to) return to;
  const old = new Set(from.objects);
  const stops = to.objects.filter(isFamily('elevatorStop'));
  if ([...elevators, ...stops].every((part) => old.has(part))) return to;

  const placed = new Map(toPlacedParts(to).map((part) => [part.id, part]));
  const shafts = elevators.map(({ instanceName }) => placed.get(instanceName)!);
  const known = new Map([...from.objects.filter(isFamily('elevator')), ...elevators].flatMap(listOf).map((info) => [nameOf(info), info]));
  const still = new Set(stops.filter((stop) => old.has(stop)).map(({ instanceName }) => instanceName));
  // One that only got other settings still stands where it stood.
  const before = new Map(from.objects.filter(isFamily('elevator')).map((part) => [part.instanceName, part]));
  const stands = (part: SaveEntity) => {
    const was = before.get(part.instanceName);
    return was?.transform === part.transform && was.properties.mHeight === part.properties.mHeight;
  };
  const homes = new Map<string, string[]>();
  for (const stop of stops) {
    const lister = elevators.find((elevator) => listOf(elevator).some((info) => nameOf(info) === stop.instanceName));
    const isUntouched = lister && stands(lister) && still.has(stop.instanceName);
    const at = placed.get(stop.instanceName)!;
    const home = isUntouched
      ? lister.instanceName
      : ((lister && elevatorAt(at, [placed.get(lister.instanceName)!])) ?? elevatorAt(at, shafts))?.id;
    if (home) homes.set(home, [...(homes.get(home) ?? []), stop.instanceName]);
  }
  return elevators.reduce((result, elevator) => {
    const ids = homes.get(elevator.instanceName) ?? [];
    const listed = listOf(elevator).map(nameOf);
    const isRight = listed.length === ids.length && ids.every((id) => listed.includes(id) && still.has(id));
    return isRight ? result : withStops(result, elevator.instanceName, ids, known);
  }, to);
}

/**
 * Why the game couldn't have made this edit: it has no stop without an elevator, and no two at one height. Stops that
 * were like that before may stay. Expects `to` to be settled.
 */
export function stopProblem(from: Blueprint, to: Blueprint): string | undefined {
  const stopsIn = (blueprint: Blueprint) => blueprint.objects.filter(isPart).filter(({ typePath }) => familyOf(typePath) === 'elevatorStop');
  const elevatorsIn = (blueprint: Blueprint) => blueprint.objects.filter(isPart).filter(({ typePath }) => familyOf(typePath) === 'elevator');
  const stops = from === to ? [] : stopsIn(to);
  if (stops.length === 0) return undefined;
  const lost = (blueprint: Blueprint, all: SaveEntity[]) => {
    const listed = new Set(elevatorsIn(blueprint).flatMap(listOf).map(nameOf));
    return all.filter(({ instanceName }) => !listed.has(instanceName)).map(({ instanceName }) => instanceName);
  };
  const wereLost = new Set(lost(from, stopsIn(from)));
  if (lost(to, stops).some((id) => !wereLost.has(id)))
    return "An elevator stop can't be without its elevator. Choose the elevator too, or add stops to one from the build menu.";
  const old = new Set(from.objects);
  const heights = new Map(stops.map((stop) => [stop.instanceName, stop.transform.translation]));
  const isDouble = (elevator: SaveEntity) => {
    const places = listOf(elevator).flatMap((info) => heights.get(nameOf(info)) ?? []);
    return places.some((place, i) => places.slice(0, i).some((other) => distance(place, other) < 1));
  };
  return elevatorsIn(to).some((elevator) => !old.has(elevator) && isDouble(elevator)) ? 'There is already an elevator stop at that height.' : undefined;
}

/** The elevator's own connection, whose name ends in a space, and those of its stops share one circuit: each names the other. */
export function settleElevatorPower(from: Blueprint, to: Blueprint): Blueprint {
  const elevators = from === to ? [] : to.objects.filter(isPart).filter((part) => familyOf(part.typePath) === 'elevator');
  const old = new Set(from.objects);
  if (elevators.every((elevator) => old.has(elevator))) return to;
  const ofPart = new Map<string, SaveComponent>();
  for (const object of to.objects) if (!isPart(object) && /\.Power(Input|Connection ?)$/.test(object.instanceName)) ofPart.set(object.parentEntityName, object);
  const changed = new Map<unknown, SaveComponent>();
  const link = (component: SaveComponent, names: string[]) => {
    const saved: string[] = (component.properties.mHiddenConnections?.values ?? []).map(({ pathName }: { pathName: string }) => pathName);
    if (saved.length === names.length && names.every((name) => saved.includes(name))) return;
    const { mHiddenConnections, ...rest } = component.properties;
    const properties = names.length ? { mHiddenConnections: listProperty('mHiddenConnections', names.map(referenceTo)), ...rest } : rest;
    changed.set(component, { ...component, properties } as unknown as SaveComponent);
  };
  for (const elevator of elevators) {
    const own = ofPart.get(elevator.instanceName);
    if (!own || old.has(elevator)) continue;
    const inputs = listOf(elevator).flatMap((info) => ofPart.get(nameOf(info)) ?? []);
    link(own, inputs.map(({ instanceName }) => instanceName));
    for (const input of inputs) link(input, [own.instanceName]);
  }
  return changed.size ? { ...to, objects: to.objects.map((object) => changed.get(object) ?? object) } : to;
}

/** The elevator's saved height, which includes the floor at its upper stop. */
export const heightWith = (rise: number): number => Math.abs(rise) + ELEVATOR_FLOOR;

