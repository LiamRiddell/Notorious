/**
 * Compaction of a document's folder (compaction.ts, ADR-0062, #352): a snapshot is written once
 * enough chunks lie past the best one, and the files a snapshot already on disk holds are
 * removed, this replica's chunks apart from its last and every snapshot another covers. Every
 * step leaves the folder readable with no change lost, devices agree byte for byte, and a
 * replica never removes another's chunks.
 */
import { newBoard } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import {
  boardFolder,
  chunkName,
  chunksPast,
  COMPACT_AFTER_CHUNKS,
  compactDocument,
  type Coverage,
  coversAll,
  createBoard,
  createVault,
  DocumentStore,
  listChunkNumbers,
  listSnapshots,
  newId,
  openBoard,
  VaultFenceError,
  VaultService,
  type VaultStorage,
} from "../module.ts";

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";

/**
 * Fresh vaults in a temporary folder, removed after `run`.
 */
async function withVaults(
  count: number,
  run: (vaults: VaultStorage[], roots: string[]) => Promise<void>,
): Promise<void> {
  const base = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-compact-" }));
  try {
    const roots = Array.from({ length: count }, (_, index) => join(base, `v${index}`));
    const vaults: VaultStorage[] = [];
    for (const root of roots) vaults.push((await createVault(root)).storage);
    await run(vaults, roots);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
}

/**
 * Adds `count` notes to a board, saving after each, so each is a chunk of its own.
 */
async function addNotes(
  store: DocumentStore,
  board: Board,
  count: number,
  prefix = "n",
): Promise<void> {
  const start = board.blocks().size;
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `${prefix}${start + index}`, kind: "note", x: 0, y: 0, w: 1, h: 1 });
    await store.save();
  }
}

/**
 * The files in one folder of a vault, sorted, or none when it is missing.
 */
function filesIn(root: string, folder: string): string[] {
  try {
    return [...Deno.readDirSync(join(root, folder))].map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

/**
 * Copies every file `from` has and `to` lacks under `folder`, the way a sync provider would.
 */
async function syncFolder(from: string, to: string, folder: string): Promise<void> {
  await Deno.mkdir(join(to, folder), { recursive: true });
  for await (const entry of Deno.readDir(join(from, folder))) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory) {
      await syncFolder(from, to, path);
      continue;
    }
    try {
      await Deno.lstat(join(to, path));
    } catch {
      await Deno.copyFile(join(from, path), join(to, path));
    }
  }
}

/**
 * The block ids a board holds when opened afresh from its files.
 */
async function blocksOnDisk(storage: VaultStorage, id: string): Promise<string[]> {
  const opened = await openBoard(storage, id, REPLICA_A);
  return [...opened.board.blocks().keys()].sort();
}

Deno.test("compaction: coverage helpers compare per replica, missing replicas counting none", () => {
  const empty: Coverage = new Map();
  const some: Coverage = new Map([[REPLICA_A, 3], [REPLICA_B, 1]]);
  const more: Coverage = new Map([[REPLICA_A, 5], [REPLICA_B, 1]]);
  assert(coversAll(more, some));
  assert(!coversAll(some, more));
  assert(coversAll(some, empty));
  assert(coversAll(empty, empty));
  assert(!coversAll(empty, some));
  assertEquals(chunksPast(more, some), 2);
  assertEquals(chunksPast(some, more), 0, "behind on a replica never counts as negative");
  assertEquals(chunksPast(some, empty), 4);
  assertEquals(chunksPast(new Map([[REPLICA_A, 1]]), new Map([[REPLICA_B, 9]])), 1);
});

Deno.test("compaction: hostile replica names in coverage are plain keys", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const outer: Coverage = new Map([[word, 2]]);
      assert(coversAll(outer, new Map([[word, 1]])));
      assert(!coversAll(new Map(), outer));
      assertEquals(chunksPast(outer, new Map()), 2);
    }
    return Promise.resolve();
  });
});

Deno.test("compaction: chunk numbers list in number order and skip what is not a chunk", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, 11);
    const folder = join(present(root), boardFolder(id), "changes", REPLICA_A);
    await Deno.writeTextFile(join(folder, "notes.txt"), "not a chunk");
    const numbers = await listChunkNumbers(present(storage), boardFolder(id), REPLICA_A);
    assertEquals(numbers, Array.from({ length: 12 }, (_, index) => index + 1));
    // A replica with no folder, and names that are not replica ids, answer none.
    assertEquals(await listChunkNumbers(present(storage), boardFolder(id), REPLICA_B), []);
    for (const replica of ["..", "", "__proto__", `${REPLICA_A}/..`]) {
      assertEquals(await listChunkNumbers(present(storage), boardFolder(id), replica), []);
    }
  });
});

