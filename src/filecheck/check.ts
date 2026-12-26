import { Parser } from '@etothepii/satisfactory-file-parser';
import type { BlueprintFiles, Quat, Vec3 } from '../blueprint/types';
import { catalog, items, recipes, type ConnectionPoint } from '../catalog';
import gameClasses from './gameClasses.json';

// Judges saved blueprint files the way the game's own ones are, without any of the code that writes them. The rules
// come from the game's class data (gameClasses.json, written by tools/saved_data.py) and from what all of the
// blueprints saved in the game have in common.

/** A property's type, for example ['Array', ['Struct', 'InventoryStack']]. */
type Kind = [string, ...(string | Kind)[]];
interface GameClasses {
  parts: Record<string, { native: string; components?: Record<string, [className: string, addedInEditor: boolean]>; defaults?: Record<string, number> } | undefined>;
  classes: Record<string, Record<string, Kind> | undefined>;
  structs: Record<string, { from: string; fields: Record<string, Kind> } | undefined>;
  enums: Record<string, string[] | undefined>;
}
const { parts: partClasses, classes, structs, enums } = gameClasses as unknown as GameClasses;

interface Ref { levelName: string; pathName: string }
interface Tag { name: string; children: Tag[] }
/** Whatever the parser made of a file, which is what is being judged. */
type Loose = any;

const LEVEL = 'Persistent_Level';
const OWNER = `${LEVEL}:PersistentLevel.`;
const SCRIPT = '/Script/FactoryGame.';
/** Structs that are saved as plain bytes instead of a list of properties. */
const BINARY = new Set(['Vector', 'Vector2D', 'Quat', 'LinearColor', 'Guid', 'PlayerInfoHandle', 'InventoryItem', 'FluidBox']);
/** The bit in a property's tag for each of these. */
const FLAG = { index: 1, binary: 8, true: 16 };
/** What the game sets in every new machine, although its class data doesn't say so. */
const DEFAULTS: Record<string, number> = { mCurrentPotential: 1, mPendingPotential: 1, mCurrentProductionBoost: 1, mPendingProductionBoost: 1 };
/** How far apart the two ends of a joint can be, in cm. Hypertubes end up to 21 cm inside a junction. */
const JOINT = 5;
const HYPER_JOINT = 25;
/** The game keeps simple parts like these without making an object of each, and numbers them from here in a file. */
const LIGHT = /Lightweight$|^FGBuildable(Beam)?$/;
const FIRST_LIGHT = 4_000_000_000;

const ATTACHMENT = /^FGBuildable(Attachment|Splitter|Merger)/;
/** How many slots these inventories have, and how much fits in each when that isn't the item's own number. Read from saved worlds. */
const SLOTS: Record<string, [count: number, sizes?: number[]]> = {
  'Build_StorageContainerMk1_C.StorageInventory': [24], 'Build_StorageContainerMk2_C.StorageInventory': [48],
  'Build_CentralStorage_C.StorageInventory': [1], 'Build_ResourceSinkShop_C.ShopInventory': [30],
  'Build_TrainDockingStation_C.inventory': [48], 'Build_TrainDockingStationLiquid_C.inventory': [1, [2400000]],
  'Build_GeneratorCoal_C.FuelInventory': [2, [0, 50000]], 'Build_GeneratorFuel_C.FuelInventory': [1, [50000]],
  'Build_GeneratorIntegratedBiomass_C.FuelInventory': [1], 'Build_TruckStation_C.Inventory': [48], 'Build_TruckStation_C.FuelInventory': [1],
  'Build_DroneStation_C.InputInventory': [18], 'Build_DroneStation_C.OutputInventory': [18], 'Build_DroneStation_C.FuelInventory': [1],
};
/** Kinds that save the size of their slots for power shards, also without any. */
const SHARD_SIZES = /^Build_(StorageContainerMk[12]|CentralStorage|ResourceSink(Shop)?|AlienPowerBuilding|Generator(Coal|Fuel|IntegratedBiomass)|TruckStation|DroneStation|PipeStorageTank|IndustrialTank|RadarTower|PowerStorageMk1|Elevator|HypertubeTJunction|PipeHyperStart)_C$/;

const lowered = <T>(record: Record<string, T>) => new Map(Object.entries(record).map(([key, value]) => [key.toLowerCase(), value]));
const recipesByPath = new Map(recipes.map((recipe) => [recipe.path, recipe]));
const itemPaths = new Set(items.map(({ path }) => path));
const listOf = (property: Loose): Loose[] => property?.values ?? [];
const pathOf = (property: Loose): string => property?.value?.pathName ?? '';
const lastName = (path: string): string => path.slice(path.lastIndexOf('.') + 1);
const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const plus = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const apart = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const times = (a: Vec3, n: number): Vec3 => ({ x: a.x * n, y: a.y * n, z: a.z * n });
function turn(q: Quat, v: Vec3): Vec3 {
  const twice = times(cross(q, v), 2);
  return plus(plus(v, times(twice, q.w)), cross(q, twice));
}

const tagOf = (kind: Kind): Tag => {
  const [name, of] = kind;
  const tag = (label: string, ...children: Tag[]): Tag => ({ name: label, children });
  if (name === 'Array' || name === 'Set') return tag(`${name}Property`, tagOf(of as Kind));
  if (name === 'Struct') return tag('StructProperty', tag(of as string, tag(structs[of as string]?.from ?? '?')));
  if (name === 'Enum') return tag('EnumProperty', tag(of as string, tag('/Script/FactoryGame')), tag('ByteProperty'));
  return tag(`${name}Property`);
};
const short = ({ name, children }: Tag): string => name + (children.length ? `(${children.map(short).join(', ')})` : '');

