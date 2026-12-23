/**
 * @module
 * The vault tree, the thread index and a thread that another device updates while this one has
 * the vault open (#1149, ADR-0308): the vault worker notices at its next health check or just
 * before a write, stops writing that document, says so in its health, refuses edits to it by name
 * before they change anything, and keeps what arrives afterwards in the crash journal. A document
 * that is readable again is written again. A schema nobody can read never crashes the vault or
 * shuts it.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { eventually, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import {
  documentFromRoots,
  type GoldenJson,
  migrateThreadIndex,
  migrateThreadMessages,
  migrateTree,
  THREAD_INDEX_MIGRATIONS,
  THREAD_INDEX_SCHEMA,
  THREAD_MESSAGES_MIGRATIONS,
  THREAD_MESSAGES_SCHEMA,
  type ThreadRecord,
  TREE_MIGRATIONS,
  TREE_SCHEMA,
} from "@notorious/model";
import type { ThreadMessageView } from "@notorious/protocol";
import {
  boardFolder,
  DocumentError,
  DocumentStore,
  handleVaultMessage,
  LocalFolderStorage,
  LOOK_BEFORE_WRITE_MS,
  MESSAGE_SAVE_DELAY_MS,
  newId,
  TEMPORARY_SUFFIX,
  THREAD_INDEX_JOURNAL,
  THREAD_JOURNAL_FOLDER,
  THREAD_SAVE_DELAY_MS,
  ThreadJournal,
  THREADS_FOLDER,
  TREE_FOLDER,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";
import { failureCode } from "../src/vaultMessages.ts";

const OTHER = "01JB8Q00000000000000000BBB";
const THREAD = "01JB8Q00000000000000000TTT";

/**
 * A step a newer build would add to a document: it writes a key the current schema does not know.
 */
const FUTURE = {
  from: 0,
  describe: "a step of a newer build",
  apply: (root: { map(name: string): { set(key: string, value: string): void } }) =>
    root.map("meta").set("future", "yes"),
};

/**
 * A vault in a temporary folder with a crash journal beside it, closed and removed after `run`.
 */
