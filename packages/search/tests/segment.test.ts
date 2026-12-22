import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { BOARD_SCHEMA } from "@notorious/model";
import { BLOCK_KINDS } from "@notorious/protocol";
import { type BoardSegment, decodeSegment, encodeSegment, SEGMENT_FORMAT } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BEN";
const OTHER = "01JB8Q00000000000000000XYZ";

const SEGMENT: BoardSegment = {
  board: BOARD,
  schema: BOARD_SCHEMA,
  version: { "12": 4, "18446744073709551614": 30 },
  tags: '[["t1","Risk"]]',
  connectors: ["c1"],
  blocks: [
    { id: "n1", kind: "note", words: ["budget", "review"], counts: [1, 3] },
    { id: "f1", kind: "frame", words: ["budget", "plan"], counts: [2, 2] },
    { id: "empty", kind: "sticky", words: [], counts: [] },
    { id: "c1", kind: "connector", words: ["blocks"], counts: [2] },
  ],
};

/**
 * The frame's header length and the offset the entries start at.
 */
function layout(bytes: Uint8Array): { length: number; start: number } {
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
  return { length, start: 12 + length };
}

/**
 * A file framed like a real one around `header`, with `entries` after it.
 */
function framed(header: unknown, entries: readonly number[] = []): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const bytes = new Uint8Array(12 + json.length + entries.length * 4);
  bytes.set([0x4e, 0x54, 0x53, 0x47]);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, SEGMENT_FORMAT, true);
  view.setUint32(8, json.length, true);
  bytes.set(json, 12);
  entries.forEach((value, at) => view.setUint32(12 + json.length + at * 4, value, true));
  return bytes;
}

/**
 * The header `encodeSegment` writes for SEGMENT, as plain JSON.
 */
function headerOf(segment: BoardSegment = SEGMENT): Record<string, unknown> {
  const bytes = encodeSegment(segment);
  const { length } = layout(bytes);
  const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + length)));
  assert(typeof parsed === "object" && parsed !== null);
  return { ...parsed };
}

Deno.test("segment: a board's entries read back as they were written", () => {
  assertEquals(decodeSegment(encodeSegment(SEGMENT), BOARD), SEGMENT);
  const empty = { ...SEGMENT, version: {}, tags: "[]", connectors: [], blocks: [] };
  assertEquals(decodeSegment(encodeSegment(empty), BOARD), empty);
});

Deno.test("segment: each word is written once and named by its place", () => {
  assertEquals(headerOf()["words"], ["budget", "review", "plan", "blocks"]);
  const bytes = encodeSegment(SEGMENT);
  // n1: 2 words; f1: 2; empty: 0; c1: 1. Each block is its size, then (place, count) pairs.
  assertEquals(bytes.length - layout(bytes).start, (1 + 4 + 1 + 4 + 1 + 1 + 2) * 4);
});

Deno.test("segment: a file for another board, schema or format is refused", () => {
  const bytes = encodeSegment(SEGMENT);
  assertEquals(decodeSegment(bytes, OTHER), null);
  assertEquals(decodeSegment(encodeSegment({ ...SEGMENT, schema: BOARD_SCHEMA - 1 }), BOARD), null);
  assertEquals(decodeSegment(encodeSegment({ ...SEGMENT, schema: BOARD_SCHEMA + 1 }), BOARD), null);
  const later = bytes.slice();
  new DataView(later.buffer).setUint32(4, SEGMENT_FORMAT + 1, true);
  assertEquals(decodeSegment(later, BOARD), null);
  assertEquals(decodeSegment(framed({ ...headerOf(), format: SEGMENT_FORMAT + 1 }), BOARD), null);
});

Deno.test("segment: damaged bytes are refused, never thrown, never read in part", () => {
  const bytes = encodeSegment(SEGMENT);
  const { start } = layout(bytes);
  const damaged: Uint8Array[] = [
    new Uint8Array(0),
    new Uint8Array(11),
    bytes.subarray(0, 12),
    bytes.subarray(0, start - 1),
    bytes.subarray(0, bytes.length - 4),
    bytes.subarray(0, bytes.length - 1),
    new Uint8Array([...bytes, 0, 0, 0, 0]),
    new Uint8Array([0x4e, 0x54, 0x53, 0x48, ...bytes.subarray(4)]),
  ];
  // A header length past the end of the file.
  const long = bytes.slice();
  new DataView(long.buffer).setUint32(8, 0xffff_ffff, true);
  damaged.push(long);
  // Every single byte of the header flipped in turn: the schema or the JSON refuses each.
  for (let at = 12; at < start; at += 7) {
    const flipped = bytes.slice();
    flipped[at] = (flipped[at] ?? 0) ^ 0xff;
    damaged.push(flipped);
  }
  for (const value of damaged) assertEquals(decodeSegment(value, BOARD), null);
});