/** Everything about the two files that the game wouldn't have saved. Empty when all is well. */
export function checkFiles(files: BlueprintFiles): string[] {
  const buffer = (bytes: Uint8Array) => new Uint8Array(bytes).buffer;
  const read = (sbp: ArrayBuffer, sbpcfg: ArrayBuffer): Loose => Parser.ParseBlueprintFiles(files.name, sbp, sbpcfg, { throwErrors: true });
  let blueprint: Loose;
  try {
    blueprint = read(buffer(files.sbp), buffer(files.sbpcfg));
  } catch (error) {
    return [`The files can't be read: ${(error as Error).message}`];
  }
  return new Check(blueprint).run();
}

class Check {
  private problems: string[] = [];
  private objects: Loose[];
  private byName: Map<string, Loose>;
  private entities: Loose[];

  constructor(private blueprint: Loose) {
    this.objects = blueprint.objects;
    this.byName = new Map(this.objects.map((object) => [object.instanceName, object]));
    this.entities = this.objects.filter(({ type }) => type === 'SaveEntity');
  }

  run(): string[] {
    this.header();
    this.config();
    this.order();
    for (const object of this.objects) {
      if (object.type === 'SaveEntity') this.part(object);
      else this.component(object);
    }
    return this.problems;
  }

  private expect(isRight: boolean, where: string, problem: string): void {
    if (!isRight) this.problems.push(`${where.replace(OWNER, '')}: ${problem}`);
  }

  /** The object that a reference names, or undefined with a note if it names nothing. */
  private find(ref: Ref | undefined, where: string): Loose {
    const object = ref && this.byName.get(ref.pathName);
    this.expect(Boolean(object), where, `names ${ref?.pathName || 'nothing'}, which isn't in the file`);
    return object;
  }

  private header(): void {
    const { header } = this.blueprint;
    const is = (name: string, value: unknown) => this.expect(isSame(header[name], value), 'header', `${name} is ${JSON.stringify(header[name])}`);
    is('headerVersion', 2);
    is('saveVersion', 60);
    is('buildVersion', 502094);
    this.expect(header.objectVersionData?.packageFileVersion?.ue5Version === 1017, 'header', 'has another engine version');
    const { x, y, z } = header.designerDimension;
    // Whole junctions are larger than any designer, and say how large one would have to be.
    this.expect(Number.isInteger(x) && x >= 4 && x === y && y === z, 'header', `the designer is ${x} by ${y} by ${z}`);

    const used = new Set(this.entities.flatMap(({ properties }) => [pathOf(properties.mBuiltWithRecipe), pathOf(properties.mBuiltWithPipelineRecipe)]));
    used.delete('');
    const named = header.recipeReferences.map(({ pathName }: Ref) => pathName);
    this.expect(new Set(named).size === named.length, 'header', 'names a recipe twice');
    for (const recipe of used) this.expect(named.includes(recipe), 'header', `lacks the recipe ${lastName(recipe)}`);
    for (const recipe of named) this.expect(used.has(recipe), 'header', `has the recipe ${lastName(recipe)}, which no part uses`);
    for (const ref of header.recipeReferences) this.expect(ref.levelName === '', 'header', 'names a recipe in a level');
    // Version 1.2.5 of the game leaves the costs out, and so do we after an edit. 1.2.6 lists them.
    is('itemCosts', []);
  }

  private config(): void {
    const { config } = this.blueprint;
    this.expect(config.configVersion === 6, 'settings', `version ${config.configVersion}`);
    this.expect(typeof config.description === 'string', 'settings', 'no description');
    this.expect(config.referencedIconLibrary === '/Game/FactoryGame/-Shared/Blueprint/IconLibrary' && config.iconLibraryType === 'IconLibrary', 'settings', 'another icon library');
    this.expect(Number.isInteger(config.iconID), 'settings', `icon ${config.iconID}`);
    const { r, g, b, a } = config.color;
    this.expect([r, g, b].every((part) => part >= 0 && part <= 1) && a === 1, 'settings', `color ${r}, ${g}, ${b}, ${a}`);
  }

  /** All parts come first, and then their components in the same order. */
  private order(): void {
    this.expect(this.byName.size === this.objects.length, 'file', 'two objects have the same name');
    const components = this.entities.flatMap((part) => part.components.map(({ pathName }: Ref) => pathName));
    const expected = [...this.entities.map(({ instanceName }) => instanceName), ...components];
    this.expect(isSame(this.objects.map(({ instanceName }) => instanceName), expected), 'file', "the objects aren't in the game's order");
  }

  private common(object: Loose, flags: number, trailing: number[]): void {
    const { instanceName: name } = object;
    this.expect(object.flags === flags, name, `flags ${object.flags} instead of ${flags}`);
    this.expect(object.rootObject === LEVEL && object.saveCustomVersion === 0 && !object.shouldMigrateObjectRefsToPersistent, name, 'odd root object or version');
    this.expect(isSame([...object.trailingData], trailing), name, `odd bytes at the end: ${object.trailingData}`);
  }

