/**
 * @module
 * How a page's queue merges a board's events while they wait (ADR-0032, `PageEventQueue`): the
 * patches of one board into one, each block and connector at its latest state; the locks, who is
 * here and the vote to their latest, each whole; and a note's results to its latest. Every other
 * event on a board's topic (its snapshot, a reload, a picture asked for) merges with none.
 */
import type { CoreEvent } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { BoardPatchMerger } from "./boardPatchMerge.ts";
import type { BoardPatch } from "./boardView.ts";
import type { Coalescing } from "./pageEventQueue.ts";

/**
 * The board patches the core has routed, by the object each is, so the queue merges them as
 * the patches they are and never reads an event's data by guesswork.
 */
const PATCHES = new WeakMap<object, BoardPatch>();

/**
 * The board events that come whole, the latest standing for every one before it.
 */
const LATEST_WINS: ReadonlySet<string> = new Set(["board.locks", "board.presence", "board.votes"]);

/**
 * Remembers a patch the core is routing to the page, so its queue can merge it.
 */
export function rememberPatch(patch: BoardPatch): void {
  PATCHES.set(patch, patch);
}

/**
 * The patch an event's data is, when the core routed it.
 */
function patchOf(data: unknown): BoardPatch | undefined {
  return typeof data === "object" && data !== null ? PATCHES.get(data) : undefined;
}

/**
 * The note a `board.results` event is for, or null when it names none.
 */
function resultsBlock(data: unknown): string | null {
  const block = ownField(ownField(data, "results"), "block");
  return typeof block === "string" ? block : null;
}

/**
 * The key a board event merges under, or null for one that merges with none.
 */
function keyOf(event: CoreEvent): string | null {
  if (!event.topic.startsWith("board/")) return null;
  if (event.name === "board.patch") return `${event.topic} patch`;
  if (LATEST_WINS.has(event.name)) return `${event.topic} ${event.name}`;
  if (event.name !== "board.results") return null;
  const block = resultsBlock(event.data);
  return block === null ? null : `${event.topic} results ${block}`;
}

/**
 * `later`'s data merged onto `earlier`'s: a patch added to the merger the waiting patches are
 * gathered in, so each costs only its own size, or the later of the rest.
 */
function merge(earlier: CoreEvent, later: CoreEvent): unknown {
  if (later.name !== "board.patch") return later.data;
  const next = patchOf(later.data);
  if (next === undefined) return null;
  if (earlier.data instanceof BoardPatchMerger) {
    earlier.data.add(next);
    return earlier.data;
  }
  const first = patchOf(earlier.data);
  if (first === undefined) return null;
  const merger = new BoardPatchMerger(first);
  merger.add(next);
  return merger;
}

/**
 * What a waiting event carries once it is handed to the page: the one patch its merger holds.
 */
function settle(data: unknown): unknown {
  if (!(data instanceof BoardPatchMerger)) return data;
  const patch = data.patch();
  rememberPatch(patch);
  return patch;
}

/**
 * The page bridge's policy for its board topics.
 */
export const BOARD_COALESCING: Coalescing = Object.freeze({ keyOf, merge, settle });
