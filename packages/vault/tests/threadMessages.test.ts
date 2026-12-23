/**
 * Each thread's messages on disk (threadMessages.ts, #351, ADR-0056): a thread's folder is made
 * by its first message and never before, messages are saved after a short pause and survive
 * closing and opening the vault, posts at once share one store, only threads with a vault id
 * hold messages, a folder holding a board is never read as a thread, the worker refuses
 * messages not in their form before the vault is touched, and a failed save keeps them.
 */
import { newBoard } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { ThreadMessagesError } from "@notorious/model";
import type { ThreadMessageView } from "@notorious/protocol";
import {
  handleVaultMessage,
  LocalFolderStorage,
  MAX_OPEN_THREADS,
  newId,
  threadFolder,
  type VaultReply,
  VaultService,
  VaultThreadMessages,
  VaultWorkerState,
} from "../module.ts";

const THREAD = "01JB8Q00000000000000000THD";

/**
 * A message numbered `index` posted at `at`, by the planner.
 */
function message(index: number, at = index, text = `Message ${index}`): ThreadMessageView {
  const id = `01JB8Q${String(index).padStart(20, "0")}`;
  return { id, author: { kind: "agent", name: "Planner" }, at, kind: "message", text };
}

/**
 * A fresh vault folder, removed after `run`, with the vault's path and this device's replica.
 */
async function withFolder(run: (folder: string, replica: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-messages-" }));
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

Deno.test("thread messages on disk: messages survive closing and opening the vault", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    const request = { ...message(1), kind: "request" as const, text: "Plan Q3 by week" };
    assertEquals(await vault.postMessage(THREAD, request), request);
    await vault.postMessage(THREAD, message(2));
    await vault.close();
    const again = await VaultService.start(folder, replica, false);
    const page = await again.readMessages(THREAD, null, 50);
    assertEquals(page.messages.map((kept) => kept.text), ["Plan Q3 by week", "Message 2"]);
    assertEquals(page.more, false);
    await again.close();
    // The manifest says what the folder holds, the same bytes on every device.
    const manifest = await Deno.readTextFile(join(folder, threadFolder(THREAD), "doc.json"));
    assertEquals(JSON.parse(manifest), { kind: "thread", format: 1 });
  });
});

Deno.test("thread messages on disk: reading a thread nobody posted to makes nothing", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    assertEquals(await vault.readMessages(THREAD, null, 50), { messages: [], more: false });
    await vault.close();
    assertEquals(await exists(join(folder, threadFolder(THREAD))), false);
    assertEquals(vault.health().skipped, []);
  });
});

Deno.test("thread messages on disk: posts at once share one store and are saved together", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    // Fifty posts at once, as several agents and a person would send them.
    await Promise.all(
      Array.from({ length: 50 }, (_unused, index) => vault.postMessage(THREAD, message(index))),
    );
    await vault.close();
    const chunks = [...Deno.readDirSync(join(folder, threadFolder(THREAD), "changes", replica))];
    assert(chunks.length >= 1 && chunks.length <= 3, `${chunks.length} chunks`);
    const again = await VaultService.start(folder, replica, false);
    assertEquals((await again.readMessages(THREAD, null, 200)).messages.length, 50);
    await again.close();
  });
});

Deno.test("thread messages on disk: many threads stay within MAX_OPEN_THREADS once saved", async () => {
  await withFolder(async (folder, replica) => {
    await (await VaultService.start(folder, replica, true)).close();
    const threads = new VaultThreadMessages(await LocalFolderStorage.open(folder), replica);
    const ids = Array.from({ length: MAX_OPEN_THREADS + 8 }, () => newId());
    for (const [index, thread] of ids.entries()) await threads.post(thread, message(index));
    await threads.flush();
    // Each read lets go of saved threads used longest ago; every thread still reads back.
    for (const [index, thread] of ids.entries()) {
      assertEquals((await threads.read(thread, null, 10)).messages, [message(index)]);
    }
    assert(threads.openCount <= MAX_OPEN_THREADS, `${threads.openCount} open`);
  });
});

Deno.test("thread messages on disk: only a thread with a vault id has messages", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    for (const thread of ["t-planner", "../board", "", "x".repeat(27), "constructor"]) {
      const error = await assertRejects(
        () => vault.postMessage(thread, message(1)),
        ThreadMessagesError,
      );
      assertEquals(error.problem, "other_thread", thread);
    }
    await vault.close();
  });
});