  private part(part: Loose): void {
    const { typePath, instanceName: name, properties: p, transform } = part;
    const known = partClasses[typePath];
    if (!known) return this.expect(false, name, `the game has no part ${typePath}`);
    this.common(part, 8, []);
    const number = Number(/_(\d+)$/.exec(name)?.[1]);
    const isNumbered = number < 2 ** 31 || (LIGHT.test(known.native) && number >= FIRST_LIGHT);
    this.expect(name.startsWith(`${OWNER}${lastName(typePath)}_`) && isNumbered, name, 'not a name the game gives');
    this.expect(part.parentEntityName === '' && part.needTransform === true && part.wasPlacedInLevel === false, name, 'odd placement settings');
    this.expect(isSame(part.parentObject, { levelName: LEVEL, pathName: `${OWNER}BuildableSubsystem` }), name, 'has another parent');
    const { rotation: q, translation, scale3d } = transform;
    this.expect(isSame(scale3d, { x: 1, y: 1, z: 1 }), name, `scale ${JSON.stringify(scale3d)}`);
    this.expect([...Object.values(translation), ...Object.values(q)].every((n) => Number.isFinite(n)), name, 'no real place');
    this.expect(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 1e-3, name, 'a rotation that isn\'t one');

    const wanted = Object.keys(known.components ?? {}).map((key) => `${name}.${key}`.toLowerCase()).sort();
    const listed = part.components.map(({ pathName }: Ref) => pathName.toLowerCase()).sort();
    for (const id of wanted) this.expect(listed.includes(id), name, `lacks the component ${lastName(id)}`);
    for (const id of listed) this.expect(wanted.includes(id), name, `has the component ${lastName(id)}, unlike the game's`);
    for (const ref of part.components) this.expect(ref.levelName === LEVEL, name, 'a component in no level');

    this.properties(p, classes[known.native] ?? {}, name, { ...DEFAULTS, ...known.defaults });
    for (const key of ['BuiltBy', 'mCustomizationData', 'mBuiltWithRecipe']) this.expect(key in p, name, `lacks ${key}`);
    const def = catalog.get(typePath);
    this.expect(!def?.recipePath || pathOf(p.mBuiltWithRecipe) === def.recipePath, name, `built with ${lastName(pathOf(p.mBuiltWithRecipe))}`);
    this.special(part, known.native);
    this.own(part, known);
    this.machine(part);
    this.shape(part);
    this.holes(part);
    this.stops(part);
    this.poles(part);
    this.platform(part);
    this.signal(part);
    this.directions(part, known.native);
  }

  /** Train stations and platforms have a track of their own, which is never turned, and name the platforms next to them. */
  private platform(part: Loose): void {
    const { instanceName: name, transform, properties: p, components } = part;
    if (/\.Build_RailroadTrackIntegrated_C$/.test(part.typePath)) {
      const owners = this.entities.filter((other) => pathOf(other.properties.mRailroadTrack) === name);
      this.expect(owners.length === 1, name, `${owners.length} platforms name it`);
    }
    if (!components.some(({ pathName }: Ref) => pathName.endsWith('.PlatformConnection0'))) return;
    const track = this.find(p.mRailroadTrack?.value ?? { levelName: LEVEL, pathName: '' }, name);
    if (!track) return;
    this.expect(/TrackIntegrated/.test(track.typePath), name, 'its track is another part');
    const rotation = track.transform.rotation;
    this.expect(Math.abs(rotation.w) > 0.99999, track.instanceName, 'the track of a platform is turned');
    const places = [800, -800].map((x) => plus(turn(transform.rotation, { x, y: 0, z: 0 }), transform.translation));
    this.ends(track)?.forEach((at, i) => this.expect(apart(at, places[i]!) < JOINT, name, `its track ends ${apart(at, places[i]!).toFixed(1)} cm away`));
    for (const i of [0, 1]) {
      const own = this.byName.get(`${name}.PlatformConnection${i}`);
      this.expect(pathOf(own?.properties.mRailroadTrackConnection) === `${track.instanceName}.TrackConnection${i}`, name, `its end ${i} doesn't name its track`);
      const next = own?.properties.mConnectedTo && this.find(own.properties.mConnectedTo.value, name);
      if (!next) continue;
      this.expect(pathOf(next.properties.mConnectedTo) === own.instanceName, name, `${lastName(next.parentEntityName)} doesn't name it as its neighbor`);
      const other = this.byName.get(next.parentEntityName);
      const there = plus(turn(other.transform.rotation, { x: next.instanceName.endsWith('0') ? 800 : -800, y: 0, z: 0 }), other.transform.translation);
      this.expect(apart(there, places[i]!) < JOINT, name, `${apart(there, places[i]!).toFixed(1)} cm from its neighbor`);
    }
  }

