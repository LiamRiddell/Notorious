/**
 * @module
 * The rows of a round shown while the reply is still being written (design mode). The read only step
 * streams its reply; this reads the pieces as they arrive, judges each variation the moment its
 * object is complete, and writes the rows so far as a `rows` event, so the panel shows the first row
 * in seconds and fills in the rest, and each rationale after it. Every object is parsed and checked
 * by the same schema and the same judge as a whole reply, so a row shown is a row the end would also
 * accept; the whole reply is still judged when it ends and its `round` event replaces these rows, and
 * a reply that breaks partway keeps the rows already shown and says the rest failed.
 */
import { check } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  type JudgedVariation,
  judgeProposal,
  placeholderRationale,
  RATIONALE_WORDS,
  type StoredRound,
  streamedRationaleSchema,
  streamedVariationSchema,
  type VariationKit,
} from "../devFeedback/variations.ts";
import { newRepeatMemory, plainClause } from "../devFeedback/variationWording.ts";
import { type VariationStore } from "../devFeedback/variationStore.ts";
import { ReplyScanner, type ScannedElement } from "./replyScanner.ts";

/**
 * What the rows need to be judged and stored.
 */
export interface StreamedRowsOptions {
  readonly store: VariationStore;
  readonly threadId: string;
  /**
   * How many variations the round was asked for, which the panel shows as rows on the way.
   */
  readonly expected: number;
  readonly kit: VariationKit;
  readonly previewable: readonly string[] | undefined;
  /**
   * Builds the stored round (its number, and the note and base of a revise) from the rows so far.
   */
  readonly round: (variations: StoredRound["variations"], refused: string[]) => StoredRound;
  /**
   * Called when a row or a rationale was stored, with the number of rows now shown.
   */
  readonly shown: (rows: number) => Promise<unknown>;
}

/**
 * The rows of one read only run.
 */
export class StreamedRows {
  readonly #options: StreamedRowsOptions;
  readonly #scanner = new ReplyScanner();
  readonly #memory = newRepeatMemory();
  readonly #rows: StoredRound["variations"] = [];
  readonly #refused: string[] = [];
  /**
   * For each variation the reply proposed, in order, the index of its row, or null when it was left
   * out, so the rationale at the same place reaches the right row.
   */
  readonly #places: Array<number | null> = [];
  #rationales = 0;
  #queue: Promise<void> = Promise.resolve();

  constructor(options: StreamedRowsOptions) {
    this.#options = options;
  }

  /**
   * The rows shown so far.
   */
  get count(): number {
    return this.#rows.length;
  }

  /**
   * Reads the next piece of the reply. The work is done in order, and `settle` waits for it.
   */
  feed(piece: string): void {
    for (const element of this.#scanner.feed(piece)) {
      this.#queue = this.#queue.then(() => this.#take(element)).catch((error: unknown) =>
        loggedFallback(error, undefined, "process")
      );
    }
  }

  /**
   * The rows so far as a finished round: each rationale that never arrived says so. Used when a pick
   * ends the reply early, so the round that holds the pick is whole.
   */
  closed(): { readonly variations: StoredRound["variations"]; readonly refused: string[] } {
    return {
      variations: this.#rows.map((row) =>
        row.rationale.why === RATIONALE_WORDS.pending
          ? { ...row, rationale: placeholderRationale(RATIONALE_WORDS.missing) }
          : row
      ),
      refused: [...this.#refused],
    };
  }

  /**
   * Waits until every row read so far has been stored.
   */
  async settle(): Promise<void> {
    await this.#queue;
  }

  async #take(element: ScannedElement): Promise<void> {
    if (element.list !== "variations" && element.list !== "rationales") return;
    let value: unknown;
    try {
      value = JSON.parse(element.text);
    } catch (error) {
      // A piece that is not JSON is left to the end, which judges the whole reply.
      if (!(error instanceof SyntaxError)) throw error;
      return;
    }
    const changed = element.list === "variations" ? this.#variation(value) : this.#rationale(value);
    if (changed) await this.#store();
  }

  #variation(value: unknown): boolean {
    // More variations than were asked for are not shown early, the end drops them.
    if (this.#places.length >= this.#options.expected) return false;
    const read = check(streamedVariationSchema, value, "variation");
    if (!read.ok) return false;
    const judged = judgeProposal(
      { ...read.value, rationale: placeholderRationale(RATIONALE_WORDS.pending) },
      this.#options.kit,
      this.#options.previewable,
      this.#memory,
    );
    const number = this.#places.length + 1;
    if (!judged.ok) {
      this.#places.push(null);
      this.#refused.push(`Variation ${number} was left out: it ${plainClause(judged.reason)}.`);
      return true;
    }
    this.#places.push(this.#rows.length);
    this.#rows.push(stored(judged.variation));
    return true;
  }

  #rationale(value: unknown): boolean {
    const place = this.#places[this.#rationales];
    this.#rationales += 1;
    const read = check(streamedRationaleSchema, value, "rationale");
    const row = place === null || place === undefined ? undefined : this.#rows[place];
    if (!read.ok || row === undefined || place === null || place === undefined) return false;
    this.#rows[place] = { ...row, rationale: read.value };
    return true;
  }

  async #store(): Promise<void> {
    if (this.#rows.length === 0) return;
    const round = this.#options.round([...this.#rows], [...this.#refused]);
    await this.#options.store.append(this.#options.threadId, {
      kind: "rows",
      round: round.round,
      // A variation the checks left out is not on the way any more.
      index: Math.max(this.#options.expected - this.#refused.length, this.#rows.length),
      stored: round,
    });
    await this.#options.shown(this.#rows.length);
  }
}

/**
 * A judged variation as the store keeps it.
 */
function stored(variation: JudgedVariation): StoredRound["variations"][number] {
  const { title, reason, rationale, props, rules } = variation;
  return {
    title,
    ...(reason === undefined ? {} : { reason }),
    rationale,
    props: [...props],
    rules: [...rules],
  };
}
