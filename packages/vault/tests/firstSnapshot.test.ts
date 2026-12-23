/**
 * The first snapshot of a content document, cut by the content actor where the document is live
 * (ADR-0441): a burst of chunks arrives with a snapshot of the live copy, which the vault worker
 * writes beside them, so the compaction that follows reads a snapshot and the chunks past it,
 * never a whole history. A snapshot that does not hold the chunks it came with (stale, another
 * document's, damaged) is refused and the chunks stay; a write that fails leaves the chunks and no
 * snapshot; two devices read the same document.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  applyContentEdits,
  contentPlainValue,
  type ContentTypePart,
  CrdtDocument,
  createContentDocument,
} from "@notorious/model";
import { BOARD_END } from "@notorious/protocol";
import { type VaultStorage } from "@notorious/storage";
import { text } from "@notorious/validation";
import { REPLICA_A } from "./historyKit.ts";
import {
  BoardJournal,
  connectContent,
  ContentFiles,
  createVault,
  DocumentStore,
  listSnapshots,
  newId,
  snapshotHolds,
} from "../module.ts";
import { compactFiles } from "../src/compactionFiles.ts";
import { rebuildHere } from "../src/compactionSupervisor.ts";
import { removeWithRetry } from "#test-kit";

const REPLICA_B = "01JB8Q00000000000000000BBB";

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

interface Kit {
  readonly storage: VaultStorage;
  readonly document: string;
  readonly journal: BoardJournal;
  readonly root: string;
}

/**
 * A vault with one content document saved at its first state, and a journal folder beside it.
 */
async function withContent(run: (kit: Kit) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-first-snap-" }));
  try {
    const { storage } = await createVault(join(root, "Vault"));
    const document = newId();
    const folder = `docs/${document}`;
    await DocumentStore.create(storage, folder, "content", CELLS.type);
    const store = await DocumentStore.open(storage, folder, REPLICA_A);
    store.document.import(createContentDocument(CELLS, 1).exportSince(null));
    await store.save();
    await run({ storage, document, journal: new BoardJournal(join(root, "journal")), root });
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Sets `count` cells of `copy` as the content actor commits them; answers the chunks it cuts.
 */
function burst(copy: CrdtDocument, count: number, prefix = "k"): Uint8Array[] {
  const before = copy.version();
  const edits = Array.from({ length: count }, (_, index) => ({
    operation: "set" as const,
    root: "cells",
    key: `${prefix}${index}`,
    value: `value ${index}`,
  }));
  for (let start = 0; start < edits.length; start += 100) {
    applyContentEdits(copy, CELLS, edits.slice(start, start + 100));
    copy.commit("content.edit:vaultCells:person");
  }
  return copy.exportSlices(before, 8_000_000).map((slice) => slice.update);
}

/**
 * The names of the snapshots on disk for `document`.
 */
async function snapshotNames(storage: VaultStorage, document: string): Promise<string[]> {
  return (await listSnapshots(storage, `docs/${document}`)).map((snapshot) => snapshot.name);
}

/**
 * How many cells the document in `storage` holds when opened as `replica`.
 */
async function cellCount(storage: VaultStorage, document: string, replica: string) {
  const opened = await DocumentStore.open(storage, `docs/${document}`, replica);
  return Object.keys(contentPlainValue(opened.document, CELLS)["cells"] ?? {}).length;
}

/**
 * The live copy a content actor would hold of `document`.
 */
async function liveOf(files: ContentFiles, document: string): Promise<CrdtDocument> {
  const copy = CrdtDocument.create();
  copy.import((await files.load(document)).state);
  return copy;
}

Deno.test("first snapshot: a burst's snapshot is written beside its chunks and opens whole", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const copy = await liveOf(files, document);
    const chunks = burst(copy, 300);
    await files.write(document, chunks, 0, copy.exportSnapshot());
    const snapshots = await listSnapshots(storage, `docs/${document}`);
    assertEquals(snapshots.length, 1);
    assert(/^[0-9a-f]{64}\.snap$/.test(snapshots[0]?.name ?? ""));
    // It claims this replica's chunks through the last written: the first chunk and the burst's.
    assertEquals(snapshots[0]?.coverage.get(REPLICA_A), 1 + chunks.length);
    assertEquals(await cellCount(storage, document, REPLICA_A), 300);
  });
});

Deno.test("first snapshot: the compaction that follows reads the snapshot and the chunks past it", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const copy = await liveOf(files, document);
    await files.write(document, burst(copy, 300), 0, copy.exportSnapshot());
    const first = (await snapshotNames(storage, document))[0];
    // Ordinary edits after it, one chunk each.
    for (let round = 0; round < 3; round++) {
      await files.write(document, burst(copy, 5, `r${round}`), 0);
    }
    const run = await compactFiles(storage, `docs/${document}`, REPLICA_A, rebuildHere, 1);
    assert(run.written !== null);
    const after = await snapshotNames(storage, document);
    assertEquals(after.length, 2);
    assert(first !== undefined && after.includes(first));
    assertEquals(await cellCount(storage, document, REPLICA_A), 315);
  });
});

