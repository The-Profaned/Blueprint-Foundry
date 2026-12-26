// Reads the data file the game ships in CommunityResources/Docs.
import { readFileSync } from 'node:fs';

/** Class name -> { ...fields, native }, where native is the C++ class it derives from. */
export function readDocs(path) {
  const raw = readFileSync(path);
  const text = raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le', 2) : raw.toString('utf8');
  const classes = new Map();
  for (const group of JSON.parse(text)) {
    const native = /\.(\w+)'$/.exec(group.NativeClass)[1];
    for (const c of group.Classes) classes.set(c.ClassName, { ...c, native });
  }
  return classes;
}

/**
 * Parses Unreal's text form of a struct or array, for example
 * ((Type=CT_Soft,ClearanceBox=(Min=(X=1,Y=2,Z=3))),(...)).
 * A list with key=value members becomes an object, any other list an array.
 */
export function parseStruct(text) {
  if (!text || typeof text === 'object') return text || undefined; // already parsed
  let i = 0;
  const value = () => {
    if (text[i] === '(') return list();
    if (text[i] === '"') {
      const end = text.indexOf('"', i + 1);
      const s = text.slice(i + 1, end);
      i = end + 1;
      return s;
    }
    const start = i;
    while (i < text.length && !',)='.includes(text[i])) i++;
    const word = text.slice(start, i);
    if (word === 'True') return true;
    if (word === 'False') return false;
    return /^-?\d+(\.\d+)?$/.test(word) ? Number(word) : word;
  };
  const list = () => {
    const items = [];
    const fields = {};
    let keyed = false;
    i++;
    while (text[i] !== ')') {
      if (i >= text.length) throw new Error(`Unclosed list in ${text.slice(0, 80)}`);
      const v = value();
      if (text[i] === '=') {
        i++;
        fields[v] = value();
        keyed = true;
      } else items.push(v);
      if (text[i] === ',') i++;
    }
    i++;
    return keyed ? fields : items;
  };
  const result = value();
  if (i !== text.length) throw new Error(`Trailing text in ${text.slice(0, 80)}`);
  return result;
}

/** "/Script/Engine.BlueprintGeneratedClass'/Game/A/B.B_C'" -> "/Game/A/B.B_C" */
export const classPath = (ref) => /'([^']+)'/.exec(ref)?.[1] ?? ref;
export const className = (path) => path.slice(path.lastIndexOf('.') + 1);
