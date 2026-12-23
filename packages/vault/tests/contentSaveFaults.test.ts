/**
 * A content document's chunk save meets a disk that keeps a file and reports it as failed (#3960),
 * as a network folder does when the answer is lost after the file arrived. The retry finds the
 * replica's own next number taken. Each test ends with every edit read back from the files, once,
 * no gap and no repeat in the chunk numbers, over a restart too, and with a file that is not the
 * earlier save still refused, never written over and never losing an edit.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  applyContentEdits,
  contentPlainValue,
  type ContentTypePart,
  CrdtDocument,
  createContentDocument,
  seededRandom,
} from "@notorious/model";
import { BOARD_END } from "@notorious/protocol";
import { StorageExistsError, StorageFailedError, type VaultStorage } from "@notorious/storage";
import { text } from "@notorious/validation";
import { REPLICA_A, REPLICA_B } from "./historyKit.ts";
import {
  BoardJournal,
  ChunkAppender,
  chunkName,
  connectContent,
  ContentFiles,
  createVault,
  DocumentStore,
  newId,
} from "../module.ts";
import { MOST_PASSED_OVER } from "../src/ownChunkHeld.ts";
import { removeWithRetry } from "#test-kit";

const CELLS: ContentTypePart = {
  type: "vaultSaveCells",
  roots: { cells: { kind: "map", value: text({ max: 200 }), maxKeys: 10_000 } },
  limits: { maxEdits: 100, maxValueLength: 1_000 },
  create: () => [],
  summary: () => "",
  searchText: () => "",
  writers: { markdown: () => "" },
  steps: [],
};

/**
 * The kit one test runs in: the real storage, a copy of it that can keep a chunk and report it as
 * failed, the document's id and its crash journal.
 */
interface Kit {
  readonly storage: VaultStorage;
  readonly ghosting: VaultStorage;
  readonly ghosts: { remaining: number };
  readonly document: string;
  readonly folder: string;
  readonly journal: BoardJournal;
  readonly root: string;
}

/**
 * A vault with one content document saved at its first state, whose storage can be told to keep
 * the next `ghosts.remaining` chunks it is given and still report each as failed.
 */
