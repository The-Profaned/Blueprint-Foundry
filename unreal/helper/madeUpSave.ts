import {
  EUnrealEngineObjectUE5Version, FSaveObjectVersionData, HierarchyVersion, PropertiesList, SatisfactorySaveHeader, SaveWriter,
} from '@etothepii/satisfactory-file-parser';

// A save for tests, as the game's version 1.2 writes them, with nothing in it but the categories of blueprints.

/** Such as { 'Power/Coal': ['Plant'] }, and '' for what was never sorted. */
export type Places = Record<string, string[]>;

type Node = { name: string; children: Node[] };
const node = (name: string, ...children: Node[]): Node => ({ name, children });
const plain = (type: string, name: string, value: unknown) => [name, { type, name, propertyTagType: node(type), flags: 0, value }] as const;
const list = (name: string, of: Node, values: unknown[]) => [name, { type: 'ArrayProperty', name, propertyTagType: node('ArrayProperty', of), flags: 0, values }] as const;
const records = (name: string, type: string, values: (readonly (readonly [string, unknown])[])[]) =>
  list(name, node('StructProperty', node(type, node('/Script/FactoryGame'))), values.map((properties) => ({ type, properties: Object.fromEntries(properties) })));

export function madeUpSave(world: string, places: Places, at = Date.UTC(2026, 0, 1), piece = 131072): Uint8Array {
  const writer = new SaveWriter();
  const saveVersion = 60;
  writer.context.saveHeaderType = 14;
  writer.context.saveVersion = HierarchyVersion.CreateOnHeader(saveVersion);
  SatisfactorySaveHeader.Serialize(writer, {
    saveHeaderType: 14, saveVersion, buildVersion: 1, saveName: 'made up', mapName: 'Persistent_Level', mapOptions: '', sessionName: world,
    playDurationSeconds: 1, saveDateTime: String(at), sessionVisibility: 0, fEditorObjectVersion: 1, rawModMetadataString: '', isModdedSave: 0,
    saveIdentifier: 'made up', partitionEnabledFlag: true, consistencyHashBytes: { isValid: false, hash: [] } as never, creativeModeEnabled: false,
  });
  const start = writer.getBufferPosition();
  writer.writeInt32(0);
  const ue5Version = EUnrealEngineObjectUE5Version.PROPERTY_TAG_COMPLETE_TYPE_NAME;
  FSaveObjectVersionData.write(writer, {
    saveObjectVersionDataVersion: 1, packageFileVersion: { ue4Version: 522, ue5Version }, licenceVersion: 0,
    engineVersion: { major: 5, minor: 6, patch: 0, changelist: 0, branch: '' }, customVersionContainer: { versions: [] },
  });
  writer.context.packageFileVersionUE5 = HierarchyVersion.CreateOnHeader(ue5Version);

  const names = [...new Set(Object.keys(places).map((place) => place.split('/')[0]!))];
  const categories = names.map((category, i) => [
    plain('StrProperty', 'CategoryName', category || 'Undefined'),
    plain('IntProperty', 'IconID', category ? 6 : -1),
    // Turned round, because the numbers count and not the order in the file.
    plain('FloatProperty', 'MenuPriority', names.length - i),
    ['IsUndefined', { type: 'BoolProperty', name: 'IsUndefined', propertyTagType: node('BoolProperty'), flags: category ? 0 : 16, value: false }],
    records('SubCategoryRecords', 'BlueprintSubCategoryRecord', Object.entries(places).filter(([place]) => place.split('/')[0] === category).map(([place, blueprints], j) => [
      plain('StrProperty', 'SubCategoryName', place.split('/')[1] ?? 'Undefined'),
      plain('FloatProperty', 'MenuPriority', j),
      list('BlueprintNames', node('StrProperty'), blueprints),
    ])),
  ] as const);
  PropertiesList.SerializeSingleProperty(writer, records('mBlueprintCategoryRecords', 'BlueprintCategoryRecord', categories)[1] as never);
  writer.endWriting();

  const made: Uint8Array[] = [];
  const keep = (part: Uint8Array) => void made.push(part);
  writer.generateChunks({ chunkHeaderVersion: 0x22222222, packageFileTag: 0x9e2a83c1, maxUncompressedChunkContentSize: piece, compressionAlgorithm: 3 }, start, () => {}, keep, keep);
  return Buffer.concat(made);
}
