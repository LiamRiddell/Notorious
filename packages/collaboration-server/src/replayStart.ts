/**
 * @module
 * Where a replay starts (ADR-0064). A board that keeps its whole history starts empty, and its
 * replay reads every change. A thinned board keeps its changes only after a cut, so its replay
 * starts with what came before: the archive's hourly checkpoints when they lead from the empty
 * board to the cut, and otherwise the board at the cut as one change, so every block is on the
 * board from the first frame.
 *
 * ```mermaid
 * flowchart LR
 *   READER["The board's history"] -->|"keeps it all"| EMPTY["Starts empty"]
 *   READER -->|"thinned"| ARCHIVE{"Archive leads<br/>to the cut?"}
 *   ARCHIVE -->|"yes"| HOURS["One step per archived change,<br/>the board moving once an hour"]
 *   ARCHIVE -->|"no"| ROOT["The board at the cut,<br/>as one change"]
 * ```
 */
import type { BoardHistoryReader, HistoryChange } from "@notorious/model";
import type { ReplayArchive } from "@notorious/protocol";
import { archivedChanges } from "@notorious/vault";

/**
 * True when the reader's board is thinned: its history starts after a cut, not empty.
 */
export function isThinned(reader: BoardHistoryReader): boolean {
  return Object.values(reader.start).some((count) => count > 0);
}

/**
 * The changes a replay reads before the reader's own: none for a board that keeps its whole
 * history, else the archive's, or the board at the cut when the archive does not lead there (a
 * piece missing, damaged or written by a newer Notorious).
 */
export async function changesBeforeStart(
  reader: BoardHistoryReader,
  archive: ReplayArchive,
): Promise<HistoryChange[]> {
  if (!isThinned(reader)) return [];
  const archived = await archivedChanges(archive, reader.start);
  if (archived !== null) return archived;
  const root = reader.rootChange();
  return root === null ? [] : [root];
}
