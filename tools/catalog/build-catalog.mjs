// Builds src/catalog/data/*.json from the game's own files. See README.md.
//   node tools/catalog/build-catalog.mjs <Docs/en-US.json> <dump.jsonl> [game version]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { classPath, className, parseStruct, readDocs } from './docs.mjs';
import { quat, round, roundVec, transformBox, unionBox, vec } from './math.mjs';
import { readDump } from './packages.mjs';

const [docsPath, dumpPath, gameVersion = 'unknown'] = process.argv.slice(2);
const docs = readDocs(docsPath);
const game = readDump(dumpPath);
const outDir = new URL('../../src/catalog/data/', import.meta.url);

const num = (v) => (v === undefined || v === '' ? undefined : Number(v));
const enumName = (v) => v?.split('::').pop();
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

// The data file leaves out some buildings that blueprints can contain, such as splitters on
// lifts and sign poles. Take those from the game files, with their build recipes.
{
  // Names are keys into text tables that aren't read here, but listed buildings show most of them.
  const names = new Map();
  const key = (path) => game.defaults(path)?.mDisplayName;
  for (const doc of docs.values()) {
    const path = doc.ClassName.startsWith('Build_') && game.classPath(doc.ClassName);
    if (path && key(path)?.Key) names.set(key(path).Key, doc.mDisplayName);
  }
  const known = new Set([...docs.keys()].map((name) => name.toLowerCase()));
  for (const path of game.classes()) {
    const name = className(path);
    if (known.has(name.toLowerCase()) || !/^(Build|Desc|Recipe)_/.test(name) || /^Recipe_Material_/.test(name)) continue;
    const entry = game.docEntry(path);
    if (!/^FG(Buildable|Recipe$|BuildingDescriptor)/.test(entry?.native)) continue;
    const text = key(path);
    entry.mDisplayName = names.get(text?.Key) ?? text?.SourceString ?? undefined;
    entry.FullName = `x ${path}`;
    entry.mClearanceData ??= '';
    entry.mPersistentBigIcon = game.meshPath(game.defaults(path).mPersistentBigIcon);
    entry.unlisted = true;
    docs.set(name, entry);
  }
}

// ---- Items ----

const FORMS = { RF_SOLID: 'solid', RF_LIQUID: 'liquid', RF_GAS: 'gas' };
const items = new Map();

const itemAmounts = (text) =>
  (parseStruct(text) ?? []).map(({ ItemClass, Amount }) => {
    const itemPath = classPath(ItemClass);
    const item = docs.get(className(itemPath));
    const form = FORMS[item?.mForm];
    if (item && !items.has(itemPath) && !item.native.includes('BuildingDescriptor'))
      items.set(itemPath, compact({ path: itemPath, name: item.mDisplayName, form, icon: iconPath(item) }));
    // The data file counts fluids in litres; the game shows cubic metres.
    return { itemPath, amount: form === 'liquid' || form === 'gas' ? Amount / 1000 : Amount };
  });

function iconPath(item) {
  const path = item?.mPersistentBigIcon?.replace(/^\w+ /, '');
  return path && path !== 'None' ? path : undefined;
}

// ---- Parts ----

const BELT = 'FGFactoryConnectionComponent';
const KINDS = {
  [BELT]: 'belt',
  FGPipeConnectionComponent: 'pipe',
  FGPipeConnectionFactory: 'pipe',
  FGPipeConnectionComponentHyper: 'hyper',
  FGPowerConnectionComponent: 'power',
  FGRailroadTrackConnectionComponent: 'rail',
  FGTrainPlatformConnection: 'platform',
};
const DIRECTIONS = {
  FCD_INPUT: 'input', FCD_OUTPUT: 'output', FCD_ANY: 'any', FCD_SNAP_ONLY: 'any', SNAP_ONLY: 'any',
  PCT_CONSUMER: 'input', PCT_PRODUCER: 'output', PCT_ANY: 'any', PCT_SNAP_ONLY: 'any',
};
/** The component classes the game writes to a blueprint file (seen in game-saved blueprints). */
const SAVED = new Set([
  ...Object.keys(KINDS), 'FGInventoryComponent', 'FGPowerInfoComponent', 'FGFactoryLegsComponent',
]);
SAVED.delete('FGTrainPlatformConnection');

