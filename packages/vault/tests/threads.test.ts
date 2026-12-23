/**
 * The vault's thread index on disk (threads.ts, #262, ADR-0053): the `threads/` folder is made
 * the first time a thread is recorded and never before, records are saved after a short pause
 * and survive closing and opening the vault, records arriving at once share one store, the
 * worker refuses records not in their form before the vault is touched, and an index a newer
 * build wrote is refused by name.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { ThreadIndexError, type ThreadRecord } from "@notorious/model";
import {
  DocumentError,
  handleVaultMessage,
  LocalFolderStorage,
  newId,
  THREADS_FOLDER,
  type VaultReply,
  VaultService,
  VaultThreads,
  VaultWorkerState,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";

/**
 * A record of `thread` changing `board` at `at`, by the planner.
 */
function record(thread: string, board: string, at: number): ThreadRecord {
  return { thread, board, at, author: { kind: "agent", name: "Planner" } };
}

/**
 * A fresh vault folder, removed after `run`, with the vault's path and this device's replica.
 */
async function withFolder(run: (folder: string, replica: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-threads-" }));
  try {
    await run(join(root, "vault"), newId());
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Whether `path` exists.
 */
async function exists(path: string): Promise<boolean> {
  return await Deno.stat(path).then(() => true, () => false);
}

Deno.test("threads: recorded threads survive closing and opening the vault", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    await vault.recordThreads([record("t1", BOARD, 1), record("t1", OTHER, 2)]);
    await vault.recordThreads([record("t2", BOARD, 3)]);
    assertEquals((await vault.listThreads(BOARD)).map((thread) => thread.id), ["t2", "t1"]);
    await vault.close();
    const again = await VaultService.start(folder, replica, false);
    const threads = await again.listThreads(null);
    assertEquals(threads.map((thread) => [thread.id, thread.boards]), [
      ["t2", [BOARD]],
      ["t1", [OTHER, BOARD]],
    ]);
    assertEquals(threads[1]?.author, { kind: "agent", name: "Planner" });
    assertEquals((await again.listThreads(OTHER)).map((thread) => thread.id), ["t1"]);
    await again.close();
    // The manifest says what the folder holds, the same bytes on every device.
    const manifest = await Deno.readTextFile(join(folder, THREADS_FOLDER, "doc.json"));
    assertEquals(JSON.parse(manifest), { kind: "threads", format: 1 });
  });
});

Deno.test("threads: a vault no thread changed is left as it was, and lists none", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    assertEquals(await vault.listThreads(null), []);
    await vault.recordThreads([]);
    await vault.close();
    assertEquals(await exists(join(folder, THREADS_FOLDER)), false);
    assertEquals(vault.health().skipped, []);
  });
});

Deno.test("threads: records sent at once share one index and are saved together", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    // Fifty batches at once, as fifteen writers on several boards would send them.
    await Promise.all(
      Array.from(
        { length: 50 },
        (_unused, at) => vault.recordThreads([record(`t${at}`, BOARD, at)]),
      ),
    );
    await vault.close();
    const chunks = [...Deno.readDirSync(join(folder, THREADS_FOLDER, "changes", replica))];
    assert(chunks.length >= 1 && chunks.length <= 3, `${chunks.length} chunks`);
    const again = await VaultService.start(folder, replica, false);
    assertEquals((await again.listThreads(null)).length, 50);
    await again.close();
  });
});

Deno.test("threads: a record not in its form keeps nothing of its batch", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    await vault.recordThreads([record("kept", BOARD, 1)]);
    await assertRejects(
      () => vault.recordThreads([record("good", BOARD, 2), record("a b", BOARD, 3)]),
      ThreadIndexError,
    );
    assertEquals((await vault.listThreads(null)).map((thread) => thread.id), ["kept"]);
    await vault.close();
  });
});

Deno.test("threads: security: prototype-named threads are kept and listed as text", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    await expectPrototypeUntouched(async () => {
      const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
      await vault.recordThreads(words.map((word, at) => record(word, BOARD, at + 1)));
      const listed = await vault.listThreads(BOARD);
      assertEquals(new Set(listed.map((thread) => thread.id)), new Set(words));
    });
    await vault.close();
  });
});

Deno.test("threads: an index from a newer build is refused by name, never rewritten", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    await vault.recordThreads([record("t1", BOARD, 1)]);
    await vault.close();
    const manifest = join(folder, THREADS_FOLDER, "doc.json");
    // A newer build's doc.json format; the file is replaced here only to stand in for one.
    await Deno.remove(manifest);
    await Deno.writeTextFile(manifest, JSON.stringify({ kind: "threads", format: 99 }));
    const again = await VaultService.start(folder, replica, false);
    const error = await assertRejects(() => again.listThreads(null), DocumentError);
    assertEquals(error.problem, "newer_format");
    await assertRejects(() => again.recordThreads([record("t2", BOARD, 2)]), DocumentError);
    await again.close();
    assertEquals(JSON.parse(await Deno.readTextFile(manifest)).format, 99);
  });
});

