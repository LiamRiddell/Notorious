/**
 * @module
 * Where a thread's variations live (ADR-0639): `variations/<thread id>/<time>-<kind>-<random>.json`
 * in the feedback store, one file for each thing that happened, written once and never changed. The
 * dev loop writes `round`, `refused` and `applied`; the server writes `pick`, `revise` and
 * `discard`, so no file has two writers. A thread's state is folded from the files in name order.
 * Every file read back goes through its schema, and one that fails is skipped, so a half written or
 * hand edited file never reaches a page.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> generating: design request
 *   generating --> ready: round
 *   generating --> refused: refused
 *   ready --> generating: revise
 *   ready --> picked: pick
 *   picked --> applied: applied
 *   ready --> discarded: discard
 *   refused --> discarded: discard
 * ```
 */
import { join } from "@std/path";
import { checkJson, is } from "@notorious/validation";
import { logFailure, loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError, ConflictError } from "@notorious/validation/errors";
import { jsonNames, publishNew } from "./files.ts";
import { feedbackId } from "./schema.ts";
import {
  type FoldedVariations,
  foldVariations,
  type VariationEvent,
  variationEventSchema,
} from "./variationFold.ts";

/**
 * The folder, inside the store, that holds every thread's variation files.
 */
export const VARIATIONS_FOLDER = "variations";

let lastStamp = 0;

/**
 * The time in milliseconds, never the same twice in this process, so two events written in the same
 * millisecond (a streamed round writes several close together) keep the order they were written in.
 */
function nextStamp(): number {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return lastStamp;
}

/**
 * The variation files of the feedback store.
 */
export class VariationStore {
  readonly #root: string;

  constructor(storeRoot: string) {
    this.#root = join(storeRoot, VARIATIONS_FOLDER);
  }

  /**
   * Writes one event for a thread, once. The thread's id must have the shape of an item id.
   */
  async append(threadId: string, event: Omit<VariationEvent, "at">): Promise<void> {
    const folder = this.#folderOf(threadId);
    await Deno.mkdir(folder, { recursive: true });
    const file = JSON.stringify({ ...event, at: new Date().toISOString() });
    const stamp = String(nextStamp()).padStart(15, "0");
    // A name clash (two events in one millisecond with one random part) is tried again once.
    for (let attempt = 0; attempt < 2; attempt++) {
      const name = `${stamp}-${event.kind}-${crypto.randomUUID().slice(0, 8)}.json`;
      try {
        return await publishNew(join(folder, name), file);
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt === 1) throw error;
      }
    }
  }

  /**
   * Every readable event of a thread, oldest first. A file that is not an event is skipped and
   * logged.
   */
  async events(threadId: string): Promise<VariationEvent[]> {
    const folder = this.#folderOf(threadId);
    const events: VariationEvent[] = [];
    for (const name of await jsonNames(folder)) {
      const content = await Deno.readTextFile(join(folder, name)).catch((error: unknown) =>
        loggedFallback(error, null, "process", Deno.errors.NotFound)
      );
      if (content === null) continue;
      const read = checkJson(variationEventSchema, content, name);
      if (read.ok) events.push(read.value);
      else {
        logFailure(new ArgumentError({ message: "a variation file was skipped" }), "process");
      }
    }
    return events;
  }

  /**
   * The state of a thread's variations.
   */
  async fold(threadId: string): Promise<FoldedVariations> {
    return foldVariations(await this.events(threadId));
  }

  /**
   * Takes a thread's variation files away, for a thread that no longer exists.
   */
  async remove(threadId: string): Promise<void> {
    await Deno.remove(this.#folderOf(threadId), { recursive: true }).catch((error: unknown) =>
      loggedFallback(error, undefined, "process", Deno.errors.NotFound)
    );
  }

  #folderOf(threadId: string): string {
    if (!is(feedbackId, threadId)) {
      throw new ArgumentError({ message: "the thread id is not an item id" });
    }
    return join(this.#root, threadId);
  }
}