/** Ends of belts, lifts, pipes and tracks sit wherever the built part ends, not at a fixed spot. */
const HAS_MOVING_ENDS = /^FGBuildable(Conveyor(Belt|Lift)|Pipeline|PipeHyper|RailroadTrack|Wire)$/;

function connection(c, native) {
  const kind = KINDS[c.type];
  const p = c.props;
  // A component leaves out a property that equals its class default: input for belts,
  // any for pipes, one wire for power.
  // Poles get theirs from the game's code, which the files don't show, so go by its name.
  const raw = enumName(p.mDirection ?? p.mPipeConnectionType) ?? (/^SnapOnly/.test(c.name) ? 'SNAP_ONLY' : undefined);
  const moving = HAS_MOVING_ENDS.test(native) || undefined;
  let direction = raw ? DIRECTIONS[raw] : c.type === BELT ? 'input' : 'any';
  // Set in the game's code: a belt or lift takes items in at end 0 and lets them out at end 1.
  if (moving && kind === 'belt') direction = c.name.endsWith('0') ? 'input' : 'output';
  return compact({
    name: c.name,
    kind,
    direction,
    position: roundVec(c.transform.translation),
    rotation: round(c.transform.rotation, 6),
    moving,
    snapOnly: raw?.endsWith('SNAP_ONLY') || undefined,
    maxWires: kind === 'power' ? (p.mMaxNumConnectionLinks ?? 1) : undefined,
    daisyChain: p.mAllowDaisyChaining || undefined,
    hidden: p.mIsHiddenConnection || undefined,
    powerTower: enumName(p.mPowerConnectionType) === 'PCT_PowerTower' || undefined,
    wirePoints: p.mWireConnectionLocations?.map((v) => roundVec(vec(v))),
  });
}

const CLEARANCE = { CT_Default: 'default', CT_Soft: 'soft', CT_BlockEverything: 'blockEverything' };
function clearanceBoxes(text) {
  if (text === undefined) return undefined;
  return (parseStruct(text) ?? []).map((c) => {
    const t = c.RelativeTransform ?? {};
    const [a, b] = [vec(c.ClearanceBox.Min), vec(c.ClearanceBox.Max)];
    const type = CLEARANCE[c.Type ?? 'CT_Default'];
    if (!type) throw new Error(`Unknown clearance type ${c.Type}`);
    return compact({
      type,
      // A few of the game's boxes have min and max swapped.
      min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) },
      max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) },
      translation: vec(t.Translation),
      rotation: t.Rotation ? quat(t.Rotation) : { x: 0, y: 0, z: 0, w: 1 },
      scale: vec(t.Scale3D, 1),
      excludeForSnapping: c.ExcludeForSnapping ?? false,
      softOverlap: c.SoftClearanceResponse,
    });
  });
}

/**
 * Foundation and wall models stick out a little past the size the game snaps them by, so
 * neighbours would overlap. Use the exact size on each axis where the model is close to it.
 */
function nominal(doc, bounds) {
  if (!/^FGBuildable(Foundation|Wall|Ramp|CornerWall)/.test(doc.native)) return bounds;
  const out = { min: { ...bounds.min }, max: { ...bounds.max } };
  const wall = /Wall/.test(doc.native);
  const fit = (axis, lo, hi) => {
    if (Math.abs(out.min[axis] - lo) > 15 || Math.abs(out.max[axis] - hi) > 15) return;
    out.min[axis] = lo;
    out.max[axis] = hi;
  };
  const [w, d, h] = [num(doc.mWidth), num(doc.mDepth), num(doc.mHeight)];
  if (!wall && d) fit('x', -d / 2, d / 2);
  if (w) fit('y', -w / 2, w / 2);
  if (h) fit('z', wall ? 0 : -h / 2, wall ? h : h / 2);
  return out;
}

