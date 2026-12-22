/**
 * A board that was moved while its boxes were unread opens with every block where its own map
 * says (parity_23, #2274 and #2212 with ADR-0454). The evidence is a byte copy of the owner's
 * review vault "Parity vault 3" (`fixtures/parityVault3`): "Untitled board 2" holds eight blocks
 * whose own maps hold the places they were made at, while its `boxes` root holds the delta of a
 * move added to the origin (five blocks at one corner). The open reads the old build's own
 * numbers back, so the blocks are spread as they were made, and a block that never had own
 * numbers keeps its box.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { present } from "#test-kit";
import { Board, migrateBoard, readSchema, rootsOfDocument, VaultTree } from "@notorious/model";
import { boardFolder, DocumentStore, openVault } from "../module.ts";

const READER = {
  replica: "01JB8Q00000000000000000CCC",
  seed: new Uint8Array(32).fill(5),
  name: "Reader",
  plugins: {},
};

/**
 * What the old build's own maps held for each block of "Untitled board 2": place, then size.
 * The text block never had a place or size of its own, so it is left out of the compared set.
 */
const OWN_NUMBERS: Record<string, readonly [number, number, number, number]> = {
  brlkspitbaqsu: [129, -257, 200, 200],
  biqwq6kr26e62: [771, 303, 200, 200],
  bt1omq5951rih: [-361, 124, 322, 258],
  bpd09dfalv11o: [414, 660, 200, 200],
  bvn6jjbatzk63: [751, 640, 359, 85],
  b1h0qeje70xmv: [870, 819, 120, 120],
  b1zm25p4qrwge: [414, 303, 200, 200],
};

/**
 * Copies every file of `from` into `to`.
 */
async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory) await copyFolder(source, target);
    else await Deno.copyFile(source, target);
  }
}

/**
 * The number a fixture value holds, or NaN when it is no number.
 */
function numberOf(value: unknown): number {
  return typeof value === "number" ? value : Number.NaN;
}

/**
 * The own x, y, w and h of block `id` as the document's blocks root holds them.
 */
function ownOf(roots: ReturnType<typeof rootsOfDocument>, id: string): number[] {
  const blocks = roots["blocks"];
  if (typeof blocks !== "object" || blocks === null || Array.isArray(blocks)) return [];
  const block = Object.entries(blocks).find(([key]) => key === id)?.[1];
  if (typeof block !== "object" || block === null || Array.isArray(block)) return [];
  const own = new Map(Object.entries(block));
  return ["x", "y", "w", "h"].map((key) => numberOf(own.get(key)));
}

Deno.test("the review vault's moved board opens with each block at its own map's place and size", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-parity-boxes-" });
  try {
    const folder = join(base, "Parity vault 3");
    await copyFolder(fromFileUrl(new URL("./fixtures/parityVault3/", import.meta.url)), folder);
    const { storage } = await openVault(folder, null, READER);
    const tree = await DocumentStore.open(storage, "tree", READER.replica);
    const boards = new VaultTree(tree.document).entries().filter((entry) =>
      entry.kind === "board" && entry.name === "Untitled board 2"
    );
    assertEquals(boards.length, 1);
    const store = await DocumentStore.open(
      storage,
      boardFolder(present(boards[0]?.documentId)),
      READER.replica,
    );
    // The old build's own numbers, read from the file before any step runs.
    const before = rootsOfDocument(store.document);
    for (const [id, numbers] of Object.entries(OWN_NUMBERS)) {
      assertEquals(ownOf(before, id), [...numbers], `${id} as the old build wrote it`);
    }
    // Read only (this reader is not admitted): the steps run in memory and nothing is saved.
    migrateBoard(store.document);
    assertEquals(readSchema(store.document) >= 3, true);
    const board = Board.open(store.document);
    assertEquals(board.blocks().size, 8);
    for (const [id, [x, y, w, h]] of Object.entries(OWN_NUMBERS)) {
      const block = board.block(id);
      assert(block !== undefined, id);
      assertEquals([block.x, block.y, block.w, block.h], [x, y, w, h], id);
    }
    // The text block had no numbers of its own; its box is the one its `boxes` entries hold.
    assertEquals([board.block("b4fxyy6a7a65d")?.w, board.block("b4fxyy6a7a65d")?.h], [180, 42]);
    // No two blocks share one corner: the board is spread, not piled.
    const corners = new Set([...board.blocks().values()].map((block) => `${block.x},${block.y}`));
    assertEquals(corners.size, 8);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
});

Deno.test("the review vault as the app saved it, its boxes already written wrong, is repaired from the board's history", async () => {
  // A byte copy of "Parity vault 3" after a build opened it between #2212 and #2298: the board
  // was migrated and saved (`board.migrated:1->4`) with the wrong boxes, and its own numbers are
  // gone from the board, held only by the history before that commit.
  const base = await Deno.makeTempDir({ prefix: "notorious-review-boxes-" });
  try {
    const folder = join(base, "Parity vault 3");
    await copyFolder(fromFileUrl(new URL("./fixtures/reviewVault3/", import.meta.url)), folder);
    const { storage } = await openVault(folder, null, READER);
    const tree = await DocumentStore.open(storage, "tree", READER.replica);
    const entry = new VaultTree(tree.document).entries().find((each) =>
      each.kind === "board" && each.name === "Untitled board 2"
    );
    const store = await DocumentStore.open(
      storage,
      boardFolder(present(entry?.documentId)),
      READER.replica,
    );
    const saved = rootsOfDocument(store.document);
    const blocks = saved["blocks"];
    assert(typeof blocks === "object" && blocks !== null && !Array.isArray(blocks));
    for (const id of Object.keys(OWN_NUMBERS)) {
      assertEquals(ownOf(saved, id), [Number.NaN, Number.NaN, Number.NaN, Number.NaN], id);
    }
    migrateBoard(store.document);
    const board = Board.open(store.document);
    for (const [id, [x, y, w, h]] of Object.entries(OWN_NUMBERS)) {
      const block = board.block(id);
      assert(block !== undefined, id);
      assertEquals([block.x, block.y, block.w, block.h], [x, y, w, h], id);
    }
    assertEquals([board.block("b4fxyy6a7a65d")?.w, board.block("b4fxyy6a7a65d")?.h], [180, 42]);
    const corners = new Set([...board.blocks().values()].map((block) => `${block.x},${block.y}`));
    assertEquals(corners.size, 8);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
});
