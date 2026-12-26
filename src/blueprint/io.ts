import { ArrayProperty, BlueprintConfig, BlueprintConfigWriter, HierarchyVersion, Parser } from '@etothepii/satisfactory-file-parser';
import { checkLists } from './lengths';
import type { Blueprint, BlueprintIO, SaveEntity } from './types';

/** Copies the bytes, because a Uint8Array may view only part of its buffer. */
const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => new Uint8Array(bytes).buffer;

/** How many bytes this writes, with the context that the parser sets up when it writes a whole blueprint. */
function sizeOf({ config, header }: Blueprint, write: (writer: BlueprintConfigWriter) => void): number {
  const writer = new BlueprintConfigWriter();
  writer.context.blueprintConfigVersion = config.configVersion;
  writer.context.saveVersion = HierarchyVersion.CreateOnHeader(header.saveVersion);
  writer.context.buildVersion = header.buildVersion;
  write(writer);
  return writer.endWriting().byteLength;
}
const configSize = (blueprint: Blueprint): number => sizeOf(blueprint, (writer) => BlueprintConfig.Serialize(writer, blueprint.config));

/** The first version with today's tags. */
const NEW_TAGS = 53;

/** Older files describe the structs of a list once more inside it, and name the kind of a byte. What an edit made lacks that, so it is added. */
function withOldTags(blueprint: Blueprint): Blueprint {
  if (blueprint.header.saveVersion >= NEW_TAGS) return blueprint;
  /** Returns the same value when nothing in it lacks a tag. */
  const complete = (value: any): any => {
    if (value === null || typeof value !== 'object') return value;
    const inner = Object.entries(value).map(([key, old]) => [key, old, complete(old)] as const);
    let result = value;
    if (inner.some(([, old, now]) => old !== now))
      result = Array.isArray(value) ? inner.map(([, , now]) => now) : Object.fromEntries(inner.map(([key, , now]) => [key, now]));
    if (value.type === 'ByteProperty' && value.value?.type === undefined) return { ...result, value: { ...result.value, type: 'None' } };
    const [of] = value.type === 'ArrayProperty' ? value.propertyTagType.children : [];
    if (of?.name !== 'StructProperty' || value.structTag) return result;
    const structTag = {
      propertyName: value.name, binarySize: 0, propertyTagType: of, propertyType: 'StructProperty', index: 0,
      subtype: of.children[0].name, structGuid: [0, 0, 0, 0],
    };
    const size = (values: unknown[]) => sizeOf(blueprint, (writer) => ArrayProperty.Serialize(writer, { ...result, values, structTag }));
    return { ...result, structTag: { ...structTag, binarySize: size(result.values) - size([]) } };
  };
  const objects = blueprint.objects.map((object) => {
    const properties = complete(object.properties);
    return properties === object.properties ? object : ({ ...object, properties } as typeof object);
  });
  return { ...blueprint, objects } as Blueprint;
}

/**
 * The blueprint with its objects the way the game writes them: all parts first, and then their components in the order
 * that the parts list them. Call it before saving an edited blueprint.
 */
export function inGameOrder(blueprint: Blueprint): Blueprint {
  const parts = getParts(blueprint);
  const place = new Map(parts.flatMap(({ components }) => components).map(({ pathName }, i) => [pathName, i]));
  const placeOf = ({ instanceName }: { instanceName: string }) => place.get(instanceName) ?? place.size;
  const others = blueprint.objects.filter(({ type }) => type !== 'SaveEntity').sort((a, b) => placeOf(a) - placeOf(b));
  return { ...blueprint, objects: [...parts, ...others] };
}

/** The parser reads every yes or no as no. The real answer is a bit in the tag, which is also what it writes. */
function readBooleans(properties: Record<string, unknown>): void {
  type Property = { type?: string; flags?: number; value?: unknown };
  for (const property of Object.values(properties).flat() as Property[]) {
    if (property.type === 'BoolProperty' && (property.flags ?? 0) & 0x10) property.value = true;
    const inner = (property.value as { properties?: Record<string, unknown> } | undefined)?.properties;
    if (inner) readBooleans(inner);
  }
}

export const blueprintIO: BlueprintIO = {
  read(files) {
    const sbp = toArrayBuffer(files.sbp);
    checkLists(sbp);
    // By default the parser drops corrupt objects, which would silently lose parts on save.
    const blueprint = Parser.ParseBlueprintFiles(
      files.name,
      sbp,
      toArrayBuffer(files.sbpcfg),
      { throwErrors: true },
    );
    // The parser takes any bytes as settings and ignores what is left over, such as a renamed .sbp file.
    if (configSize(blueprint) !== files.sbpcfg.length) {
      throw new Error(`${files.name}.sbpcfg isn't a blueprint settings file.`);
    }
    for (const { properties } of blueprint.objects) readBooleans(properties);
    return blueprint;
  },

  write(blueprint) {
    const chunks: Uint8Array[] = [];
    const { configFileBinary } = Parser.WriteBlueprintFiles(
      withOldTags(blueprint),
      (header) => chunks.push(header),
      (chunk) => chunks.push(chunk),
    );

    const sbp = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      sbp.set(chunk, offset);
      offset += chunk.length;
    }
    return { name: blueprint.name, sbp, sbpcfg: new Uint8Array(configFileBinary) };
  },
};

/** The placed parts, without the connection and inventory components they own. */
export function getParts(blueprint: Blueprint): SaveEntity[] {
  return blueprint.objects.filter((object): object is SaveEntity => object.type === 'SaveEntity');
}
