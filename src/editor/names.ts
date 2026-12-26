import { catalog } from '../catalog';
import { materialOfPart, shortMaterial } from './materials';

// The game gives the same name to every material of a wall or foundation, and shows a picture to
// tell them apart. In a list of words the material has to be part of the name.
const classWords = (typePath: string): string =>
  typePath
    .replace(/^.*\.(Build_)?/, '')
    .replace(/_C$/, '')
    .replaceAll('_', ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2');

function countBy(names: Iterable<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return counts;
}

/** Names that belong to one part each. */
const names = (() => {
  // The game's texts have spaces that don't break, which nobody types into a search box.
  const parts = catalog.all().map(({ typePath, name }) => ({ typePath, name: name.replace(/\s/g, ' ') }));
  const plain = countBy(parts.map(({ name }) => name));
  const withMaterial = new Map(
    parts.map(({ typePath, name }) => {
      const material = materialOfPart(typePath);
      const isTold = !material || plain.get(name) === 1;
      return [typePath, isTold ? name : `${name}, ${shortMaterial(material)}`];
    }),
  );
  const counts = countBy(withMaterial.values());
  return new Map(
    [...withMaterial].map(([typePath, name]) => [
      typePath,
      counts.get(name) === 1 ? name : `${name} (${classWords(typePath)})`,
    ]),
  );
})();

/** The catalog's name, or a readable version of the class name for a part it doesn't know. */
export const partName = (typePath: string): string =>
  names.get(typePath) ?? catalog.get(typePath)?.name ?? classWords(typePath);

export const partCategory = (typePath: string): string => catalog.get(typePath)?.category ?? 'Other';
