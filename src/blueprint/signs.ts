import data from './signs.json';
import type { SaveEntity } from './types';

/** What a sign shows. */
export interface Sign {
  /** The class of the layout, such as BPW_Sign2x1_1_C. */
  layout: string;
  texts: Record<string, string>;
  /** Numbers from the game's icon library. */
  icons: Record<string, number>;
  /** Linear red, green, blue and alpha. Red, green and blue can be above 1. */
  foreground: number[];
  background: number[];
  auxiliary: number[];
  /** 0 to 3. */
  glow: number;
  /** 0 or 1. */
  gloss: number;
}

/** As the blueprint keeps it. Whatever is missing has the look of a new sign. */
export type SavedSign = Partial<Sign> & Pick<Sign, 'texts' | 'icons'>;

/** A layout, and which of the sign's texts and icons it has room for. */
export interface SignLayout {
  id: string;
  texts: string[];
  icons: string[];
}

interface Kind {
  layouts: string[];
  texts: Record<string, string>;
  icons: Record<string, number>;
  foreground: number[];
  background: number[];
  auxiliary: number[];
}

/** The parser's property types are a wide union, so the values built here are untyped. */
type Properties = Record<string, any>;

const parts: Record<string, string | undefined> = data.parts;
const kinds = data.kinds as Record<string, Kind>;
const layouts = data.layouts as Record<string, Omit<SignLayout, 'id'>>;

function kindOf(typePath: string): Kind | undefined {
  const name = /\.Build_StandaloneWidgetSign_(\w+)_C$/.exec(typePath)?.[1];
  return kinds[parts[name ?? ''] ?? ''];
}

const classOf = (layout: string) => `${layout}_C`;

/** The layouts to choose from, in the game's order. Undefined for any other part. */
export const layoutsOf = (typePath: string): SignLayout[] | undefined =>
  kindOf(typePath)?.layouts.map((name) => ({ id: classOf(name), ...layouts[name]! }));

/** What the game puts on a sign that was just built. Undefined for any other part. */
export function newSign(typePath: string): Sign | undefined {
  const kind = kindOf(typePath);
  if (!kind) return undefined;
  const { layouts: [first], ...rest } = kind;
  return { layout: classOf(first!), ...rest, glow: 1, gloss: 0 };
}

const color = (property: any): number[] | undefined => {
  const { r, g, b, a } = property?.value ?? {};
  return r === undefined ? undefined : [r, g, b, a];
};

/** The entries of one of a sign's lists by name. */
const entries = (list: any, field: string) =>
  Object.fromEntries(
    (list?.values ?? [])
      .map(({ properties }: any) => [properties.ElementName?.value, properties[field]?.value])
      .filter(([name, value]: unknown[]) => name !== undefined && value !== undefined),
  );

/** Undefined for any other part. */
export function signOf({ typePath, properties: p }: SaveEntity): SavedSign | undefined {
  if (!typePath.includes('Build_StandaloneWidgetSign_')) return undefined;
  const layout: string | undefined = p.mSoftActivePrefabLayout?.value?.instanceName ?? p.mActivePrefabLayout?.value?.pathName;
  return {
    layout: layout?.split('.').pop() || undefined,
    texts: entries(p.mPrefabTextElementSaveData, 'Text'),
    icons: entries(p.mPrefabIconElementSaveData, 'IconID'),
    foreground: color(p.mForegroundColor),
    background: color(p.mBackgroundColor),
    auxiliary: color(p.mAuxilaryColor),
    glow: p.mEmissive?.value,
    gloss: p.mGlossiness?.value,
  };
}

// The forms below are the parser's, for the way the game tags each property.

const tag = (name: string, ...children: object[]) => ({ name, children });
const property = (type: string, name: string, value: unknown) => ({ type, name, propertyTagType: tag(type), value });
const struct = (name: string, of: string, source: string, value: object) => ({
  type: 'StructProperty',
  name,
  propertyTagType: tag('StructProperty', tag(of, tag(source))),
  flags: 8,
  value,
});
/** One of a sign's lists, with an entry for everything this kind of sign has, also what the layout leaves out. */
const list = <T>(name: string, of: string, values: Record<string, T>, entry: (value: T) => { name: string }) => ({
  type: 'ArrayProperty',
  name,
  propertyTagType: tag('ArrayProperty', tag('StructProperty', tag(of, tag('/Script/FactoryGame')))),
  values: Object.entries(values).map(([element, value]) => {
    const its = entry(value);
    return { type: of, properties: { ElementName: property('StrProperty', 'ElementName', element), [its.name]: its } };
  }),
});
/** The file keeps colors in single precision. */
const colorProperty = (name: string, color: number[]) => {
  const [r, g, b, a] = color.map(Math.fround);
  return struct(name, 'LinearColor', '/Script/CoreUObject', { r, g, b, a });
};

const LAYOUTS = '/Game/FactoryGame/Interface/UI/InGame/Signs/SignLayouts';
/** The game's order. `mActivePrefabLayout` is how it kept the layout before 1.0. */
const ALL = [
  'mSoftActivePrefabLayout', 'mActivePrefabLayout', 'mPrefabTextElementSaveData', 'mPrefabIconElementSaveData',
  'mForegroundColor', 'mBackgroundColor', 'mAuxilaryColor', 'mEmissive', 'mGlossiness',
];

/** Who changed the text last. The game keeps it for parental control. */
export const editedBy = struct('mLastEditedBy', 'PlayerInfoHandle', '/Script/FactoryGame', { serviceProvider: 6, playerInfoTableIndex: 0 });

/** The properties of a sign that shows this. As the game does, it leaves out numbers at their default. */
export function withSign(properties: Properties, sign: Sign): Properties {
  const layout = sign.layout.replace(/_C$/, '');
  const others = Object.entries(properties).filter(([name]) => !ALL.includes(name));
  return {
    mSoftActivePrefabLayout: property('SoftObjectProperty', 'mSoftActivePrefabLayout', {
      pathName: `${LAYOUTS}/${layout}`, instanceName: sign.layout, subPathString: 0,
    }),
    mPrefabTextElementSaveData: list('mPrefabTextElementSaveData', 'PrefabTextElementSaveData', sign.texts, (text) => property('StrProperty', 'Text', text)),
    mPrefabIconElementSaveData: list('mPrefabIconElementSaveData', 'PrefabIconElementSaveData', sign.icons, (icon) => property('IntProperty', 'IconID', icon)),
    mForegroundColor: colorProperty('mForegroundColor', sign.foreground),
    mBackgroundColor: colorProperty('mBackgroundColor', sign.background),
    ...(sign.auxiliary.some(Boolean) && { mAuxilaryColor: colorProperty('mAuxilaryColor', sign.auxiliary) }),
    ...(sign.glow !== 1 && { mEmissive: property('FloatProperty', 'mEmissive', sign.glow) }),
    ...(sign.gloss !== 0 && { mGlossiness: property('FloatProperty', 'mGlossiness', sign.gloss) }),
    ...Object.fromEntries(others),
  };
}
