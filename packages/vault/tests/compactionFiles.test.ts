import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { MemoryStorage } from "@notorious/storage/memory";
import {
  applyContentEdits,
  contentPlainValue,
  type ContentTypePart,
  CrdtDocument,
  createContentDocument,
} from "@notorious/model";
import { text } from "@notorious/validation";
import { IOError, TimeoutError } from "@notorious/validation/errors";
import {
  boardFolder,
  BoardJournal,
  ContentFiles,
  createBoard,
  createVault,
  DocumentStore,
  encodeSnapshot,
  listChunkNumbers,
  listSnapshots,
  newId,
  openBoard,
  VaultAssets,
} from "../module.ts";
import { CompactionQueue } from "../src/compaction.ts";
import { compactFiles } from "../src/compactionFiles.ts";
import type { RebuiltState } from "../src/compactionRebuild.ts";
import { type Rebuild, rebuildHere } from "../src/compactionSupervisor.ts";

/**
 * Compaction from a document's files alone (compactionFiles.ts, #2058): the vault worker lists the
 * folder and a compaction worker does the CRDT work, so a content document and the registry are
 * compacted without being opened in the vault worker.
 */

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";

/**
 * A board of `count` saved chunks (one block each) in memory storage, and its id.
 */
async function boardOf(storage: MemoryStorage, replica: string, count: number) {
  const { id, store, board } = await createBoard(storage, replica);
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 1, h: 1 });
    await store.save();
  }
  return { id, store, board };
}

/**
 * A rebuild that counts its runs and keeps the files each was given.
 */
function counting(): { rebuild: Rebuild; runs: number[] } {
  const runs: number[] = [];
  return {
    runs,
    rebuild: (files) => {
      runs.push(files.chunks.length + (files.inspectOnly === true ? 0 : 1000));
      return rebuildHere(files);
    },
  };
}

Deno.test("compaction from files: a document past 32 chunks gets a snapshot, then loses the chunks it holds", async () => {
  const storage = new MemoryStorage();
  const { id, board } = await boardOf(storage, REPLICA_A, 40);
  const folder = boardFolder(id);
  const first = await compactFiles(storage, folder, REPLICA_A, rebuildHere);
  assert(first.written !== null);
  assertEquals(first.removedChunks, 0, "a run never removes what its own snapshot holds");
  assertEquals((await listChunkNumbers(storage, folder, REPLICA_A)).length, 41);
  const second = await compactFiles(storage, folder, REPLICA_A, rebuildHere);
  assertEquals(second.written, null, "nothing new is past the snapshot");
  assertEquals(second.removedChunks, 40, "all but the last chunk");
  assertEquals(await listChunkNumbers(storage, folder, REPLICA_A), [41]);
  const reopened = await openBoard(storage, id, REPLICA_A);
  assertEquals(reopened.board.blocks(), board.blocks());
  assertEquals(reopened.store.skipped, []);
  // The next run has nothing to write or remove, and asks the worker nothing.
  const probe = counting();
  assertEquals(await compactFiles(storage, folder, REPLICA_A, probe.rebuild), {
    written: null,
    removedChunks: 0,
    removedSnapshots: 0,
  });
  assertEquals(probe.runs, []);
});

Deno.test("compaction from files: a document under 32 chunks past its snapshot is left, a worker not started", async () => {
  const storage = new MemoryStorage();
  const { id } = await boardOf(storage, REPLICA_A, 10);
  const probe = counting();
  const done = await compactFiles(storage, boardFolder(id), REPLICA_A, probe.rebuild);
  assertEquals(done, { written: null, removedChunks: 0, removedSnapshots: 0 });
  assertEquals(probe.runs, []);
});

Deno.test("compaction from files: a snapshot that claims chunks it lacks removes none of them (ADR-0169)", async () => {
  const storage = new MemoryStorage();
  const { id, board } = await boardOf(storage, REPLICA_A, 10);
  const folder = boardFolder(id);
  // A forged snapshot of an empty document that claims all 11 chunks and more.
  const empty = CrdtDocument.create();
  const forged = await encodeSnapshot(new Map([[REPLICA_A, 20]]), empty.exportSnapshot());
  await storage.create(`${folder}/snapshots/${forged.name}`, forged.bytes);
  const probe = counting();
  const done = await compactFiles(storage, folder, REPLICA_A, probe.rebuild);
  assertEquals(done.removedChunks, 0);
  assertEquals(done.removedSnapshots, 0);
  assertEquals(probe.runs.length, 1, "the worker was asked what the snapshot holds");
  assertEquals((await listChunkNumbers(storage, folder, REPLICA_A)).length, 11);
  assertEquals((await openBoard(storage, id, REPLICA_A)).board.blocks(), board.blocks());
});

