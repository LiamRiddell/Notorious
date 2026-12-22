/**
 * @module
 * The byte helpers: hex for every byte value, empty and huge input, views into a larger buffer,
 * and comparisons that differ anywhere or only in length.
 */
import { assert, assertEquals } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import { bytesToHex, sameBytes } from "../module.ts";

Deno.test("bytesToHex: two lower-case digits a byte, first byte first", () => {
  assertEquals(bytesToHex(new Uint8Array([0, 15, 255])), "000fff");
  assertEquals(bytesToHex(new Uint8Array([0xde, 0xad, 0xbe, 0xef])), "deadbeef");
  assertEquals(bytesToHex(new Uint8Array()), "");
});

Deno.test("bytesToHex: every byte value matches the platform's own hex", () => {
  const every = Uint8Array.from({ length: 256 }, (_unused, value) => value);
  const expected = Array.from(every, (byte) => byte.toString(16).padStart(2, "0")).join("");
  assertEquals(bytesToHex(every), expected);
});

Deno.test("bytesToHex: a view writes only its own bytes, not the buffer around it", () => {
  const buffer = new Uint8Array([1, 2, 3, 4, 5]);
  assertEquals(bytesToHex(buffer.subarray(1, 3)), "0203");
  assertEquals(bytesToHex(new Uint8Array(buffer.buffer, 4, 1)), "05");
});

Deno.test("bytesToHex: huge input and hostile text read as their bytes", () => {
  const huge = new Uint8Array(1_000_000).fill(0xab);
  const written = bytesToHex(huge);
  assertEquals(written.length, 2_000_000);
  assert(/^(?:ab)+$/.test(written));
  const encoder = new TextEncoder();
  for (const text of TEXT_EDGES) {
    const hex = bytesToHex(encoder.encode(text));
    assert(/^[0-9a-f]*$/.test(hex), JSON.stringify(text.slice(0, 20)));
    assertEquals(hex.length, encoder.encode(text).length * 2);
  }
});

Deno.test("sameBytes: equal arrays are the same, and any one byte apart is not", () => {
  assert(sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])));
  assert(sameBytes(new Uint8Array(), new Uint8Array()));
  assert(!sameBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])));
  assert(!sameBytes(new Uint8Array([0, 2, 3]), new Uint8Array([1, 2, 3])));
  const left = new Uint8Array(4096).fill(7);
  for (const at of [0, 1, 2047, 4095]) {
    const right = left.slice();
    right[at] = 8;
    assert(!sameBytes(left, right), String(at));
  }
});

Deno.test("sameBytes: a different length is never the same, even as a prefix", () => {
  assert(!sameBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 0])));
  assert(!sameBytes(new Uint8Array(), new Uint8Array([0])));
});

Deno.test("sameBytes: views compare their own bytes, and an array is the same as itself", () => {
  const buffer = new Uint8Array([9, 1, 2, 9, 1, 2]);
  assert(sameBytes(buffer.subarray(0, 3), buffer.subarray(3, 6)));
  assert(sameBytes(buffer, buffer));
});
