/**
 * @module
 * The vault tree, the thread index and a thread that another device updates while this core has
 * the vault open (#1149, ADR-0308), end to end in the core: the vault worker notices at its next
 * health check; a newer tree shuts every board of the vault to the person and to agents with
 * `not_allowed` and the fixed words, and refuses tree edits by name; a newer thread index refuses
 * accepting and discarding before any board is touched; a newer thread refuses posts but can be
 * read; each is written again once readable.
 */
import { runBoardCommand } from "./projectKit.ts";
import { admittedDevice, coreDevice, testDevice } from "#vault-devices";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import {
  migrateThreadIndex,
  migrateThreadMessages,
  migrateTree,
  THREAD_INDEX_MIGRATIONS,
  THREAD_INDEX_SCHEMA,
  THREAD_MESSAGES_MIGRATIONS,
  THREAD_MESSAGES_SCHEMA,
  ThreadIndex,
  TREE_MIGRATIONS,
  TREE_SCHEMA,
} from "@notorious/model";
import {
  boardFolder,
  DocumentStore,
  MemoryAppState,
  newId,
  TEMPORARY_SUFFIX,
  THREADS_FOLDER,
  TREE_FOLDER,
  type VaultStorage,
} from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { READ_ONLY_MESSAGES } from "../src/boardReadOnly.ts";
import { THREADS_NEWER } from "../src/appCoreTypes.ts";
import { readHealth } from "../src/vaultHealthRead.ts";
import { HEALTHY } from "../src/attachedVault.ts";
import { recordOf } from "../testing.ts";
import { eventually, EVENTUALLY_LIMIT_MS } from "#test-kit";

const OTHER = "01JB8Q00000000000000000BBB";

/**
 * A step a newer build would add to a document.
 */
const FUTURE = {
  from: 0,
  describe: "a step of a newer build",
  apply: (root: { map(name: string): { set(key: string, value: string): void } }) =>
    root.map("meta").set("future", "yes"),
};

/**
 * A core with one vault holding one board, its folder's path and the board's id.
 */
async function withBoard(
  run: (core: AppCore, path: string, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-newer-tree-" }));
  const appState = new MemoryAppState();
  const core = await AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
  }, () => newId());
  try {
    const made = await core.runCommand("app.vault.create", { name: "Trip", location: root });
    const path = recordOf(recordOf(made)["vault"])["path"];
    const board = recordOf(await runBoardCommand(core, { name: "Plan" }))["board"];
    assert(typeof path === "string" && typeof board === "string");
    STATES.set(path, appState);
    await core.openBoard(board);
    await run(core, path, board);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Each test vault's app state by its folder, so the other device can be admitted by the core's.
 */
const STATES = new Map<string, MemoryAppState>();

/**
 * The vault in `path` opened as the other device, admitted by the core's own device, so its signed
 * chunks are ones the core reads (ADR-0404 section 4).
 */
async function otherDevice(path: string): Promise<VaultStorage> {
  const owner = await coreDevice(STATES.get(path) ?? new MemoryAppState(), path);
  return await admittedDevice(path, owner, testDevice(OTHER, 9));
}

/**
 * A note with id `id`.
 */
function note(id: string) {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: id } },
  };
}

/**
 * Raises the tree's schema by one as another device's chunk; answers the chunk's path.
 */
async function newerTree(path: string): Promise<string> {
  const store = await DocumentStore.open(await otherDevice(path), TREE_FOLDER, OTHER);
  migrateTree(
    store.document,
    [...TREE_MIGRATIONS, { ...FUTURE, from: TREE_SCHEMA }],
    TREE_SCHEMA + 1,
  );
  return join(path, await store.save() ?? "");
}

/**
 * Waits for `held`, asking the core to check the vault each time, however long a busy machine
 * takes (#1223).
 */
async function until(core: AppCore, held: () => Promise<boolean> | boolean): Promise<boolean> {
  return await eventually(
    async () => {
      await core.runCommand("app.vault.save", {}).catch(() => {});
      return await held();
    },
    "the vault's check",
    EVENTUALLY_LIMIT_MS,
    50,
  );
}