async function withContent(run: (kit: Kit) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-content-save-" }));
  try {
    const { storage } = await createVault(join(root, "Vault"));
    // One content document, saved at its first state, so its replica's chunks start at number 1.
    const document = newId();
    const folder = `docs/${document}`;
    await DocumentStore.create(storage, folder, "content", CELLS.type);
    const store = await DocumentStore.open(storage, folder, REPLICA_A);
    store.document.import(createContentDocument(CELLS, 1).exportSince(null));
    await store.save();
    // A copy of the storage that, while `remaining` lasts, keeps each chunk it is given and then
    // reports the write as failed, as a network folder does when the answer is lost.
    const ghosts = { remaining: 0 };
    const ghosting: VaultStorage = {
      list: (path) => storage.list(path),
      read: (path) => storage.read(path),
      remove: (path) => storage.remove(path),
      create: async (path, data) => {
        await storage.create(path, data);
        if (path.includes("/changes/") && ghosts.remaining > 0) {
          ghosts.remaining -= 1;
          throw new StorageFailedError("failed", path, { cause: new Error("the answer was lost") });
        }
      },
    };
    await run({
      storage,
      ghosting,
      ghosts,
      document,
      folder,
      journal: new BoardJournal(join(root, "journal")),
      root,
    });
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * One edit of `copy` setting `key`.
 */
function edit(copy: CrdtDocument, key: string, value: string): void {
  applyContentEdits(copy, CELLS, [{ operation: "set", root: "cells", key, value }]);
  copy.commit("content.edit:vaultSaveCells:person");
}

/**
 * Everything of `copy` past `saved`, cut as the content actor cuts it.
 */
function cut(copy: CrdtDocument, saved: Uint8Array): Uint8Array[] {
  return copy.exportSlices(saved, 1_000_000).map((slice) => slice.update);
}

/**
 * The live copy a content actor holds after a load.
 */
function liveCopy(state: Uint8Array): CrdtDocument {
  const copy = CrdtDocument.create();
  copy.import(state);
  return copy;
}

/**
 * The numbers of this replica's chunks of the document on the disk, in order.
 */
async function chunkNumbers(kit: Kit): Promise<number[]> {
  const names = await kit.storage.list(`${kit.folder}/changes/${REPLICA_A}`);
  return names.map((entry) => Number.parseInt(entry.name.slice(0, 6), 10)).sort((earlier, later) =>
    earlier - later
  );
}

/**
 * Waits until `ready` holds, or two seconds.
 */
async function until(ready: () => boolean): Promise<void> {
  for (let wait = 0; wait < 200 && !ready(); wait += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * The cells the document's files hold when they are read again from nothing.
 */
async function cellsOnDisk(kit: Kit): Promise<unknown> {
  const reopened = await DocumentStore.open(kit.storage, kit.folder, REPLICA_B);
  assertEquals(reopened.skipped, []);
  return contentPlainValue(reopened.document, CELLS);
}

Deno.test("content save faults: a chunk the disk kept but reported as failed is passed over, and the retry saves once", async () => {
  await withContent(async (kit) => {
    const files = new ContentFiles(kit.ghosting, REPLICA_A, kit.journal);
    const loaded = await files.load(kit.document);
    const copy = liveCopy(loaded.state);
    edit(copy, "a", "one");
    kit.ghosts.remaining = 1;
    await assertRejects(
      () => files.write(kit.document, cut(copy, loaded.saved), 0),
      StorageFailedError,
    );
    // The edit was in the actor, which cuts from the same version again, now with another edit.
    edit(copy, "b", "two");
    await files.write(kit.document, cut(copy, loaded.saved), 0);
    const numbers = await chunkNumbers(kit);
    assertEquals(numbers, numbers.map((_, at) => at + 1), "no gap and no repeat");
    assertEquals(numbers.length, 3, "the first chunk, the one the disk kept and the retry");
    assertEquals(await cellsOnDisk(kit), { cells: { a: "one", b: "two" } });
    // The next save goes on from the number after the retry.
    edit(copy, "c", "three");
    const saved = copy.version();
    edit(copy, "d", "four");
    await files.write(kit.document, cut(copy, saved), 0);
    assertEquals((await chunkNumbers(kit)).length, 4);
  });
});

Deno.test("content save faults: the app quit after a chunk was kept and reported as failed, and the next save goes on", async () => {
  await withContent(async (kit) => {
    const files = new ContentFiles(kit.ghosting, REPLICA_A, kit.journal);
    const loaded = await files.load(kit.document);
    const copy = liveCopy(loaded.state);
    edit(copy, "kept", "by the disk");
    kit.ghosts.remaining = 1;
    await assertRejects(
      () => files.write(kit.document, cut(copy, loaded.saved), 0),
      StorageFailedError,
    );
    // Quit here: the next open reads the file the disk kept and numbers after it.
    const again = new ContentFiles(kit.ghosting, REPLICA_A, kit.journal);
    const reloaded = await again.load(kit.document);
    const restored = liveCopy(reloaded.state);
    assertEquals(contentPlainValue(restored, CELLS), { cells: { kept: "by the disk" } });
    assertEquals(restored.changedSince(reloaded.saved), false, "nothing is left to save twice");
    edit(restored, "later", "after the restart");
    await again.write(kit.document, cut(restored, reloaded.saved), 0);
    const numbers = await chunkNumbers(kit);
    assertEquals(numbers, numbers.map((_, at) => at + 1), "the next number follows the file kept");
    assertEquals(await cellsOnDisk(kit), {
      cells: { kept: "by the disk", later: "after the restart" },
    });
  });
});

Deno.test("content save faults: several chunks kept and reported as failed in a row are each passed over once", async () => {
  await withContent(async (kit) => {
    const files = new ContentFiles(kit.ghosting, REPLICA_A, kit.journal);
    const loaded = await files.load(kit.document);
    const copy = liveCopy(loaded.state);
    const wanted: Record<string, string> = {};
    for (let index = 0; index < 4; index++) {
      edit(copy, `k${index}`, `v${index}`);
      wanted[`k${index}`] = `v${index}`;
      kit.ghosts.remaining = 1;
      await assertRejects(
        () => files.write(kit.document, cut(copy, loaded.saved), 0),
        StorageFailedError,
      );
    }
    await files.write(kit.document, cut(copy, loaded.saved), 0);
    const numbers = await chunkNumbers(kit);
    assertEquals(numbers, numbers.map((_, at) => at + 1), "no gap and no repeat");
    assertEquals(await cellsOnDisk(kit), { cells: wanted });
  });
});

Deno.test("content save faults: a save of several chunks whose middle one was kept loses none and takes no number twice", async () => {
  await withContent(async (kit) => {
    const appender = new ChunkAppender(kit.ghosting, kit.folder, REPLICA_A, 2);
    const copy = CrdtDocument.create();
    copy.import(createContentDocument(CELLS, 1).exportSince(null));
    const base = copy.version();
    const updates: Uint8Array[] = [];
    for (const key of ["x", "y", "z"]) {
      const before = copy.version();
      edit(copy, key, key.toUpperCase());
      updates.push(copy.exportSince(before));
    }
    // The second chunk of the three is placed and then reported as failed.
    kit.ghosts.remaining = 0;
    const first = await appender.append(updates.slice(0, 1));
    assertEquals(first.length, 1);
    kit.ghosts.remaining = 1;
    await assertRejects(() => appender.append(updates.slice(1)), StorageFailedError);
    assertEquals(appender.nextChunk, 3, "the number is left for the retry");
    // The retry cuts everything past the version the files hold: all three, as one.
    const paths = await appender.append([copy.exportSince(base)]);
    assertEquals(paths.length, 1);
    assert(paths[0]?.endsWith(chunkName(4)), `the retry went to ${paths[0]}`);
    assertEquals(appender.nextChunk, 5);
  });
});

Deno.test("content save faults: a file under the number that is not the earlier save is still refused and nothing is lost", async () => {
  await withContent(async (kit) => {
    const files = new ContentFiles(kit.ghosting, REPLICA_A, kit.journal);
    const loaded = await files.load(kit.document);
    const copy = liveCopy(loaded.state);
    edit(copy, "mine", "wanted");
    const folder = `${kit.folder}/changes/${REPLICA_A}`;
    const next = `${folder}/${chunkName(2)}`;
    // Bytes that are no chunk.
    await kit.storage.create(next, new Uint8Array(64).fill(9));
    await assertRejects(
      () => files.write(kit.document, cut(copy, loaded.saved), 0),
      StorageExistsError,
    );
    assertEquals(await kit.storage.read(next), new Uint8Array(64).fill(9), "left as it was");
    await kit.storage.remove(next);
    // A whole chunk of this replica's name that brings an edit the actor does not hold.
    const stranger = CrdtDocument.create();
    stranger.import(loaded.state);
    edit(stranger, "theirs", "not mine");
    const other = new ChunkAppender(kit.storage, kit.folder, REPLICA_A, 2);
    await other.append(cut(stranger, loaded.saved));
    await assertRejects(
      () => files.write(kit.document, cut(copy, loaded.saved), 0),
      StorageExistsError,
    );
    await kit.storage.remove(next);
    // Another replica's chunk placed under this replica's name and number.
    const foreignFolder = `${kit.folder}/changes/${REPLICA_B}`;
    await new ChunkAppender(kit.storage, kit.folder, REPLICA_B, 1).append(
      cut(copy, loaded.saved),
    );
    await kit.storage.create(next, await kit.storage.read(`${foreignFolder}/${chunkName(1)}`));
    await assertRejects(
      () => files.write(kit.document, cut(copy, loaded.saved), 0),
      StorageExistsError,
    );
    await kit.storage.remove(next);
    // With the way clear, the edit that waited is saved.
    await files.write(kit.document, cut(copy, loaded.saved), 0);
    assertEquals(await cellsOnDisk(kit), { cells: { mine: "wanted" } });
  });
});

Deno.test("content save faults: a folder full of chunks kept under this replica's name ends the save in its refusal", async () => {
  await withContent(async (kit) => {
    const files = new ContentFiles(kit.ghosting, REPLICA_A, kit.journal);
    const loaded = await files.load(kit.document);
    const copy = liveCopy(loaded.state);
    edit(copy, "first", "1");
    const updates = cut(copy, loaded.saved);
    // More whole chunks of this replica's own, each holding what the retry holds, than one save
    // passes over: the save ends in the refusal and the edit waits.
    const filler = new ChunkAppender(kit.storage, kit.folder, REPLICA_A, 2);
    for (let count = 0; count < MOST_PASSED_OVER + 1; count++) await filler.append(updates);
    await assertRejects(() => files.write(kit.document, updates, 0), StorageExistsError);
  });
});

Deno.test("content save faults: a chunk kept and reported as failed leaves the journal whole until a save is confirmed", async () => {
  await withContent(async (kit) => {
    const files = new ContentFiles(kit.ghosting, REPLICA_A, kit.journal);
    const loaded = await files.load(kit.document);
    const copy = liveCopy(loaded.state);
    const before = copy.version();
    edit(copy, "journaled", "kept");
    assert(files.append(kit.document, copy.exportSince(before)));
    assert(await files.whenKept(kit.document));
    kit.ghosts.remaining = 1;
    await assertRejects(
      () => files.write(kit.document, cut(copy, loaded.saved), 1),
      StorageFailedError,
    );
    assertEquals((await kit.journal.read(kit.document)).length, 1);
    await files.write(kit.document, cut(copy, loaded.saved), 1);
    assertEquals(await kit.journal.read(kit.document), []);
    assertEquals(await cellsOnDisk(kit), { cells: { journaled: "kept" } });
  });
});

Deno.test("content save faults: a save sent again over the port after a kept chunk is answered once, and the journal is cleared", async () => {
  await withContent(async (kit) => {
    const files = new ContentFiles(kit.ghosting, REPLICA_A, kit.journal);
    const loaded = await files.load(kit.document);
    const copy = liveCopy(loaded.state);
    const channel = new MessageChannel();
    connectContent(files, kit.document, channel.port1);
    const heard: unknown[] = [];
    channel.port2.onmessage = (event) => heard.push(event.data);
    const before = copy.version();
    edit(copy, "typed", "words");
    channel.port2.postMessage(copy.exportSince(before));
    await until(() => heard.length >= 1);
    kit.ghosts.remaining = 1;
    channel.port2.postMessage({ save: { chunks: cut(copy, loaded.saved), through: 1, number: 1 } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEquals(heard, [{ kept: 1 }], "a save the disk reported as failed is not confirmed");
    // The content actor cuts the save again from the same version, as its retry does.
    channel.port2.postMessage({ save: { chunks: cut(copy, loaded.saved), through: 1, number: 2 } });
    await until(() => heard.length >= 2);
    assertEquals(heard[1], { saved: 1, chunked: 2 });
    assertEquals(await kit.journal.read(kit.document), []);
    assertEquals(await cellsOnDisk(kit), { cells: { typed: "words" } });
    channel.port2.postMessage(BOARD_END);
    await until(() => !files.has(kit.document));
    channel.port2.close();
  });
});

Deno.test("content save faults: a disk that fails or keeps chunks at random loses no edit and leaves no gap", async () => {
  const random = seededRandom(3960);
  await withContent(async (kit) => {
    const faulty: VaultStorage = {
      list: (path) => kit.storage.list(path),
      read: (path) => kit.storage.read(path),
      remove: (path) => kit.storage.remove(path),
      create: async (path, data) => {
        const roll = path.includes("/changes/") ? random() : 1;
        // One write in six is refused before anything is placed, one in six is kept and reported
        // as failed.
        if (roll < 0.17) throw new StorageFailedError("full", path);
        await kit.storage.create(path, data);
        if (roll < 0.34) throw new StorageFailedError("failed", path);
      },
    };
    const files = new ContentFiles(faulty, REPLICA_A, kit.journal);
    let loaded = await files.load(kit.document);
    const copy = liveCopy(loaded.state);
    const wanted: Record<string, string> = {};
    for (let index = 0; index < 40; index++) {
      edit(copy, `k${index}`, `v${index}`);
      wanted[`k${index}`] = `v${index}`;
      // The actor cuts again from the version the files hold until a save is confirmed.
      for (let attempt = 0; attempt < 40 && copy.changedSince(loaded.saved); attempt++) {
        try {
          await files.write(kit.document, cut(copy, loaded.saved), 0);
          loaded = { state: loaded.state, saved: copy.version() };
        } catch (error) {
          assert(
            error instanceof StorageFailedError || error instanceof StorageExistsError,
            `${error}`,
          );
        }
      }
      assertEquals(copy.changedSince(loaded.saved), false, "the edit was saved in the end");
    }
    const numbers = await chunkNumbers(kit);
    assertEquals(numbers, numbers.map((_, at) => at + 1), "no gap and no repeat");
    assertEquals(await cellsOnDisk(kit), { cells: wanted });
    // Read again from nothing, as a restart does, the document is the same and nothing is left to save.
    const again = await new ContentFiles(kit.storage, REPLICA_A, kit.journal).load(kit.document);
    const restored = liveCopy(again.state);
    assertEquals(contentPlainValue(restored, CELLS), { cells: wanted });
    assertEquals(restored.changedSince(again.saved), false);
  });
});