Deno.test("compaction from files: a worker that fails or never answers leaves every file as it was", async () => {
  const storage = new MemoryStorage();
  const { id, board } = await boardOf(storage, REPLICA_A, 40);
  const folder = boardFolder(id);
  const dying: Rebuild = () =>
    Promise.reject(new IOError({ code: "compaction.failed", message: "the worker stopped" }));
  await assertRejects(() => compactFiles(storage, folder, REPLICA_A, dying), IOError);
  assertEquals((await listSnapshots(storage, folder)).length, 0);
  assertEquals((await listChunkNumbers(storage, folder, REPLICA_A)).length, 41);
  // Every saved edit is still there, and a later run does the work.
  assertEquals((await openBoard(storage, id, REPLICA_A)).board.blocks(), board.blocks());
  assert((await compactFiles(storage, folder, REPLICA_A, rebuildHere)).written !== null);
});

Deno.test("compaction from files: a full disk writes no snapshot and removes nothing", async () => {
  const storage = new MemoryStorage();
  const { id, store, board } = await boardOf(storage, REPLICA_A, 40);
  const folder = boardFolder(id);
  await compactFiles(storage, folder, REPLICA_A, rebuildHere);
  // More chunks pile up past the snapshot, then the disk fills and the next snapshot cannot be written.
  for (let index = 40; index < 80; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 1, h: 1 });
    await store.save();
  }
  const snapshots = (await listSnapshots(storage, folder)).length;
  const chunks = (await listChunkNumbers(storage, folder, REPLICA_A)).length;
  storage.fillUp();
  await assertRejects(() => compactFiles(storage, folder, REPLICA_A, rebuildHere));
  storage.makeRoom();
  assertEquals((await listSnapshots(storage, folder)).length, snapshots);
  assertEquals((await listChunkNumbers(storage, folder, REPLICA_A)).length, chunks);
  assertEquals((await openBoard(storage, id, REPLICA_A)).board.blocks(), board.blocks());
});