  /** Signals and switch controls name the ends of tracks at their place, by which way those point. */
  private signal(part: Loose): void {
    const { instanceName: name, typePath, transform, properties: p } = part;
    const [, kind] = /\.Build_Railroad(Block|Path|Switch)(?:Signal|Control)_C$/.exec(typePath) ?? [];
    if (!kind) return;
    const ahead = turn(transform.rotation, { x: 1, y: 0, z: 0 });
    const lists = kind === 'Switch' ? ['mControlledConnections'] : ['mGuardedConnections', 'mObservedConnections'];
    lists.forEach((list, i) => {
      this.expect(list in p, name, `lacks ${list}`);
      const saved = listOf(p[list]).map(({ pathName }: Ref) => pathName);
      // In the worlds each one points straight along the signal or back. What the game does with one that crosses isn't known.
      const endsWithin = (least: number) => this.entities.flatMap((track) => {
        const points = /RailroadTrack/.test(track.typePath) ? listOf(track.properties.mSplineData).map(({ properties }) => properties) : [];
        return (points.length ? [0, 1] : []).filter((end) => {
          const { Location, LeaveTangent } = points.at(end ? -1 : 0);
          const at = plus(turn(track.transform.rotation, Location.value), track.transform.translation);
          const out = turn(track.transform.rotation, times(LeaveTangent.value, end ? 1 : -1));
          const along = ((out.x * ahead.x + out.y * ahead.y) / Math.hypot(out.x, out.y, out.z)) * (i ? -1 : 1);
          return apart(at, transform.translation) < JOINT && along > least;
        }).map((end) => `${track.instanceName}.TrackConnection${end}`);
      });
      const wanted = endsWithin(0.7), possible = endsWithin(0);
      if (kind === 'Switch' && wanted.length > 1) {
        // Tracks that aren't joined can end there too. In the worlds a control names a single end, which is one that parts.
        // Branches that list each other point the same way, and no train goes from one to the other.
        const branches = (end: string) => listOf(this.byName.get(end)?.properties.mConnectedComponents).filter(({ pathName }: Ref) => pathName && !wanted.includes(pathName)).length;
        const least = Math.min(2, Math.max(...wanted.map(branches)));
        this.expect(saved.length === 1 && wanted.includes(saved[0]!) && branches(saved[0]!) >= least, name, `${list} is ${saved.map(lastName)}, which isn't an end that parts`);
        return;
      }
      this.expect(new Set(saved).size === saved.length && wanted.every((end) => saved.includes(end)) && saved.every((end) => possible.includes(end)), name, `${list} is ${saved.map(lastName)}, and ${wanted.map(lastName)} are there`);
    });
    if (kind === 'Switch') {
      const names = (control: Loose) => listOf(control.properties.mControlledConnections).map(({ pathName }: Ref) => pathName);
      const twin = this.entities.find((other) => other !== part && other.typePath === typePath && names(other).some((end: string) => end && names(part).includes(end)));
      this.expect(!twin, name, `controls the same end as ${twin && lastName(twin.instanceName)}`);
    }
    for (const own of ['mOwningConnection']) this.expect(!(own in p), name, `saves ${own}`);
  }

  /** Splitters and mergers save which way each of their connections goes. */
  private directions(part: Loose, native: string): void {
    if (!ATTACHMENT.test(native)) return;
    const { instanceName: name, typePath, properties: p } = part;
    const isMerger = /Merger/.test(typePath);
    const isOnLift = /Lift_C$/.test(typePath);
    const side = isMerger ? 'INPUT' : 'OUTPUT';
    const wanted = isMerger || isOnLift ? ['INPUT', 'OUTPUT', side, side] : ['OUTPUT', 'INPUT', side, side];
    const saved = listOf(p.mSavedDirections).map((way) => String(way?.value ?? way).split('FCD_')[1]);
    this.expect(isSame(saved, wanted), name, `its directions are ${saved}`);
    if (isMerger && /Priority_C$/.test(typePath)) this.expect(listOf(p.mInputPriorities).length === 3, name, `${listOf(p.mInputPriorities).length} priorities`);
  }

  /** The extra data that belts, lifts and wires have. */
  private special(part: Loose, native: string): void {
    const { instanceName: name, specialProperties: special } = part;
    const type = /^FGBuildableConveyor(Belt|Lift)/.test(native) ? 'Conveyor' : native === 'FGBuildableWire' ? 'PowerLine' : 'Empty';
    this.expect(special.type === `${type}SpecialProperties`, name, `has ${special.type}`);
    if (type !== 'PowerLine') return;
    const ends = [special.source, special.target].map((ref) => this.find(ref, name));
    this.expect(ends[0] !== ends[1], name, 'both ends are at the same connection');
    for (const end of ends) {
      if (!end) continue;
      this.expect(/PowerConnection|CircuitConnection/.test(end.typePath), name, `ends at ${lastName(end.instanceName)}`);
      this.expect(listOf(end.properties.mWires).some((ref: Ref) => ref.pathName === name), end.instanceName, `doesn't name its wire ${lastName(name)}`);
    }
    const wires = listOf(part.properties.mWireInstances);
    const isBetweenTowers = ends.every((end) => /\.PowerTowerConnection$/.test(end?.instanceName ?? ''));
    this.expect(wires.length === (isBetweenTowers ? 2 : 1), name, `has ${wires.length} wires`);
    const length = part.properties.mCachedLength?.value;
    const arms: number[] = [];
    wires.forEach(({ properties }, i) => {
      const { Locations: at = [], CachedRelativeLocations: local = [] } = properties;
      const isLong = (points: Loose[]) => points.length === 2 && Math.abs(apart(points[0].value, points[1].value) - length) < 1;
      this.expect(i > 0 || (isLong(at) && isLong(local)), name, `its length is ${length}, unlike its ends`);
      if (local.length !== 2) return;
      ends.forEach((end, side) => {
        const owner = end && this.byName.get(end.parentEntityName);
        const point = owner && this.pointOf(end, owner);
        if (!point) return;
        const here = plus(turn(part.transform.rotation, local[side].value), part.transform.translation);
        const spots: Vec3[] = isBetweenTowers ? point.wirePoints!.map((arm: Vec3) => plus(point.position, arm)) : [point.position];
        const gaps = spots.map((spot) => apart(here, plus(turn(owner.transform.rotation, spot), owner.transform.translation)));
        const gap = Math.min(...gaps);
        arms.push(gaps.indexOf(gap));
        this.expect(gap < JOINT, name, `ends ${gap.toFixed(1)} cm from ${lastName(owner.instanceName)}`);
      });
    });
    if (isBetweenTowers && arms.length === 4) this.expect(arms[0] !== arms[2] && arms[1] !== arms[3], name, 'both wires are on the same arm');
  }