Deno.test("compaction: snapshots list the most covering first and leave damaged ones out", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    assertEquals(await listSnapshots(present(storage), boardFolder(id)), []);
    await addNotes(store, board, 2);
    const small = present(await store.compact());
    await addNotes(store, board, 2);
    const large = present(await store.compact());
    const snapshots = join(present(root), boardFolder(id), "snapshots");
    await Deno.writeFile(join(snapshots, `${"b".repeat(64)}.snap`), new Uint8Array([0x4e]));
    const listed = await listSnapshots(present(storage), boardFolder(id));
    assertEquals(listed.map((snapshot) => `${boardFolder(id)}/snapshots/${snapshot.name}`), [
      large,
      small,
    ]);
    assertEquals(listed[0]?.coverage.get(REPLICA_A), 5);
  });
});

Deno.test("compaction: nothing is written or removed until enough chunks lie past", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, COMPACT_AFTER_CHUNKS - 2);
    const before = filesIn(present(root), `${boardFolder(id)}/changes/${REPLICA_A}`);
    assertEquals(before.length, COMPACT_AFTER_CHUNKS - 1);
    const result = await compactDocument(store);
    assertEquals(result, {
      written: null,
      removedChunks: 0,
      removedSnapshots: 0,
      folded: null,
      removedPieces: 0,
    });
    assertEquals(filesIn(present(root), `${boardFolder(id)}/changes/${REPLICA_A}`), before);
    assertEquals(filesIn(present(root), `${boardFolder(id)}/snapshots`), []);
  });
});

Deno.test("compaction: a run removes only what a snapshot already on disk held", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, COMPACT_AFTER_CHUNKS);
    const expected = [...board.blocks().keys()].sort();
    // The first run writes a snapshot and removes nothing: no snapshot was on disk before it.
    const first = await compactDocument(store);
    assert(first.written !== null);
    assertEquals([first.removedChunks, first.removedSnapshots], [0, 0]);
    const changes = `${boardFolder(id)}/changes/${REPLICA_A}`;
    assertEquals(filesIn(present(root), changes).length, COMPACT_AFTER_CHUNKS + 1);
    // The next run finds that snapshot on disk and removes the chunks it holds, all but the last.
    const reopened = await openBoard(present(storage), id, REPLICA_A);
    const second = await compactDocument(reopened.store);
    assertEquals(second, {
      written: null,
      removedChunks: COMPACT_AFTER_CHUNKS,
      removedSnapshots: 0,
      folded: null,
      removedPieces: 0,
    });
    assertEquals(filesIn(present(root), changes), [chunkName(COMPACT_AFTER_CHUNKS + 1)]);
    assertEquals(await blocksOnDisk(present(storage), id), expected);
    // Running again changes nothing.
    const third = await compactDocument(reopened.store);
    assertEquals(third, {
      written: null,
      removedChunks: 0,
      removedSnapshots: 0,
      folded: null,
      removedPieces: 0,
    });
  });
});

Deno.test("compaction: the next chunk is numbered after the kept last one and after the snapshot", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, COMPACT_AFTER_CHUNKS);
    await compactDocument(store);
    const opened = await openBoard(present(storage), id, REPLICA_A);
    await compactDocument(opened.store);
    opened.board.addBlock({ id: "after", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    const last = COMPACT_AFTER_CHUNKS + 1;
    assertEquals(
      await opened.store.save(),
      `${boardFolder(id)}/changes/${REPLICA_A}/${chunkName(last + 1)}`,
    );
    // Even with every chunk of this replica gone (a sync that lost them), the snapshot's count
    // keeps the next number from reusing one it holds.
    for (const name of filesIn(present(root), `${boardFolder(id)}/changes/${REPLICA_A}`)) {
      await Deno.remove(join(present(root), boardFolder(id), "changes", REPLICA_A, name));
    }
    const bare = await openBoard(present(storage), id, REPLICA_A);
    bare.board.addBlock({ id: "bare", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    const saved = present(await bare.store.save());
    const number = Number(saved.slice(-10, -4));
    assert(number > COMPACT_AFTER_CHUNKS, `chunk ${number} reuses a number the snapshot holds`);
  });
});

