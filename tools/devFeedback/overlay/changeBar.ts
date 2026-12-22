/**
 * @module
 * What the panel knows about a thread's change (ADR-0619). The two icon buttons that Done and
 * Revert are, and the line that says a change was committed or reverted, are drawn with the kit's
 * own button in `kit/threadView.tsx`; this module holds only the state they are drawn from.
 */
import type { ChangeSummary } from "../schema.ts";

/**
 * What the panel knows about one thread's change, and whether a request on it is on its way.
 */
export interface ChangeState {
  readonly summary: ChangeSummary;
  readonly pending: "done" | "revert" | null;
}