/** The highest point of the +X and -X sides of a ramp's mesh, to find its low edge. */
function lowEdge(meshes, bounds) {
  const main = meshes.find((m) => m.edges?.x0 && m.edges.x1);
  if (!main) return undefined;
  const heights = [main.edges.x0[1], main.edges.x1[1]];
  const height = bounds.max.z - bounds.min.z;
  const low = Math.min(...heights) - Math.min(main.edges.x0[0], main.edges.x1[0]);
  return low < height * 0.9 ? Math.round(low) : undefined;
}

function shapeOf(doc, cls, meshes, bounds, clearance) {
  const native = doc.native;
  if (/Wire$/.test(native)) return { kind: 'wire' };
  const size = (axis) => bounds && Math.round(bounds.max[axis] - bounds.min[axis]);
  if (native === 'FGBuildableBeam') {
    const side = num(doc.mSize);
    return { kind: 'beam', width: side, height: side };
  }
  const profile = {
    FGBuildableConveyorBelt: 'belt', FGBuildablePipeline: 'pipe',
    FGBuildablePipeHyper: 'pipe', FGBuildableRailroadTrack: 'track',
  }[native];
  if (profile) {
    const mesh = game.meshBounds(cls.props.mMesh);
    return mesh && {
      kind: 'spline', profile,
      width: Math.round(mesh.max.y - mesh.min.y), height: Math.round(mesh.max.z - mesh.min.z),
    };
  }
  if (native === 'FGBuildableConveyorLift') bounds = nearest(game.meshBounds(cls.props.mBottomMesh));
  if (native === 'FGBuildableLadder') {
    // The game turns the mesh a quarter, so that it faces along the ladder's own X axis.
    const mesh = game.meshBounds(cls.props.mLadderSegmentMesh);
    bounds = mesh && nearest({ min: { x: -mesh.max.y, y: mesh.min.x, z: mesh.min.z }, max: { x: -mesh.min.y, y: mesh.max.x, z: mesh.max.z } });
  }
  if (!bounds) {
    const pole = cls.props.mPoleVariations?.[0];
    if (pole) bounds = nearest(game.meshBounds(pole.StaticMesh));
  }
  if (!bounds) {
    // No readable model: fall back to the main clearance box.
    const main = clearance?.find((c) => !c.excludeForSnapping) ?? clearance?.[0];
    if (!main) return undefined;
    bounds = roundBox(transformBox(main, main));
    return { kind: 'box', bounds };
  }
  bounds = nominal(doc, bounds);
  if (/^Build_Ramp_(?!.*(Corner|Down|Up|Double|Inverted|Diagonal))/.test(doc.ClassName)) {
    const low = lowEdge(meshes, bounds);
    if (low !== undefined) return { kind: 'ramp', bounds, lowEdge: low };
  }
  return { kind: 'box', bounds };
}

/** Parts whose model comes from a property instead of a component. */
const measured = (cls) => {
  const { mBottomMesh, mLadderSegmentMesh, mPoleVariations } = cls.props;
  return Boolean(game.meshBounds(mBottomMesh ?? mLadderSegmentMesh ?? mPoleVariations?.[0]?.StaticMesh));
};

const nearest = (b) => b && roundBox(b);
const roundBox = (b) => ({ min: roundVec(b.min, 1), max: roundVec(b.max, 1) });

function costLength(doc, cls) {
  const known = num(doc.mLengthPerCost) ?? num(doc.mCostSegmentLength);
  if (known) return { value: known };
  // The data has no cost length for these. One model segment is an assumption, marked as such.
  const segment = {
    FGBuildableConveyorBelt: 'mMeshLength', FGBuildablePipeline: 'mMeshLength',
    FGBuildablePipeHyper: 'mMeshLength', FGBuildableRailroadTrack: 'mMeshLength',
    FGBuildableConveyorLift: 'mMeshHeight',
  }[doc.native];
  return segment ? { value: num(doc[segment]) ?? cls.props[segment], assumed: true } : {};
}

