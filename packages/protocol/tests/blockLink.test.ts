/**
 * @module
 * The address of blocks on a board (#225, ADR-0118): written and read back exactly, at most 100
 * ids, and anything else refused: dot segments, extra parts, queries, look-alike characters,
 * another scheme, 10 KB of text, doubled ids and prototype words.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  BLOCK_LINK_MAX_IDS,
  BLOCK_LINK_MAX_LENGTH,
  formatBlockLink,
  formatBoardAddress,
  readBlockLink,
  readBoardAddress,
} from "../module.ts";

/**
 * A board id.
 */
const BOARD = "01JABCDEFGHJKMNPQRSTVWXYZ0";

Deno.test("block link: written and read back, one block or several", () => {
  const one = formatBlockLink(BOARD, ["n1"]);
  assertEquals(one, `notorious://boards/${BOARD}/blocks/n1`);
  assertEquals(readBlockLink(one), { board: BOARD, blocks: ["n1"] });
  const many = formatBlockLink(BOARD, ["n1", "s_2", "f-3", "n1"]);
  assertEquals(many, `notorious://boards/${BOARD}/blocks/n1,s_2,f-3`, "each id once");
  assertEquals(readBlockLink(` ${many}\n`), { board: BOARD, blocks: ["n1", "s_2", "f-3"] });
  // At most 100 ids: more are left off when written, and refused when read.
  const ids = Array.from({ length: 150 }, (_, at) => `b${at}`);
  const written = formatBlockLink(BOARD, ids) ?? "";
  assertEquals(readBlockLink(written)?.blocks.length, BLOCK_LINK_MAX_IDS);
  const longest = formatBlockLink(
    BOARD,
    Array.from({ length: 100 }, (_, at) => `${at}`.padEnd(64, "x")),
  );
  assertEquals((longest ?? "").length, BLOCK_LINK_MAX_LENGTH - 1);
  assertEquals(readBlockLink(longest)?.blocks.length, 100);
  assertEquals(readBlockLink(`notorious://boards/${BOARD}/blocks/${ids.join(",")}`), undefined);
});

Deno.test("hostile: anything that is not exactly a block link is refused", () => {
  const refused = [
    `notorious://boards/../blocks/n1`,
    `notorious://boards/${BOARD}/../blocks/n1`,
    `notorious://boards/${BOARD}/blocks/`,
    `notorious://boards/${BOARD}/blocks/n1/`,
    `notorious://boards/${BOARD}/blocks/n1?x=1`,
    `notorious://boards/${BOARD}/blocks/n1#top`,
    `notorious://boards/${BOARD}/blocks/n1,,n2`,
    `notorious://boards/${BOARD}/blocks/n1,n1`,
    `notorious://boards/${BOARD}/blocks/n1/extra`,
    `notorious://boards/${BOARD}`,
    `notorious://boards/${BOARD.toLowerCase()}/blocks/n1`,
    `NOTORIOUS://boards/${BOARD}/blocks/n1`,
    `notorious://boards/${BOARD}/blocks/n${"ı"}`,
    `notorious://boards/${BOARD.replace("A", "А")}/blocks/n1`,
    `notorious:／／boards/${BOARD}/blocks/n1`,
    `javascript:alert(1)//notorious://boards/${BOARD}/blocks/n1`,
    `https://boards/${BOARD}/blocks/n1`,
    `notorious://boards/${BOARD}/blocks/${"a".repeat(65)}`,
    `notorious://boards/${BOARD}/blocks/${"n1,".repeat(3_400)}n1`,
    "x".repeat(10_000),
    "",
    ...PROTOTYPE_WORDS,
  ];
  for (const text of refused) assertEquals(readBlockLink(text), undefined, text.slice(0, 80));
  for (const value of [undefined, null, 5, {}, [BOARD]]) {
    assertEquals(readBlockLink(value), undefined);
  }
  // Writing refuses a board or an id that is not one.
  assertEquals(formatBlockLink("../x", ["n1"]), undefined);
  assertEquals(formatBlockLink(BOARD, []), undefined);
  assertEquals(formatBlockLink(BOARD, ["n1", "a/b"]), undefined);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(readBlockLink(formatBlockLink(BOARD, [word])), { board: BOARD, blocks: [word] });
  }
});

Deno.test("formatBoardAddress: a board's own address reads back to the same board", () => {
  const board = "01JABCDEFGHJKMNPQRSTVWXYZ0";
  const address = formatBoardAddress(board);
  assertEquals(address, `notorious://boards/${board}`);
  assertEquals(readBoardAddress(address), board);
  // A board address is never a block link.
  assertEquals(readBlockLink(address), undefined);
});

Deno.test("formatBoardAddress: anything that is not a board id writes no address", () => {
  const hostile = [
    "",
    "short",
    "01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/a",
    "01JABCDEFGHJKMNPQRSTVWXYZ0\n",
    "01JABCDEFGHJKMNPQRSTVWXYZ\u0430",
    "x".repeat(10_000),
    ...PROTOTYPE_WORDS,
  ];
  for (const board of hostile) assertEquals(formatBoardAddress(board), undefined, board);
});
