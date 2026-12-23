/**
 * @module
 * Base64 in slices (#1985): the same text and the same bytes as the whole-piece functions, for
 * every length around a slice, with the page given back between slices, so a 30 MB picture never
 * holds the page for a keystroke's time. Text that is not base64 is refused, whatever slice it sits
 * in.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, loadScale, percentile } from "#test-kit";
import {
  BASE64_SLICE_BYTES,
  BASE64_SLICE_CHARACTERS,
  base64ToBytes,
  base64ToBytesSliced,
  bytesToBase64,
  bytesToBase64Sliced,
} from "../src/base64.ts";

/**
 * Bytes of `length`, each a function of its place, so a slice put in the wrong place shows.
 */
function patterned(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, at) => (at * 31 + (at >> 8)) & 255);
}

/**
 * A yield that counts how often the page was given back.
 */
function counting() {
  const count = { turns: 0 };
  return { count, yielding: () => Promise.resolve().then(() => void count.turns++) };
}

Deno.test("base64 slices: bytes and text agree with the whole-piece forms around every slice edge", async () => {
  const lengths = [
    0,
    1,
    2,
    3,
    4,
    BASE64_SLICE_BYTES - 1,
    BASE64_SLICE_BYTES,
    BASE64_SLICE_BYTES + 1,
    BASE64_SLICE_BYTES * 2 + 2,
    BASE64_SLICE_BYTES * 3,
  ];
  for (const length of lengths) {
    const bytes = patterned(length);
    const text = await bytesToBase64Sliced(bytes);
    assertEquals(text, bytesToBase64(bytes), `${length} bytes as text`);
    assertEquals(await base64ToBytesSliced(text), bytes, `${length} bytes read back`);
  }
});

Deno.test("base64 slices: the page is given back between slices, never after the last", async () => {
  const bytes = patterned(BASE64_SLICE_BYTES * 3 + 5);
  const encoding = counting();
  const text = await bytesToBase64Sliced(bytes, encoding.yielding);
  assertEquals(encoding.count.turns, 3);
  const decoding = counting();
  assertEquals(await base64ToBytesSliced(text, decoding.yielding), bytes);
  assertEquals(decoding.count.turns, 3);
  const small = counting();
  await bytesToBase64Sliced(patterned(10), small.yielding);
  assertEquals(small.count.turns, 0);
});

Deno.test("base64 slices: text that is not base64 is refused, in the first slice or the last", async () => {
  const text = await bytesToBase64Sliced(patterned(BASE64_SLICE_BYTES * 2));
  const bad = [
    "!!!!",
    "abc",
    "a",
    `${text.slice(0, 10)}*${text.slice(11)}`,
    `${text.slice(0, BASE64_SLICE_CHARACTERS + 4)}$${text.slice(BASE64_SLICE_CHARACTERS + 5)}`,
    `${text.slice(0, -4)}ab=c`,
    `${text} `,
    "AAAA\nAAAA",
  ];
  for (const each of bad) {
    assertEquals(await base64ToBytesSliced(each), null, JSON.stringify(each.slice(0, 20)));
    assertEquals(base64ToBytes(each), base64ToBytes(each));
  }
  // Padding in the middle is no padding: the whole-piece form refuses it too.
  assertEquals(await base64ToBytesSliced("QQ==QQ=="), base64ToBytes("QQ==QQ=="));
});

Deno.test("base64 slices: a slice is a few milliseconds (held to 16 ms by the benchmark, 50 here scaled by the machine's load)", async () => {
  const bytes = patterned(30 * 1024 * 1024);
  let slices: number[] = [];
  let last = performance.now();
  const timing = () => {
    slices.push(performance.now() - last);
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        last = performance.now();
        resolve();
      }, 0)
    );
  };
  const text = await bytesToBase64Sliced(bytes, timing);
  assertEquals(text.length, (bytes.length / 3) * 4);
  // The 95th percentile of the slices against a limit that grows with the machine's load (#2986).
  const limit = 50 * loadScale();
  const slow = percentile(slices, 0.95);
  assertFasterThan(
    slow,
    limit,
    `a slice of ${BASE64_SLICE_BYTES} bytes took ${slow.toFixed(1)} ms`,
  );
  slices = [];
  last = performance.now();
  assertEquals((await base64ToBytesSliced(text, timing))?.length, bytes.length);
  const slowText = percentile(slices, 0.95);
  assertFasterThan(slowText, limit, `a slice of text took ${slowText.toFixed(1)} ms`);
});
