/**
 * The vault works on any storage that passes the conformance suite (#1422, ADR-0333): boards,
 * the tree, compaction, seen marks and blobs, run here on the in-memory adapter with no disk.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { MemoryStorage } from "@notorious/storage/memory";
import {
  boardFolder,
  compactDocument,
  createBoard,
  getBlob,
  listChunkNumbers,
  newId,
  openBoard,
  openTree,
  putBlob,
  StorageFailedError,
} from "../module.ts";

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";

Deno.test("storage backends: a board saves, merges another device's chunks and compacts on in-memory storage", async () => {
  const storage = new MemoryStorage();
  const { id, store, board } = await createBoard(storage, REPLICA_A);
  for (let i = 0; i < 4; i++) {
    board.addBlock({ id: `n${i}`, kind: "note", x: i, y: 0, w: 1, h: 1, text: `note ${i}` });
    await store.save();
  }
  const other = await openBoard(storage, id, REPLICA_B);
  other.board.moveBlock("n0", 50, 50);
  await other.store.save();
  const reopened = await openBoard(storage, id, REPLICA_A);
  assertEquals(reopened.board.block("n0")?.x, 50);
  assertEquals(reopened.board.blocks().size, 4);
  const result = await compactDocument(reopened.store, 1);
  assert(result.written !== null, "a snapshot is written");
  const snapshots = await storage.list(`${boardFolder(id)}/snapshots`);
  assertEquals(snapshots.map((entry) => `${boardFolder(id)}/snapshots/${entry.name}`), [
    result.written,
  ]);
  assertEquals(await listChunkNumbers(storage, boardFolder(id), REPLICA_B), [1]);
  const after = await openBoard(storage, id, REPLICA_B);
  assertEquals(after.board.blocks(), reopened.board.blocks());
});

Deno.test("storage backends: the tree opens on empty storage and a blob is stored once and repaired", async () => {
  const storage = new MemoryStorage();
  const { tree } = await openTree(storage, newId());
  assertEquals(tree.entries().length, 0);
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const name = await putBlob(storage, bytes, "png");
  assertEquals(await putBlob(storage, bytes, "png"), name, "the same bytes are free");
  assertEquals(await getBlob(storage, name), bytes);
  // A damaged copy under the blob's name is kept aside and a good one written in its place.
  await storage.remove(`blobs/${name}`);
  await storage.create(`blobs/${name}`, new Uint8Array([9]));
  const heard: string[] = [];
  assertEquals(await putBlob(storage, bytes, "png", (aside) => heard.push(aside)), name);
  assertEquals(await getBlob(storage, name), bytes);
  assertEquals(heard.length, 1);
  assertEquals(await storage.read(heard[0] ?? ""), new Uint8Array([9]), "the damaged bytes kept");
});

Deno.test("storage backends: a full storage refuses a save by name and keeps the edit for the next one", async () => {
  const storage = new MemoryStorage();
  const { id, store, board } = await createBoard(storage, REPLICA_A);
  storage.fillUp();
  board.addBlock({ id: "kept", kind: "note", x: 0, y: 0, w: 1, h: 1, text: "kept" });
  const refused = await assertRejects(() => store.save(), StorageFailedError);
  assertEquals(refused.problem, "full");
  assertEquals((await openBoard(storage, id, REPLICA_B)).board.block("kept"), undefined);
  // Once there is room again, the next save writes the edit the full storage refused.
  storage.makeRoom();
  assert((await store.save()) !== null);
  assertEquals((await openBoard(storage, id, REPLICA_B)).board.block("kept")?.text, "kept");
});
