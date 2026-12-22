/**
 * @module
 * How the loader and its child process talk (ADR-0490): one JSON text a line over the child's
 * standard input and output. JSON writes every line break inside a string as `\n`, so a line
 * never holds a raw break and a message is exactly one line. The reader keeps at most one line's
 * worth of bytes: a line past `maxBytes` is refused as soon as it is that long, so a child that
 * never ends a line cannot grow the loader's memory.
 */
import { LimitExceededError } from "@notorious/validation/errors";

const LINE_BREAK = 0x0a;

/**
 * Turns the child's output into lines, each at most `maxBytes` long.
 */
export class LineReader {
  readonly #maxBytes: number;
  readonly #decoder = new TextDecoder();
  // The pieces of the line being read, kept as they came: joined once, when it ends, so a line of
  // many chunks costs one copy and not one for each (J3 of the security review).
  #pieces: Uint8Array[] = [];
  #pending = 0;

  /**
   * A reader that refuses a line longer than `maxBytes`.
   */
  constructor(maxBytes: number) {
    this.#maxBytes = Math.max(1, Math.floor(maxBytes));
  }

  /**
   * Takes the next bytes and answers the lines they complete, in order, without their breaks.
   * Throws a LimitExceededError (`codemode.message-size`) when a line, finished or not, is past
   * the limit.
   */
  push(chunk: Uint8Array): string[] {
    const lines: string[] = [];
    let start = 0;
    for (;;) {
      const at = chunk.indexOf(LINE_BREAK, start);
      if (at < 0) break;
      lines.push(this.#complete(chunk.subarray(start, at)));
      start = at + 1;
    }
    this.#keep(chunk.subarray(start));
    return lines;
  }

  /**
   * One finished line: the pending pieces and the part of the chunk before the break, joined.
   */
  #complete(tail: Uint8Array): string {
    const size = this.#pending + tail.length;
    if (size > this.#maxBytes) throw tooLarge(size, this.#maxBytes);
    const whole = new Uint8Array(size);
    let at = 0;
    for (const piece of this.#pieces) {
      whole.set(piece, at);
      at += piece.length;
    }
    whole.set(tail, at);
    this.#pieces = [];
    this.#pending = 0;
    return this.#decoder.decode(whole);
  }

  /**
   * Keeps the bytes after the last break for the next push, refusing a line already too long.
   * The bytes are copied, since the chunk's buffer may be reused by the stream.
   */
  #keep(rest: Uint8Array): void {
    if (rest.length === 0) return;
    const size = this.#pending + rest.length;
    if (size > this.#maxBytes) throw tooLarge(size, this.#maxBytes);
    this.#pieces.push(rest.slice());
    this.#pending = size;
  }
}

/**
 * The refusal of a line past the limit; its context holds only the two sizes.
 */
function tooLarge(size: number, limit: number): LimitExceededError {
  return new LimitExceededError({
    code: "codemode.message-size",
    message: "a message between the loader and a child process is longer than its limit",
    context: { bytes: size, limit },
  });
}

/**
 * The bytes of one message as a line: its JSON text and the break.
 */
export function lineOf(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${text}\n`);
}
