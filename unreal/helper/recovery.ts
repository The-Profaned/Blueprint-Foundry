import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isHeld, renamePatientlySync } from '../../desktop/patience';
import { blueprintIO } from '../../src/blueprint/io';
import type { Blueprint } from '../../src/blueprint/types';

/** Changes are written this long after they are made, in ms, so that building stays smooth. */
const WAIT = 5_000;
/** Work that was brought back and is still open after this long, in ms, didn't stop the program. */
const PROVEN = 10_000;
/** A program that runs touches its note this often, in ms. */
const TOUCH = 30_000;
/** A note that nobody touched for this long, in ms, belongs to no program, even if Windows gave its number to another one. */
const ABANDONED = 5 * TOUCH;

interface Note {
  name: string;
  /** The file it came from, or was last saved to. Empty for a new blueprint. */
  path: string;
  /** It was saved to that file, so saving goes there again. */
  isSaved?: boolean;
  time: number;
  /** The two files with the work, without their endings. */
  files: string;
  /** It was brought back once, and nothing shows yet that this went well. */
  tried: boolean;
}

interface Work {
  blueprint: Blueprint;
  name: string;
  path: string;
  isSaved: boolean;
}

export interface Found {
  /** Missing when it was tried before, so that it can't stop the program every time. */
  work?: { blueprint: Blueprint; path: string; isSaved: boolean };
  message: string;
}

const called = (note: Note) => (note.name ? `"${note.name}"` : 'a new blueprint');

/** Names a note after the program that writes it, and never like the note of an earlier one with the same number. */
const newId = () => `${process.pid}-${randomUUID().slice(0, 8)}`;