/**
 * Waits until this device has saved a chunk of `thread` in the vault at `path`.
 */
async function threadSaved(path: string, thread: string): Promise<void> {
  const changes = join(path, boardFolder(thread), "changes");
  const saved = async () => {
    for await (const writer of Deno.readDir(changes)) {
      if (writer.name === OTHER) continue;
      for await (const chunk of Deno.readDir(join(changes, writer.name))) {
        if (!chunk.name.endsWith(TEMPORARY_SUFFIX)) return true;
      }
    }
    return false;
  };
  await eventually(() => saved().catch(() => false), `thread ${thread} saved`);
}

Deno.test("newer tree: the person and an agent are refused by name on every board, tree edits are refused, reading works", async () => {
  await withBoard(async (core, path, board) => {
    const agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Research agent" });
    await agent.subscribe(board);
    assertEquals((await core.run(board, [note("before")], null)).ok, true);
    assertEquals((await agent.run(board, [note("held")])).type, "done");
    assertEquals((await agent.lock(board, ["held"])).type, "done");
    await core.runCommand("app.vault.save", {});
    assertEquals(core.readOnlyReason(board), null);
    await newerTree(path);
    assert(await until(core, () => core.readOnlyReason(board) === "newer_vault"));
    // The page's snapshot names the tree, so its banner shows without a reload.
    assertEquals((await core.snapshot()).health.newerTree, true);
    assertEquals((await core.snapshot()).health.saveProblem, null);
    // The person's edit and undo are refused with the fixed words.
    assertEquals(await core.run(board, [note("after")], null), {
      ok: false,
      code: "not_allowed",
      message: READ_ONLY_MESSAGES.newer_vault,
    });
    assertEquals(
      READ_ONLY_MESSAGES.newer_vault,
      "Update Notorious to open this vault. A newer version updated it; this one only reads it.",
    );
    assertEquals((await core.history(board, "undo")).ok, false);
    // So is the agent's, which can still read and let go of its lock.
    const answer = await agent.run(board, [note("agent")]);
    assert(answer.type === "refused", "the agent's edit is refused");
    assertEquals(answer.code, "not_allowed");
    assertEquals(answer.message, READ_ONLY_MESSAGES.newer_vault);
    assert((await agent.read(board, ["before"])).type !== "refused", "the agent can read");
    assertEquals((await agent.unlock(board, ["held"])).type, "done");
    agent.close();
    // A tree edit is refused by name, and the tree as the page holds it is untouched.
    const entries = (await core.snapshot()).entries;
    await assertRejects(() => core.createProject("More", null), Error, "newer Notorious");
    await assertRejects(
      () => core.rename(entries[0]?.id ?? "", "Renamed"),
      Error,
      "newer Notorious",
    );
    assertEquals((await core.snapshot()).entries, entries);
    // The board is still there to look at.
    assertEquals((await core.openBoard(board)).blocks.map((block) => block.id).sort(), [
      "before",
      "held",
    ]);
  });
});

Deno.test("newer tree: once the newer chunk is gone the vault takes edits again", async () => {
  await withBoard(async (core, path, board) => {
    const chunk = await newerTree(path);
    assert(await until(core, () => core.readOnlyReason(board) === "newer_vault"));
    await Deno.remove(chunk);
    assert(await until(core, () => core.readOnlyReason(board) === null), "writable again");
    assertEquals((await core.snapshot()).health.newerTree, undefined);
    assertEquals((await core.run(board, [note("after")], null)).ok, true);
    const made = await core.createProject("After", null);
    assert(made.entries.some((entry) => entry.name === "After"));
  });
});

Deno.test("newer tree: a board no vault holds is not read-only for a newer tree", async () => {
  await withBoard(async (core, path, board) => {
    await newerTree(path);
    assert(await until(core, () => core.readOnlyReason(board) === "newer_vault"));
    // A board no vault holds is not read-only for a tree it is not in.
    assertEquals(core.readOnlyReason("01JB8Q00000000000000000XXX"), null);
    assertEquals(core.readOnlyReason("__proto__"), null);
  });
});

