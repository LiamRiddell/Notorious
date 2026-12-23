/**
 * A board written before `boxes` (#2111) opens whole with today's code (ADR-0454, parity_21): it
 * kept each block's box on the block's own map, and opening it fills `boxes` from those numbers
 * once, as the board's schema step 2 to 3, saved like any edit. Every block keeps its place, size
 * and text; the next open finds nothing to do; a box already in `boxes`, a box for a block no
 * longer there and a hostile number are kept as they are; a box that disagrees with the block's own
 * numbers loses to them (parity_23).
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  BOARD_SCHEMA,
  documentFromRoots,
  type GoldenJson,
  type GoldenRoots,
  readSchema,
} from "@notorious/model";
import type { VaultStorage } from "@notorious/storage";
import { boardFolder, createVault, DocumentStore, openBoard } from "../module.ts";
import { removeWithRetry } from "#test-kit";

const BOARD = "01JB8Q0000000000000000000A";
const OLD_DEVICE = "01JB8Q00000000000000000AAA";
const THIS_DEVICE = "01JB8Q00000000000000000BBB";

/**
 * Stickies, notes, a frame, a text block, a shape and a link card as a build before #2111 kept them: the box on each block's own map.
 */
const BLOCKS: Record<string, Record<string, GoldenJson>> = {
  f1: { kind: "frame", x: -40, y: -40, w: 1400, h: 900, z: "a0", title: "Week one" },
  s1: { kind: "sticky", x: 0, y: 0, w: 220, h: 220, z: "a1", text: { $text: "Book the ryokan" } },
  s2: { kind: "sticky", x: 260, y: 0, w: 220, h: 220, z: "a2", text: { $text: "Pack light" } },
  n1: {
    kind: "note",
    x: 520,
    y: 0,
    w: 320,
    h: 180,
    z: "a3",
    title: "Budget",
    text: { $text: "2,000" },
  },
  n2: {
    kind: "note",
    x: 0,
    y: 300,
    w: 320,
    h: 180,
    z: "a4",
    title: "Trains",
    text: { $text: "JR pass" },
  },
  t1: {
    kind: "textBlock",
    x: 400,
    y: 300,
    w: 300,
    h: 60,
    z: "a5",
    text: { $text: "Kyoto first" },
  },
  s3: { kind: "sticky", x: 800, y: 300, w: 220, h: 220, z: "a6", text: { $text: "Visa" } },
  sh1: { kind: "shape", x: 870, y: 819, w: 120, h: 120, z: "a7", text: { $text: "cd" } },
  l1: {
    kind: "linkCard",
    x: -361,
    y: 124,
    w: 322,
    h: 258,
    z: "a8",
    href: "https://example.com/",
    title: "Example",
  },
};

/**
 * The board before boxes: its meta and the blocks.
 */
const BEFORE_BOXES: GoldenRoots = { meta: { kind: "board", schema: 1 }, blocks: BLOCKS };

/**
 * Runs `run` with a vault holding `roots` as an earlier build's device saved them.
 */
async function withOldBoard(
  roots: GoldenRoots,
  run: (storage: VaultStorage) => Promise<void>,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-boxes-" });
  try {
    const { storage } = await createVault(join(base, "vault"));
    await DocumentStore.create(storage, boardFolder(BOARD), "board");
    const store = await DocumentStore.open(storage, boardFolder(BOARD), OLD_DEVICE);
    store.document.import(documentFromRoots(roots).exportSnapshot());
    await store.save();
    await run(storage);
  } finally {
    await removeWithRetry(base);
  }
}

Deno.test("boxes from each block's own map: a board from before boxes opens with every block in place", async () => {
  await withOldBoard(BEFORE_BOXES, async (storage) => {
    const opened = await openBoard(storage, BOARD, THIS_DEVICE);
    // Every step from schema 1 to the current one ran, whatever number later steps raise it to.
    assertEquals(opened.migrated, Array.from({ length: BOARD_SCHEMA - 1 }, (_, at) => at + 1));
    assertEquals(readSchema(opened.store.document), BOARD_SCHEMA);
    const blocks = opened.board.blocks();
    assertEquals(blocks.size, 9);
    for (
      const [id, fields] of Object.entries(
        BLOCKS,
      )
    ) {
      const block = blocks.get(id);
      assert(block !== undefined, id);
      assertEquals([block.x, block.y, block.w, block.h], [
        fields["x"],
        fields["y"],
        fields["w"],
        fields["h"],
      ], id);
    }
    assertEquals(blocks.get("s1")?.text, "Book the ryokan");
    assertEquals(blocks.get("n1")?.title, "Budget");
    assertEquals(blocks.get("sh1")?.text, "cd");
    assertEquals(blocks.get("l1")?.href, "https://example.com/");
    // Saved like any edit: the next open, on any device, finds nothing to do and the same board.
    assertEquals(opened.store.dirty, false);
    const again = await openBoard(storage, BOARD, OLD_DEVICE);
    assertEquals(again.migrated, []);
    assertEquals(again.board.block("s3")?.x, 800);
  });
});

Deno.test("boxes from each block's own map: a box that disagrees loses to the block's own map; an orphan box and hostile numbers are kept", async () => {
  const blocks = BLOCKS;
  const roots: GoldenRoots = {
    meta: { kind: "board", schema: 1 },
    blocks: {
      ...blocks,
      // A number that is no place, and a size past the board's limits.
      s2: { ...blocks["s2"], x: "far", w: 5e9 },
    },
    boxes: {
      // s1's place is in boxes already, at another spot than its own map says (a move made while
      // boxes were unread, parity_23); "gone" names a block that was removed.
      s1: { $value: [10, 20] },
      gone: { $value: [1, 2] },
    },
  };
  await withOldBoard(roots, async (storage) => {
    const { board } = await openBoard(storage, BOARD, THIS_DEVICE);
    assertEquals([board.block("s1")?.x, board.block("s1")?.y], [0, 0], "the own place wins");
    assertEquals([board.block("s1")?.w, board.block("s1")?.h], [220, 220], "the size is filled");
    // The hostile numbers were not copied: the block reads at the origin and the smallest size,
    // and its own map keeps them for a person to repair.
    assertEquals([board.block("s2")?.x, board.block("s2")?.w], [0, 1]);
    assertEquals(board.block("gone"), undefined);
    assertEquals(board.blocks().size, 9);
  });
});
