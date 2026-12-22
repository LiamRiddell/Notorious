/**
 * @module
 * What the gateway says of a board's reply, in words an agent reads (docs/architecture/mcp.md):
 * the change a write made and the blocks it added, what a replace changed and left alone, and
 * what a selection command selected.
 */
import type { Replaced, SkippedItem } from "@notorious/protocol";

/**
 * What a done reply says: the change the board is at, and the top-level blocks it added.
 */
export function doneSummary(seq: number | null, created: readonly string[]): string {
  const done = seq === null ? "Done." : `Done. The board is at change ${seq}.`;
  if (created.length === 0) return done;
  const shown = created.slice(0, 20).join(", ");
  const more = created.length > 20 ? ` and ${created.length - 20} more` : "";
  return `${done} Added ${shown}${more}.`;
}

/**
 * What a replace's done reply says (#1252): how many times the words were replaced and in how
 * many blocks and connectors, and each item left alone with why and who holds it.
 */
export function replacedSummary(
  seq: number | null,
  replaced: Replaced,
  skipped: readonly SkippedItem[],
): string {
  const items = replaced.items === 1 ? "1 item" : `${replaced.items} items`;
  const times = replaced.occurrences === 1 ? "once" : `${replaced.occurrences} times`;
  const head = replaced.items === 0
    ? "Done. Nothing was replaced."
    : `${doneSummary(seq, [])} Replaced ${times} in ${items}.`;
  if (replaced.skipped === 0) return head;
  const shown = skipped.slice(0, 20).map(skippedWords).join("; ");
  const more = replaced.skipped > Math.min(20, skipped.length)
    ? ` and ${replaced.skipped - Math.min(20, skipped.length)} more`
    : "";
  return `${head} Left alone: ${shown}${more}.`;
}

/**
 * One item a replace left alone, in words: its id and kind, and why.
 */
function skippedWords(item: SkippedItem): string {
  const who = item.by === undefined ? "" : ` by ${item.by.name}`;
  const why = item.reason === "locked"
    ? `locked${who}`
    : item.reason === "held"
    ? `held${who} right now`
    : "the replacement would make its text too long";
  return `${item.kind} ${item.id} (${why})`;
}

/**
 * What a selected reply says: how many items are selected, the ids left out, and the board's
 * note.
 */
export function selectedSummary(
  selection: readonly string[],
  dropped: readonly string[],
  note: string | null,
): string {
  const count = selection.length === 1 ? "1 item" : `${selection.length} items`;
  const parts = [`Selected ${count}.`];
  if (dropped.length > 0) {
    const shown = dropped.slice(0, 20).join(", ");
    const more = dropped.length > 20 ? ` and ${dropped.length - 20} more` : "";
    parts.push(`Left out, not on the board or hidden: ${shown}${more}.`);
  }
  if (note !== null) parts.push(note);
  return parts.join(" ");
}
