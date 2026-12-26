import type { Blueprint } from '../blueprint/types';
import { allowed } from './settle';

interface Step {
  blueprint: Blueprint;
  selection: ReadonlySet<string>;
}

/** The open blueprint, what is selected in it, and the way back. */
export class History {
  private past: Step[] = [];
  private future: Step[] = [];
  private saved: Blueprint;
  private current: Step;

  constructor(blueprint: Blueprint) {
    this.saved = blueprint;
    this.current = { blueprint, selection: new Set() };
  }

  get blueprint(): Blueprint {
    return this.current.blueprint;
  }
  get selection(): ReadonlySet<string> {
    return this.current.selection;
  }
  set selection(selection: ReadonlySet<string>) {
    this.current = { ...this.current, selection };
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  get isChanged(): boolean {
    return this.current.blueprint !== this.saved;
  }

  /** Throws an error, and changes nothing, if the game doesn't allow the edit. */
  commit(edited: Blueprint, selection: ReadonlySet<string> = this.selection): void {
    if (edited === this.blueprint) return;
    const blueprint = allowed(this.blueprint, edited);
    this.past.push(this.current);
    this.future = [];
    this.current = { blueprint, selection };
  }
  undo(): void {
    const step = this.past.pop();
    if (!step) return;
    this.future.push(this.current);
    this.current = step;
  }
  redo(): void {
    const step = this.future.pop();
    if (!step) return;
    this.past.push(this.current);
    this.current = step;
  }
  markSaved(blueprint: Blueprint): void {
    this.saved = blueprint;
  }
}
