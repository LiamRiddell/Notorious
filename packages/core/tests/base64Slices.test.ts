/**
 * @module
 * Base64 in slices on the core's thread (#1985): the same bytes and text as the whole-piece
 * functions around every slice edge, the thread given back between slices and never after the last,
 * and text that is not base64 refused as `decodeBase64` refuses it.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { decodeBase64, encodeBase64 } from "@std/encoding";
import {
  decodeBase64Sliced,
  encodeBase64Sliced,
  SLICE_BYTES,
  SLICE_CHARACTERS,
} from "../src/base64Slices.ts";

/**
 * Bytes of `length`, each a function of its place, so a slice put in the wrong place shows.
 */
function patterned(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, at) => (at * 31 + (at >> 8)) & 255);
}

Deno.test("core base64 slices: bytes and text agree with the whole-piece forms around every slice edge", async () => {
  const lengths = [0, 1, 2, 3, SLICE_BYTES - 1, SLICE_BYTES, SLICE_BYTES + 1, SLICE_BYTES * 3 + 2];
  for (const length of lengths) {
    const bytes = patterned(length);
    const text = await encodeBase64Sliced(bytes);
    assertEquals(text, encodeBase64(bytes), `${length} bytes as text`);
    assertEquals(await decodeBase64Sliced(text), bytes, `${length} bytes read back`);
  }
});

Deno.test("core base64 slices: the thread is given back between slices, never after the last", async () => {
  let turns = 0;
  const yielding = () => Promise.resolve().then(() => void turns++);
  const bytes = patterned(SLICE_BYTES * 3 + 5);
  const text = await encodeBase64Sliced(bytes, yielding);
  assertEquals(turns, 3);
  turns = 0;
  assertEquals(await decodeBase64Sliced(text, yielding), bytes);
  assertEquals(turns, 3);
  turns = 0;
  await encodeBase64Sliced(patterned(10), yielding);
  assertEquals(turns, 0);
});

Deno.test("core base64 slices: text that is not base64 is refused, in the first slice or the last", async () => {
  const text = await encodeBase64Sliced(patterned(SLICE_BYTES * 2));
  const bad = [
    "!!!!",
    "a",
    `${text.slice(0, 10)}*${text.slice(11)}`,
    `${text.slice(0, SLICE_CHARACTERS + 4)}$${text.slice(SLICE_CHARACTERS + 5)}`,
    `${text} `,
  ];
  for (const each of bad) {
    await assertRejects(() => decodeBase64Sliced(each), Error, undefined, each.slice(0, 12));
    assertThrows(() => decodeBase64(each));
  }
});
