/**
 * @module
 * Bytes as base64 and back, as pictures cross the bridge to the core (ADR-0117): the standard
 * alphabet with its padding. Bytes are turned into text a block at a time, so a 30 MB picture
 * never builds one argument list longer than the engine takes.
 *
 * A picture or a file can be 30 MB or more, and turning it into text takes about a second in one
 * piece, a second in which a key pressed in a note is not drawn (`canvas.keystroke`, 16 ms). The
 * `Sliced` forms do the same work in slices of about 100 KB, a few milliseconds each, and give the
 * page back between them, so typing goes on while a picture is stored or drawn (#1985).
 */
import { ignoreExpected } from "@notorious/validation/errors";

/**
 * How many bytes are turned into characters at a time.
 */
const BLOCK = 0x8000;

/**
 * Bytes as base64.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += BLOCK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + BLOCK));
  }
  return btoa(binary);
}

/**
 * The bytes base64 text holds, or null for text that is not base64.
 */
export function base64ToBytes(text: string): Uint8Array | null {
  let binary: string;
  try {
    binary = atob(text);
  } catch (error) {
    // atob refuses text outside the base64 alphabet, or with bad padding, with a DOMException.
    ignoreExpected(error, DOMException);
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * How many bytes a slice turns into text: a multiple of three, so no slice ends inside a group, and
 * small enough that one slice takes about 4 ms (measured on a 30 MB picture, #1985).
 */
export const BASE64_SLICE_BYTES = 98_304;

/**
 * How many characters of base64 text a slice turns into bytes: four for every three bytes.
 */
export const BASE64_SLICE_CHARACTERS = (BASE64_SLICE_BYTES / 3) * 4;

/**
 * Gives the page back for a turn, so what is waiting (a key, a frame) runs before the next slice.
 */
export function yieldToPage(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Bytes as base64, in slices that give the page back between them: the same text as
 * `bytesToBase64`, with no slice longer than a few milliseconds.
 */
export async function bytesToBase64Sliced(
  bytes: Uint8Array,
  yielding: () => Promise<void> = yieldToPage,
): Promise<string> {
  const pieces: string[] = [];
  for (let start = 0; start < bytes.length; start += BASE64_SLICE_BYTES) {
    pieces.push(bytesToBase64(bytes.subarray(start, start + BASE64_SLICE_BYTES)));
    if (start + BASE64_SLICE_BYTES < bytes.length) await yielding();
  }
  return pieces.join("");
}

/**
 * The bytes base64 text holds, in slices that give the page back between them, or null for text
 * that is not base64: the same answer as `base64ToBytes`, with no slice longer than a few
 * milliseconds. Text whose length is not a multiple of four is refused, as `atob` refuses it.
 */
export async function base64ToBytesSliced(
  text: string,
  yielding: () => Promise<void> = yieldToPage,
): Promise<Uint8Array | null> {
  if (text.length % 4 !== 0) return null;
  const pieces: Uint8Array[] = [];
  let length = 0;
  for (let start = 0; start < text.length; start += BASE64_SLICE_CHARACTERS) {
    const piece = base64ToBytes(text.slice(start, start + BASE64_SLICE_CHARACTERS));
    // Padding is only at the very end: a slice that ends in it is the last.
    if (piece === null) return null;
    pieces.push(piece);
    length += piece.length;
    if (start + BASE64_SLICE_CHARACTERS < text.length) await yielding();
  }
  const bytes = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    bytes.set(piece, at);
    at += piece.length;
  }
  return bytes;
}
