/**
 * Undo/redo with support for continuous edits (drags, slider scrubs):
 *   begin()       remember the state before the gesture starts
 *   ...mutate present live...
 *   end()         push the remembered state if anything actually changed
 * Single-shot changes use commit(). replace() swaps the whole document as one step.
 */
export class UndoHistory<T> {
  private past: T[] = [];
  private future: T[] = [];
  private base: T | null = null;

  constructor(
    public present: T,
    private clone: (v: T) => T,
    private eq: (a: T, b: T) => boolean,
    private limit = 200,
  ) {}

  begin(): void {
    if (this.base === null) this.base = this.clone(this.present);
  }

  end(): boolean {
    if (this.base === null) return false;
    const changed = !this.eq(this.base, this.present);
    if (changed) {
      this.past.push(this.base);
      if (this.past.length > this.limit) this.past.shift();
      this.future = [];
    }
    this.base = null;
    return changed;
  }

  isDirty(): boolean {
    return this.base !== null && !this.eq(this.base, this.present);
  }

  commit(fn: (present: T) => void): void {
    this.begin();
    fn(this.present);
    this.end();
  }

  replace(next: T): void {
    this.begin();
    this.present = next;
    this.end();
  }

  undo(): boolean {
    this.end();
    const prev = this.past.pop();
    if (prev === undefined) return false;
    this.future.push(this.clone(this.present));
    this.present = prev;
    return true;
  }

  redo(): boolean {
    this.end();
    const next = this.future.pop();
    if (next === undefined) return false;
    this.past.push(this.clone(this.present));
    this.present = next;
    return true;
  }

  canUndo(): boolean {
    return this.past.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }
}