  /** The inventories and the like that a part names are its own, and it names all of them. */
  private own(part: Loose, known: NonNullable<GameClasses['parts'][string]>): void {
    const { instanceName: name, properties } = part;
    const named = new Set<string>();
    for (const property of Object.values<Loose>(properties)) {
      const path = pathOf(property);
      const target = this.byName.get(path);
      if (target?.type !== 'SaveComponent' || !/Inventory|PowerInfo/.test(target.typePath)) continue;
      this.expect(path.startsWith(`${name}.`), name, `${property.name} is ${path.replace(OWNER, '')}, of another part`);
      named.add(lastName(path).toLowerCase());
    }
    const savedByClass = classes[known.native] ?? {};
    const hasNone = 'mInventoryPotential' in savedByClass && !('InventoryPotential' in (known.components ?? {}));
    if (hasNone) this.expect('mInventoryPotential' in properties && !pathOf(properties.mInventoryPotential), name, 'should name nothing as its mInventoryPotential');
    for (const [component, [type]] of Object.entries(known.components ?? {})) {
      const property = component === 'StorageInventory' && 'mBufferInventory' in savedByClass ? 'mBufferInventory' : `m${component}`;
      if (!/^FG(Inventory|PowerInfo)Component/.test(type) || !(property in savedByClass)) continue;
      this.expect(named.has(component.toLowerCase()) || property in properties, name, `doesn't name its ${component}`);
    }
  }

  private machine(part: Loose): void {
    const { instanceName: name, typePath, properties: p } = part;
    if (p.mCurrentRecipe) {
      const recipe = recipesByPath.get(pathOf(p.mCurrentRecipe));
      this.expect(Boolean(recipe?.producedIn.includes(typePath)), name, `can't make ${lastName(pathOf(p.mCurrentRecipe))}`);
    }
    const [clock, boost] = [p.mPendingPotential?.value ?? 1, p.mPendingProductionBoost?.value ?? 1];
    this.expect(clock >= 0.01 - 1e-6 && clock <= 2.5 + 1e-6, name, `clock speed ${clock}`);
    this.expect(boost >= 1 && boost <= 2, name, `production boost ${boost}`);
    const held = (item: string) => listOf(this.byName.get(pathOf(p.mInventoryPotential))?.properties.mInventoryStacks)
      .filter(({ properties: stack }) => stack.Item.value.itemReference.pathName.endsWith(item))
      .reduce((sum, { properties: stack }) => sum + stack.NumItems.value, 0);
    this.expect(held('Desc_CrystalShard_C') >= Math.ceil((clock - 1) / 0.5 - 1e-4), name, `not enough power shards for ${clock}`);
    this.expect(boost === 1 || held('Desc_WAT1_C') > 0, name, 'a boost without a Somersloop');
  }

  /** Both ends of a belt, pipe or lift in the world, with the way each faces. Undefined for other parts. */
  private ends(part: Loose): [Vec3, Vec3] | undefined {
    const { mSplineData, mTopTransform } = part.properties;
    const points = mSplineData ? listOf(mSplineData).map(({ properties }) => properties.Location?.value ?? { x: 0, y: 0, z: 0 }) : undefined;
    const local = points ? [points[0], points.at(-1)] : mTopTransform ? [{ x: 0, y: 0, z: 0 }, mTopTransform.value.properties.Translation?.value ?? { x: 0, y: 0, z: 0 }] : undefined;
    return local?.map((at) => plus(turn(part.transform.rotation, at), part.transform.translation)) as [Vec3, Vec3] | undefined;
  }

  private shape(part: Loose): void {
    const { instanceName: name, properties: p } = part;
    if (p.mSplineData) {
      const points = listOf(p.mSplineData);
      this.expect(points.length >= 2, name, `a line of ${points.length} points`);
    }
    this.expect(p.mFluidBox?.value?.value !== 0, name, 'saves that it holds no fluid');
    if (p.mLength) this.expect(p.mLength.value > 0, name, `length ${p.mLength.value}`);
  }

