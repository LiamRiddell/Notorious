/**
 * @module
 * The app's half of the one interaction model (design specification §4.23, ADR-0417): the check
 * that a kind's view agrees with its interaction row (the context toolbar's one order is
 * `SECTION_ORDER`, ADR-0500), so a view joins only when its editing and its action are the ones its row
 * declares. The entry points that read the row (a key typed, a block added) are
 * `editing/entryRequests.ts`; the gestures that read it are `@notorious/canvas`'s
 * (`blocks/rules.ts`).
 *
 * ```mermaid
 * flowchart LR
 *   ROW["Kind's row in its definition"] --> CHECK["viewRowProblem: the view agrees"]
 *   CHECK --> JOIN["joinBlockViews"]
 *   ROW --> ENTRY["entryRequests: typing, create"]
 * ```
 */
import type { BlockKindView } from "./shared/contract.ts";

/**
 * What a kind's view does that its interaction row does not declare, or null: an edit only for a
 * row with text in place or a source to open, an action of its own (`opens`) only for a row whose
 * double click opens or crops, and an add tool for every row whose add tool draws.
 */
export function viewRowProblem(view: BlockKindView): string | null {
  const row = view.definition.interaction;
  const edits = row.textInPlace !== "none" || row.activation === "source";
  if (edits !== (view.editing !== null)) {
    return edits ? "has text in place and no editing" : "edits with no text in place";
  }
  const acts = row.activation === "open" || row.activation === "crop";
  if (acts !== (view.opens !== null)) {
    return acts ? "opens on a double click with no action" : "runs an action its row does not";
  }
  if (row.drawToAdd !== "none" && view.tool === null) return "draws to add with no add tool";
  return null;
}
