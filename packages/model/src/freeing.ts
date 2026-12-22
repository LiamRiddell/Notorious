/**
 * @module
 * Freeing closed boards and documents one to a task (#1533). The runtime frees every CRDT document
 * and map handle let go since its last collection in one task, at a time it picks: 340 to 375 ms
 * for 100 boards of 1,000 blocks, on whichever thread held them. A board or document handed here
 * is freed in a task of its own, after the work in hand, so closing a vault of large boards spreads
 * the cost a board at a time and no task holds a thread past a board's own few milliseconds.
 *
 * ```mermaid
 * flowchart LR
 *   CLOSE["A board closes"] --> QUEUE["freeInTurn(board)"]
 *   QUEUE -->|"one per task"| FREE["board.free(): its block maps, then its document"]
 * ```
 */
import { logFailure } from "@notorious/validation/errorReports";

/**
 * Something that frees what it holds of the CRDT.
 */
export interface Freeable {
  free(): void;
}

/**
 * The most waiting to be freed; past it, the oldest is freed at once rather than held.
 */
export const MAX_WAITING_FREES = 100_000;

const waiting: Freeable[] = [];
let scheduled = false;

/**
 * Frees `item` in a task of its own, after every item handed before it. A free that throws is
 * logged and the rest are still freed.
 */
export function freeInTurn(item: Freeable): void {
  if (waiting.length >= MAX_WAITING_FREES) freeOne(waiting.shift());
  waiting.push(item);
  if (scheduled) return;
  scheduled = true;
  setTimeout(nextFree, 0);
}

/**
 * How many items wait to be freed.
 */
export function waitingFrees(): number {
  return waiting.length;
}

/**
 * Frees the next item, and schedules the one after in a task of its own.
 */
function nextFree(): void {
  freeOne(waiting.shift());
  if (waiting.length === 0) {
    scheduled = false;
    return;
  }
  setTimeout(nextFree, 0);
}

/**
 * Frees one item; what it throws is logged.
 */
function freeOne(item: Freeable | undefined): void {
  try {
    item?.free();
  } catch (error) {
    logFailure(error, "core");
  }
}