  private holes(part: Loose): void {
    const { instanceName: name, typePath, properties: p } = part;
    if (p.mSnappedPassthroughs) {
      const refs: Ref[] = listOf(p.mSnappedPassthroughs);
      this.expect(refs.length === 2, name, `names ${refs.length} floor holes`);
      refs.forEach((ref, i) => {
        if (!ref.pathName) return;
        const hole = this.find(ref, name);
        const end = part.components.find(({ pathName }: Ref) => pathName.endsWith(String(i)) && !/inventory/i.test(pathName))?.pathName;
        if (hole) this.expect([hole.properties.mTopSnappedConnection, hole.properties.mBottomSnappedConnection].some((it) => pathOf(it) === end), name, `its floor hole doesn't name its end ${i}`);
      });
    }
    if (!typePath.includes('.Build_FoundationPassthrough_')) return;
    const both = [p.mTopSnappedConnection, p.mBottomSnappedConnection].map(pathOf);
    const lines = both.map((path) => {
      if (!path) return undefined;
      const end = this.find({ levelName: LEVEL, pathName: path }, name);
      const line = end && this.byName.get(end.parentEntityName);
      if (line) this.expect(listOf(line.properties.mSnappedPassthroughs).some((ref: Ref) => ref.pathName === name), name, `the line ${lastName(line.instanceName)} doesn't name it`);
      return end;
    });
    if (lines[0] && lines[1]) this.expect(pathOf(lines[0].properties.mConnectedComponent) === lines[1].instanceName, name, "the two lines in it aren't joined");
  }

  private stops(part: Loose): void {
    const { instanceName: name, properties: p } = part;
    if (/\.Build_ElevatorFloorStop_C$/.test(part.typePath)) {
      const listing = this.entities.filter((other) => listOf(other.properties.mFloorStopInfos).some(({ properties }) => pathOf(properties.FloorStop) === name));
      this.expect(listing.length === 1, name, `${listing.length} elevators list it`);
    }
    if (!/\.Build_Elevator_C$/.test(part.typePath)) return;
    const heights = listOf(p.mFloorStopInfos).map(({ properties }) => {
      const stop = this.find(properties.FloorStop?.value, name);
      if (stop) this.expect(/FloorStop/.test(stop.typePath), name, `lists ${lastName(stop.instanceName)} as a stop`);
      return stop?.transform.translation.z ?? 0;
    });
    const power = (owner: string) => this.objects.find((it) => it.parentEntityName === owner && /\.Power(Input|Connection ?)$/.test(it.instanceName));
    const wired = listOf(power(name)?.properties.mHiddenConnections).map(({ pathName }: Ref) => pathName);
    const inputs = listOf(p.mFloorStopInfos).map(({ properties }) => power(pathOf(properties.FloorStop))?.instanceName);
    this.expect(isSame([...wired].sort(), inputs.sort()), name, "its connection doesn't name those of its stops");
    this.expect(heights.every((height, i) => i === 0 || height > heights[i - 1]), name, "its stops aren't in order");
    const top = part.transform.translation.z + (p.mHeight?.value ?? 0);
    this.expect(heights.every((height) => height >= part.transform.translation.z - 1 && height <= top + 1), name, 'a stop outside its shaft');
  }

  /** Signs and the like name the poles that hold them. */
  private poles(part: Loose): void {
    for (const ref of listOf(part.properties.mSignPoles ?? part.properties.mSnappedPoles)) if (ref.pathName) this.find(ref, part.instanceName);
  }

  private component(component: Loose): void {
    const { instanceName: name, typePath, parentEntityName, properties: p } = component;
    const owner = this.byName.get(parentEntityName);
    if (!owner) return this.expect(false, name, "its part isn't in the file");
    this.expect(name.startsWith(`${parentEntityName}.`) && owner.components.some(({ pathName }: Ref) => pathName === name), name, "its part doesn't list it");
    const known = lowered(partClasses[owner.typePath]?.components ?? {}).get(lastName(name).toLowerCase());
    if (!known) return;
    const [type, isAddedInEditor] = known;
    this.expect(typePath === SCRIPT + type, name, `a ${lastName(typePath)} instead of a ${type}`);
    this.common(component, isAddedInEditor ? 2097152 : 262152, [0, 0, 0, 0]);
    this.properties(p, classes[type] ?? {}, name, {});
    this.inventory(component);
    this.slots(component, owner);

    for (const ref of listOf(p.mWires) as Ref[]) {
      const wire = ref.pathName && this.find(ref, name);
      if (wire) this.expect([wire.specialProperties.source, wire.specialProperties.target].some((end) => end?.pathName === name), name, `its wire ${lastName(wire.instanceName)} ends elsewhere`);
    }
    for (const ref of [...(pathOf(p.mConnectedComponent) ? [p.mConnectedComponent.value] : []), ...listOf(p.mConnectedComponents).filter((it: Ref) => it.pathName)] as Ref[]) this.joint(component, owner, ref);
    const twin = { PowerConnection: 'PowerTowerConnection', PowerTowerConnection: 'PowerConnection' }[lastName(name)];
    if (twin && owner.components.some(({ pathName }: Ref) => pathName.endsWith(`.${twin}`)))
      this.expect(listOf(p.mHiddenConnections).some(({ pathName }: Ref) => pathName === `${parentEntityName}.${twin}`), name, `doesn't name ${twin}`);
    for (const ref of listOf(p.mHiddenConnections) as Ref[]) {
      const other = ref.pathName && this.find(ref, name);
      if (other) this.expect(listOf(other.properties.mHiddenConnections).some((it: Ref) => it.pathName === name), name, `${lastName(other.instanceName)} doesn't name it`);
    }
  }