Deno.test("compaction: a replica never removes another replica's chunks", async () => {
  await withVaults(2, async ([deviceA, deviceB], [rootA, rootB]) => {
    const { id, store, board } = await createBoard(present(deviceA), REPLICA_A);
    await addNotes(store, board, 2);
    await syncFolder(present(rootA), present(rootB), boardFolder(id));
    const onB = await openBoard(present(deviceB), id, REPLICA_B);
    await addNotes(onB.store, onB.board, COMPACT_AFTER_CHUNKS, "b");
    await syncFolder(present(rootB), present(rootA), boardFolder(id));
    // Device A compacts twice: B's chunks are held by the snapshot, yet stay on disk.
    const opened = await openBoard(present(deviceA), id, REPLICA_A);
    assert((await compactDocument(opened.store)).written !== null);
    const again = await openBoard(present(deviceA), id, REPLICA_A);
    const result = await compactDocument(again.store);
    assertEquals(result.removedChunks, 2, "A's own chunks, all but its last");
    const other = filesIn(present(rootA), `${boardFolder(id)}/changes/${REPLICA_B}`);
    assertEquals(other.length, COMPACT_AFTER_CHUNKS);
    assertEquals(filesIn(present(rootA), `${boardFolder(id)}/changes/${REPLICA_A}`), [
      chunkName(3),
    ]);
  });
});

Deno.test("compaction: two devices with the same chunks write one byte-identical snapshot", async () => {
  await withVaults(2, async ([deviceA, deviceB], [rootA, rootB]) => {
    const { id, store, board } = await createBoard(present(deviceA), REPLICA_A);
    await addNotes(store, board, COMPACT_AFTER_CHUNKS);
    await syncFolder(present(rootA), present(rootB), boardFolder(id));
    const onB = await openBoard(present(deviceB), id, REPLICA_B);
    const written = [
      present((await compactDocument(store)).written),
      present((await compactDocument(onB.store)).written),
    ];
    assertEquals(written[0], written[1]);
    const name = present(written[0]).split("/").at(-1) ?? "";
    const bytesA = await Deno.readFile(join(present(rootA), boardFolder(id), "snapshots", name));
    const bytesB = await Deno.readFile(join(present(rootB), boardFolder(id), "snapshots", name));
    assertEquals(bytesA, bytesB);
    // Run again on either device with nothing new: the same file, nothing more written.
    const reopened = await openBoard(present(deviceA), id, REPLICA_A);
    assertEquals((await compactDocument(reopened.store, 1)).written, null);
  });
});

Deno.test("compaction: older snapshots the previous one covers are removed, it is kept", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, 3);
    const small = present(await store.compact()).split("/").at(-1) ?? "";
    await addNotes(store, board, COMPACT_AFTER_CHUNKS);
    const large = present((await compactDocument(store)).written).split("/").at(-1) ?? "";
    // The small snapshot was best before this run, and it covers nothing older: none removed.
    assertEquals(filesIn(present(root), `${boardFolder(id)}/snapshots`), [large, small].sort());
    const reopened = await openBoard(present(storage), id, REPLICA_A);
    const result = await compactDocument(reopened.store);
    assertEquals(result.removedSnapshots, 1);
    assertEquals(filesIn(present(root), `${boardFolder(id)}/snapshots`), [large]);
    assertEquals(
      await blocksOnDisk(present(storage), id),
      [...board.blocks().keys()].sort(),
    );
  });
});

Deno.test("compaction: a run stopped part way leaves a folder that opens with every change", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, COMPACT_AFTER_CHUNKS);
    const expected = [...board.blocks().keys()].sort();
    await compactDocument(store);
    // A run that stopped after removing some held chunks: the snapshot still holds them.
    const changes = join(present(root), boardFolder(id), "changes", REPLICA_A);
    const names = filesIn(present(root), `${boardFolder(id)}/changes/${REPLICA_A}`);
    for (const name of names.slice(0, 10)) await Deno.remove(join(changes, name));
    assertEquals(await blocksOnDisk(present(storage), id), expected);
    // The next run finishes the job.
    const opened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals((await compactDocument(opened.store)).removedChunks, COMPACT_AFTER_CHUNKS - 10);
    assertEquals(await blocksOnDisk(present(storage), id), expected);
  });
});

