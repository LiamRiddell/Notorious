/**
 * @module
 * How far opening and compaction trust a snapshot (ADR-0169). Two devices that compact while
 * apart each write a snapshot the other's does not cover and each remove chunks only their own
 * holds, so opening reads every snapshot holding changes the best one lacks. A snapshot's
 * coverage is only what it claims: a chunk it claims but lacks is read, and compaction removes a
 * chunk or a snapshot only when the previous snapshot's own state holds it. A vault written under
 * the old rules opens with every change.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { assertFasterThan, present, renameWithRetry } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import {
  boardFolder,
  chunkName,
  compactDocument,
  createBoard,
  DocumentStore,
  encodeSnapshot,
  listChunkNumbers,
  listSnapshots,
  openBoard,
  readSnapshotDocument,
  VaultFileError,
  type VaultStorage,
} from "../module.ts";
import { filesIn, REPLICA_A, REPLICA_B, syncFolder, withVaults } from "./historyKit.ts";

/**
 * Adds notes `prefix0` to `prefix<count-1>`, saving after each, so each is a chunk of its own.
 */
async function addNotes(
  store: DocumentStore,
  board: Board,
  count: number,
  prefix: string,
): Promise<void> {
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `${prefix}${index}`, kind: "note", x: 0, y: 0, w: 1, h: 1 });
    await store.save();
  }
}

/**
 * The block ids a board holds when `replica` opens it afresh from its files.
 */
async function blocksOnDisk(
  storage: VaultStorage,
  id: string,
  replica = REPLICA_A,
): Promise<string[]> {
  const opened = await openBoard(storage, id, replica);
  return [...opened.board.blocks().keys()].sort();
}

/**
 * The ids `addNotes` makes for each prefix and count, sorted.
 */
function notes(...runs: readonly (readonly [string, number])[]): string[] {
  return runs.flatMap(([prefix, count]) =>
    Array.from({ length: count }, (_, index) => `${prefix}${index}`)
  ).sort();
}

/**
 * A snapshot file that passes every file check, claiming `coverage`, whose state is an empty
 * board: what a buggy build or a hostile copy could leave. Returns its name.
 */
async function forgedSnapshot(
  root: string,
  id: string,
  coverage: ReadonlyMap<string, number>,
): Promise<string> {
  const blank = CrdtDocument.create();
  Board.create(blank);
  const forged = await encodeSnapshot(new Map(coverage), blank.exportCanonicalSnapshot(null));
  // A board's snapshots folder appears with its first snapshot (#1422), so the forger makes it.
  await Deno.mkdir(join(root, boardFolder(id), "snapshots"), { recursive: true });
  await Deno.writeFile(join(root, boardFolder(id), "snapshots", forged.name), forged.bytes);
  return forged.name;
}

/**
 * Device B, apart from A, adds `count` notes and compacts twice, so its second run removes the
 * chunks its first snapshot holds; then A, apart from B, adds `fromA` notes and compacts.
 */
async function compactApart(
  [storageA, storageB]: VaultStorage[],
  [rootA, rootB]: string[],
  count: number,
  fromA: number,
): Promise<string> {
  const { id, store, board } = await createBoard(present(storageA), REPLICA_A);
  const folder = boardFolder(id);
  await syncFolder(present(rootA), present(rootB), folder);
  const first = await openBoard(present(storageB), id, REPLICA_B);
  await addNotes(first.store, first.board, count, "b");
  await compactDocument(first.store, 1);
  const second = await openBoard(present(storageB), id, REPLICA_B);
  await addNotes(second.store, second.board, 1, "bLast");
  await compactDocument(second.store, 1);
  await addNotes(store, board, fromA, "a");
  await compactDocument(store, 1);
  return id;
}

Deno.test("snapshot trust: two devices that compacted apart both open every change", async () => {
  await withVaults(2, async (vaults, roots) => {
    const [storageA, storageB] = vaults;
    const [rootA, rootB] = roots;
    const id = await compactApart(vaults, roots, 20, 40);
    const folder = boardFolder(id);
    // B's first chunks are gone: only its own snapshots hold them.
    assertEquals(filesIn(present(rootB), `${folder}/changes/${REPLICA_B}`), [chunkName(21)]);
    await syncFolder(present(rootA), present(rootB), folder);
    await syncFolder(present(rootB), present(rootA), folder);
    const expected = notes(["a", 40], ["b", 20], ["bLast", 1]);
    const onA = await openBoard(present(storageA), id, REPLICA_A);
    assertEquals([...onA.board.blocks().keys()].sort(), expected);
    assertEquals(onA.store.skipped, []);
    assertEquals(await blocksOnDisk(present(storageB), id, REPLICA_B), expected);
    // Opening covers what both snapshots cover, so the next snapshot holds both.
    assertEquals(onA.store.coverage().get(REPLICA_A), 41);
    assertEquals(onA.store.coverage().get(REPLICA_B), 21);
  });
});

