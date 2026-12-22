import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import {
  boardFolder,
  chunkName,
  createBoard,
  createVault,
  decodeChunk,
  DocumentStore,
  openBoard,
  StorageExistsError,
  VaultFileError,
  type VaultStorage,
} from "../module.ts";

const REPLICA = "01JB8Q00000000000000000AAA";

/**
 * Text that does not compress, so a chunk's size follows the edits.
 */
function noise(length: number, seed: number): string {
  let state = seed;
  let out = "";
  for (let at = 0; at < length; at++) {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    out += String.fromCharCode(97 + (state >>> 16) % 26);
  }
  return out;
}

/**
 * A board in a fresh vault, saved once and opened again with `limit` as its chunk limit, run
 * with the vault's file system and folder, and removed after.
 */
async function withBoard(
  limit: number | null,
  run: (
    store: DocumentStore,
    board: Board,
    storage: VaultStorage,
    id: string,
    root: string,
  ) => Promise<void>,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-split-" });
  try {
    const root = join(base, "vault");
    const { storage } = await createVault(root);
    const made = await createBoard(storage, REPLICA);
    await made.store.save();
    const store = limit === null
      ? made.store
      : await DocumentStore.open(storage, boardFolder(made.id), REPLICA, limit);
    await run(store, Board.open(store.document), storage, made.id, root);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
}

/**
 * Adds `count` notes of noise to `board`.
 */
function addNotes(board: Board, count: number, from = 0): void {
  for (let note = from; note < from + count; note++) {
    board.addBlock({
      id: `n${note}`,
      kind: "note",
      x: note,
      y: 0,
      w: 200,
      h: 100,
      text: noise(300, note + 1),
    });
  }
  board.commit();
}

/**
 * The payload sizes of the board's chunks on disk, in order.
 */
async function chunkSizes(root: string, id: string): Promise<number[]> {
  const folder = join(root, boardFolder(id), "changes", REPLICA);
  const names = [...Deno.readDirSync(folder)].map((entry) => entry.name).sort();
  const sizes: number[] = [];
  for (const [index, name] of names.entries()) {
    const bytes = await Deno.readFile(join(folder, name));
    sizes.push((await decodeChunk(bytes, { replica: REPLICA, number: index + 1 })).length);
  }
  return sizes;
}

/**
 * The ids of the notes a fresh open of the board reads.
 */
async function notesOnDisk(storage: VaultStorage, id: string): Promise<string[]> {
  const opened = await openBoard(storage, id, REPLICA);
  assertEquals(opened.store.skipped, []);
  return [...opened.board.blocks().keys()].sort();
}

Deno.test("split: a batch that fits is one chunk, as before (#1118)", async () => {
  await withBoard(null, async (store, board, storage, id, root) => {
    addNotes(board, 10);
    const before = (await chunkSizes(root, id)).length;
    assertEquals(
      await store.save(),
      `${boardFolder(id)}/changes/${REPLICA}/${chunkName(before + 1)}`,
    );
    assertEquals((await chunkSizes(root, id)).length, before + 1);
    assertEquals(
      await notesOnDisk(storage, id),
      Array.from({ length: 10 }, (_, index) => `n${index}`).sort(),
    );
  });
});

/**
 * Takes `count` fresh notes in a board, and saves them through a second store of the same
 * replica whose chunk limit is the pending update's size plus `shift`. Answers the update's size
 * and how many chunks the save wrote.
 */
async function saveAtLimit(shift: number, count: number): Promise<{ size: number; wrote: number }> {
  let result = { size: 0, wrote: 0 };
  await withBoard(null, async (store, board, storage, id, root) => {
    addNotes(board, count);
    const update = present(store.unsaved());
    const limited = await DocumentStore.open(
      storage,
      boardFolder(id),
      REPLICA,
      update.byteLength + shift,
    );
    limited.document.import(update);
    const before = (await chunkSizes(root, id)).length;
    await limited.save();
    const sizes = (await chunkSizes(root, id)).slice(before);
    for (const bytes of sizes) assert(bytes <= update.byteLength + shift);
    assertEquals(limited.dirty, false);
    assertEquals((await notesOnDisk(storage, id)).length, count);
    result = { size: update.byteLength, wrote: sizes.length };
  });
  return result;
}

Deno.test("split: a batch of exactly the limit is one chunk, one byte over is two or more (#1118)", async () => {
  assertEquals((await saveAtLimit(0, 20)).wrote, 1, "exactly the limit fits");
  assertEquals((await saveAtLimit(1, 20)).wrote, 1, "one byte of room fits");
  assert((await saveAtLimit(-1, 20)).wrote >= 2, "one byte over splits");
});

Deno.test("split: several multiples of the limit make several chunks, numbered in order, all read back (#1118)", async () => {
  await withBoard(4_000, async (store, board, storage, id, root) => {
    addNotes(board, 60);
    const before = (await chunkSizes(root, id)).length;
    const last = await store.save();
    const sizes = (await chunkSizes(root, id)).slice(before);
    assert(sizes.length >= 5, `${sizes.length} chunks`);
    for (const bytes of sizes) assert(bytes <= 4_000);
    assertEquals(last, `${boardFolder(id)}/changes/${REPLICA}/${chunkName(before + sizes.length)}`);
    assertEquals(store.dirty, false);
    assertEquals(await store.save(), null, "nothing is left to save");
    assertEquals((await notesOnDisk(storage, id)).length, 60);
    // The next edit continues the numbering after the last split chunk.
    addNotes(board, 1, 100);
    assertEquals(
      await store.save(),
      `${boardFolder(id)}/changes/${REPLICA}/${chunkName(before + sizes.length + 1)}`,
    );
  });
});

Deno.test("split: a failure partway keeps the chunks written, and the next save writes only the rest (#1118)", async () => {
  await withBoard(4_000, async (store, board, storage, id, root) => {
    addNotes(board, 60);
    const own = join(root, boardFolder(id), "changes", REPLICA);
    const before = (await chunkSizes(root, id)).length;
    // Something already holds the name of the third new chunk, as a full disk would stop it.
    const obstacle = join(own, chunkName(before + 3));
    await Deno.writeFile(obstacle, new Uint8Array([1]));
    await assertRejects(() => store.save(), StorageExistsError);
    assert(store.dirty, "the rest is still to save");
    assertEquals([...Deno.readDirSync(own)].length, before + 3, "two chunks written, one obstacle");
    // A restart now reads a document with what the two chunks held, and skips the obstacle.
    const partial = await openBoard(storage, id, REPLICA);
    assert(partial.board.blocks().size > 0 && partial.board.blocks().size < 60);
    await Deno.remove(obstacle);
    await store.save();
    assertEquals(store.dirty, false);
    assertEquals((await notesOnDisk(storage, id)).length, 60);
    // Each chunk number was written once, in order, with no gap.
    const names = [...Deno.readDirSync(own)].map((entry) => entry.name).sort();
    assertEquals(names, names.map((_, index) => chunkName(index + 1)));
  });
});

Deno.test("split: edits from another writer are split with the rest and read back (#1118)", async () => {
  await withBoard(4_000, async (store, board, storage, id) => {
    addNotes(board, 20);
    const other = Board.create();
    other.document.import(store.document.exportSince(null));
    addNotes(other, 20, 500);
    store.document.import(other.document.exportSince(null));
    await store.save();
    assertEquals(store.dirty, false);
    assertEquals((await notesOnDisk(storage, id)).length, 40);
  });
});

Deno.test("split: an edit larger than any chunk is refused by name, and nothing is half written (#1118)", async () => {
  await withBoard(20, async (store, board, _storage, id, root) => {
    addNotes(board, 1);
    const before = (await chunkSizes(root, id)).length;
    const error = await assertRejects(() => store.save(), VaultFileError);
    assertEquals(error.problem, "too_large");
    assert(error.message.includes("cannot be saved"));
    assert(store.dirty);
    assertEquals((await chunkSizes(root, id)).length, before, "no chunk was written");
    // It stays honest on every try rather than corrupting anything.
    await assertRejects(() => store.save(), VaultFileError);
    assertEquals(present(store.unsaved()).byteLength > 20, true);
  });
});