/** The program with this number still uses the file. */
function isInUse(file: string, pid: number): boolean {
  if (pid === process.pid || Date.now() - statSync(file).mtimeMs > ABANDONED) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Keeps a copy of unsaved work, for after a crash, or after the window was closed. One for each running helper. */
export class Recovery {
  private note: Note | undefined;
  private timer: NodeJS.Timeout | undefined;
  private wait = WAIT;
  private count = 0;
  private id = newId();
  /** What the files of the note hold. */
  private kept: Blueprint | undefined;
  /** What the player doesn't want to keep. */
  private unwanted: Blueprint | undefined;

  /** `unsaved` gives the open blueprint if it has changes, with its name and the file it belongs to. */
  constructor(
    private readonly folder: string,
    private readonly unsaved: () => Work | undefined,
  ) {
    setInterval(() => this.try(() => this.note && utimesSync(this.noteFile, new Date(), new Date())), TOUCH).unref();
  }

  private get noteFile(): string {
    return join(this.folder, `${this.id}.json`);
  }
  private remove(files: string): void {
    for (const end of ['sbp', 'sbpcfg']) rmSync(join(this.folder, `${files}.${end}`), { force: true });
  }

  /** Work that can't be kept must not get in the way of the work itself. */
  private try(what: () => void): void {
    try {
      what();
    } catch (error) {
      console.error(error);
    }
  }

  /** Call this after each change, and with true when another blueprint was opened. */
  changed(isOpened = false): void {
    const work = this.unsaved();
    if (!isOpened) this.unwanted = undefined;
    else if (this.note && work?.blueprint !== this.kept) this.leave();
    if (!work) return this.write();
    if (work.blueprint === this.kept) this.stop();
    else this.start();
  }

  private start(): void {
    this.timer ??= setTimeout(() => this.write(), this.wait).unref();
  }
  private stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  /** Another blueprint takes the place of work that nobody said they don't want. The next start brings that back. */
  private leave(): void {
    if (this.unwanted && this.unwanted === this.kept) return;
    this.try(() => {
      const old = this.noteFile;
      // It didn't stop the program, since another blueprint could be opened.
      if (this.note) this.keep({ ...this.note, tried: false });
      this.id = newId();
      this.note = this.kept = undefined;
      utimesSync(old, 0, 0);
    });
  }

  /** The program ends now, or another blueprint opens, and the open one isn't wanted. */
  forget(): void {
    this.stop();
    this.unwanted = this.unsaved()?.blueprint;
    this.clear();
    // The player may still go back to it, for example when the other file can't be opened.
    if (this.unwanted) this.start();
  }

  /** Call this when the program ends. */
  close(): void {
    // Without a change that waits, what is on the disk is right already.
    if (this.timer && this.unsaved()?.blueprint !== this.unwanted) this.write();
    this.stop();
  }

  private clear(): void {
    const { note } = this;
    this.note = this.kept = undefined;
    if (!note) return;
    rmSync(this.noteFile, { force: true });
    this.remove(note.files);
  }

  private write(): void {
    this.stop();
    const work = this.unsaved();
    const old = this.note;
    let files = '';
    this.try(() => {
      if (!work) return this.clear();
      const start = performance.now();
      const { blueprint, name, path, isSaved } = work;
      const { sbp, sbpcfg } = blueprintIO.write(blueprint);
      files = `${this.id}-${++this.count}`;
      mkdirSync(this.folder, { recursive: true });
      // Flushed, because the copy before goes away and the power may fail.
      writeFileSync(join(this.folder, `${files}.sbp`), sbp, { flush: true });
      writeFileSync(join(this.folder, `${files}.sbpcfg`), sbpcfg, { flush: true });
      this.keep({ name, path, isSaved, time: Date.now(), files, tried: false });
      this.kept = blueprint;
      // A big design takes longer, and must not take a noticeable part of the time.
      this.wait = Math.max(WAIT, (performance.now() - start) * 20);
      if (old) this.remove(old.files);
    });
    if (!work || this.kept === work.blueprint) return;
    // What was kept before is still there. This is tried again, also when the program ends.
    this.try(() => this.remove(files));
    this.wait = TOUCH;
    this.start();
  }

  private keep(note: Note): void {
    writeFileSync(`${this.noteFile}.new`, JSON.stringify(note), { flush: true });
    renamePatientlySync(`${this.noteFile}.new`, this.noteFile);
    this.note = note;
  }

  /** The notes of programs that have ended, newest first. One that can't be read doesn't hide the others. */
  private left(): { file: string; note: Note }[] {
    const found: { file: string; note: Note }[] = [];
    let names: string[] = [];
    this.try(() => {
      mkdirSync(this.folder, { recursive: true });
      names = readdirSync(this.folder).filter((name) => /^\d+(-\w+)?\.json$/.test(name));
    });
    for (const name of names)
      this.try(() => {
        const file = join(this.folder, name);
        if (isInUse(file, parseInt(name))) return;
        const note: Note = JSON.parse(readFileSync(file, 'utf8'));
        if (typeof note?.files !== 'string') throw new Error(`${file} is damaged.`);
        found.push({ file, note });
      });
    return found.sort((a, b) => b.note.time - a.note.time);
  }

  /**
   * Of the programs that start together, only one gets a note. On Windows, several could rename it at the same moment.
   * Gives the claims to remove afterwards, or undefined when another program was first.
   */
  private claim(file: string): string[] | undefined {
    const claims: string[] = [];
    for (;;) {
      // A program that ended right here leaves its claim. Removing that could remove the claim of
      // another one that just did the same, so the next one is made beside it.
      const claim = `${file}.claim${claims.length || ''}`;
      claims.push(claim);
      try {
        writeFileSync(claim, `${process.pid}`, { flag: 'wx' });
        return claims;
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        // Windows refuses it while the claim of another program is being removed. That one has the note.
        if (isHeld(error)) return undefined;
        if (code !== 'EEXIST') {
          // On a full disk, the claim is made, but stays empty.
          this.try(() => rmSync(claim, { force: true }));
          throw error;
        }
        const pid = parseInt(readFileSync(claim, 'utf8'));
        // Without a number, it was made just now, and its program is about to write it.
        if (isNaN(pid) ? Date.now() - statSync(claim).mtimeMs < ABANDONED : isInUse(claim, pid)) return undefined;
      }
    }
  }

  /** Makes the note of another program the one of this program. */
  private take(file: string): boolean {
    let claims: string[] | undefined;
    try {
      claims = this.claim(file);
      if (!claims) return false;
      // An old one would look abandoned under its new name too, to a program that starts now.
      utimesSync(file, new Date(), new Date());
      renamePatientlySync(file, this.noteFile);
      return true;
    } catch (error) {
      // Another program was faster.
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    } finally {
      for (const claim of claims ?? []) this.try(() => rmSync(claim, { force: true }));
    }
  }

  /** The newest work that a program left behind when it ended. */
  find(): Found | undefined {
    for (const { file, note } of this.left()) {
      try {
        if (this.take(file)) return this.bring(note);
      } catch (error) {
        console.error(error);
        return { message: `Your unsaved changes to ${called(note)} can't be opened now. They are kept for the next start.` };
      }
    }
    return undefined;
  }

  private bring(note: Note): Found {
    const base = join(this.folder, note.files);
    try {
      if (note.tried) throw new Error('It was brought back before, and the program ended soon after.');
      const read = (end: string) => new Uint8Array(readFileSync(`${base}.${end}`));
      const blueprint = blueprintIO.read({ name: note.name, sbp: read('sbp'), sbpcfg: read('sbpcfg') });
      this.keep({ ...note, tried: true });
      this.kept = blueprint;
      setTimeout(() => this.try(() => this.note?.tried && this.keep({ ...this.note, tried: false })), PROVEN).unref();
      return { work: { blueprint, path: note.path, isSaved: note.isSaved === true }, message: `Brought back your unsaved changes to ${called(note)}.` };
    } catch (error) {
      console.error(error);
      // It stays where it is, but isn't tried again.
      this.try(() => renamePatientlySync(this.noteFile, `${base}.kept`));
      this.id = newId();
      return { message: `Your unsaved changes to ${called(note)} couldn't be brought back. They are kept in ${base}.sbp` };
    }
  }
}
