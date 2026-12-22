/**
 * @module
 * An asset's saved entries and a vault's versions file (ADR-0414 §8): each reads back as it was
 * written, one set of versions is always the same bytes, and anything that is not a whole file of
 * the format for the asset or vault asked for reads as none.
 */
import { assert, assertEquals } from "@std/assert";
import {
  type ContentSegment,
  decodeContentSegment,
  decodeVersions,
  encodeContentSegment,
  encodeVersions,
  ENTRY_KIND,
  isPlainSearchFile,
} from "../src/contentSegment.ts";
import { encodeSegment } from "../src/segment.ts";
import { BOARD_SCHEMA } from "@notorious/model";

const VAULT = "01JB8Q00000000000000000VAT";
const DATASET = "01JB8Q0000000000000000DATA";
const NOTES = "01JB8Q0000000000000000NTES";

const SEGMENT: ContentSegment = {
  asset: DATASET,
  version: "chunks.3f2a",
  entries: [
    { id: "r1", kind: ENTRY_KIND, words: ["harbor", "budget"], counts: [1, 2] },
    { id: "r2", kind: ENTRY_KIND, words: [], counts: [] },
    { id: "__proto__", kind: ENTRY_KIND, words: ["harbor"], counts: [1] },
  ],
  characters: [20, 0, 6],
};

/**
 * `bytes` with the header's JSON replaced by `edit` of it, framed again.
 */
function reframed(bytes: Uint8Array, edit: (header: Record<string, unknown>) => void): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const length = view.getUint32(8, true);
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + length)));
  assert(typeof parsed === "object" && parsed !== null);
  const header: Record<string, unknown> = { ...parsed };
  edit(header);
  const json = new TextEncoder().encode(JSON.stringify(header));
  const body = bytes.subarray(12 + length);
  const out = new Uint8Array(12 + json.length + body.length);
  out.set(bytes.subarray(0, 8));
  new DataView(out.buffer).setUint32(8, json.length, true);
  out.set(json, 12);
  out.set(body, 12 + json.length);
  return out;
}

Deno.test("content segment: an asset's entries read back as they were written", () => {
  assertEquals(decodeContentSegment(encodeContentSegment(SEGMENT), DATASET), SEGMENT);
  const empty: ContentSegment = { ...SEGMENT, entries: [], characters: [] };
  assertEquals(decodeContentSegment(encodeContentSegment(empty), DATASET), empty);
});

Deno.test("content segment: a file for another asset, damaged or cut short reads as none", () => {
  const bytes = encodeContentSegment(SEGMENT);
  assertEquals(decodeContentSegment(bytes, NOTES), null);
  assertEquals(decodeContentSegment(bytes.subarray(0, bytes.length - 4), DATASET), null);
  assertEquals(decodeContentSegment(bytes.subarray(0, 11), DATASET), null);
  assertEquals(decodeContentSegment(new Uint8Array(0), DATASET), null);
  const odd = bytes.slice();
  odd[0] = 0x41;
  assertEquals(decodeContentSegment(odd, DATASET), null);
  // A header that disagrees with itself or with its entries is refused whole.
  const edits: ((header: Record<string, unknown>) => void)[] = [
    (header) => (header["characters"] = [1]),
    (header) => (header["keys"] = ["r1", "r1", "r3"]),
    (header) => (header["keys"] = ["r1", "../escape", "r3"]),
    (header) => (header["version"] = "has space"),
    (header) => (header["format"] = 2),
    (header) => (header["extra"] = true),
    (header) => (header["words"] = []),
  ];
  for (const edit of edits) {
    assertEquals(decodeContentSegment(reframed(bytes, edit), DATASET), null);
  }
});

Deno.test("content segment: a board's file is never read as an asset's, nor the other way", () => {
  const board = encodeSegment({
    board: DATASET,
    schema: BOARD_SCHEMA,
    version: {},
    tags: "[]",
    connectors: [],
    blocks: [],
  });
  assertEquals(decodeContentSegment(board, DATASET), null);
  assertEquals(decodeVersions(encodeContentSegment(SEGMENT), VAULT), null);
  for (const bytes of [board, encodeContentSegment(SEGMENT), encodeVersions(VAULT, new Map())]) {
    assert(isPlainSearchFile(bytes));
  }
  assertEquals(isPlainSearchFile(new Uint8Array([0x4e, 0x54])), false);
  assertEquals(isPlainSearchFile(new Uint8Array([1, 2, 3, 4, 5])), false);
});

Deno.test("content segment: one set of versions is always the same bytes", () => {
  const first = new Map([[NOTES, "blob.ab12"], [DATASET, "chunks.3f2a"]]);
  const second = new Map([[DATASET, "chunks.3f2a"], [NOTES, "blob.ab12"]]);
  assertEquals(encodeVersions(VAULT, first), encodeVersions(VAULT, second));
  assertEquals(decodeVersions(encodeVersions(VAULT, first), VAULT), first);
  assertEquals(decodeVersions(encodeVersions(VAULT, first), NOTES), null);
});

Deno.test("content segment: a versions file naming no asset, or a hostile one, reads as none", () => {
  const bytes = encodeVersions(VAULT, new Map([[DATASET, "v1"]]));
  const hostile: ((header: Record<string, unknown>) => void)[] = [
    (header) => (header["assets"] = { ["__proto__"]: "v1" }),
    (header) => (header["assets"] = { "lower-case": "v1" }),
    (header) => (header["assets"] = { [DATASET]: "" }),
    (header) => (header["assets"] = { [DATASET]: "x".repeat(257) }),
    (header) => (header["vault"] = "../.."),
  ];
  for (const edit of hostile) assertEquals(decodeVersions(reframed(bytes, edit), VAULT), null);
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "v1"), false);
});
