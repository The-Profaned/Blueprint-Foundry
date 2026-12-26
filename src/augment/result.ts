import type { Blueprint } from '../blueprint/types';

/** Something the person should know about an edit. "blocked" parts were left as they were. */
export interface Note {
  severity: 'blocked' | 'warning';
  message: string;
  /** The parts it is about. */
  partIds: string[];
}

export interface EditResult {
  /** The same object as before if nothing changed. */
  blueprint: Blueprint;
  /** The parts that were changed or added. */
  ids: string[];
  notes: Note[];
  /** The new names of parts that were made into another kind, by the old ones. */
  renamed?: ReadonlyMap<string, string>;
}

/** Collects notes, putting parts with the same message together. */
export class Notes {
  private readonly byMessage = new Map<string, Note>();

  add(severity: Note['severity'], message: string, partId: string): void {
    const known = this.byMessage.get(message);
    if (known) known.partIds.push(partId);
    else this.byMessage.set(message, { severity, message, partIds: [partId] });
  }
  list(): Note[] {
    return [...this.byMessage.values()];
  }
}
