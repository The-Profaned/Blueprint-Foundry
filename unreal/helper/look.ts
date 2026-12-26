import { closeSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { OPTION_LIMITS, optionsOf } from '../../src/augment/options';
import type { Blueprint, SaveEntity, Transform, Vec3 } from '../../src/blueprint/types';
import { catalog } from '../../src/catalog';
import { add, multiply, rotate, toLocal, toWorld, yaw, yawOf } from '../../src/editor/math';
import { feetOf } from '../../src/editor/feet';
import { arrangePart, looksLike, type Find, type PartModels, type Piece } from '../../src/editor/pieces';
import { finishOf, swatchOf } from '../../src/editor/paint';
import { buildGeometry, geometryKey } from '../../src/editor/shapes';
import { controlledBy } from '../../src/editor/signals';
import { switchOf } from '../../src/editor/tracks';
import { isSwitchControl } from '../../src/rules/families';
import type { Placed, PlacedPiece, Shapes } from './host';
import { signOf } from './signs';

export const list = ({ x, y, z }: Vec3): number[] => [x, y, z];
export const flat = ({ translation: t, rotation: r, scale3d: s }: Transform): number[] => [
  ...list(t), r.x, r.y, r.z, r.w, ...list(s),
];
const round = (values: number[]) => values.map((value) => Math.round(value * 1e4) / 1e4);

/** Tells Unreal what parts look like. */
export class Looks {
  private models: Partial<Record<string, Partial<PartModels<string>>>> = {};
  private lengths = new Map<string, number>();
  private sent = new Set<string>();

  /** `folder` has the parts.json that docs/look-and-feel.md describes. Without one, every part is a plain shape. */
  constructor(private readonly folder?: string) {
    if (!folder) return;
    try {
      this.models = JSON.parse(readFileSync(join(folder, 'parts.json'), 'utf8'));
    } catch (error) {
      console.error(`No models: ${error}`);
    }
  }

  /** Forgets which shapes were sent, for when Unreal has thrown them away. */
  reset(): void {
    this.sent.clear();
  }

  /** `into` gets the part's plain shape, unless it was sent before. `find` looks up what a lift is joined to. */
  placed(part: SaveEntity, into: Shapes, find?: Find): Placed {
    const pieces = this.pieces(part, find);
    const swatch = swatchOf(part);
    const finish = finishOf(part);
    const sign = signOf(part);
    const turn = turnOf(part);
    const state = stateOf(part, find);
    const labels = labelsOf(part, find);
    const buttons = buttonsOf(part, find);
    const feet = feetOf(part, find);
    const speed = part.properties.mSplineData && catalog.get(part.typePath)?.speed;
    return {
      id: part.instanceName,
      type: part.typePath,
      shape: this.shape(part, into),
      at: flat(part.transform),
      ...(pieces && { pieces }),
      ...(swatch && { swatch }),
      ...(finish && { finish }),
      ...(sign && { sign }),
      ...(turn && { turn }),
      ...(speed && { speed }),
      ...(state && { state }),
      ...(optionsOf(part)?.door === 1 && { solid: true as const }),
      ...(feet.length && { feet }),
      ...(labels.length && { labels }),
      ...(buttons.length && { buttons }),
    };
  }

  private pieces(part: SaveEntity, find?: Find): PlacedPiece[] | undefined {
    const { model, sizes = [], pieces = {}, numbers = {} } = this.models[looksLike(part.typePath)] ?? {};
    const found = arrangePart(part, { model, sizes, pieces, numbers }, (file) => this.lengthOf(file), find)?.pieces();
    return found?.length ? found.map(toPlaced) : undefined;
  }

  /** How far a model reaches along X in cm, from the head of its file. */
  private lengthOf(file: string): number {
    let length = this.lengths.get(file);
    if (length === undefined) this.lengths.set(file, (length = readLength(join(this.folder!, file))));
    return length;
  }

  private shape(part: SaveEntity, into: Shapes): string {
    const shared = geometryKey(part);
    const key = shared ?? part.instanceName;
    // A line keeps its name when its shape changes, so it is sent every time.
    if (shared && this.sent.has(key)) return key;
    this.sent.add(key);
    const geometry = buildGeometry(part, catalog.get(part.typePath));
    const corners = (geometry.index ? geometry.toNonIndexed() : geometry).getAttribute('position').array;
    into[key] = Array.from(corners, (value) => Math.round(value * 100) / 100);
    return key;
  }
}

/** A part keeps no angle that is the usual one. */
function turnOf({ typePath, properties }: SaveEntity): number[] | undefined {
  // The lamp faces down at 0 and forward at 90.
  const usual = /Build_Floodlight(Pole|Wall)_C$/.exec(typePath)?.[1];
  if (usual) return [properties.mFixtureAngle?.value ?? (usual === 'Pole' ? 50 : 30), 0, 0];
  // The pad launches forward at 0 and straight up at 90, when it lies flat.
  if (/Build_JumpPadAdjustable_C$/.test(typePath)) return [0, 0, 90 - (properties.mLaunchAngle?.value ?? 45)];
  // Its lever is modeled in the on position, and only a switch that is on says so in the file.
  if (/Build_(Priority)?PowerSwitch_C$/.test(typePath) && !properties.mIsSwitchOn?.value) return [0, 0, -155];
  return undefined;
}

/** By how many tracks a switch has: the arrow for each of them, from left to right. 1 is straight on, 2 left and 3 right. */
const ARROWS: Record<number, number[]> = { 2: [2, 3], 3: [2, 1, 3] };

/**
 * The arrow on a railway switch's sign. Undefined where the sign is blank: beside no switch, or an old one with four tracks.
 * That it goes by the number of the track, and not by how the track bends, is a guess.
 */
function arrowOf(control: SaveEntity, find: Find): number[] | undefined {
  const [end = ''] = controlledBy(control);
  const ends = [end, ...(find(end)?.properties.mConnectedComponents?.values ?? []).map(({ pathName }: { pathName: string }) => pathName)];
  const names = new Set(ends.flatMap((name) => [name, name.slice(0, name.lastIndexOf('.'))]));
  // Only what the switch joins, because looking through the whole blueprint for each switch takes long.
  const objects = [control, ...[...names].flatMap((name) => find(name) ?? [])];
  const { position, count } = switchOf({ objects } as Blueprint, control.instanceName) ?? { position: 0, count: 0 };
  const arrow = ARROWS[count]?.[position];
  return arrow === undefined ? undefined : [arrow];
}

/** What the material of a merger's lights, a door, a valve's dial or a railway switch's sign shows. A new part has none. */
export function stateOf(part: SaveEntity, find?: Find): number[] | undefined {
  if (isSwitchControl(part.typePath)) return find && arrowOf(part, find);
  const { priorities, door, flow = OPTION_LIMITS.flow } = optionsOf(part) ?? {};
  if (flow < OPTION_LIMITS.flow) return [1 - flow / OPTION_LIMITS.flow];
  if (door) return door === 2 ? [100, 0] : [0, 1];
  return priorities?.some(Boolean) ? priorities : undefined;
}

/** The game writes a switch's name on both its sides, and a floor's over the door, inside and out. The places are from its files. */
export function labelsOf(part: SaveEntity, find?: Find): NonNullable<Placed['labels']> {
  const { typePath, transform, properties } = part;
  if (/Build_(Priority)?PowerSwitch_C$/.test(typePath)) {
    // Empty while the name is turned off, even if the file still has one.
    const text = optionsOf(part)?.tag;
    return text ? [[-35.5, -90], [35.5, 90]].map(([y, yaw]) => ({ text, at: [0, y!, 212.5, yaw!], size: [90, 20] })) : [];
  }
  // Only the elevator knows how its floors are called.
  return (properties.mFloorStopInfos?.values ?? []).flatMap(({ properties: info }: any) => {
    const stop = find?.(info.FloorStop?.value.pathName) as SaveEntity | undefined;
    const text = info.FloorName?.value;
    if (!stop?.transform || !text) return [];
    const turn = yawOf(stop.transform.rotation) - yawOf(transform.rotation);
    return [[398.378, 0], [370, 180]].map(([x, yaw]) => ({
      text,
      at: round([...list(toLocal(transform, toWorld(stop.transform, { x: x!, y: 0, z: 335 }))), turn + yaw!]),
      size: [220, 30],
    }));
  });
}

// Where the board is on the console, and that in the cabin: mFloorStopButtonsTransform and ConsoleMeshComp of BP_ElevatorCabin.
const BOARD = { translation: { x: 0, y: 27.271336, z: 150.89862 }, rotation: { x: Math.sin(Math.PI / 36), y: 0, z: 0, w: Math.cos(Math.PI / 36) } };
const CONSOLE = { translation: { x: -287.8095, y: -284.79434, z: 0 }, rotation: yaw(-45) };
/** Twice mButtonRadius. The board is 70 cm wide and high, so the 25 floors an elevator can have fill it. */
const BUTTON_STEP = 14;

/** One for each floor, from the lowest at the bottom left to the right and then up, as pictures of the game show. */
export function buttonsOf({ typePath, transform, properties }: SaveEntity, find?: Find): NonNullable<Placed['buttons']> {
  if (!/\.Build_Elevator_C$/.test(typePath)) return [];
  const cabin: number = properties.mHeightOfCabin?.value ?? 0;
  const turn = multiply(CONSOLE.rotation, BOARD.rotation);
  return (properties.mFloorStopInfos?.values ?? []).map(({ properties: info }: any, i: number) => {
    const { x, y, z } = add(CONSOLE.translation, rotate(CONSOLE.rotation, add(BOARD.translation,
      rotate(BOARD.rotation, { x: ((i % 5) - 2) * BUTTON_STEP, y: 0, z: (Math.floor(i / 5) - 2) * BUTTON_STEP }))));
    const stop = find?.(info.FloorStop?.value.pathName) as SaveEntity | undefined;
    const height = stop?.transform && toLocal(transform, stop.transform.translation).z;
    const isHere = height !== undefined && Math.abs(height - cabin) < 1;
    const { r = 1, g = 1, b = 1 } = info.IconColor?.value ?? {};
    return {
      at: round([x, y, z + cabin, turn.x, turn.y, turn.z, turn.w]),
      // mCurrentStopColor and mInactiveStopColor.
      light: isHere ? [0.5, 1, 0.1] : [0.2, 0.2, 0.2],
      icon: info.IconID?.value ?? -1,
      color: [r, g, b],
      ...(height !== undefined && { stop: stop!.instanceName, height: round([height])[0]!, name: String(info.FloorName?.value ?? '') }),
    };
  });
}

function toPlaced(piece: Piece<string>): PlacedPiece {
  const { model } = piece;
  if ('at' in piece) return { model, at: round(flat(piece.at)), ...(piece.places && { places: piece.places.map((at) => round(flat(at))) }) };
  const { from, leave, to, arrive, up } = piece.bend;
  return { model, bend: round([from, leave, to, arrive, up].flatMap(list)) };
}

/** glTF lists the limits of every mesh, so the shape itself needn't be read. Its X is the game's, in metres. */
function readLength(path: string): number {
  const file = openSync(path, 'r');
  try {
    const head = Buffer.alloc(20);
    readSync(file, head, 0, 20, 0);
    const json = Buffer.alloc(head.readUInt32LE(12));
    readSync(file, json, 0, json.length, 20);
    const { nodes, meshes, accessors } = JSON.parse(json.toString('utf8'));
    let reach = 0;
    for (const { mesh, matrix: m = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } of nodes)
      for (const { attributes } of meshes[mesh]?.primitives ?? []) {
        const { min, max } = accessors[attributes.POSITION];
        const along = [0, 1, 2].map((axis) => Math.max(m[axis * 4] * min[axis], m[axis * 4] * max[axis]));
        reach = Math.max(reach, m[12] + along[0]! + along[1]! + along[2]!);
      }
    return reach * 100;
  } finally {
    closeSync(file);
  }
}