async function withVault(
  run: (vault: VaultService, folder: string, journal: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-newer-docs-" }));
  const folder = join(root, "vault");
  const journal = join(root, "journal");
  const vault = await VaultService.start(folder, newId(), true, journal);
  try {
    await run(vault, folder, journal);
  } finally {
    await vault.close().catch(() => {});
    await removeWithRetry(root).catch(() => {});
  }
}

/**
 * Waits `ms`, for a test that needs a timed save to fire.
 */
function wait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/**
 * A record of `thread` changing a board at `at`, by the planner.
 */
function record(thread: string, at: number): ThreadRecord {
  return { thread, board: "01JB8Q00000000000000000BRD", at, author: { kind: "agent", name: "P" } };
}

/**
 * A message numbered `index`.
 */
function message(index: number): ThreadMessageView {
  const id = `01JB8Q${String(index).padStart(20, "0")}`;
  return { id, author: { kind: "agent", name: "Planner" }, at: index, kind: "message", text: "Hi" };
}

/**
 * What a newer build writes to the tree: its schema raised by one, saved as another device's
 * chunk. Answers the chunk's path.
 */
async function newerTree(folder: string): Promise<string> {
  const store = await DocumentStore.open(await LocalFolderStorage.open(folder), TREE_FOLDER, OTHER);
  migrateTree(
    store.document,
    [...TREE_MIGRATIONS, { ...FUTURE, from: TREE_SCHEMA }],
    TREE_SCHEMA + 1,
  );
  return join(folder, (await store.save()) ?? "");
}

/**
 * The same for the thread index.
 */
async function newerIndex(folder: string): Promise<string> {
  const store = await DocumentStore.open(
    await LocalFolderStorage.open(folder),
    THREADS_FOLDER,
    OTHER,
  );
  const next = { ...FUTURE, from: THREAD_INDEX_SCHEMA };
  migrateThreadIndex(store.document, [...THREAD_INDEX_MIGRATIONS, next], THREAD_INDEX_SCHEMA + 1);
  return join(folder, (await store.save()) ?? "");
}

/**
 * The same for a thread's messages.
 */
async function newerThread(folder: string, thread: string): Promise<string> {
  const store = await DocumentStore.open(
    await LocalFolderStorage.open(folder),
    boardFolder(thread),
    OTHER,
  );
  const next = { ...FUTURE, from: THREAD_MESSAGES_SCHEMA };
  migrateThreadMessages(
    store.document,
    [...THREAD_MESSAGES_MIGRATIONS, next],
    THREAD_MESSAGES_SCHEMA + 1,
  );
  return join(folder, (await store.save()) ?? "");
}

/**
 * The names of this device's chunks of the document in `documentFolder`, sorted. A chunk still
 * being written is not one yet.
 */
async function ownChunks(folder: string, documentFolder: string): Promise<string[]> {
  const names: string[] = [];
  const changes = join(folder, documentFolder, "changes");
  for await (const writer of Deno.readDir(changes)) {
    if (writer.name === OTHER) continue;
    for await (const chunk of Deno.readDir(join(changes, writer.name))) {
      if (chunk.name.endsWith(TEMPORARY_SUFFIX)) continue;
      names.push(`${writer.name}/${chunk.name}`);
    }
  }
  return names.sort();
}

/**
 * Waits until this device has at least `count` chunks of the document in `documentFolder` and
 * answers their names. A timed save fires when the machine gets to it, so the test waits for
 * the file, not for a guess at the delay (#1223); a folder not made yet counts as none.
 */
async function chunksWritten(
  folder: string,
  documentFolder: string,
  count: number,
): Promise<string[]> {
  return await eventually(async () => {
    const names = await ownChunks(folder, documentFolder).catch(() => []);
    return names.length >= count ? names : null;
  }, `${count} chunks of ${documentFolder} written`);
}

/**
 * Sends `message` to the worker's handler and answers the reply once it comes, however long the
 * worker takes.
 */
async function ask(
  state: VaultWorkerState,
  message: Record<string, unknown>,
): Promise<VaultReply> {
  const replies: VaultReply[] = [];
  handleVaultMessage(state, { id: 1, ...message }, [], (reply) => replies.push(reply));
  return await eventually(() => replies[0] ?? null, "the worker's answer");
}

/**
 * How many files are in a snapshots folder, none when the folder is not there.
 */
async function snapshotCount(folder: string): Promise<number> {
  try {
    return (await Array.fromAsync(Deno.readDir(folder))).length;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return 0;
    throw error;
  }
}

Deno.test("newer tree: the vault notices at its next check and refuses every tree edit before it changes anything", async () => {
  await withVault(async (vault, folder) => {
    const project = (await vault.createProject("Plans", null)).created;
    assert(project !== null);
    const saved = await ownChunks(folder, TREE_FOLDER);
    assertEquals(vault.health().newerTree, undefined);
    await newerTree(folder);
    // The check is what finds it, not an edit.
    const health = await vault.check();
    assertEquals(health.newerTree, true);
    assertEquals(health.saveProblem, null, "a tree shut for an update is not a failing save");
    assertEquals(health.skipped, []);
    assertEquals(health.newerBoards, [], "no board of its own is shut");
    const before = vault.entries();
    const error = await assertRejects(() => vault.assertTreeWritable(), DocumentError);
    assertEquals(error.problem, "newer_format");
    assertEquals(failureCode(error), "newer_format");
    // Through the worker's messages, each kind of tree edit is refused with that code and the
    // tree in memory is exactly as it was.
    const state = new VaultWorkerState();
    state.service = vault;
    const edits: Record<string, unknown>[] = [
      { type: "vault.project.create", name: "More", parent: null },
      { type: "vault.board.create", name: "Board", parent: project },
      { type: "vault.entry.rename", entry: project, name: "Renamed" },
      { type: "vault.entry.star", entry: project, starred: true },
      { type: "vault.entry.remove", entry: project },
      { type: "vault.retention.set", retention: "90d" },
      { type: "vault.merge", board: null, update: new Uint8Array(0) },
    ];
    for (const edit of edits) {
      const reply = await ask(state, edit);
      assert(reply.type === "error", JSON.stringify(edit).slice(0, 60));
      assertEquals(reply.code, "newer_format", JSON.stringify(edit).slice(0, 60));
    }
    assertEquals(vault.entries(), before);
    assertEquals(vault.retention(), "30d");
    assertEquals(await ownChunks(folder, TREE_FOLDER), saved, "nothing was written");
    // Reading still works.
    assertEquals(vault.entries().map((entry) => entry.name), ["Plans"]);
  });
});

Deno.test("newer tree: a tree that turns newer between the last look and an edit is not written", async () => {
  await withVault(async (vault, folder) => {
    await vault.createProject("Plans", null);
    await vault.check();
    await wait(LOOK_BEFORE_WRITE_MS + 100);
    const before = await ownChunks(folder, TREE_FOLDER);
    await newerTree(folder);
    // No health check has run since: the edit's own look finds it.
    await assertRejects(() => vault.assertTreeWritable(), DocumentError, "newer Notorious");
    assertEquals(vault.health().newerTree, true);
    assertEquals(await ownChunks(folder, TREE_FOLDER), before);
  });
});

Deno.test("newer tree: when the newer chunk is gone the tree is written again and nothing was lost", async () => {
  await withVault(async (vault, folder) => {
    await vault.createProject("Plans", null);
    const chunk = await newerTree(folder);
    assertEquals((await vault.check()).newerTree, true);
    await Deno.remove(chunk);
    const health = await vault.check();
    assertEquals(health.newerTree, undefined);
    await vault.assertTreeWritable();
    const made = await vault.createProject("After", null);
    assertEquals(made.entries.map((entry) => entry.name).sort(), ["After", "Plans"]);
    // A tree that turns newer again is shut again.
    await newerTree(folder);
    assertEquals((await vault.check()).newerTree, true);
  });
});

Deno.test("newer tree: a vault that closes writes nothing more into a shut tree", async () => {
  await withVault(async (vault, folder) => {
    await vault.createProject("Plans", null);
    const before = await ownChunks(folder, TREE_FOLDER);
    await newerTree(folder);
    await vault.check();
    await vault.close();
    assertEquals(await ownChunks(folder, TREE_FOLDER), before);
    // A tree's snapshots folder appears with its first snapshot (#1422), so none is there.
    const snapshots = join(folder, TREE_FOLDER, "snapshots");
    assertEquals(await snapshotCount(snapshots), 0, "no snapshot was written");
  });
});

Deno.test("newer thread index: records wait in the crash journal, a decision is refused, and it is written again once readable", async () => {
  await withVault(async (vault, folder, journal) => {
    await vault.recordThreads([record("t1", 1)]);
    const saved = await chunksWritten(folder, THREADS_FOLDER, 1);
    assertEquals(saved.length, 1);
    const chunk = await newerIndex(folder);
    const health = await vault.check();
    assertEquals(health.newerThreadIndex, true);
    assertEquals(health.saveProblem, null);
    // A record is kept, not written; the thread can still be listed from what is in memory.
    await vault.recordThreads([record("t2", 2)]);
    await wait(THREAD_SAVE_DELAY_MS + 300);
    assertEquals(await ownChunks(folder, THREADS_FOLDER), saved, "nothing was written");
    assertEquals(vault.health().saveProblem, null, "a shut index is not a failing save");
    const kept = await new ThreadJournal(join(journal, THREAD_JOURNAL_FOLDER)).read(
      THREAD_INDEX_JOURNAL,
    );
    assert(kept.length >= 1, "the record waits in the journal");
    // A decision is the person's, so it is refused by name and changes nothing.
    const error = await assertRejects(() => vault.decideThread("t1", "accepted", 5), DocumentError);
    assertEquals(failureCode(error), "newer_format");
    assertEquals((await vault.getThread("t1"))?.state, "open");
    // The newer chunk goes: the index is written again, with the record that waited.
    await Deno.remove(chunk);
    assertEquals((await vault.check()).newerThreadIndex, undefined);
    assertEquals((await chunksWritten(folder, THREADS_FOLDER, 2)).length, 2);
    assertEquals((await vault.decideThread("t1", "accepted", 6)).state, "accepted");
  });
});

Deno.test("newer thread: it can be read, nothing is posted to it, and other threads are not shut", async () => {
  await withVault(async (vault, folder) => {
    const other = "01JB8Q00000000000000000WWW";
    await vault.postMessage(THREAD, message(1));
    await vault.postMessage(other, message(2));
    // Both threads are saved before the other device's chunk arrives.
    const saved = await chunksWritten(folder, boardFolder(THREAD), 1);
    const otherSaved = await chunksWritten(folder, boardFolder(other), 1);
    const chunk = await newerThread(folder, THREAD);
    const health = await vault.check();
    assertEquals(health.newerThreads, [THREAD]);
    assertEquals(health.saveProblem, null);
    const error = await assertRejects(() => vault.postMessage(THREAD, message(3)), DocumentError);
    assertEquals(failureCode(error), "newer_format");
    assertEquals((await vault.readMessages(THREAD, null, 50)).messages.length, 1, "read works");
    await vault.postMessage(other, message(4));
    // The other thread's next save is written, so a save of the shut thread would have been too.
    await chunksWritten(folder, boardFolder(other), otherSaved.length + 1);
    await wait(MESSAGE_SAVE_DELAY_MS);
    assertEquals(await ownChunks(folder, boardFolder(THREAD)), saved, "nothing was written");
    // Readable again: posting works.
    await Deno.remove(chunk);
    assertEquals((await vault.check()).newerThreads, undefined);
    assertEquals((await vault.postMessage(THREAD, message(5))).id, message(5).id);
  });
});

Deno.test("newer documents: a vault opened with a newer tree opens read-only and asks for an update (ADR-0408)", async () => {
  await withVault(async (vault, folder) => {
    await vault.postMessage(THREAD, message(1));
    await vault.close();
    await newerThread(folder, THREAD);
    await newerTree(folder);
    const reopened = await VaultService.start(folder, newId(), false);
    try {
      assertEquals(reopened.health().newerTree, true);
      const refusal = await assertRejects(() => reopened.assertTreeWritable(), DocumentError);
      assertEquals(refusal.problem, "newer_format");
      // The newer thread is still only read: nothing is posted to it.
      await assertRejects(() => reopened.postMessage(THREAD, message(2)));
    } finally {
      await reopened.close().catch(() => {});
    }
  });
});

Deno.test("unreadable schemas: one from another device that is not a whole number is listed, never shuts or crashes the vault", async () => {
  const hostile: GoldenJson[] = ["5", -1, 1.5, null, true, ...PROTOTYPE_WORDS, "x".repeat(100_000)];
  const documents: [string, string | null][] = [
    [TREE_FOLDER, null],
    [THREADS_FOLDER, "threads"],
    [boardFolder(THREAD), "thread"],
  ];
  await withVault(async (vault, folder) => {
    await vault.createProject("Plans", null);
    await vault.recordThreads([record("t1", 1)]);
    await vault.postMessage(THREAD, message(1));
    await wait(THREAD_SAVE_DELAY_MS + 300);
    for (const [round, value] of hostile.entries()) {
      // Each value is written by a device of its own, and removed again after the round.
      const writer = newId();
      const chunks: string[] = [];
      for (const [document, kind] of documents) {
        const files = await LocalFolderStorage.open(folder);
        const store = await DocumentStore.open(files, document, writer);
        // A plain value of any type, as a hostile file could hold.
        store.document.import(hostileSchema(kind, value));
        chunks.push(join(folder, (await store.save()) ?? ""));
      }
      const health = await vault.check();
      const what = String(value).slice(0, 30);
      assertEquals(health.newerTree, undefined, what);
      assertEquals(health.newerThreadIndex, undefined, what);
      assertEquals(health.newerThreads, undefined, what);
      assertEquals(health.saveProblem, null, what);
      const paths = health.skipped.filter((file) => file.problem === "unreadable_schema")
        .map((file) => file.path).sort();
      assertEquals(paths, [THREADS_FOLDER, boardFolder(THREAD), TREE_FOLDER].sort(), what);
      // The vault carries on writing everything.
      await vault.assertTreeWritable();
      await vault.createProject(`Still works ${round}`, null);
      await vault.postMessage(THREAD, message(10 + round));
      for (const chunk of chunks) await Deno.remove(chunk);
      assertEquals((await vault.check()).skipped, [], what);
    }
  });
});

/**
 * An update that sets a document's `meta.schema` to `value`. Enough filler comes first that the
 * number is written after more operations than the vault has seen, so it wins the merge.
 */
function hostileSchema(kind: string | null, value: GoldenJson): Uint8Array {
  const filler: Record<string, { kind: string }> = {};
  for (let at = 0; at < 300; at++) filler[`filler${at}`] = { kind: "note" };
  const meta: GoldenJson = kind === null ? { schema: value } : { kind, schema: value };
  return documentFromRoots({ settings: filler, meta }).exportSnapshot();
}
