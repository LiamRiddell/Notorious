/**
 * @module
 * Base64 in slices, for the files that cross the core as text (#1985): a picture or a row's file
 * can be 30 MB, and turning 40 MB of text into bytes (or back) in one piece holds the core's thread
 * for 50 to 100 ms, in which a keystroke of a note being typed waits. The same work in slices of
 * about 96 KB, a few milliseconds each, gives the thread back between them so edits go on while a
 * picture is stored or read.
 */
import { decodeBase64, encodeBase64 } from "@std/encoding";
import { yieldToEventLoop } from "@notorious/common";

/**
 * How many bytes a slice holds: a multiple of three, so no slice ends inside a base64 group.
 */
export const SLICE_BYTES = 98_304;

/**
 * How many characters of base64 text a slice holds: four for every three bytes.
 */
export const SLICE_CHARACTERS = (SLICE_BYTES / 3) * 4;

/**
 * Gives the thread back for a turn, so what is waiting runs before the next slice.
 */
export function yieldTurn(): Promise<void> {
  return yieldToEventLoop();
}

/**
 * The bytes base64 `text` holds, a slice at a time. Text that is not base64 throws as
 * `decodeBase64` does; the schema that reads a request has refused it before it gets here.
 */
export async function decodeBase64Sliced(
  text: string,
  yielding: () => Promise<void> = yieldTurn,
): Promise<Uint8Array> {
  const pieces: Uint8Array[] = [];
  let length = 0;
  for (let start = 0; start < text.length; start += SLICE_CHARACTERS) {
    const piece = decodeBase64(text.slice(start, start + SLICE_CHARACTERS));
    pieces.push(piece);
    length += piece.length;
    if (start + SLICE_CHARACTERS < text.length) await yielding();
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return bytes;
}

/**
 * `bytes` as base64 text, a slice at a time.
 */
export async function encodeBase64Sliced(
  bytes: Uint8Array,
  yielding: () => Promise<void> = yieldTurn,
): Promise<string> {
  const pieces: string[] = [];
  for (let start = 0; start < bytes.length; start += SLICE_BYTES) {
    pieces.push(encodeBase64(bytes.subarray(start, start + SLICE_BYTES)));
    if (start + SLICE_BYTES < bytes.length) await yielding();
  }
  return pieces.join("");
}