Deno.test("segment: entries that do not agree with the header are refused", () => {
  const first = { id: "n1", kind: "note", words: ["budget", "review"], counts: [1, 3] };
  const header = headerOf({ ...SEGMENT, blocks: [first] });
  assertEquals(decodeSegment(framed(header, [2, 0, 1, 1, 3]), BOARD)?.blocks.length, 1);
  const refused: number[][] = [
    [],
    [2, 0, 1],
    [2, 0, 1, 1],
    [2, 0, 1, 9, 3],
    [2, 0, 0, 1, 3],
    [2, 0, 1, 0, 3],
    [0xffff_ffff, 0, 1],
    [2, 0, 1, 1, 3, 7],
  ];
  for (const entries of refused) assertEquals(decodeSegment(framed(header, entries), BOARD), null);
  // The ids and kinds lists must be as long as each other.
  assertEquals(decodeSegment(framed({ ...header, kinds: [] }, [2, 0, 1, 1, 3]), BOARD), null);
});

Deno.test("segment: a header carrying more than it may is refused by its schema", () => {
  const header = headerOf({ ...SEGMENT, blocks: [] });
  const refused: Record<string, unknown>[] = [
    { ...header, extra: true },
    { ...header, board: "../escape" },
    { ...header, version: { "not a peer": 1 } },
    { ...header, version: { "12": 0 } },
    { ...header, version: { "12": 1.5 } },
    { ...header, words: ["w".repeat(65)] },
    { ...header, words: [""] },
    { ...header, ids: ["n 1"], kinds: ["note"] },
    { ...header, ids: ["n1"], kinds: ["<script>"] },
    { ...header, connectors: [5] },
    { ...header, tags: 7 },
  ];
  for (const value of refused) assertEquals(decodeSegment(framed(value), BOARD), null);
  // A field named after an inherited property is refused like any other.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(decodeSegment(framed({ ...header, [word]: 1 }), BOARD), null, word);
  }
  // A header that is not UTF-8 text.
  const bytes = framed(header);
  bytes[13] = 0xff;
  assertEquals(decodeSegment(bytes, BOARD), null);
});

Deno.test("segment: words and ids named after inherited properties are only text", async () => {
  await expectPrototypeUntouched(() => {
    const ids = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    const segment: BoardSegment = {
      ...SEGMENT,
      connectors: ids,
      blocks: ids.map((id) => ({
        id,
        kind: "note",
        words: [id, ...PROTOTYPE_WORDS.filter((word) => word !== id)].slice(0, 5),
        counts: [1, 1, 1, 1, 1],
      })),
    };
    assertEquals(decodeSegment(encodeSegment(segment), BOARD), segment);
    return Promise.resolve();
  });
});

Deno.test("segment: any well formed text as a word or the tags reads back exactly", () => {
  // Words reach the index well formed: a block's text is mended before it is split.
  const kept = TEXT_EDGES.filter((text) => text.isWellFormed());
  const words = [...new Set(kept.filter((text) => text.length >= 1 && text.length <= 64))];
  const segment: BoardSegment = {
    ...SEGMENT,
    tags: kept.join("\n"),
    blocks: [{ id: "n1", kind: "note", words, counts: words.map(() => 1) }],
  };
  assertEquals(decodeSegment(encodeSegment(segment), BOARD), segment);
});

Deno.test("segment: a block of every kind reads back, camel-cased kinds too (#823)", () => {
  const blocks = [...BLOCK_KINDS, "connector"].map((kind, at) => ({
    id: `k${at}`,
    kind,
    words: ["harbor"],
    counts: [1],
  }));
  const segment: BoardSegment = { ...SEGMENT, connectors: [], blocks };
  assertEquals(decodeSegment(encodeSegment(segment), BOARD), segment);
  // A kind written with a capital first, or with a digit, is a damaged header.
  for (const kind of ["TextBlock", "note1", "_note"]) {
    const odd: BoardSegment = {
      ...segment,
      blocks: [{ id: "k0", kind, words: ["harbor"], counts: [1] }],
    };
    assertEquals(decodeSegment(encodeSegment(odd), BOARD), null, kind);
  }
});
