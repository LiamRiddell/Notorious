/**
 * Label files and the derived pointer table (assetLabels.ts, assetReferences.ts, #1664): a label
 * reads back cleaned, a hostile file is refused by name, and the table answers which blocks point
 * at an asset, follows a block's change and a board's removal, and never keeps a forged pointer.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  AssetLabelError,
  AssetReferences,
  decodeLabel,
  encodeLabel,
  MAX_BLOCK_POINTERS,
  MAX_LABEL_BYTES,
  MAX_LABEL_NAME,
  pointersOfBlock,
} from "../module.ts";

const ASSET = "01JB8Q00000000000000000A01";
const SECOND = "01JB8Q00000000000000000A02";
const BOARD = "01JB8Q00000000000000000B01";
const OTHER_BOARD = "01JB8Q00000000000000000B02";

Deno.test("labels: a label reads back as written", () => {
  const label = { name: "Holiday.png", title: "The beach", source: "https://example.com/a" };
  assertEquals(decodeLabel(encodeLabel(label)), label);
});

Deno.test("labels: hidden characters go, long names are cut, and an empty name has one", () => {
  const read = decodeLabel(encodeLabel({ name: `a‮b${"c".repeat(1_000)}` }));
  assertEquals(read.name.length, MAX_LABEL_NAME);
  assert(!read.name.includes("‮"));
  assertEquals(decodeLabel(encodeLabel({ name: "​" })).name, "Untitled file");
});

Deno.test("labels: a hostile file is refused by name", () => {
  const encoder = new TextEncoder();
  const cases = [
    new Uint8Array(MAX_LABEL_BYTES + 1),
    new Uint8Array([0xff, 0xfe, 0x00]),
    encoder.encode("[1,2]"),
    encoder.encode('{"format":2,"name":"x"}'),
    encoder.encode('{"format":1}'),
    encoder.encode('{"format":1,"name":5}'),
    encoder.encode("null"),
  ];
  for (const bytes of cases) assertThrows(() => decodeLabel(bytes), AssetLabelError);
});

Deno.test("labels: prototype words as fields leave the prototype alone", async () => {
  await expectPrototypeUntouched(() => {
    const read = decodeLabel(
      new TextEncoder().encode('{"format":1,"name":"x","__proto__":{"polluted":true}}'),
    );
    assertEquals(read, { name: "x" });
  });
});

Deno.test("references: a block's content, picture and row files are its pointers", () => {
  const block = {
    content: { asset: ASSET },
    image: { asset: "a".repeat(64) + ".png" },
    table: { rows: [{ files: [{ asset: SECOND }, { asset: ASSET }, { asset: "../x" }] }] },
  };
  assertEquals(pointersOfBlock(block), [ASSET, SECOND]);
  assertEquals(pointersOfBlock(null), []);
  assertEquals(pointersOfBlock({ content: "not a pointer" }), []);
});

Deno.test("references: a picture or a row's file named as `<id>.<extension>` points at the id (ADR-0486)", () => {
  const files = [
    { asset: `${SECOND}.pdf` },
    // The same asset named again, a legacy blob name and every malformed spelling name none.
    { asset: `${ASSET}.png` },
    { asset: `${"a".repeat(64)}.pdf` },
    { asset: `${SECOND.toLowerCase()}.pdf` },
    { asset: `${ASSET}x.png` },
    { asset: `${ASSET}.` },
    { asset: `${ASSET.slice(1)}.png` },
    { asset: `../${ASSET}.png` },
    { asset: `${ASSET}/..` },
  ];
  const block = { image: { asset: `${ASSET}.png` }, table: { rows: [{ files }] } };
  assertEquals(pointersOfBlock(block), [ASSET, SECOND]);
});

Deno.test("references: a flood of row files keeps at most the block limit", () => {
  const files = Array.from(
    { length: 5_000 },
    (_, index) => ({ asset: `01JB8Q${String(index).padStart(20, "0")}` }),
  );
  assertEquals(pointersOfBlock({ table: { rows: [{ files }] } }).length, MAX_BLOCK_POINTERS);
});

Deno.test("references: the table answers blocks and boards, and follows changes", () => {
  const table = new AssetReferences();
  table.setBoard(BOARD, [
    { block: "b2", assets: [ASSET] },
    { block: "b1", assets: [ASSET, SECOND] },
  ]);
  table.setBlock(OTHER_BOARD, { block: "x", assets: [ASSET] });
  assertEquals(table.blocksOf(ASSET), [
    { board: BOARD, block: "b1" },
    { board: BOARD, block: "b2" },
    { board: OTHER_BOARD, block: "x" },
  ]);
  assertEquals(table.boardsOf(ASSET), [BOARD, OTHER_BOARD]);
  assert(table.reachable(SECOND, new Set([BOARD])));
  assert(!table.reachable(SECOND, new Set([OTHER_BOARD])));
  // A block that no longer points at an asset lets it go; a removed board takes its blocks.
  table.setBlock(BOARD, { block: "b1", assets: [] });
  assert(table.unreferenced(SECOND));
  table.forgetBoard(BOARD);
  assertEquals(table.blocksOf(ASSET), [{ board: OTHER_BOARD, block: "x" }]);
  table.forgetBoard(OTHER_BOARD);
  assert(table.unreferenced(ASSET));
  assert(!table.reachable(ASSET, "all"));
});

Deno.test("references: forged ids and prototype words are never kept", async () => {
  await expectPrototypeUntouched(() => {
    const table = new AssetReferences();
    table.setBoard(BOARD, [{ block: "b", assets: [...PROTOTYPE_WORDS, "../../x"] }]);
    for (const word of PROTOTYPE_WORDS) assertEquals(table.blocksOf(word), []);
  });
});