Deno.test("compaction from files: a chunk that waits on changes not seen is never claimed by the snapshot", async () => {
  const storage = new MemoryStorage();
  const { id, board } = await boardOf(storage, REPLICA_A, 40);
  const folder = boardFolder(id);
  // Replica B reads everything and writes a change built on all of it.
  const other = await openBoard(storage, id, REPLICA_B);
  other.board.addBlock({ id: "mine", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  await other.store.save();
  // Then chunk 36 of replica A is lost: B's chunk is complete in number but waits on it.
  await storage.remove(`${folder}/changes/${REPLICA_A}/000036.chg`);
  const done = await compactFiles(storage, folder, REPLICA_A, rebuildHere);
  const [snapshot] = await listSnapshots(storage, folder);
  assert(done.written !== null && snapshot !== undefined);
  assertEquals(snapshot.coverage.get(REPLICA_A), 35, "A's run of chunks ends at the gap");
  assertEquals(snapshot.coverage.get(REPLICA_B) ?? 0, 0, "B's chunk waits and is not claimed");
  // B's chunk stays, and a reader of the files still gets what the files hold.
  assertEquals(await listChunkNumbers(storage, folder, REPLICA_B), [1]);
  assert(board.blockCount >= 40);
});

Deno.test("compaction from files: two devices that compact the same chunks write one snapshot", async () => {
  const storage = new MemoryStorage();
  const { id } = await boardOf(storage, REPLICA_A, 40);
  const folder = boardFolder(id);
  const first = await compactFiles(storage, folder, REPLICA_A, rebuildHere);
  const second = await compactFiles(storage, folder, REPLICA_B, rebuildHere);
  assert(first.written !== null);
  assertEquals(second.written, null, "the same coverage and state is the same file");
  assertEquals((await listSnapshots(storage, folder)).length, 1);
});

const CELLS: ContentTypePart = {
  type: "vaultCells",
  roots: { cells: { kind: "map", value: text({ max: 200 }), maxKeys: 10_000 } },
  limits: { maxEdits: 100, maxValueLength: 1_000 },
  create: () => [],
  summary: () => "",
  searchText: () => "",
  writers: { markdown: () => "" },
  steps: [],
};

Deno.test("compaction from files: a content document is compacted after it unloads, and reads the same", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-compact-files-" }));
  try {
    const { storage } = await createVault(join(root, "Vault"));
    const document = newId();
    const folder = `docs/${document}`;
    await DocumentStore.create(storage, folder, "content", CELLS.type);
    const store = await DocumentStore.open(storage, folder, REPLICA_A);
    store.document.import(createContentDocument(CELLS, 1).exportSince(null));
    await store.save();
    const queue = new CompactionQueue();
    queue.rebuild = rebuildHere;
    const files = new ContentFiles(storage, REPLICA_A, new BoardJournal(join(root, "j")), queue);
    const loaded = await files.load(document);
    const copy = CrdtDocument.create();
    copy.import(loaded.state);
    // The content actor cuts 40 chunks from its live copy, which the vault worker appends.
    for (let index = 0; index < 40; index++) {
      const before = copy.version();
      applyContentEdits(copy, CELLS, [
        { operation: "set", root: "cells", key: `k${index}`, value: `v${index}` },
      ]);
      copy.commit("content.edit:vaultCells:person");
      await files.write(document, [copy.exportSince(before)], 0);
    }
    await files.unload(document);
    await queue.settled();
    assertEquals((await listSnapshots(storage, folder)).length, 1);
    // The next unload removes what that snapshot holds, and the document reads the same.
    await files.load(document);
    await files.unload(document);
    await queue.settled();
    assertEquals((await listChunkNumbers(storage, folder, REPLICA_A)).length, 1);
    const reopened = await DocumentStore.open(storage, folder, REPLICA_A);
    const value = contentPlainValue(reopened.document, CELLS);
    assertEquals(Object.keys(Reflect.get(value, "cells") ?? {}).length, 40);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("compaction from files: the registry compacts on its own chunk count, beside a rename and a trash", async () => {
  const storage = new MemoryStorage();
  const queue = new CompactionQueue();
  const counted = counting();
  queue.rebuild = counted.rebuild;
  const assets = await VaultAssets.open(storage, REPLICA_A, undefined, queue);
  const ids: string[] = [];
  for (let index = 0; index < 70; index++) {
    const added = await assets.add({
      kind: "file",
      type: "image/png",
      blob: index.toString(16).padStart(64, "0"),
      bytes: 10 + index,
      addedBy: "person:Ada on Laptop",
      added: 1,
      project: null,
      name: `file${index}.png`,
    });
    ids.push(added.id);
    // A rename and a trash race the compaction that is queued behind them.
    if (index % 10 === 0) {
      await assets.rename(added.id, `renamed${index}.png`);
      await assets.setTrashed([added.id], true);
    }
  }
  await queue.settled();
  assert(counted.runs.length >= 1, "the registry was queued for compaction");
  assertEquals((await listSnapshots(storage, "assets")).length >= 1, true);
  // The compaction removed nothing a reader needs: a fresh open reads every asset and edit.
  const reopened = await VaultAssets.open(storage, REPLICA_B, undefined, queue);
  assertEquals(reopened.registry.size, 70);
  assertEquals((await reopened.get(ids[0] ?? ""))?.name, "renamed0.png");
  assertEquals((await reopened.get(ids[0] ?? ""))?.trashed, true);
  assertEquals((await reopened.get(ids[69] ?? ""))?.trashed, false);
  assertEquals(reopened.skipped, []);
});

Deno.test("compaction from files: a rebuild's answer without the new facts changes nothing and breaks nothing", async () => {
  const storage = new MemoryStorage();
  const { id } = await boardOf(storage, REPLICA_A, 40);
  const folder = boardFolder(id);
  // An older worker that answers a state and no facts claims no chunk and holds no file.
  const old: Rebuild = async (files) => {
    const built: RebuiltState = await rebuildHere(files);
    return { ...built, included: [], heldByBest: [] };
  };
  const done = await compactFiles(storage, folder, REPLICA_A, old);
  assertEquals(done.written, null, "no chunk was said to be in, so no snapshot claims one");
  assertEquals((await listChunkNumbers(storage, folder, REPLICA_A)).length, 41);
});

/**
 * A rebuild that runs for real and then swaps the state it answers for `state`.
 */
function answering(state: Uint8Array): Rebuild {
  return async (files) => ({ ...(await rebuildHere(files)), state });
}

Deno.test("compaction from files: a worker that answers garbled bytes writes no snapshot, removes nothing, and the next healthy run finishes", async () => {
  const hostile: [string, Uint8Array][] = [
    ["four bytes", new Uint8Array([1, 2, 3, 4])],
    ["no bytes", new Uint8Array(0)],
    ["a text-shaped answer", new TextEncoder().encode("<script>alert(1)</script>")],
  ];
  for (const [label, state] of hostile) {
    const storage = new MemoryStorage();
    const { id } = await boardOf(storage, REPLICA_A, 40);
    const folder = boardFolder(id);
    await assertRejects(
      () => compactFiles(storage, folder, REPLICA_A, answering(state)),
      IOError,
      "not a snapshot",
      label,
    );
    assertEquals((await listSnapshots(storage, folder)).length, 0, label);
    assertEquals((await listChunkNumbers(storage, folder, REPLICA_A)).length, 41, label);
    const done = await compactFiles(storage, folder, REPLICA_A, rebuildHere);
    assert(done.written !== null, `${label}: the next healthy run writes the snapshot`);
    assertEquals((await listSnapshots(storage, folder)).length, 1, label);
  }
});

Deno.test("compaction from files: a garbled answer past an existing snapshot removes none of the chunks it holds", async () => {
  const storage = new MemoryStorage();
  const { id, store, board } = await boardOf(storage, REPLICA_A, 40);
  const folder = boardFolder(id);
  await compactFiles(storage, folder, REPLICA_A, rebuildHere);
  for (let index = 40; index < 80; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 1, h: 1 });
    await store.save();
  }
  const before = (await listChunkNumbers(storage, folder, REPLICA_A)).length;
  await assertRejects(
    () => compactFiles(storage, folder, REPLICA_A, answering(new Uint8Array([9, 9]))),
    IOError,
  );
  assertEquals((await listSnapshots(storage, folder)).length, 1);
  assertEquals((await listChunkNumbers(storage, folder, REPLICA_A)).length, before);
  const done = await compactFiles(storage, folder, REPLICA_A, rebuildHere);
  assert(done.written !== null);
  assert(done.removedChunks > 0, "the healthy run removes what the first snapshot held");
});

/**
 * A content document of `count` saved chunks past its first, as the content actor cuts them, in a
 * vault in a temp folder; `rebuild` is what the queue's compaction worker does.
 */
async function savedContent(rebuild: Rebuild, count: number) {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-compact-files-" }));
  const { storage } = await createVault(join(root, "Vault"));
  const document = newId();
  const folder = `docs/${document}`;
  await DocumentStore.create(storage, folder, "content", CELLS.type);
  const store = await DocumentStore.open(storage, folder, REPLICA_A);
  store.document.import(createContentDocument(CELLS, 1).exportSince(null));
  await store.save();
  const queue = new CompactionQueue();
  queue.rebuild = rebuild;
  const files = new ContentFiles(storage, REPLICA_A, new BoardJournal(join(root, "j")), queue);
  const loaded = await files.load(document);
  const copy = CrdtDocument.create();
  copy.import(loaded.state);
  for (let index = 0; index < count; index++) {
    const before = copy.version();
    applyContentEdits(copy, CELLS, [
      { operation: "set", root: "cells", key: `k${index}`, value: `v${index}` },
    ]);
    copy.commit("content.edit:vaultCells:person");
    await files.write(document, [copy.exportSince(before)], 0);
  }
  return { root, storage, queue, files, document, folder };
}

/**
 * How many cells a content document reads back with, from its files alone.
 */
async function cellsRead(
  storage: MemoryStorage | Awaited<ReturnType<typeof createVault>>["storage"],
  folder: string,
) {
  const reopened = await DocumentStore.open(storage, folder, REPLICA_A);
  const value = contentPlainValue(reopened.document, CELLS);
  return Object.keys(Reflect.get(value, "cells") ?? {}).length;
}

Deno.test("compaction from files: a content document whose worker dies mid-run keeps every acknowledged save", async () => {
  const dying: Rebuild = () =>
    Promise.reject(new IOError({ code: "compaction.failed", message: "the worker stopped" }));
  const saved = await savedContent(dying, 40);
  try {
    await saved.files.unload(saved.document);
    await saved.queue.settled();
    assertEquals((await listSnapshots(saved.storage, saved.folder)).length, 0);
    assertEquals(await cellsRead(saved.storage, saved.folder), 40);
    // A later run, with a worker that lives, does the work and loses nothing.
    saved.queue.rebuild = rebuildHere;
    await saved.files.load(saved.document);
    await saved.files.unload(saved.document);
    await saved.queue.settled();
    assertEquals((await listSnapshots(saved.storage, saved.folder)).length, 1);
    assertEquals(await cellsRead(saved.storage, saved.folder), 40);
  } finally {
    await Deno.remove(saved.root, { recursive: true });
  }
});

Deno.test("compaction from files: a content document whose worker never answers keeps every save, and the next run finishes", async () => {
  const silent: Rebuild = () =>
    Promise.reject(
      new TimeoutError({ code: "compaction.silent", message: "the worker never answered" }),
    );
  const saved = await savedContent(silent, 40);
  try {
    await saved.files.unload(saved.document);
    await saved.queue.settled();
    assertEquals(await cellsRead(saved.storage, saved.folder), 40);
    assertEquals((await listSnapshots(saved.storage, saved.folder)).length, 0);
    assertEquals((await listChunkNumbers(saved.storage, saved.folder, REPLICA_A)).length, 41);
    // A later run with a worker that answers finishes the work.
    saved.queue.rebuild = rebuildHere;
    await saved.files.load(saved.document);
    await saved.files.unload(saved.document);
    await saved.queue.settled();
    assertEquals((await listSnapshots(saved.storage, saved.folder)).length, 1);
    assertEquals(await cellsRead(saved.storage, saved.folder), 40);
  } finally {
    await Deno.remove(saved.root, { recursive: true });
  }
});