Deno.test("first snapshot: a stale snapshot, another document's and damaged bytes are refused, the chunks stay", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const copy = await liveOf(files, document);
    const stale = copy.exportSnapshot();
    const chunks = burst(copy, 50);
    const other = CrdtDocument.create();
    other.import(createContentDocument(CELLS, 2).exportSince(null));
    burst(other, 80, "x");
    const refused = [
      stale,
      other.exportSnapshot(),
      new Uint8Array([1, 2, 3, 4]),
      crypto.getRandomValues(new Uint8Array(4096)),
    ];
    for (const snapshot of refused) {
      await files.write(document, chunks, 0, snapshot);
      assertEquals(await snapshotNames(storage, document), []);
    }
    // Each save's chunks are on disk, for a reader that never saw a snapshot.
    assertEquals(await cellCount(storage, document, REPLICA_A), 50);
  });
});

Deno.test("first snapshot: a snapshot cut after a later edit still holds the chunks it came with", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const copy = await liveOf(files, document);
    const chunks = burst(copy, 60);
    // The actor goes on typing while the save is on its way: its live copy is ahead of the chunks.
    burst(copy, 3, "later");
    const snapshot = copy.exportSnapshot();
    assert(snapshotHolds(snapshot, chunks));
    await files.write(document, chunks, 0, snapshot);
    assertEquals((await snapshotNames(storage, document)).length, 1);
  });
});

Deno.test("first snapshot: a disk that refuses the snapshot keeps the chunks and no snapshot, and the next save goes on", async () => {
  await withContent(async ({ storage, document, journal }) => {
    let refuse = true;
    // Chunks write; the snapshot's write fails as a crash or a full disk would, leaving no file.
    const create = (path: string, bytes: Uint8Array) => {
      if (refuse && path.includes("/snapshots/")) {
        return Promise.reject(new Deno.errors.PermissionDenied("the disk is full"));
      }
      return storage.create(path, bytes);
    };
    const failing: VaultStorage = new Proxy(storage, {
      get: (target, key) => {
        if (key === "create") return create;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const files = new ContentFiles(failing, REPLICA_A, journal);
    const copy = await liveOf(files, document);
    await files.write(document, burst(copy, 40), 0, copy.exportSnapshot());
    assertEquals(await snapshotNames(storage, document), []);
    assertEquals(await cellCount(storage, document, REPLICA_A), 40);
    refuse = false;
    await files.write(document, burst(copy, 10, "again"), 0, copy.exportSnapshot());
    assertEquals((await snapshotNames(storage, document)).length, 1);
    assertEquals(await cellCount(storage, document, REPLICA_A), 50);
  });
});

Deno.test("first snapshot: a second device that has the files opens the same document", async () => {
  await withContent(async ({ storage, document, journal, root }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const copy = await liveOf(files, document);
    await files.write(document, burst(copy, 120), 0, copy.exportSnapshot());
    const { storage: other } = await createVault(join(root, "Other"));
    await copyFolder(join(root, "Vault", "docs"), join(root, "Other", "docs"));
    assertEquals(await cellCount(other, document, REPLICA_B), 120);
    assertEquals((await snapshotNames(other, document)).length, 1);
    // The second device writes on, and the first reads what it wrote.
    const there = await DocumentStore.open(other, `docs/${document}`, REPLICA_B);
    applyContentEdits(there.document, CELLS, [
      { operation: "set", root: "cells", key: "fromB", value: "two" },
    ]);
    there.document.commit("content.edit:vaultCells:person");
    await there.save();
    await copyFolder(join(root, "Other", "docs"), join(root, "Vault", "docs"));
    assertEquals(await cellCount(storage, document, REPLICA_A), 121);
  });
});

Deno.test("first snapshot: a save over its port carries the snapshot, and a hostile one is passed over", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const copy = await liveOf(files, document);
    const chunks = burst(copy, 30);
    const channel = new MessageChannel();
    connectContent(files, document, channel.port1);
    const heard: unknown[] = [];
    channel.port2.onmessage = (event) => heard.push(event.data);
    // A snapshot that is not bytes is no save at all.
    channel.port2.postMessage({ save: { chunks, through: 0, number: 1, snapshot: "text" } });
    channel.port2.postMessage({
      save: { chunks, through: 0, number: 2, snapshot: copy.exportSnapshot() },
    });
    for (let wait = 0; wait < 3_000 && heard.length < 1; wait += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assertEquals(heard, [{ chunked: 2 }]);
    assertEquals((await snapshotNames(storage, document)).length, 1);
    channel.port2.postMessage(BOARD_END);
    channel.port2.close();
  });
});

Deno.test("snapshotHolds: holds what it reaches, and nothing for bytes that do not read", () => {
  const copy = CrdtDocument.create();
  copy.import(createContentDocument(CELLS, 1).exportSince(null));
  const chunks = burst(copy, 10);
  const snapshot = copy.exportSnapshot();
  assert(snapshotHolds(snapshot, chunks));
  assert(snapshotHolds(snapshot, []));
  assertEquals(snapshotHolds(new Uint8Array(0), chunks), false);
  assertEquals(snapshotHolds(snapshot, [new Uint8Array([9, 9, 9])]), false);
  assertEquals(snapshotHolds(CrdtDocument.create().exportSnapshot(), chunks), false);
});

/**
 * Copies a folder's files, recursively, leaving any file that is already there.
 */
async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory) await copyFolder(source, target);
    else if (entry.isFile) await Deno.copyFile(source, target);
  }
}