  /** Inventories list their slots when they are empty, too. */
  private slots({ instanceName: name, properties: p }: Loose, { typePath }: Loose): void {
    const [part, own] = [lastName(typePath), lastName(name)];
    const sizes = listOf(p.mArbitrarySlotSizes);
    if (own === 'InventoryPotential' && SHARD_SIZES.test(part)) this.expect(isSame(sizes.slice(0, 3), [1, 1, 1]), name, `the sizes for power shards are ${sizes}`);
    if (own === 'InputInventory' && partClasses[typePath]!.native.startsWith('FGBuildableManufacturer')) {
      // The game keeps one for each belt and pipe that goes in, also when the recipe takes less.
      const inputs = catalog.get(typePath)?.connections?.filter(({ kind, direction }) => kind !== 'power' && direction === 'input').length;
      this.expect(listOf(p.mInventoryStacks).length === inputs, name, `${listOf(p.mInventoryStacks).length} slots for ${inputs} inputs`);
    }
    const [count, limits] = own === 'StorageInventory' && ATTACHMENT.test(partClasses[typePath]!.native) ? [9] : SLOTS[`${part}.${own}`] ?? [];
    if (count === undefined) return;
    for (const list of ['mInventoryStacks', 'mArbitrarySlotSizes', 'mAllowedItemDescriptors']) this.expect(listOf(p[list]).length === count, name, `${listOf(p[list]).length} of ${count} slots in ${list}`);
    this.expect(isSame(sizes, limits ?? Array(count).fill(0)), name, `its slots hold ${sizes}`);
  }

  private inventory({ instanceName: name, properties: p }: Loose): void {
    const [stacks, sizes, allowed] = [p.mInventoryStacks, p.mArbitrarySlotSizes, p.mAllowedItemDescriptors].map((list) => list && listOf(list).length);
    if (stacks !== undefined && sizes !== undefined) this.expect(stacks === sizes, name, `${stacks} slots, but ${sizes} sizes`);
    if (stacks !== undefined && allowed !== undefined) this.expect(stacks === allowed, name, `${stacks} slots, but ${allowed} allowed items`);
    listOf(p.mInventoryStacks).forEach(({ properties }, i) => {
      const { pathName } = properties.Item.value.itemReference;
      const count = properties.NumItems.value;
      this.expect(count >= 0 && (count === 0 || Boolean(pathName)), name, `slot ${i} has ${count} of ${pathName || 'nothing'}`);
      this.expect(!pathName || itemPaths.has(pathName), name, `slot ${i} has ${pathName}`);
    });
  }

  private pointOf(component: Loose, owner: Loose): ConnectionPoint | undefined {
    const name = lastName(component.instanceName).toLowerCase();
    return catalog.get(owner.typePath)?.connections?.find((point) => point.name.toLowerCase() === name);
  }

  /** Both sides of a joint name each other, fit together and are in the same place. */
  private joint(component: Loose, owner: Loose, ref: Ref): void {
    const { instanceName: name } = component;
    const other = this.find(ref, name);
    if (!other) return;
    if (other.type !== 'SaveComponent') return this.expect(false, name, `joined to ${lastName(ref.pathName)}, which is a part`);
    const back = [pathOf(other.properties.mConnectedComponent), ...listOf(other.properties.mConnectedComponents).map(({ pathName }: Ref) => pathName)];
    const label = `${lastName(other.parentEntityName)}.${lastName(other.instanceName)}`;
    this.expect(back.includes(name), name, `${label} doesn't name it back`);
    this.expect(other.parentEntityName !== owner.instanceName, name, 'joined to its own part');
    const otherOwner = this.byName.get(other.parentEntityName);
    const [here, there] = [this.pointOf(component, owner), otherOwner && this.pointOf(other, otherOwner)];
    if (!here || !there) return this.expect(false, name, `the catalog doesn't know its joint with ${label}`);
    this.expect(here.kind === there.kind, name, `a ${here.kind} joined to a ${there.kind}, ${label}`);

    const ways = [this.flow(component, owner, here), this.flow(other, otherOwner, there)];
    this.expect(ways[0] === 'any' || ways[1] === 'any' || ways[0] !== ways[1], name, `two ${ways[0]}s joined, with ${label}`);
    const places = [this.place(component, owner, here), this.place(other, otherOwner, there)] as const;
    // A lift reaches out to what it is joined to.
    const isLift = [owner, otherOwner].some(({ properties }) => properties.mTopTransform);
    // A lift that was cut ends in the middle of the splitter or merger on it, and not at its connection.
    const middle = [[otherOwner, here], [owner, there]].findIndex(([lift, { rotation }]) => lift.properties.mTopTransform && Math.abs(turn(rotation, { x: 1, y: 0, z: 0 }).z) > 0.9);
    const isCut = middle >= 0 && apart(places[1 - middle]!, [owner, otherOwner][middle].transform.translation) < JOINT;
    const gap = isCut ? 0 : apart(places[0], places[1]);
    if (middle === 0) this.expect(this.throughLift(owner), name, 'the lifts above and below it go against each other');
    // Two pipes in a floor hole end near either face of the floor, and stay joined without the hole.
    const canBeInHole = [owner, otherOwner].every(({ properties }) => properties.mSnappedPassthroughs && properties.mSplineData);
    if (canBeInHole) this.expect(gap < 401, name, `${gap.toFixed(1)} cm from ${label}`);
    else if (isLift) this.expect(isCut || Math.abs(places[0].z - places[1].z) < JOINT && gap < 401, name, `${gap.toFixed(1)} cm from ${label}`);
    else this.expect(gap < (here.kind === 'hyper' ? HYPER_JOINT : JOINT), name, `${gap.toFixed(1)} cm from ${label}`);
  }

