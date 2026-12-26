// Reads the package dump made by extract/ and works out each building's full set of components.
import { readFileSync } from 'node:fs';
import { compose, IDENTITY, quat, rotator, vec } from './math.mjs';

const GEN = '_GEN_VARIABLE';
const MESH_COMPONENTS = new Set([
  'StaticMeshComponent', 'FGColoredInstanceMeshProxy', 'SkeletalMeshComponent',
  'FGVertexAnimatedMeshComponent', 'InstancedStaticMeshComponent',
]);

export function readDump(path) {
  // Unreal ignores case in names, and some references differ in case from the files.
  const packages = new CaseInsensitiveMap();
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line) continue;
    const { path: file, exports } = JSON.parse(line);
    packages.set(file.replace(/^FactoryGame\/Content\//, '/Game/').replace(/\.uasset$/, ''), exports);
  }
  const packageOf = (p) => p.replace(/\.[^./]*$/, '');
  const classOf = (pkg) => packages.get(pkg)?.find((e) => e.Type === 'BlueprintGeneratedClass');
  /** The dump names the parent differently for C++ and Blueprint parents. */
  const parentOf = (pkg) => classOf(pkg)?.SuperStruct ?? classOf(pkg)?.Super;
  const defaultsOf = (pkg) => packages.get(pkg)?.find((e) => e.Name.startsWith('Default__'));

  /** Reference in the dump -> class path, "/Game/A/B.B_C". */
  const refPath = (ref) => {
    if (!ref?.ObjectPath?.startsWith('/Game/')) return undefined;
    // References to files that weren't read name the file, not the class in it.
    const [, kind, name] = /^([^']+)'([^']+)'/.exec(ref.ObjectName) ?? [];
    if (!name) return undefined;
    return kind === 'Unloaded' ? `${ref.ObjectPath}.${name}_C` : `${packageOf(ref.ObjectPath)}.${name}`;
  };

  /** Class name, "B_C" -> class path. */
  const classPaths = new Map();
  for (const [pkg, exports] of packages.names()) {
    const cls = exports.find((e) => e.Type === 'BlueprintGeneratedClass');
    if (cls) classPaths.set(cls.Name, `${pkg}.${cls.Name}`);
  }

  /** Package names from the topmost Blueprint class down to this one. */
  const lineage = (pkg) => {
    const parent = parentOf(pkg)?.ObjectPath;
    return [...(parent?.startsWith('/Game/') ? lineage(packageOf(parent)) : []), pkg];
  };

  const mergedDefaults = (path) => {
    const chain = lineage(packageOf(path));
    if (!packages.has(chain.at(-1))) return undefined;
    return Object.assign({}, ...chain.map((p) => defaultsOf(p)?.Properties ?? {}));
  };

  /** A class the game's data file leaves out, in the same form as readDocs gives. */
  const docEntry = (path) => {
    const chain = lineage(packageOf(path));
    const native = /'([^']+)'/.exec(parentOf(chain[0])?.ObjectName)?.[1];
    if (!native) return undefined; // its parent class wasn't read
    const convert = (v) => {
      if (typeof v === 'string') return v.split('::').pop();
      if (Array.isArray(v)) return v.map(convert);
      if (typeof v !== 'object' || v === null) return v;
      if (v.ObjectPath) return refPath(v);
      if ('AssetPathName' in v) return v.AssetPathName ?? '';
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, convert(x)]));
    };
    return { ...convert(mergedDefaults(path)), ClassName: path.split('.').pop(), native };
  };

  const meshExport = (path) =>
    packages.get(packageOf(path))?.find((e) => e.Type === 'StaticMesh' || e.Type === 'SkeletalMesh');
  const meshInfo = (path) => {
    const e = meshExport(path);
    if (!e?.Bounds) return {};
    const [o, h] = [vec(e.Bounds.Origin), vec(e.Bounds.BoxExtent)];
    return {
      bounds: {
        min: { x: o.x - h.x, y: o.y - h.y, z: o.z - h.z },
        max: { x: o.x + h.x, y: o.y + h.y, z: o.z + h.z },
      },
      edges: typeof e.Edges === 'object' ? e.Edges : undefined,
    };
  };

  function buildable(typePath) {
    const chain = lineage(packageOf(typePath));
    const found = new Map(); // component name -> { type, props, parent }
    const entry = (name) => {
      const key = name.toLowerCase();
      if (!found.has(key)) found.set(key, { name, props: {} });
      return found.get(key);
    };

    for (const pkg of chain) {
      const exports = packages.get(pkg);
      const templates = new Map(exports.filter((e) => e.Name.endsWith(GEN)).map((e) => [e.Name, e]));
      const nodes = exports.filter((e) => e.Type === 'SCS_Node');
      const nodeName = new Map(nodes.map((n) => [n.Name, n.Properties.InternalVariableName]));
      const last = (ref) => /[.:]([^.:']+)'$/.exec(ref.ObjectName)?.[1];

      // Components the C++ class creates, with this Blueprint's changes.
      for (const e of exports) {
        if (!/'Default__\w+'$/.test(e.Outer?.ObjectName ?? '')) continue;
        const c = entry(e.Name);
        c.type = e.Type;
        c.classPath ??= componentClass(e);
        Object.assign(c.props, e.Properties);
        if (e.Properties?.AttachParent) c.parent = last(e.Properties.AttachParent);
      }
      // Components added in the Blueprint editor.
      for (const node of nodes) {
        const p = node.Properties;
        const template = templates.get(`${p.InternalVariableName}${GEN}`);
        if (!template) continue;
        const c = entry(p.InternalVariableName);
        c.type = template.Type;
        c.classPath = componentClass(template);
        Object.assign(c.props, template.Properties);
        if (p.ParentComponentOrVariableName) c.parent = p.ParentComponentOrVariableName;
        for (const child of p.ChildNodes ?? []) {
          const name = nodeName.get(last(child));
          if (name) entry(name).parent = p.InternalVariableName;
        }
      }
      // A child Blueprint's changes to components its parent added.
      for (const [name, template] of templates) {
        const variable = name.slice(0, -GEN.length);
        if (nodes.some((n) => n.Properties.InternalVariableName === variable)) continue;
        if (found.has(variable.toLowerCase())) Object.assign(entry(variable).props, template.Properties);
      }
    }

    const transform = (c, depth = 0) => {
      const own = {
        translation: vec(c.props.RelativeLocation),
        rotation: rotator(c.props.RelativeRotation),
        scale: vec(c.props.RelativeScale3D, 1),
      };
      const parent = c.parent && found.get(c.parent.toLowerCase());
      return parent && depth < 20 ? compose(transform(parent, depth + 1), own) : own;
    };

    const components = [...found.values()].filter((c) => c.type).map((c) => ({ ...c, transform: transform(c) }));
    const meshes = [];
    const addMesh = (ref, t) => {
      if (!ref?.ObjectPath) return;
      const pkg = packageOf(ref.ObjectPath);
      meshes.push({ path: `${pkg}.${pkg.slice(pkg.lastIndexOf('/') + 1)}`, ...t });
    };
    const addInstance = ({ StaticMesh, RelativeTransform: t }) =>
      addMesh(StaticMesh, t ? { translation: vec(t.Translation), rotation: t.Rotation ? quat(t.Rotation) : IDENTITY.rotation, scale: vec(t.Scale3D, 1) } : IDENTITY);
    for (const c of components) {
      if (!MESH_COMPONENTS.has(c.type)) continue;
      if (c.props.bHiddenInGame || c.props.bVisible === false) continue;
      addMesh(c.props.StaticMesh ?? c.props.SkeletalMesh ?? c.props.SkinnedAsset, c.transform);
    }
    // Lightweight parts list their models here instead of in components.
    const props = Object.assign({}, ...chain.map((p) => defaultsOf(p)?.Properties ?? {}));
    const instances = props.mInstanceDataCDO;
    if (instances) {
      const pkg = packageOf(instances.ObjectPath);
      const name = /'([^']+)'/.exec(instances.ObjectName)[1].split(/[.:]/).pop();
      const data = packages.get(pkg)?.find((e) => e.Name === name);
      // These replace the components' models, which most parts also still have.
      if (data?.Properties?.Instances?.length) meshes.length = 0;
      for (const i of data?.Properties?.Instances ?? []) addInstance(i);
    }
    if (props.mSupportMeshInstanceData) addInstance(props.mSupportMeshInstanceData);
    return { props, components, meshes };
  }

  return {
    refPath,
    docEntry,
    classes: () => [...classPaths.values()],
    classPath: (name) => classPaths.get(name),
    defaults: mergedDefaults,
    buildable,
    meshInfo,
    meshPath: (ref) => {
      if (!ref?.ObjectPath) return undefined;
      const pkg = packageOf(ref.ObjectPath);
      return `${pkg}.${pkg.slice(pkg.lastIndexOf('/') + 1)}`;
    },
    meshBounds: (ref) => (ref?.ObjectPath ? meshInfo(ref.ObjectPath).bounds : undefined),
  };
}

class CaseInsensitiveMap {
  #entries = new Map();
  get = (key) => this.#entries.get(key.toLowerCase())?.[1];
  has = (key) => this.#entries.has(key.toLowerCase());
  set = (key, value) => this.#entries.set(key.toLowerCase(), [key, value]);
  /** Entries with their names as first written. */
  names = () => this.#entries.values();
}

const componentClass = (e) => {
  const cls = /'([^']+)'/.exec(e.Class)?.[1] ?? e.Type;
  return cls.startsWith('/') ? cls : `/Script/FactoryGame.${cls}`;
};