function power(doc) {
  const use = num(doc.mPowerConsumption);
  const production = num(doc.mPowerProduction);
  const min = num(doc.mEstimatedMininumPowerConsumption);
  const p = compact({
    use: use || undefined,
    production: production || undefined,
    variable: min !== undefined ? { min, max: num(doc.mEstimatedMaximumPowerConsumption) } : undefined,
    exponent: use || min !== undefined ? num(doc.mPowerConsumptionExponent) : undefined,
  });
  return Object.keys(p).length ? p : undefined;
}

/** Build menu categories and sub-categories by class path. */
const categories = new Map();
const category = (path) => {
  if (!path || categories.has(path)) return path;
  const props = game.defaults(path) ?? {};
  // Display names live in text tables that aren't read here, so use the table key.
  const key = props.mDisplayName?.Key ?? className(path).replace(/^[BS]C_|_C$/g, '');
  const name = (props.mDisplayName?.SourceString ?? props.mDisplayName?.CultureInvariantString ?? key.split('/').pop())
    .replace(/([a-z])([A-Z])/g, '$1 $2');
  categories.set(path, { path, name, priority: props.mMenuPriority ?? 0 });
  return path;
};

const parts = [];
const skipped = [];
const recipes = [];

for (const recipe of docs.values()) {
  if (recipe.native !== 'FGRecipe') continue;
  const recipePath = recipe.FullName.replace(/^\w+ /, '');
  const producedIn = (parseStruct(recipe.mProducedIn) || []).map(classPath);

  if (!producedIn.some((p) => p.includes('BuildGun'))) {
    if (recipe.unlisted || !producedIn.length) continue; // can't be made
    const machines = producedIn.filter((p) => /\/Build_/.test(p));
    recipes.push(compact({
      path: recipePath,
      name: recipe.mDisplayName,
      ingredients: itemAmounts(recipe.mIngredients),
      products: itemAmounts(recipe.mProduct),
      duration: num(recipe.mManufactoringDuration),
      producedIn: machines,
      byHand: producedIn.length > machines.length || undefined,
      power: machines.some((m) => /HadronCollider|Converter|QuantumEncoder/.test(m))
        ? { min: num(recipe.mVariablePowerConsumptionConstant),
            max: num(recipe.mVariablePowerConsumptionConstant) + num(recipe.mVariablePowerConsumptionFactor) }
        : undefined,
    }));
    continue;
  }

  for (const product of parseStruct(recipe.mProduct)) {
    const descPath = classPath(product.ItemClass);
    const desc = docs.get(className(descPath));
    const descProps = game.defaults(descPath) ?? {};
    const typePath = game.refPath(descProps.mBuildableClass);
    const doc = typePath && docs.get(className(typePath));
    if (!doc) {
      skipped.push(`${className(recipePath)}: ${typePath ? 'not in the data file' : 'not a building'}`);
      continue;
    }
    parts.push(part(typePath, doc, recipe, recipePath, desc, descProps));
  }
}

// Buildings without a build recipe, mostly old versions. An older blueprint can still have them.
const listed = new Set(parts.map((p) => p.typePath.toLowerCase()));
for (const doc of docs.values()) {
  if (!/^FGBuildable|^FGPipeHyperStart|^FGCentralStorage/.test(doc.native) || !doc.ClassName.startsWith('Build_')) continue;
  const typePath = game.classPath(doc.ClassName);
  if (typePath && !listed.has(typePath.toLowerCase())) parts.push(part(typePath, doc));
}