Deno.test("thread messages on disk: a board's folder is never read or written as a thread", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    const made = await newBoard(vault, "Plan");
    const board = made.board ?? "";
    const error = await assertRejects(
      () => vault.postMessage(board, message(1)),
      ThreadMessagesError,
    );
    assertEquals(error.problem, "not_a_thread");
    await assertRejects(() => vault.readMessages(board, null, 10), ThreadMessagesError);
    await vault.close();
    const manifest = await Deno.readTextFile(join(folder, "docs", board, "doc.json"));
    assertEquals(JSON.parse(manifest).kind, "board");
  });
});

Deno.test("thread messages on disk: security: prototype words and markup are kept as text", async () => {
  await withFolder(async (folder, replica) => {
    const vault = await VaultService.start(folder, replica, true);
    await expectPrototypeUntouched(async () => {
      for (const [index, word] of PROTOTYPE_WORDS.entries()) {
        await vault.postMessage(THREAD, message(index, index, `${word} <img src=x onerror=1>`));
      }
      const page = await vault.readMessages(THREAD, null, 200);
      assertEquals(page.messages.length, PROTOTYPE_WORDS.length);
      assert(page.messages.every((kept) => kept.text.endsWith("<img src=x onerror=1>")));
    });
    await vault.close();
  });
});

Deno.test("thread messages on disk: a save that fails keeps the messages and says why", async () => {
  await withFolder(async (folder, replica) => {
    await (await VaultService.start(folder, replica, true)).close();
    const threads = new VaultThreadMessages(await LocalFolderStorage.open(folder), replica);
    await threads.post(THREAD, message(1));
    // Something already holds the name of the next chunk, so the save cannot write it; a file
    // is never replaced, so the save fails rather than overwriting it.
    const replicaFolder = join(folder, threadFolder(THREAD), "changes", replica);
    await Deno.mkdir(replicaFolder, { recursive: true });
    await Deno.writeTextFile(join(replicaFolder, "000001.chg"), "in the way");
    await assertRejects(() => threads.flush());
    assert(threads.saveProblem !== null);
    assertEquals((await threads.read(THREAD, null, 10)).messages, [message(1)]);
    await Deno.remove(join(replicaFolder, "000001.chg"));
    await threads.flush();
    assertEquals(threads.saveProblem, null);
    const again = await VaultService.start(folder, replica, false);
    assertEquals((await again.readMessages(THREAD, null, 10)).messages, [message(1)]);
    await again.close();
  });
});

Deno.test("thread message: posts and reads not in their form are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const replies: VaultReply[] = [];
  const send = (sent: Record<string, unknown>) =>
    handleVaultMessage(state, { id: 1, ...sent }, [], (reply) => replies.push(reply));
  const good = message(1);
  // Each case breaks one field: the thread, the message's id, author, kind, time or text, an
  // extra field, the page's start or its limit.
  const cases: Record<string, unknown>[] = [
    { type: "vault.thread.post", thread: "t-planner", message: good },
    { type: "vault.thread.post", thread: "__proto__", message: good },
    { type: "vault.thread.post", thread: THREAD, message: { ...good, id: "../../etc" } },
    { type: "vault.thread.post", thread: THREAD, message: { ...good, author: null } },
    { type: "vault.thread.post", thread: THREAD, message: { ...good, kind: "system" } },
    { type: "vault.thread.post", thread: THREAD, message: { ...good, at: -1 } },
    { type: "vault.thread.post", thread: THREAD, message: { ...good, text: "" } },
    { type: "vault.thread.post", thread: THREAD, message: { ...good, text: "x".repeat(10_001) } },
    { type: "vault.thread.post", thread: THREAD, message: { ...good, extra: true } },
    { type: "vault.thread.read", thread: THREAD, before: "constructor", limit: 10 },
    { type: "vault.thread.read", thread: THREAD, before: null, limit: 0 },
    { type: "vault.thread.read", thread: THREAD, before: null, limit: 201 },
    { type: "vault.thread.read", thread: THREAD, before: null },
  ];
  for (const sent of cases) assert(send(sent), JSON.stringify(sent).slice(0, 60));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(replies.length, cases.length);
  for (const reply of replies) {
    assert(reply.type === "error");
    assertEquals(reply.code, "invalid_message", "refused for the input, not for the missing vault");
  }
});
