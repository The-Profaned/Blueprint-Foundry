import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Shows part models from a folder on the person's own computer. The files are read in the page
// and go nowhere else: they are not uploaded, saved with the blueprint, or part of the app.

/** The folder's parts.json: each part's class path, and its files relative to the folder. */
type Manifest = Record<
  string,
  {
    model?: string;
    icon?: string;
    /** The whole part at each height it comes in. */
    sizes?: { height: number; model: string }[];
    /** Models that the game puts together, by the game's name for them. */
    pieces?: Record<string, string>;
    /** Lengths in cm and angles in degrees, by the game's names, such as "mEndCapRotation.Pitch". */
    numbers?: Record<string, number>;
  }
>;

export interface LocalModel {
  /** In the part's own space, in the game's units, with one group for each material. */
  geometry: THREE.BufferGeometry;
  materials: THREE.Material[];
}

export interface LocalPart {
  model?: LocalModel;
  sizes: { height: number; model: LocalModel }[];
  pieces: Partial<Record<string, LocalModel>>;
  numbers: Partial<Record<string, number>>;
}

export interface LocalModels {
  models: Map<string, LocalPart>;
  /** Object URLs of the icons. */
  icons: Map<string, string>;
  /** Files that parts.json names but that are missing or unreadable. */
  failed: string[];
}

/** glTF is in metres with Y up; the game is in centimetres with Z up and mirrored. */
const TO_GAME = new THREE.Matrix4().set(100, 0, 0, 0, 0, 0, 100, 0, 0, 100, 0, 0, 0, 0, 0, 1);

function flipWinding(geometry: THREE.BufferGeometry): void {
  const index = geometry.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const second = index.getX(i + 1);
    index.setX(i + 1, index.getX(i + 2));
    index.setX(i + 2, second);
  }
}

export function toLocalModel(root: THREE.Object3D): LocalModel {
  root.updateMatrixWorld(true);
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || Array.isArray(node.material)) return;
    const source = node.geometry as THREE.BufferGeometry;
    // Merging needs the same attributes everywhere, so keep the ones every mesh can have.
    const geometry = new THREE.BufferGeometry();
    const position = source.getAttribute('position');
    geometry.setAttribute('position', position.clone());
    if (!source.getAttribute('normal')) source.computeVertexNormals();
    geometry.setAttribute('normal', source.getAttribute('normal').clone());
    geometry.setAttribute(
      'uv',
      source.getAttribute('uv')?.clone() ?? new THREE.BufferAttribute(new Float32Array(position.count * 2), 2),
    );
    geometry.setIndex(source.getIndex()?.clone() ?? [...Array(position.count).keys()]);
    const matrix = TO_GAME.clone().multiply(node.matrixWorld);
    geometry.applyMatrix4(matrix);
    if (matrix.determinant() < 0) flipWinding(geometry);
    geometries.push(geometry);
    materials.push(node.material);
  });
  const geometry = geometries.length > 0 ? mergeGeometries(geometries, true) : null;
  if (!geometry) throw new Error('No usable mesh in the model');
  return { geometry, materials };
}

/** Reads one file of the folder, or gives undefined if it isn't there. */
export type ReadFile = (path: string) => Promise<Uint8Array<ArrayBuffer> | undefined>;

/** Reads from a folder chosen in the browser. */
export function folderReader(files: Iterable<File>): ReadFile {
  const byPath = new Map<string, File>();
  // The browser puts the chosen folder's own name in front.
  for (const file of files) byPath.set(file.webkitRelativePath.replace(/^[^/]*\//, ''), file);
  return async (path) => {
    const file = byPath.get(path);
    return file && new Uint8Array(await file.arrayBuffer());
  };
}

export async function readLocalModels(read: ReadFile): Promise<LocalModels> {
  const list = await read('parts.json');
  if (!list) throw new Error('That folder has no parts.json.');
  const manifest = JSON.parse(new TextDecoder().decode(list)) as Manifest;

  const result: LocalModels = { models: new Map(), icons: new Map(), failed: [] };
  const loader = new GLTFLoader();
  const loaded = new Map<string, Promise<LocalModel>>();
  const load = (path: string) => {
    const known = loaded.get(path);
    if (known) return known;
    const model = (async () => {
      const bytes = await read(path);
      if (!bytes) throw new Error(`${path} is missing`);
      // A copy, because the bytes may view only part of their buffer.
      return toLocalModel((await loader.parseAsync(bytes.slice().buffer, '')).scene);
    })();
    loaded.set(path, model);
    return model;
  };
  await Promise.all(
    Object.entries(manifest).map(async ([typePath, { model, icon, sizes = [], pieces = {}, numbers = {} }]) => {
      const iconBytes = icon ? await read(icon) : undefined;
      if (iconBytes) result.icons.set(typePath, URL.createObjectURL(new Blob([iconBytes])));
      else if (icon) result.failed.push(icon);
      const tryLoad = async (path: string) => {
        try {
          return await load(path);
        } catch (error) {
          console.warn(error);
          result.failed.push(path);
          return undefined;
        }
      };
      const part: LocalPart = { sizes: [], pieces: {}, numbers };
      const whole = model && (await tryLoad(model));
      if (whole) part.model = whole;
      for (const { height, model: path } of sizes) {
        const sized = await tryLoad(path);
        if (sized) part.sizes.push({ height, model: sized });
      }
      for (const [name, path] of Object.entries(pieces)) {
        const piece = await tryLoad(path);
        if (piece) part.pieces[name] = piece;
      }
      if (part.model || part.sizes.length > 0 || Object.keys(part.pieces).length > 0) result.models.set(typePath, part);
    }),
  );
  return result;
}
