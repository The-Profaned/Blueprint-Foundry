import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { patientlySync, renamePatientlySync } from '../../desktop/patience';

// What the designer keeps for itself between runs, such as the hotbar. Each has a file of JSON.

/** Nothing when there is no file yet, or a damaged one. Any other trouble is thrown, because writing after it would lose what is in the file. */
export function readKept(file: string): unknown {
  let text: string;
  try {
    text = patientlySync(() => readFileSync(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    console.error(error);
    // Someone may still find what they had in it.
    renamePatientlySync(file, `${file}.damaged`);
    return undefined;
  }
}

/** Whatever stops this, the file is still the old one or already the new one. */
export function writeKept(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, JSON.stringify(value), { flush: true });
  renamePatientlySync(`${file}.new`, file);
}

/** For what is only read at the start. A file that couldn't be read then is never written over. */
export class Kept<T> {
  private isRead = false;
  private isChanged = false;

  /** `known` takes what is usable out of a file, or out of undefined when there is none. */
  constructor(
    private readonly file: string,
    private readonly known: (saved: unknown) => T,
  ) {}

  /** The designer starts without it when it can't be read. */
  read(): T {
    return this.late() ?? this.known(undefined);
  }

  /** Call this before the first change. What is in a file that couldn't be read at the start, if it can be now. */
  late(): T | undefined {
    if (this.isRead || this.isChanged) return undefined;
    try {
      const found = this.known(readKept(this.file));
      this.isRead = true;
      return found;
    } catch (error) {
      console.error(error);
      return undefined;
    }
  }

  write(value: T): void {
    this.isChanged = true;
    if (!this.isRead) throw new Error(`${this.file} couldn't be read, so it stays as it is.`);
    writeKept(this.file, value);
  }
}
