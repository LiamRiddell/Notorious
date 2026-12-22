/**
 * The derived pointer table in the search index (#1664, ADR-0435): a block that points at an
 * asset is found from the asset without opening its board, follows the block's changes and its
 * board's removal, survives a save and a read of the board's saved entries, and a segment whose
 * table is forged is refused whole.
 */
import { assertEquals } from "@std/assert";
import { BOARD_SCHEMA } from "@notorious/model";
import { decodeSegment, encodeSegment, SearchIndex } from "../module.ts";

const ASSET = "01JB8Q00000000000000000A01";
const BOARD = "01JB8Q00000000000000000B01";

Deno.test("asset places: a block's pointers are found from the asset", () => {
  const index = new SearchIndex();
  index.set({ id: "pic", board: BOARD, kind: "image", title: "", text: "beach", assets: [ASSET] });
  index.set({ id: "note", board: BOARD, kind: "note", title: "", text: "beach" });
  assertEquals(index.placesOf(ASSET), [{ board: BOARD, block: "pic" }]);
  // The asset id is never a word a query finds.
  assertEquals(index.search(ASSET.toLowerCase()).total, 0);
  index.set({ id: "pic", board: BOARD, kind: "image", title: "", text: "beach" });
  assertEquals(index.placesOf(ASSET), []);
  index.set({ id: "pic", board: BOARD, kind: "image", title: "", text: "", assets: [ASSET] });
  index.removeBoard(BOARD);
  assertEquals(index.placesOf(ASSET), []);
});

Deno.test("asset places: the table is saved with the board's entries and read back", () => {
  const index = new SearchIndex();
  index.set({ id: "pic", board: BOARD, kind: "image", title: "", text: "sea", assets: [ASSET] });
  const bytes = encodeSegment({
    board: BOARD,
    schema: BOARD_SCHEMA,
    version: { "1": 3 },
    tags: "[]",
    connectors: [],
    blocks: index.entriesOf(BOARD),
  });
  const segment = decodeSegment(bytes, BOARD);
  const fresh = new SearchIndex();
  for (const block of segment?.blocks ?? []) fresh.setEntries(BOARD, block);
  assertEquals(fresh.placesOf(ASSET), [{ board: BOARD, block: "pic" }]);
});

Deno.test("asset places: a segment with a forged pointer table is refused whole", () => {
  const good = encodeSegment({
    board: BOARD,
    schema: BOARD_SCHEMA,
    version: {},
    tags: "[]",
    connectors: [],
    blocks: [{ id: "pic", kind: "image", words: ["sea"], counts: [1], assets: [ASSET] }],
  });
  const text = new TextDecoder().decode(good);
  for (const forged of ['"../../etc"', '"__proto__"']) {
    const bad = new TextEncoder().encode(text.replace(`"${ASSET}"`, forged));
    // The header's length is unchanged only when the forged id is as long; either way it fails.
    assertEquals(decodeSegment(bad, BOARD), null);
  }
});