Deno.test("newer thread index: accepting and discarding are refused before any board is touched", async () => {
  await withBoard(async (core, path, board) => {
    // Another device has recorded two threads that changed the board, at this build's schema.
    const files = await otherDevice(path);
    await DocumentStore.create(files, THREADS_FOLDER, "threads");
    const store = await DocumentStore.open(files, THREADS_FOLDER, OTHER);
    const author = { kind: "agent", name: "Planner" } as const;
    const index = ThreadIndex.open(store.document);
    index.record([
      { thread: "t-one", board, at: 1, author },
      { thread: "t-two", board, at: 2, author },
    ]);
    await store.save();
    assertEquals((await core.run(board, [note("work")], null)).ok, true);
    // Accepting the first opens the index in the vault, as the page would.
    assertEquals((await core.acceptThread("t-one", null)).state, "accepted");
    // Then the other device updates the index past this build.
    const next = { ...FUTURE, from: THREAD_INDEX_SCHEMA };
    migrateThreadIndex(store.document, [...THREAD_INDEX_MIGRATIONS, next], THREAD_INDEX_SCHEMA + 1);
    await store.save();
    assert(await until(core, async () => (await core.snapshot()).health.newerThreadIndex === true));
    // The boards are not shut: only decisions on threads are.
    assertEquals(core.readOnlyReason(board), null);
    await assertRejects(() => core.acceptThread("t-two", null), Error, THREADS_NEWER);
    await assertRejects(() => core.discardThread("t-two", null), Error, THREADS_NEWER);
    // Nothing on the board changed: the discard was refused before it was planned.
    assertEquals((await core.openBoard(board)).blocks.map((block) => block.id), ["work"]);
    assertEquals((await core.run(board, [note("still")], null)).ok, true);
  });
});

Deno.test("newer thread: posts are refused by name, reading works, other threads are not shut", async () => {
  await withBoard(async (core, path) => {
    const thread = "01JB8Q00000000000000000TTT";
    const other = "01JB8Q00000000000000000WWW";
    const author = { kind: "person", name: "Sam" } as const;
    // Step 1: two threads have messages, saved after a short pause; the test waits for the
    // chunks rather than for a guess at the pause (#1223).
    await core.threadPost({ thread, text: "First", kind: "request", author }, null);
    await core.threadPost({ thread: other, text: "Other", kind: "request", author }, null);
    await threadSaved(path, thread);
    await threadSaved(path, other);
    const store = await DocumentStore.open(await otherDevice(path), boardFolder(thread), OTHER);
    // Step 2: another device updates the first thread past this build.
    const next = { ...FUTURE, from: THREAD_MESSAGES_SCHEMA };
    migrateThreadMessages(
      store.document,
      [...THREAD_MESSAGES_MIGRATIONS, next],
      THREAD_MESSAGES_SCHEMA + 1,
    );
    await store.save();
    assert(
      await until(core, async () => (await core.snapshot()).health.newerThreads?.[0] === thread),
    );
    await assertRejects(
      () => core.threadPost({ thread, text: "Second", kind: "message", author }, null),
      Error,
      "newer Notorious",
    );
    await core.threadPost({ thread: other, text: "Fine", kind: "message", author }, null);
  });
});

Deno.test("newer documents: the health fields are read defensively and never name what they were not given", () => {
  const read = readHealth({
    ...HEALTHY,
    newerTree: true,
    newerThreadIndex: true,
    newerThreads: ["01JB8Q00000000000000000TTT"],
  });
  assertEquals(read.newerTree, true);
  assertEquals(read.newerThreadIndex, true);
  assertEquals(read.newerThreads, ["01JB8Q00000000000000000TTT"]);
  // Anything but exactly true reads as none, and a list of anything but ids names nothing.
  const hostile: unknown[] = ["true", 1, {}, [], null, "__proto__", Object.create({ x: 1 })];
  for (const value of hostile) {
    const none = readHealth({
      ...HEALTHY,
      newerTree: value,
      newerThreadIndex: value,
      newerThreads: value,
    });
    assertEquals(none, HEALTHY, String(value));
  }
  assertEquals(
    readHealth(Object.create({ newerTree: true, newerThreadIndex: true, newerThreads: ["x"] })),
    HEALTHY,
    "inherited fields are never read",
  );
});