Deno.test("snapshot trust: compaction after the two meet keeps every change on both devices", async () => {
  await withVaults(2, async (vaults, roots) => {
    const [storageA, storageB] = vaults;
    const [rootA, rootB] = roots;
    const id = await compactApart(vaults, roots, 20, 40);
    const folder = boardFolder(id);
    const expected = notes(["a", 40], ["b", 20], ["bLast", 1]);
    // Several idle periods, each device syncing both ways after every run.
    for (let round = 0; round < 3; round++) {
      await syncFolder(present(rootA), present(rootB), folder);
      await syncFolder(present(rootB), present(rootA), folder);
      const devices = [{ storage: storageA, replica: REPLICA_A }, {
        storage: storageB,
        replica: REPLICA_B,
      }];
      for (const { storage, replica } of devices) {
        const opened = await openBoard(present(storage), id, replica);
        await compactDocument(opened.store, 1);
      }
    }
    await syncFolder(present(rootA), present(rootB), folder);
    await syncFolder(present(rootB), present(rootA), folder);
    assertEquals(await blocksOnDisk(present(storageA), id), expected);
    assertEquals(await blocksOnDisk(present(storageB), id, REPLICA_B), expected);
    // The snapshot holding both is now the one every other is removed for.
    const snapshots = await listSnapshots(present(storageA), folder);
    assertEquals(snapshots.length, 1);
    assertEquals(present(snapshots[0]).coverage.get(REPLICA_B), 21);
  });
});

Deno.test("snapshot trust: a vault written under the old rules opens with every change", async () => {
  await withVaults(2, async ([storageA, storageB], [rootA, rootB]) => {
    const { id, store, board } = await createBoard(present(storageA), REPLICA_A);
    const folder = boardFolder(id);
    await syncFolder(present(rootA), present(rootB), folder);
    const onB = await openBoard(present(storageB), id, REPLICA_B);
    await addNotes(onB.store, onB.board, 12, "b");
    await compactDocument(onB.store, 1);
    // The old rules removed B's chunks for B's own snapshot, as this build still does; they are
    // removed here by hand, so the files are what an older build left whatever this one does.
    for (const number of (await listChunkNumbers(present(storageB), folder, REPLICA_B))) {
      if (number === 12) continue;
      await Deno.remove(join(present(rootB), folder, "changes", REPLICA_B, chunkName(number)));
    }
    await addNotes(store, board, 30, "a");
    await compactDocument(store, 1);
    await syncFolder(present(rootA), present(rootB), folder);
    await syncFolder(present(rootB), present(rootA), folder);
    const expected = notes(["a", 30], ["b", 12]);
    assertEquals(await blocksOnDisk(present(storageA), id), expected);
    assertEquals(await blocksOnDisk(present(storageB), id, REPLICA_B), expected);
  });
});

Deno.test("snapshot trust: a refresh after another device compacted, then compaction, writes a snapshot", async () => {
  await withVaults(2, async (vaults, roots) => {
    const [storageA] = vaults;
    const [rootA, rootB] = roots;
    const id = await compactApart(vaults, roots, 7, 3);
    const folder = boardFolder(id);
    // A's own runs, so A's first chunks are held only by A's snapshot.
    const again = await openBoard(present(storageA), id, REPLICA_A);
    await addNotes(again.store, again.board, 1, "aLast");
    await compactDocument(again.store, 1);
    const open = await openBoard(present(storageA), id, REPLICA_A);
    await syncFolder(present(rootB), present(rootA), `${folder}/snapshots`);
    await syncFolder(present(rootB), present(rootA), `${folder}/changes/${REPLICA_B}`);
    await open.store.refresh();
    const result = await compactDocument(open.store, 1);
    assert(result.written !== null, "a snapshot holding both devices' changes is written");
    assertEquals(
      await blocksOnDisk(present(storageA), id),
      notes(["a", 3], ["aLast", 1], ["b", 7], ["bLast", 1]),
    );
  });
});

Deno.test("snapshot trust: a forged snapshot hides no chunk and gets none removed", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, 5, "a");
    const forged = await forgedSnapshot(present(root), id, new Map([[REPLICA_A, 1_000]]));
    const opened = await openBoard(present(storage), id, REPLICA_A);
    assertEquals([...opened.board.blocks().keys()].sort(), notes(["a", 5]));
    // Two runs: the second has the forged snapshot (or one built on it) as its previous.
    await compactDocument(opened.store, 1);
    const again = await openBoard(present(storage), id, REPLICA_A);
    await addNotes(again.store, again.board, 1, "x");
    await compactDocument(again.store, 1);
    await Deno.remove(join(present(root), boardFolder(id), "snapshots", forged));
    assertEquals(await blocksOnDisk(present(storage), id), notes(["a", 5], ["x", 1]));
  });
});

