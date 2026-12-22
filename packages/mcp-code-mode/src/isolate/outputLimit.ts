/**
 * @module
 * A script's output as the isolate keeps it (ADR-0413, H2 of the Code Mode security review): the
 * lines cut at the run's limit, with what they left out counted, and posted to the loader in
 * batches, never a message for each `console.log`. Once the room is spent nothing more is posted:
 * the lines left out are only counted, and the count goes with the run's end. A script that logs
 * in a loop therefore costs the core's main thread a few messages, not one for every call.
 */

import { cutText } from "./cutText.ts";

/**
 * The most characters of output held before they are posted.
 */
export const OUTPUT_BATCH_CHARACTERS = 4_096;

/**
 * The most lines held before they are posted.
 */
export const OUTPUT_BATCH_LINES = 256;

/**
 * Where a batch goes: its lines, and how many characters were left out so far.
 */
export type PostOutput = (lines: readonly string[], omitted: number) => void;

/**
 * One run's output.
 */
export class OutputLimit {
  #room: number;
  #omitted = 0;
  #held: string[] = [];
  #heldCharacters = 0;
  readonly #post: PostOutput;

  /**
   * Output of at most `limit` characters, its batches handed to `post`.
   */
  constructor(limit: number, post: PostOutput) {
    this.#room = Math.max(0, limit);
    this.#post = post;
  }

  /**
   * How many characters were left out so far.
   */
  get omitted(): number {
    return this.#omitted;
  }

  /**
   * Keeps one line, cut to the room left, and counts what does not fit. Past the room a line is
   * only counted. A full batch is posted.
   */
  line(text: string): void {
    if (this.#room <= 0) {
      this.#omitted += text.length;
      return;
    }
    const kept = cutText(text, this.#room);
    this.#omitted += text.length - kept.length;
    // Each line costs its line break as well, so the joined output stays within the limit.
    this.#room -= kept.length + 1;
    this.#held.push(kept);
    this.#heldCharacters += kept.length;
    if (
      this.#heldCharacters >= OUTPUT_BATCH_CHARACTERS || this.#held.length >= OUTPUT_BATCH_LINES
    ) {
      this.flush();
    }
  }

  /**
   * Posts the lines held, if any: before a binding call goes out and when the run ends, so the
   * loader reads the output in the order it was written.
   */
  flush(): void {
    if (this.#held.length === 0) return;
    const lines = this.#held;
    this.#held = [];
    this.#heldCharacters = 0;
    this.#post(lines, this.#omitted);
  }
}
