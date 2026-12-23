/**
 * @module
 * The thread index and a thread's messages on disk under the shared migration engine (#1149,
 * ADR-0305): an index of schema 1 or 2 is migrated to the current schema on open as one change
 * and saved with the next save, a quit before that save leaves the folder as it was and the next
 * open makes the same migration, a newer index or thread is refused by name and nothing is
 * written, and a thread is read and written as before.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  CrdtDocument,
  documentFromRoots,
  type GoldenRoots,
  readGoldenFixture,
  readThreadIndexSchema,
  rootsOfDocument,
  THREAD_INDEX_SCHEMA,
  ThreadIndexError,
  ThreadMessagesError,
} from "@notorious/model";
import {
  createVault,
  DocumentStore,
  newId,
  openThreadMessages,
  openThreads,
  THREADS_FOLDER,
  type VaultStorage,
} from "../module.ts";
import { removeWithRetry } from "#test-kit";

const THREAD = "01JB8Q00000000000000000THR";
const FIXTURES = new URL("../../model/tests/fixtures/", import.meta.url);

/**
 * The roots of the fixture frozen at `schema` in `folder`.
 */
async function rootsAt(folder: string, schema: number): Promise<GoldenRoots> {
  const name = `v${String(schema).padStart(3, "0")}.json`;
  const text = await Deno.readTextFile(new URL(`${folder}/${name}`, FIXTURES));
  return readGoldenFixture(text).roots;
}

/**
 * `roots` with the fields of its `meta` map replaced by `changes`.
 */
function withMeta(
  roots: GoldenRoots,
  changes: Readonly<Record<string, string | number>>,
): GoldenRoots {
  const meta = roots["meta"];
  assert(typeof meta === "object" && meta !== null && !Array.isArray(meta), "no meta map");
  return { ...roots, meta: { ...Object.fromEntries(Object.entries(meta)), ...changes } };
}

/**
 * A new vault in a temporary folder, removed after `run`.
 */
async function withVault(run: (storage: VaultStorage) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-families-" }));
  try {
    const { storage } = await createVault(join(root, "vault"));
    await run(storage);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Writes `roots` into the document folder `folder` of kind `kind`, as another device would have.
 */
async function writeOld(
  storage: VaultStorage,
  folder: string,
  kind: "threads" | "thread",
  roots: GoldenRoots,
): Promise<void> {
  await DocumentStore.create(storage, folder, kind);
  const store = await DocumentStore.open(storage, folder, newId());
  store.document.import(documentFromRoots(roots).exportSnapshot());
  await store.save();
}

/**
 * How many change files a document folder holds.
 */
async function chunkCount(storage: VaultStorage, folder: string): Promise<number> {
  let count = 0;
  for (const writer of await storage.list(`${folder}/changes`)) {
    count += (await storage.list(`${folder}/changes/${writer.name}`)).length;
  }
  return count;
}

Deno.test("thread index on disk: two devices that open one index and save read back as that index", async () => {
  await withVault(async (storage) => {
    await writeOld(storage, THREADS_FOLDER, "threads", await rootsAt("threadIndexes", 1));
    const first = await openThreads(storage, newId(), false);
    assert(first !== null);
    // The app quits here, before anything was saved.
    const second = await openThreads(storage, newId(), false);
    assert(second !== null);
    assertEquals(rootsOfDocument(second.store.document), rootsOfDocument(first.store.document));
    // Both devices save: the folder then reads as one migrated index.
    await first.store.save();
    await second.store.save();
    const merged = CrdtDocument.create();
    const reread = await DocumentStore.open(storage, THREADS_FOLDER, newId());
    merged.import(reread.document.exportSince(null));
    assertEquals(rootsOfDocument(merged), rootsOfDocument(first.store.document));
    assertEquals(readThreadIndexSchema(merged), THREAD_INDEX_SCHEMA);
  });
});

Deno.test("thread index on disk: a newer index is refused by name and nothing is written", async () => {
  await withVault(async (storage) => {
    const roots = await rootsAt("threadIndexes", 1);
    const newer = withMeta(roots, { schema: THREAD_INDEX_SCHEMA + 1 });
    await writeOld(storage, THREADS_FOLDER, "threads", newer);
    const written = await chunkCount(storage, THREADS_FOLDER);
    const error = await assertRejects(
      () => openThreads(storage, newId(), false),
      ThreadIndexError,
    );
    assertEquals(error.problem, "newer_schema");
    assertEquals(await chunkCount(storage, THREADS_FOLDER), written);
  });
});

Deno.test("thread on disk: a current thread opens and reads, a newer one is refused, nothing is written", async () => {
  await withVault(async (storage) => {
    const roots = await rootsAt("threadMessages", 1);
    const folder = `docs/${THREAD}`;
    await writeOld(storage, folder, "thread", withMeta(roots, { thread: THREAD }));
    const opened = await openThreadMessages(storage, newId(), THREAD, false);
    assert(opened !== null);
    assertEquals(opened.messages.read().messages.length, 2);
    assert(!opened.store.dirty, "a current thread needs no migration and opens clean");
    const newer = "01JB8Q00000000000000000THS";
    await writeOld(
      storage,
      `docs/${newer}`,
      "thread",
      withMeta(roots, { thread: newer, schema: 2 }),
    );
    const written = await chunkCount(storage, `docs/${newer}`);
    const error = await assertRejects(
      () => openThreadMessages(storage, newId(), newer, false),
      ThreadMessagesError,
    );
    assertEquals(error.problem, "newer_schema");
    assertEquals(await chunkCount(storage, `docs/${newer}`), written);
  });
});
