/**
 * @module
 * Where the skip links take the keyboard (design specification 4.19, #1731): the first block in
 * reading order, and the words each region is announced by. The first block is the top one, the
 * left one among blocks at the same height, so a person who skips the chrome lands where reading
 * the board begins. It knows no DOM: the caller hands it the board's items.
 */

import { type BoardMessage, failure } from "./boardMessage.ts";
import { REGION_ORDER, type RegionName } from "./boardFocus.ts";

import { isNotoriousError } from "@notorious/validation/errors";

/**
 * What the choice of a first block reads of an item: a block or a connector, and where a block sits.
 */
export interface FirstBlockCandidate {
  readonly id: string;
  readonly kind: string;
  readonly concealed: boolean;
  readonly place?: { readonly x: number; readonly y: number } | undefined;
}

/**
 * The kind a connector has among the items.
 */
const CONNECTOR = "connector";

/**
 * The id of the first block in reading order: the highest, then the leftmost, then the lowest id;
 * a block with no place (a source that does not know it) comes after every block with one, in the
 * order given. Connectors, blocks a frame hides and boxes that are not numbers are passed over.
 * Null for a board with none.
 */
export function firstBlockOf(items: Iterable<FirstBlockCandidate>): string | null {
  let best: FirstBlockCandidate | null = null;
  let unplaced: string | null = null;
  for (const item of items) {
    if (item.kind === CONNECTOR || item.concealed) continue;
    const place = item.place;
    if (place === undefined || !Number.isFinite(place.x) || !Number.isFinite(place.y)) {
      unplaced ??= item.id;
      continue;
    }
    if (best === null || comesBefore(item, best)) best = item;
  }
  return best?.id ?? unplaced;
}

/**
 * Whether `item` is read before `other`: higher, else further left, else the lower id.
 */
function comesBefore(item: FirstBlockCandidate, other: FirstBlockCandidate): boolean {
  const here = item.place;
  const there = other.place;
  if (here === undefined || there === undefined) return false;
  if (here.y !== there.y) return here.y < there.y;
  if (here.x !== there.x) return here.x < there.x;
  return item.id < other.id;
}

/**
 * The catalog key of the words a region is announced by.
 */
export type RegionWordsKey = `regionName.${RegionName}`;

/**
 * The catalog key of the words a region is announced by, or null for a name that is not a region
 * the ring goes through.
 */
export function regionWordsKey(region: string): RegionWordsKey | null {
  const known = REGION_ORDER.find((name) => name === region);
  return known === undefined ? null : `regionName.${known}`;
}

/**
 * What a skip link needs to run a command and say why when it is refused: the board's command
 * runner and the board's messages.
 */
export interface SkipRunner {
  commands(): { run(name: unknown, input?: unknown): void } | null;
  say(message: BoardMessage): void;
}

/**
 * Runs the view command a skip link stands for. A refusal (no board on screen, no block yet) is
 * said in the board's own words, never thrown at the person who pressed Enter on a link.
 */
export function runSkipCommand(runner: SkipRunner, command: string): void {
  try {
    runner.commands()?.run(command, {});
  } catch (error) {
    // A refusal the page commands name (no board, no block) is said; anything else is a fault in
    // the code and goes on to the thread's watchdog.
    if (!isNotoriousError(error)) throw error;
    runner.say(failure(error.message));
  }
}