/** One part's definition. Parts outside the build menu have no recipe or description. */
function part(typePath, doc, recipe, recipePath, desc, descProps) {
  const cls = game.buildable(typePath);
  const unconfirmed = [];
  if (!doc.mDisplayName && !recipe?.mDisplayName) unconfirmed.push('name');
  const clearance = clearanceBoxes(doc.mClearanceData);
  const meshes = cls.meshes.map((m) => ({ ...m, ...game.meshInfo(m.path) }));
  const visible = meshes.filter((m) => m.bounds);
  const bounds = visible.length
    ? roundBox(visible.map((m) => transformBox(m.bounds, m)).reduce(unionBox))
    : undefined;
  // Flat glow and fog planes don't change the size.
  if (meshes.some((m) => !m.bounds && !/^\/Engine\/|FogPlane/.test(m.path))) unconfirmed.push('meshBounds');
  const shape = shapeOf(doc, cls, visible, bounds, clearance);
  if (!shape || (shape.kind === 'box' && !bounds && !measured(cls))) unconfirmed.push('shape');
  const perLength = costLength(doc, cls);
  if (perLength.assumed) unconfirmed.push('costLength');
  const connections = cls.components.filter((c) => KINDS[c.type]).map((c) => connection(c, doc.native));
  const saved = cls.components.filter((c) => SAVED.has(c.type));
  const menu = doc.unlisted ? undefined : category(game.refPath(descProps?.mCategory));
  const sub = category(game.refPath(descProps?.mSubCategories?.[0]));
  
  return compact({
    typePath,
    name: doc.mDisplayName || recipe?.mDisplayName || className(typePath),
    category: menu ? categories.get(menu).name : 'Not in the build menu',
    shape: shape ?? { kind: 'box', bounds: { min: vec(), max: vec() } },
    recipePath,
    cost: recipe && itemAmounts(recipe.mIngredients),
    costLength: perLength.value,
    simple: saved.length === 0 || undefined,
    clearance,
    connections,
    components: saved.length ? saved.map((c) => ({ name: c.name, typePath: c.classPath })) : undefined,
    size: size(doc),
    power: power(doc),
    speed: num(doc.mSpeed),
    flowLimit: num(doc.mFlowLimit),
    maxLength: num(doc.mMaxLength) || undefined,
    menu: menu && compact({
      category: menu, subCategory: sub, priority: num(desc?.mMenuPriority) ?? 0,
    }),
    icon: iconPath(desc),
    meshes: meshes.length
      ? meshes.map((m) => compact({
          path: m.path, translation: roundVec(m.translation), rotation: round(m.rotation, 6), scale: roundVec(m.scale, 5),
        }))
      : undefined,
    segments: segments(cls.props),
    variations: cls.props.mPoleVariations?.map((v) => ({ height: v.Height, mesh: game.meshPath(v.StaticMesh) })),
    hologram: game.refPath(cls.props.mHologramClass),
    nativeClass: doc.native,
    unconfirmed: unconfirmed.length ? unconfirmed : undefined,
  });
}

/** Models repeated or stretched along parts that change length. */
function segments(props) {
  const s = compact({
    mesh: game.meshPath(props.mMesh), bottom: game.meshPath(props.mBottomMesh), middle: game.meshPath(props.mMidMesh),
    halfMiddle: game.meshPath(props.mHalfMidMesh), top: game.meshPath(props.mTopMesh),
    ladder: game.meshPath(props.mLadderSegmentMesh),
  });
  return Object.keys(s).length ? s : undefined;
}

function size(doc) {
  const s = compact({ width: num(doc.mWidth), depth: num(doc.mDepth), height: num(doc.mHeight) });
  return Object.keys(s).length ? s : undefined;
}

mkdirSync(outDir, { recursive: true });
const write = (name, value) => {
  // One entry per line keeps diffs between game versions readable.
  const text = `[\n${value.map((v) => JSON.stringify(v)).join(',\n')}\n]\n`;
  writeFileSync(new URL(name, outDir), text);
  console.log(`${name}: ${value.length} entries, ${Math.round(text.length / 1024)} KB`);
};
const by = (key) => (a, b) => (a[key] < b[key] ? -1 : 1);
parts.sort(by('typePath'));
write('parts.json', parts);
write('recipes.json', recipes.sort(by('path')));
write('categories.json', [...categories.values()].sort(by('path')));
write('items.json', [...items.values()].sort(by('path')));
writeFileSync(new URL('version.json', outDir), `${JSON.stringify({ gameVersion })}\n`);
console.log(`skipped ${skipped.length}:\n  ${skipped.join('\n  ')}`);

