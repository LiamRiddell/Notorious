/**
 * What a hosted content document has decoded (#1667): its import, then each root's share once it is
 * read, by an edit naming it or a view's window reading every root; roots its type does not declare,
 * hostile edit lists and odd sizes count nothing.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  DECODED_PER_STATE_BYTE,
  DecodedBytes,
  IMPORTED_PER_STATE_BYTE,
} from "../src/decodedBytes.ts";

const STATE = 1_000_000;

Deno.test("decoded bytes: the import, then each root's share as it is read", () => {
  const decoded = new DecodedBytes(STATE, ["title", "cells", "items", "outline"]);
  assertEquals(decoded.bytes, STATE * IMPORTED_PER_STATE_BYTE);
  decoded.edited([{ operation: "set", root: "cells", key: "a", value: "b" }]);
  const share = STATE * (DECODED_PER_STATE_BYTE - IMPORTED_PER_STATE_BYTE) / 4;
  assertEquals(decoded.bytes, STATE * IMPORTED_PER_STATE_BYTE + share);
  // A root read again counts once.
  decoded.read("cells");
  assertEquals(decoded.bytes, STATE * IMPORTED_PER_STATE_BYTE + share);
  decoded.readAll();
  assertEquals(decoded.bytes, STATE * DECODED_PER_STATE_BYTE);
});

Deno.test("decoded bytes: undeclared roots, hostile edits and odd sizes count nothing", () => {
  const decoded = new DecodedBytes(STATE, ["cells"]);
  for (const word of PROTOTYPE_WORDS) decoded.read(word);
  decoded.edited("not a list");
  decoded.edited([null, 7, "cells", { root: 42 }, { root: "elsewhere" }]);
  assertEquals(decoded.bytes, STATE * IMPORTED_PER_STATE_BYTE);
  for (const size of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(new DecodedBytes(size, ["cells"]).bytes, 0, String(size));
  }
  // A type with no roots counts its import alone, however it is read.
  const bare = new DecodedBytes(STATE, []);
  bare.readAll();
  assertEquals(bare.bytes, STATE * IMPORTED_PER_STATE_BYTE);
});