  /** One of the two lifts at a splitter or merger brings the items, and the other takes them away. */
  private throughLift({ components }: Loose): boolean {
    const ends = components.flatMap(({ pathName }: Ref) =>
      /(Top|Bottom)Connection$/.test(pathName) ? (/ConveyorAny([01])$/.exec(pathOf(this.byName.get(pathName)?.properties.mConnectedComponent))?.[1] ?? []) : []);
    return ends.length < 2 || ends[0] !== ends[1];
  }

  /** Items go into a belt or lift at its first end. Splitters and mergers save theirs. */
  private flow(component: Loose, owner: Loose, { kind, direction, moving }: ConnectionPoint): string {
    if (kind !== 'belt') return direction;
    const end = Number(/\d$/.exec(component.instanceName)?.[0]);
    if (!moving && !/^ConveyorAny/i.test(lastName(component.instanceName))) return direction;
    const isTurned = (owner.properties.mIsReversed?.flags & FLAG.true) > 0;
    return (end === 0) !== isTurned ? 'input' : 'output';
  }

  private place(component: Loose, owner: Loose, point: ConnectionPoint): Vec3 {
    const ends = this.ends(owner);
    if (ends) return ends[/[01]$/.exec(component.instanceName)?.[0] === '1' ? 1 : 0];
    return plus(turn(owner.transform.rotation, point.position), owner.transform.translation);
  }

  private properties(properties: Record<string, Loose>, allowed: Record<string, Kind>, where: string, defaults: Record<string, number>): void {
    const known = lowered(allowed);
    for (const [key, property] of Object.entries(properties)) {
      const kind = known.get(key.toLowerCase());
      if (!kind) {
        this.expect(false, where, `the game never saves ${key} here`);
        continue;
      }
      const list = Array.isArray(property) ? property : [property];
      list.forEach((one, i) => {
        this.expect(one.name === key && (one.index ?? 0) === i, where, `${key} is named ${one.name}, number ${one.index ?? 0}`);
        this.property(one, kind, `${where} ${key}`);
      });
      const value = property.value?.value ?? property.value;
      if (typeof value === 'number' && key in defaults) this.expect(value !== defaults[key], where, `${key} is ${value}, which the game leaves out`);
    }
  }

  private property(property: Loose, kind: Kind, where: string): void {
    const tag = tagOf(kind);
    this.expect(property.type === tag.name && isSame(property.propertyTagType, tag), where, `saved as ${short(property.propertyTagType)} instead of ${short(tag)}`);
    const isBinary = kind[0] === 'Struct' && BINARY.has(kind[1] as string);
    const wanted = (isBinary ? FLAG.binary : 0) + (property.index ? FLAG.index : 0);
    const flags = property.flags ?? 0;
    this.expect(kind[0] === 'Bool' ? (flags & ~FLAG.true) === wanted : flags === wanted, where, `flags ${flags} instead of ${wanted}`);
    if (kind[0] === 'Array' || kind[0] === 'Set') {
      if (!Array.isArray(property.values)) return this.expect(false, where, 'no list');
      for (const value of property.values) this.value(value, kind[1] as Kind, where);
    } else if (kind[0] !== 'Bool') this.value(kind[0] === 'Byte' ? (property.value?.value ?? property.value) : property.value, kind, where);
  }

  private value(value: Loose, [type, of]: Kind, where: string): void {
    const isWhole = (low: number, high: number) => this.expect(Number.isInteger(value) && value >= low && value <= high, where, `${JSON.stringify(value)} isn't a fitting whole number`);
    switch (type) {
      case 'Object':
      case 'WeakObject':
        return this.reference(value, where);
      case 'Float':
      case 'Double':
        return this.expect(Number.isFinite(value), where, `${value} isn't a number`);
      case 'Byte':
        return isWhole(0, 255);
      case 'Int8':
        return isWhole(-128, 127);
      case 'Int':
        return isWhole(-(2 ** 31), 2 ** 31 - 1);
      case 'Str':
        return this.expect(typeof value === 'string', where, "isn't text");
      case 'Enum': {
        // In a list the choice stands alone, and elsewhere in a box that older files name after its enum.
        const chosen = typeof value === 'object' && (value?.name ?? of) === of ? value?.value : value;
        return this.expect(Boolean(enums[of as string]?.some((name) => `${of as string}::${name}` === chosen && !name.endsWith('_MAX'))), where, `${JSON.stringify(value)} isn't one of ${of as string}`);
      }
      case 'Struct':
        return this.struct(value, of as string, where);
      default:
    }
  }

  private struct(value: Loose, name: string, where: string): void {
    if (!BINARY.has(name)) {
      this.expect(value?.type === name, where, `holds a ${value?.type} instead of a ${name}`);
      return this.properties(value?.properties ?? {}, structs[name]?.fields ?? {}, where, {});
    }
    if (name === 'InventoryItem') this.reference(value.itemReference, where);
    const isRight = Object.values(value).every((part) => typeof part !== 'number' || Number.isFinite(part));
    this.expect(isRight, where, `holds ${JSON.stringify(value)}`);
  }

  /** Names nothing, an object in the file, or a class of the game. */
  private reference(ref: Loose, where: string): void {
    const { levelName, pathName } = ref ?? {};
    if (levelName === '' && pathName === '') return;
    if (levelName === LEVEL) return void this.find(ref, where);
    this.expect(levelName === '' && /^\/(Game|Script)\/[^.:]+\.[^.:]+$/.test(pathName), where, `names ${levelName} ${pathName}`);
  }
}