Deno.test("threads message: records and listings not in their form are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const replies: VaultReply[] = [];
  const send = (message: Record<string, unknown>) =>
    handleVaultMessage(state, { id: 1, ...message }, [], (reply) => replies.push(reply));
  const good = record("t1", BOARD, 1);
  // Each case breaks one field of a record or a listing: emptiness, its type, a thread id, a
  // board id, a time, an author, an extra field, too many records, or a limit out of range.
  const cases: Record<string, unknown>[] = [
    { type: "vault.threads.record", records: [] },
    { type: "vault.threads.record", records: "t1" },
    { type: "vault.threads.record", records: [{ ...good, thread: "a b" }] },
    { type: "vault.threads.record", records: [{ ...good, thread: "x".repeat(65) }] },
    { type: "vault.threads.record", records: [{ ...good, board: "../../etc" }] },
    { type: "vault.threads.record", records: [{ ...good, at: -1 }] },
    { type: "vault.threads.record", records: [{ ...good, author: { kind: "admin", name: "x" } }] },
    { type: "vault.threads.record", records: [{ ...good, extra: true }] },
    { type: "vault.threads.record", records: Array.from({ length: 1_001 }, () => good) },
    { type: "vault.threads.list", board: null, limit: 0 },
    { type: "vault.threads.list", board: null, limit: 501 },
    { type: "vault.threads.list", board: "constructor", limit: 10 },
    { type: "vault.threads.list", board: null },
  ];
  for (const message of cases) assert(send(message), JSON.stringify(message).slice(0, 60));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(replies.length, cases.length);
  for (const reply of replies) {
    assert(reply.type === "error");
    assertEquals(reply.code, "invalid_message", "refused for the input, not for the missing vault");
  }
});

Deno.test("threads: a save that fails keeps the records and says why, and the next one writes them", async () => {
  await withFolder(async (folder, replica) => {
    await (await VaultService.start(folder, replica, true)).close();
    const threads = new VaultThreads(await LocalFolderStorage.open(folder), replica);
    await threads.record([record("t1", BOARD, 1)]);
    // Something already holds the name of the next chunk, so the save cannot write it; a file
    // is never replaced, so the save fails rather than overwriting it.
    const replicaFolder = join(folder, THREADS_FOLDER, "changes", replica);
    await Deno.mkdir(replicaFolder, { recursive: true });
    await Deno.writeTextFile(join(replicaFolder, "000001.chg"), "in the way");
    await assertRejects(() => threads.flush());
    assert(threads.saveProblem !== null);
    assertEquals((await threads.list(null)).map((thread) => thread.id), ["t1"]);
    await Deno.remove(join(replicaFolder, "000001.chg"));
    await threads.flush();
    assertEquals(threads.saveProblem, null);
    const again = await VaultService.start(folder, replica, false);
    assertEquals((await again.listThreads(null)).map((thread) => thread.id), ["t1"]);
    await again.close();
  });
});

Deno.test("threads: a decision survives closing and opening the vault, and makes the index", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    // No thread was recorded yet, so deciding one makes the index.
    const accepted = await vault.decideThread("t1", "accepted", 10);
    assertEquals([accepted.state, accepted.stateAt], ["accepted", 10]);
    await vault.recordThreads([record("t2", BOARD, 3)]);
    await vault.decideThread("t2", "discarded", 20);
    await vault.close();
    const again = await VaultService.start(folder, replica, false);
    assertEquals((await again.getThread("t1"))?.state, "accepted");
    assertEquals((await again.getThread("t2"))?.state, "discarded");
    assertEquals(await again.getThread("t-none"), null);
    await again.close();
  });
});

Deno.test("threads message: decisions and lookups not in their form are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const replies: VaultReply[] = [];
  const send = (message: Record<string, unknown>) =>
    handleVaultMessage(state, { id: 1, ...message }, [], (reply) => replies.push(reply));
  const good = { type: "vault.threads.decide", thread: "t1", decision: "accepted", at: 1 };
  const cases: Record<string, unknown>[] = [
    { ...good, decision: "open" },
    { ...good, decision: "__proto__" },
    { ...good, thread: "a b" },
    { ...good, thread: "../t1" },
    { ...good, at: -1 },
    { ...good, at: 1.5 },
    { ...good, extra: true },
    { type: "vault.threads.get", thread: "constructor x" },
    { type: "vault.threads.get" },
  ];
  for (const message of cases) assert(send(message), JSON.stringify(message).slice(0, 60));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(replies.length, cases.length);
  for (const reply of replies) {
    assert(reply.type === "error");
    assertEquals(reply.code, "invalid_message", "refused for the input, not for the missing vault");
  }
});
