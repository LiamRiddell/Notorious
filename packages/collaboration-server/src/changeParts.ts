/**
 * @module
 * The `changes` message of a flush, cut into parts when its update is large (#1532, #2481,
 * ADR-0495). A client imports an update in one native call, which costs about 5 ms for every
 * 100 KB on the core's thread, so a paste of a thousand blocks (480 KB) held that thread for
 * 20 to 26 ms. The update is cut by operation ranges into pieces of at most `CHANGE_PART_BYTES`
 * (`CrdtDocument.exportSlices`): importing them in order, or all at once, gives the same
 * document, and each is sent as its own `changes` message.
 *
 * A part is no new kind of message. It is a `changes` message that carries no commits and the
 * sequence number sent before them (the one before the first commit), so a reader that does not
 * know parts imports its update and finds nothing to tell; the last message carries the last
 * piece with the commits and the new sequence number, so `seq` and `commits` name a commit only
 * once the replica holds all of it.
 *
 * ```mermaid
 * flowchart LR
 *   FLUSH["flush: update since the last one"] --> CUT{"over CHANGE_PART_BYTES?"}
 *   CUT -->|"no"| ONE["one changes message, seq and commits"]
 *   CUT -->|"yes"| PARTS["changes: update, no commits, the sequence number before"]
 *   PARTS --> LAST["last changes: update, seq and commits"]
 * ```
 */
import { type CrdtDocument, CrdtError } from "@notorious/model";
import type { Commit, ServerMessage } from "@notorious/protocol";
import { fallbackWhenExpected } from "@notorious/validation/errors";

/**
 * The most bytes of update one part holds: 16 KB, which a cold core imported in about 7 ms where a part of 50 KB took 20 ms (ADR-0495 addendum).
 */
export const CHANGE_PART_BYTES = 16 * 1024;

/**
 * The updates since `since`, each at most `CHANGE_PART_BYTES`, in the order to import them; one
 * update, whatever its size, when one operation alone is larger than a part.
 */
export function updatesSince(
  document: CrdtDocument,
  since: Uint8Array,
  maxBytes: number = CHANGE_PART_BYTES,
): readonly Uint8Array[] {
  try {
    return document.exportSlices(since, maxBytes).map((slice) => slice.update);
  } catch (error) {
    // An operation larger than a part cannot be cut: the update goes whole, as it always did.
    return fallbackWhenExpected(error, [document.exportSince(since)], CrdtError);
  }
}

/**
 * The `changes` messages of a flush: one when the update is small, else a part for every piece
 * but the last, which carries `seq` and `commits`. `commits` hold at least one commit.
 */
export function changeMessages(
  board: string,
  document: CrdtDocument,
  since: Uint8Array,
  seq: number,
  commits: readonly Commit[],
): ServerMessage[] {
  const updates = updatesSince(document, since);
  // The sequence number sent before the first commit of this flush: what a part says.
  const before = (commits[0]?.seq ?? seq) - 1;
  return updates.map((update, at): ServerMessage =>
    at === updates.length - 1
      ? { type: "changes", board, seq, update, commits: [...commits] }
      : { type: "changes", board, seq: before, update, commits: [] }
  );
}
