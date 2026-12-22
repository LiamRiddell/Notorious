/**
 * @module
 * One undo history over the fields of an edit (docs/architecture/block-modules.md, Leaving).
 * Each field keeps CodeMirror's own history, which groups typing as CodeMirror does (a pause of
 * 500 ms or a caret jump starts a step). The session records which field each new step went
 * into, so Ctrl or Cmd with Z, Ctrl or Cmd with Shift and Z, and Ctrl with Y undo and redo
 * across a title and a body in the order things were typed. Undo past the start does nothing:
 * it never reaches the board, whose own undo takes back the whole edit after it ends.
 *
 * ```mermaid
 * flowchart LR
 *   TYPE["A new step in a field"] -->|"push the field"| UNDO["Undo order"]
 *   UNDO -->|"undo: that field's own undo"| REDO["Redo order"]
 *   REDO -->|"redo: that field's own redo"| UNDO
 *   TYPE -->|"clears"| REDO
 * ```
 */

/**
 * What the history needs from one field: its own undo and redo, each true when it did
 * something.
 */
export interface HistoryField {
  undo(): boolean;
  redo(): boolean;
}

/**
 * The most steps the session keeps in order; older ones are dropped first, as CodeMirror drops
 * its own oldest steps.
 */
export const MAX_SESSION_STEPS = 500;

/**
 * The order of steps across the fields of one edit.
 */
export class SessionHistory<Field extends string> {
  readonly #undo: Field[] = [];
  readonly #redo: Field[] = [];
  readonly #depths = new Map<Field, number>();

  /**
   * A field's history is now `depth` steps deep after something other than an undo or a redo:
   * a deeper history is a new step, which ends what could be redone.
   */
  typed(field: Field, depth: number): void {
    const before = this.#depths.get(field) ?? 0;
    this.#depths.set(field, depth);
    if (!(depth > before)) return;
    this.#undo.push(field);
    if (this.#undo.length > MAX_SESSION_STEPS) this.#undo.shift();
    this.#redo.length = 0;
  }

  /**
   * A field's history depth after one of its own undo or redo steps, kept without counting it as
   * a new step.
   */
  stepped(field: Field, depth: number): void {
    this.#depths.set(field, depth);
  }

  /**
   * Undoes the latest step in whichever field it was typed; the field it was in, or null when
   * there was nothing to undo.
   */
  undo(fields: ReadonlyMap<Field, HistoryField>): Field | null {
    return this.#step(this.#undo, this.#redo, fields, "undo");
  }

  /**
   * Redoes the latest step undone; the field it was in, or null when there was nothing to redo.
   */
  redo(fields: ReadonlyMap<Field, HistoryField>): Field | null {
    return this.#step(this.#redo, this.#undo, fields, "redo");
  }

  /**
   * How many steps can be undone and redone.
   */
  get sizes(): { readonly undo: number; readonly redo: number } {
    return { undo: this.#undo.length, redo: this.#redo.length };
  }

  #step(
    from: Field[],
    to: Field[],
    fields: ReadonlyMap<Field, HistoryField>,
    way: "undo" | "redo",
  ): Field | null {
    // A field whose own history has nothing left (it was closed, or CodeMirror dropped its
    // oldest steps) is passed over, so the key still does what it says.
    for (let field = from.pop(); field !== undefined; field = from.pop()) {
      const target = fields.get(field);
      if (target !== undefined && target[way]()) {
        to.push(field);
        return field;
      }
    }
    return null;
  }
}