Deno.test("snapshot trust: a forged snapshot covering a real one by its numbers never removes it", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, 6, "a");
    await compactDocument(store, 1);
    const folder = boardFolder(id);
    const [real] = await listSnapshots(present(storage), folder);
    const forged = await forgedSnapshot(present(root), id, new Map([[REPLICA_A, 900]]));
    // Runs with the forged one as previous: it claims to cover the real one, and holds nothing.
    for (let round = 0; round < 2; round++) {
      const opened = await openBoard(present(storage), id, REPLICA_A);
      assertEquals(opened.board.blocks().size, 6);
      await compactDocument(opened.store, 1);
    }
    await Deno.remove(join(present(root), folder, "snapshots", forged));
    assert(filesIn(present(root), `${folder}/snapshots`).includes(present(real).name));
    assertEquals(await blocksOnDisk(present(storage), id), notes(["a", 6]));
  });
});

Deno.test("snapshot trust: a chunk the coverage names but the disk lacks is refused by name", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, 4, "a");
    await Deno.remove(join(present(root), boardFolder(id), "changes", REPLICA_A, chunkName(3)));
    const error = await assertRejects(() => store.compact(), VaultFileError);
    assertEquals(error.problem, "missing");
    assertEquals(filesIn(present(root), `${boardFolder(id)}/snapshots`), []);
  });
});

Deno.test("snapshot trust: many devices that compacted apart open together inside a second", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id } = await createBoard(present(storage), REPLICA_A);
    // Twenty devices, each writing and compacting alone, each removing what its snapshot holds.
    const replicas = Array.from(
      { length: 20 },
      (_, index) => `01JB8Q0000000000000000${String(index).padStart(4, "0")}`,
    );
    const folder = boardFolder(id);
    const snapshots = join(present(root), folder, "snapshots");
    for (const replica of replicas) {
      const opened = await openBoard(present(storage), id, replica);
      await addNotes(opened.store, opened.board, 3, `${replica}-`);
      await compactDocument(opened.store, 1);
      // A second run removes the chunks the first snapshot holds.
      const again = await openBoard(present(storage), id, replica);
      await addNotes(again.store, again.board, 1, `${replica}_`);
      await compactDocument(again.store, 1);
      assertEquals((await listChunkNumbers(present(storage), folder, replica)).length, 1);
      // Each device sees only its own snapshot, so the next one starts apart from it.
      for (const name of filesIn(present(root), `${folder}/snapshots`)) {
        if (!name.endsWith(".snap")) continue;
        await renameWithRetry(join(snapshots, name), join(snapshots, `${name}.away`));
      }
    }
    for (const name of filesIn(present(root), `${folder}/snapshots`)) {
      await renameWithRetry(join(snapshots, name), join(snapshots, name.replace(/\.away$/, "")));
    }
    const started = performance.now();
    const opened = await openBoard(present(storage), id, REPLICA_A);
    const took = performance.now() - started;
    assertEquals(opened.board.blocks().size, 80);
    assertFasterThan(took, 1_000, `opening took ${took} ms`);
  });
});

Deno.test("snapshot trust: a snapshot's document is read whole, or nothing for a bad file", async () => {
  await withVaults(1, async ([storage], [root]) => {
    const { id, store, board } = await createBoard(present(storage), REPLICA_A);
    await addNotes(store, board, 2, "a");
    await compactDocument(store, 1);
    const folder = boardFolder(id);
    const [real] = await listSnapshots(present(storage), folder);
    const document = present(
      await readSnapshotDocument(present(storage), folder, present(real).name),
    );
    assertEquals(Board.open(document).blocks().size, 2);
    // Gone, misnamed, damaged or a state that is not a document: nothing to trust.
    assertEquals(
      await readSnapshotDocument(present(storage), folder, `${"0".repeat(64)}.snap`),
      null,
    );
    for (const name of ["__proto__", "constructor", "../doc.json", ""]) {
      assertEquals(await readSnapshotDocument(present(storage), folder, name), null, name);
    }
    const garbage = await encodeSnapshot(new Map([[REPLICA_A, 1]]), new Uint8Array([1, 2, 3]));
    await Deno.writeFile(join(present(root), folder, "snapshots", garbage.name), garbage.bytes);
    assertEquals(await readSnapshotDocument(present(storage), folder, garbage.name), null);
  });
});
