import { BlueprintReader, ByteReader, FEngineVersion, ObjectReference } from '@etothepii/satisfactory-file-parser';

// The parser makes room for as many letters or entries as a file says it has, before it reads the first one. A single
// damaged byte could make that two billion: seconds without an answer, and then no memory left. Importing this lets
// the parser look at the length of a text first. The lengths in what is packed need no such care, because damage there
// shows while it is unpacked.

function mustFit(reader: ByteReader, bytes: number): void {
  const left = reader.getBufferLength() - reader.getBufferPosition();
  if (bytes > left) throw new Error(`The file says that ${bytes} bytes follow, but it has only ${left} more.`);
}

const { readString } = ByteReader.prototype;
ByteReader.prototype.readString = function (this: ByteReader) {
  const at = this.getBufferPosition();
  const length = this.readInt32();
  // Below zero it counts letters of two bytes. The parser itself looks at the others.
  if (length < 0) mustFit(this, -2 * length);
  this.jumpTo(at);
  return readString.call(this);
};

/** Throws when one of the lists at the start of a .sbp file, which isn't packed, can't be as long as it says. */
export function checkLists(sbp: ArrayBuffer): void {
  const reader = new BlueprintReader(sbp);
  reader.skipBytes(4);
  const saveVersion = reader.readInt32();
  reader.skipBytes(16);
  // The cost, and then the recipes. Each entry has two texts with their lengths, and a cost its amount.
  for (const [least, more] of [[12, 4], [8, 0]] as const) {
    const count = reader.readInt32();
    mustFit(reader, count * least);
    for (let i = 0; i < count; i++) {
      ObjectReference.read(reader);
      reader.skipBytes(more);
    }
  }
  if (saveVersion < 53) return;
  reader.skipBytes(16);
  FEngineVersion.read(reader);
  // An id and a number.
  mustFit(reader, reader.readInt32() * 20);
}
