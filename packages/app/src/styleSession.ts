/**
 * @module
 * One style popover session, one undo step (#1708, design specification 4.4.2): while the popover
 * is open each choice is shown on the board on this screen alone, the choices so far merged into
 * one patch, and the patch is set once, as one change, when the popover closes. The reference
 * whiteboard commits each change; here a person trying five colors undoes all five with one Undo.
 * The toolbar holds the session open (`StyleSessions`) and ends it as it closes the popover, before
 * it would take the preview back: a session that set something keeps its preview until the board's
 * answer replaces it, so the block never shows its old style for a frame.
 *
 * ```mermaid
 * flowchart LR
 *   HOVER["A swatch under the pointer"] -->|"preview"| SHOW["Shown: the choices so far and it"]
 *   CHOOSE["A choice"] -->|"choose"| PENDING["Merged into the session's patch"]
 *   PENDING --> SHOW
 *   CLOSE["The popover closes"] -->|"end"| SET["board.block.style once: one undo step"]
 * ```
 */

/**
 * A style patch: the fields set and their values.
 */
export type StylePatchOf = Readonly<Record<string, unknown>>;

/**
 * The choices one popover makes while it is open, set as one change when it closes.
 */
export class StyleSession {
  #pending: Record<string, unknown> = {};
  readonly #show: (patch: StylePatchOf | null) => void;
  readonly #set: (patch: StylePatchOf) => void;

  /**
   * A session that shows a patch with `show` (null takes it back) and sets one with `set`.
   */
  constructor(show: (patch: StylePatchOf | null) => void, set: (patch: StylePatchOf) => void) {
    this.#show = show;
    this.#set = set;
  }

  /**
   * Whether a choice is waiting to be set.
   */
  get pending(): boolean {
    return Object.keys(this.#pending).length > 0;
  }

  /**
   * Shows `change` over the choices made so far, or, for null, the choices alone (nothing at all
   * before the first).
   */
  preview(change: StylePatchOf | null): void {
    if (change === null) {
      this.#show(this.pending ? { ...this.#pending } : null);
      return;
    }
    this.#show({ ...this.#pending, ...change });
  }

  /**
   * Keeps `change` with the choices made so far, a later value for a field winning, and shows
   * them; nothing is set until the session ends.
   */
  choose(change: StylePatchOf): void {
    for (const [field, value] of Object.entries(change)) {
      // Fields are written as own properties, so a field named like a prototype stays data.
      Object.defineProperty(this.#pending, field, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    this.#show({ ...this.#pending });
  }

  /**
   * Sets the choices made as one change and starts again empty: true when there were any, so the
   * caller leaves the preview for the board's answer to replace; false when there were none.
   */
  end(): boolean {
    if (!this.pending) return false;
    const patch = this.#pending;
    this.#pending = {};
    this.#set(patch);
    return true;
  }
}

/**
 * The session a toolbar's open popover holds, which the toolbar ends as it closes the popover.
 */
export class StyleSessions {
  #open: StyleSession | null = null;

  /**
   * Holds `session` as the open one; the function returned lets it go, if it is still held.
   */
  hold(session: StyleSession): () => void {
    this.#open = session;
    return () => {
      if (this.#open === session) this.#open = null;
    };
  }

  /**
   * Ends the open session, if any: true when it set something, so the preview is left for the
   * board's answer to replace.
   */
  end(): boolean {
    const session = this.#open;
    this.#open = null;
    return session?.end() === true;
  }
}