Deno.test("compaction: a snapshot the open did not reach is never trusted to remove anything", async () => {
  await withVaults(2, async ([deviceA, deviceB], [rootA, rootB]) => {
    const { id, store, board } = await createBoard(present(deviceA), REPLICA_A);
    await addNotes(store, board, 3);
    await syncFolder(present(rootA), present(rootB), boardFolder(id));
    // Device A opens the board, then a sync brings in B's chunks and B's snapshot of them.
    const opened = await openBoard(present(deviceA), id, REPLICA_A);
    const onB = await openBoard(present(deviceB), id, REPLICA_B);
    await addNotes(onB.store, onB.board, 3, "b");
    assert((await onB.store.compact()) !== null);
    await syncFolder(present(rootB), present(rootA), boardFolder(id));
    // A's store holds less than that snapshot, so its run removes nothing on its say.
    const result = await compactDocument(opened.store, 1);
    assertEquals([result.removedChunks, result.removedSnapshots], [0, 0]);
    assertEquals(filesIn(present(rootA), `${boardFolder(id)}/changes/${REPLICA_A}`).length, 4);
  });
});

Deno.test("compaction: an edit not yet saved is saved, never lost, by a run", async () => {
  await withVaults(1, async ([storage]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, COMPACT_AFTER_CHUNKS);
    board.addBlock({ id: "unsaved", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    assert(store.dirty);
    assert((await compactDocument(store)).written !== null);
    assert(!store.dirty);
    assert((await blocksOnDisk(present(storage), id)).includes("unsaved"));
  });
});

Deno.test("compaction: hostile minimums never make a run write what is not due", async () => {
  await withVaults(1, async ([storage]) => {
    const { store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, 2);
    for (const minimum of [Number.NaN, Number.POSITIVE_INFINITY, 1e308]) {
      assertEquals((await compactDocument(store, minimum)).written, null, String(minimum));
    }
    // A minimum of zero or below still needs one chunk past the best snapshot.
    assert((await compactDocument(store, -5)).written !== null);
    assertEquals((await compactDocument(store, 0)).written, null);
  });
});

Deno.test("compaction: removing a file refuses folders, links and paths outside the vault", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const vault = present(storage);
    const { id, store, board } = await createBoard(vault, REPLICA_A);
    await addNotes(store, board, 1);
    // A file is removed once; a second time there is nothing to remove.
    const chunk = `${boardFolder(id)}/changes/${REPLICA_A}/${chunkName(1)}`;
    assert(await vault.remove(chunk));
    assertEquals(await vault.remove(chunk), false, "already gone");
    await assertRejects(
      () => vault.remove(`${boardFolder(id)}/changes/${REPLICA_A}`),
      VaultFenceError,
      "not a file",
    );
    // A link is refused and what it points at is untouched, as is any path out of the vault.
    const outside = await Deno.makeTempFile();
    try {
      await Deno.symlink(outside, join(present(root), boardFolder(id), "link.chg"));
      await assertRejects(() => vault.remove(`${boardFolder(id)}/link.chg`), VaultFenceError);
      await Deno.lstat(outside);
      for (const path of ["../outside.chg", "/etc/hosts", `${boardFolder(id)}/../../x`, ""]) {
        await assertRejects(() => vault.remove(path));
      }
    } finally {
      await Deno.remove(outside);
    }
  });
});

/**
 * A change to `board` as the board worker sends it: a note `id` added.
 */
async function noteChange(vault: VaultService, board: string, id: string): Promise<Uint8Array> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 1, h: 1 });
  edited.commit(`add ${id}`);
  return document.exportSince(before);
}

Deno.test("compaction: the vault worker compacts a board after letting it go", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-compact-" }));
  const folder = join(root, "vault");
  const replica = newId();
  try {
    let vault = await VaultService.start(folder, replica, true);
    const board = present((await newBoard(vault, "Budget")).board);
    for (let index = 0; index < COMPACT_AFTER_CHUNKS; index++) {
      vault.append(board, await noteChange(vault, board, `n${index}`));
      await vault.flush(board);
    }
    await vault.unload(board);
    await vault.compactions();
    const changes = join(folder, boardFolder(board), "changes", replica);
    assertEquals(filesIn(folder, `${boardFolder(board)}/snapshots`).length, 1);
    // The next time it is let go, the chunks that snapshot holds are removed.
    await vault.loadBoard(board);
    await vault.unload(board);
    await vault.close();
    assertEquals([...Deno.readDirSync(changes)].length, 1);
    vault = await VaultService.start(folder, replica, false);
    const document = CrdtDocument.create();
    document.import(await vault.loadBoard(board));
    assertEquals(Board.open(document).blocks().size, COMPACT_AFTER_CHUNKS);
    await vault.close();
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
