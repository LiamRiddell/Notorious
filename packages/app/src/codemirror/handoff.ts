/**
 * @module
 * The slot through which the page's first script and its second script pass the libraries
 * (ADR-0167). It is its own small file because the second script imports it, and must not
 * reach the validation the loader reads the result with. `secondScriptLoader.ts` re-exports it.
 */
import type * as state from "@codemirror/state";

/**
 * The name of the slot, on the global object, through which the first script gives the second its
 * state package and the second hands back its libraries. A registered symbol, so no string
 * property of the page can be mistaken for it.
 */
export const HANDOFF_KEY: symbol = Symbol.for("notorious.codemirror.handoff");

/**
 * What passes through the slot.
 */
export interface Handoff {
  /**
   * Set by the loader before the run: the state package the second script must use.
   */
  readonly state: typeof state;
  /**
   * Set by the loader before the run: the other packages the second script takes from the first
   * by name (React, its JSX runtime and the kit, for the screens it carries; the ADR-0167
   * addendum of #1282), so both scripts draw with one copy of each.
   */
  readonly shared?: Readonly<Record<string, unknown>>;
  /**
   * Set once by the second script. A second run finds it set and leaves it alone.
   */
  result?: unknown;
}

/**
 * Whether a value is the handoff the loader opens.
 */
export function isHandoff(value: unknown): value is Handoff {
  return typeof value === "object" && value !== null && "state" in value;
}
