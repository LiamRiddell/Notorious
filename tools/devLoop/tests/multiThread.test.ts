import { removeWithRetry } from "./removeFolder.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { FeedbackStore } from "../../devFeedback/store.ts";
import { runAgentLoop } from "../agent.ts";
import { type GateRunner } from "../gates.ts";
import { ThreadHub } from "../threadHub.ts";
import { ChangeStore } from "../../devFeedback/changeStore.ts";
import { STOP_NOTE, UNDO_MESSAGE } from "../../devFeedback/schema.ts";
import { fallbackWhenExpected, IOError } from "@notorious/validation/errors";
import { awaitLease } from "../leaseFile.ts";
import { readLeaseFile } from "../leaseTable.ts";
import { git } from "../snapshot.ts";
import { FakeSession } from "./fakeSession.ts";

async function repository(): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "devloop-multi-" });
  await git(root, ["init", "-q"]);
  // A hermetic repository: the machine's autocrlf setting must not change the bytes a test reads back.
  await git(root, ["config", "core.autocrlf", "false"]);
  await git(root, ["config", "user.email", "t@example.com"]);
  await git(root, ["config", "user.name", "t"]);
  await Deno.writeTextFile(join(root, "a.txt"), "one\n");
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "first"]);
  return root;
}

/**
 * The lease file's text, or an empty text while the mirror has not written it yet: a poll that
 * reads it as a run starts must wait, not fail.
 */
async function leaseFileText(storeRoot: string): Promise<string> {
  try {
    return await Deno.readTextFile(join(storeRoot, "leases.json"));
  } catch (error) {
    return fallbackWhenExpected(error, "", Deno.errors.NotFound);
  }
}

async function waitFor(condition: () => Promise<boolean> | boolean, ms = 20_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await condition()) return true;
    await new Promise((done) => setTimeout(done, 30));
  }
  return false;
}

const RESULT = JSON.stringify({ type: "result", subtype: "success", result: "Done." });

function toolUse(id: string, file: string): string {
  const block = { type: "tool_use", id, name: "Edit", input: { file_path: file } };
  return JSON.stringify({ type: "assistant", message: { content: [block] } });
}

/**
 * The world a scenario runs in: the repository, the store, the sessions made (in the order the loop
 * started them) and the thread each one serves, learned from its first message.
 */
interface World {
  readonly repo: string;
  readonly storeRoot: string;
  readonly store: FeedbackStore;
  readonly made: FakeSession[];
  readonly threads: Map<number, string>;
  readonly stop: AbortController;
  readonly loop: Promise<void>;
}

/**
 * What one session does on its first turn. It is given the session, the thread it serves and the
 * world, and must end the turn itself.
 */
type Script = (index: number, session: FakeSession, world: World) => Promise<void>;

async function inWorld(
  script: Script,
  body: (world: World) => Promise<void>,
  cap?: number,
  hub?: ThreadHub,
): Promise<void> {
  const repo = await repository();
  const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
  try {
    const store = new FeedbackStore(storeRoot);
    await store.open();
    const made: FakeSession[] = [];
    const threads = new Map<number, string>();
    const gates: GateRunner = () => Promise.resolve([{ name: "lint", passed: true, output: "" }]);
    const stop = new AbortController();
    const holder: { world?: World } = {};
    const loop = runAgentLoop({
      store,
      root: repo,
      signal: stop.signal,
      statusPath: join(storeRoot, "missing.json"),
      buildWaitMs: 10,
      gates,
      ...(cap === undefined ? {} : { threadCap: cap }),
      ...(hub === undefined ? {} : { hub }),
      warmSpawn: () => {
        const index = made.length;
        const session = new FakeSession((_turn, self) => {
          const world = holder.world;
          if (world !== undefined) void script(index, self, world);
        });
        made.push(session);
        return session;
      },
    });
    const world: World = { repo, storeRoot, store, made, threads, stop, loop };
    holder.world = world;
    try {
      await body(world);
    } finally {
      // Whatever the body did, the loop ends before its folders are removed.
      stop.abort();
      await loop;
    }
  } finally {
    await removeWithRetry(repo);
    await removeWithRetry(storeRoot);
  }
}

/**
 * The thread id of the session at `index`: the thread whose first words that session was sent.
 */
async function threadOf(world: World, index: number, asked: readonly string[]): Promise<string> {
  await waitFor(() => world.made[index] !== undefined && world.made[index].received.length > 0);
  const sent = world.made[index]?.received.join("\n") ?? "";
  return asked.find((id) => sent.includes(id)) ?? "";
}

async function hasNote(store: FeedbackStore, id: string, words: string): Promise<boolean> {
  return (await store.get(id)).history.some((entry) => entry.text.includes(words));
}

Deno.test("threads: two threads, one file; the second waits for the first and never interleaves", async () => {
  const order: string[] = [];
  const release = Promise.withResolvers<void>();
  const ids: string[] = [];
  await inWorld(async (index, session, world) => {
    const mine = await threadOf(world, index, ids);
    const leaseFile = join(world.storeRoot, "leases.json");
    session.say(toolUse(`t${index}`, "a.txt"));
    if (index === 0) {
      order.push("first writes");
      await release.promise;
    } else {
      // This is what the guard hook does before the write: it waits for the lease.
      const verdict = await awaitLease(leaseFile, mine, "a.txt", { timeoutMs: 15_000 });
      assertEquals(verdict.kind, "allow");
    }
    await Deno.writeTextFile(join(world.repo, "a.txt"), `thread ${index}\n`);
    order.push(`thread ${index} wrote`);
    session.say(RESULT);
  }, async ({ store, repo }) => {
    const first = await store.addMessage("alpha request");
    ids.push(first.id);
    assert(await waitFor(() => order.includes("first writes")));
    const second = await store.addMessage("beta request");
    ids.push(second.id);
    assert(await waitFor(() => hasNote(store, second.id, "Waiting for")));
    // The second thread has not written while the first holds the file.
    assertEquals(order, ["first writes"]);
    assertEquals((await store.get(second.id)).status !== "fixed", true);
    release.resolve();
    assert(await waitFor(async () => (await store.get(first.id)).status === "fixed"));
    assert(await waitFor(async () => (await store.get(second.id)).status === "fixed"));
    assertEquals(order, ["first writes", "thread 0 wrote", "thread 1 wrote"]);
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "thread 1\n");
    assert(await hasNote(store, second.id, "is done with a.txt"));
  });
});

Deno.test("threads: a thread that crashes mid-run lets go of its files, and the waiting thread goes on", async () => {
  const ids: string[] = [];
  const crashed = Promise.withResolvers<void>();
  await inWorld(async (index, session, world) => {
    const mine = await threadOf(world, index, ids);
    session.say(toolUse(`t${index}`, "a.txt"));
    if (index === 0) {
      await crashed.promise;
      session.say(null);
      return;
    }
    const verdict = await awaitLease(join(world.storeRoot, "leases.json"), mine, "a.txt", {
      timeoutMs: 15_000,
    });
    assertEquals(verdict.kind, "allow");
    await Deno.writeTextFile(join(world.repo, "a.txt"), "survivor\n");
    session.say(RESULT);
  }, async ({ store, repo, storeRoot }) => {
    const first = await store.addMessage("alpha request");
    ids.push(first.id);
    assert(
      await waitFor(async () => (await leaseFileText(storeRoot)).includes("a.txt")),
    );
    const second = await store.addMessage("beta request");
    ids.push(second.id);
    assert(await waitFor(() => hasNote(store, second.id, "Waiting for")));
    crashed.resolve();
    assert(await waitFor(async () => (await store.get(second.id)).status === "fixed"));
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "survivor\n");
    // Nothing is held once both runs are over.
    assert(
      await waitFor(async () => readLeaseFile(await leaseFileText(storeRoot))?.leases.length === 0),
    );
  });
});

Deno.test("threads: the cap queues a fourth thread, says so, and starts it when a slot frees", async () => {
  const ids: string[] = [];
  const gates: Array<PromiseWithResolvers<void>> = [0, 1, 2, 3].map(() =>
    Promise.withResolvers<void>()
  );
  await inWorld(async (index, session, world) => {
    const file = `file${index}.txt`;
    session.say(toolUse(`t${index}`, file));
    await Deno.writeTextFile(join(world.repo, file), `${index}\n`);
    await gates[index]?.promise;
    session.say(RESULT);
  }, async ({ store, made }) => {
    for (const name of ["one", "two", "three", "four"]) {
      const added = await store.addMessage(`request ${name}`);
      ids.push(added.id);
      await waitFor(() => true);
    }
    assert(await waitFor(() => hasNote(store, ids[3] ?? "", "Waiting for a free slot")));
    // Three sessions run; the fourth thread has none yet.
    assert(await waitFor(() => made.length === 3));
    await new Promise((done) => setTimeout(done, 200));
    assertEquals(made.length, 3);
    gates[0]?.resolve();
    assert(await waitFor(() => made.length === 4));
    for (const gate of gates) gate.resolve();
    for (const id of ids) {
      assert(await waitFor(async () => (await store.get(id)).status === "fixed"));
    }
  });
});

Deno.test("threads: Stop on a running thread lets go of its files, and the thread waiting for them goes on", async () => {
  const ids: string[] = [];
  await inWorld(async (index, session, world) => {
    const mine = await threadOf(world, index, ids);
    session.say(toolUse(`t${index}`, "a.txt"));
    // The first thread hangs until it is stopped; the second does what the guard hook does.
    if (index === 0) return;
    const verdict = await awaitLease(join(world.storeRoot, "leases.json"), mine, "a.txt", {
      timeoutMs: 15_000,
    });
    assertEquals(verdict.kind, "allow");
    await Deno.writeTextFile(join(world.repo, "a.txt"), "after the stop\n");
    session.say(RESULT);
  }, async ({ store, repo, storeRoot }) => {
    const first = await store.addMessage("alpha request");
    ids.push(first.id);
    assert(
      await waitFor(async () => (await leaseFileText(storeRoot)).includes("a.txt")),
    );
    const second = await store.addMessage("beta request");
    ids.push(second.id);
    assert(await waitFor(() => hasNote(store, second.id, "Waiting for")));
    await store.addToThread(first.id, "noted", "owner", STOP_NOTE);
    assert(await waitFor(() => hasNote(store, first.id, "Stopped.")));
    assert(await waitFor(async () => (await store.get(second.id)).status === "fixed"));
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "after the stop\n");
  });
});

Deno.test("threads: a Stop pressed while a thread waits for a slot ends its run before it starts", async () => {
  const ids: string[] = [];
  const hold = Promise.withResolvers<void>();
  await inWorld(async (index, session, world) => {
    if (index === 0) {
      session.say(toolUse("t0", "a.txt"));
      await hold.promise;
      session.say(RESULT);
      return;
    }
    // A run that started would write this file.
    await Deno.writeTextFile(join(world.repo, "queued.txt"), "ran\n");
    session.say(RESULT);
  }, async ({ store, repo, made }) => {
    const first = await store.addMessage("alpha request");
    ids.push(first.id);
    assert(await waitFor(() => made.length === 1));
    const second = await store.addMessage("beta request");
    ids.push(second.id);
    assert(await waitFor(() => hasNote(store, second.id, "Waiting for a free slot")));
    await store.addToThread(second.id, "noted", "owner", STOP_NOTE);
    hold.resolve();
    assert(await waitFor(() => hasNote(store, second.id, "Stopped.")));
    assertEquals(
      await Deno.stat(join(repo, "queued.txt")).then(() => true, () => false),
      false,
      "the stopped run never wrote",
    );
  }, 1);
});

Deno.test("threads: a failure while a run is being set up is told to the thread and lets go of everything", async () => {
  const folder = await Deno.makeTempDir({ prefix: "devloop-broken-" });
  try {
    class BrokenHub extends ThreadHub {
      override settingsFor(): Promise<string> {
        return Promise.reject(new IOError({ message: "the settings file cannot be written" }));
      }
    }
    const storeRoot = await Deno.makeTempDir({ prefix: "devloop-store-" });
    const repo = await repository();
    try {
      const store = new FeedbackStore(storeRoot);
      await store.open();
      // The hub cannot write the thread's settings, so a run cannot start.
      const broken = new BrokenHub({
        folder: storeRoot,
        root: repo,
        tell: (thread, words) => store.addToThread(thread, "noted", "agent", words),
        nameOf: () => Promise.resolve("thread"),
      });
      const stop = new AbortController();
      const loop = runAgentLoop({
        store,
        root: repo,
        signal: stop.signal,
        statusPath: join(storeRoot, "missing.json"),
        gates: () => Promise.resolve([]),
        hub: broken,
      });
      // The owner asks, the thread is told plainly, and nothing is left held or marked running.
      const asked = await store.addMessage("alpha request");
      assert(await waitFor(() => hasNote(store, asked.id, "I could not start this run")));
      // The running mark is taken off a moment after the note is written, so wait for it.
      assert(await waitFor(async () => !(await new ChangeStore(storeRoot).isRunning(asked.id))));
      assertEquals(broken.heldFiles().size, 0);
      stop.abort();
      await loop;
    } finally {
      await removeWithRetry(repo);
      await removeWithRetry(storeRoot);
    }
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("threads: Undo across two threads that changed one file leaves the file alone and names the other thread", async () => {
  const ids: string[] = [];
  const hold = Promise.withResolvers<void>();
  await inWorld(async (index, session, world) => {
    const mine = await threadOf(world, index, ids);
    session.say(toolUse(`t${index}`, "a.txt"));
    if (index === 0) {
      await hold.promise;
      await Deno.writeTextFile(join(world.repo, "a.txt"), "first thread\n");
    } else {
      const verdict = await awaitLease(join(world.storeRoot, "leases.json"), mine, "a.txt", {
        timeoutMs: 15_000,
      });
      assertEquals(verdict.kind, "allow");
      await Deno.writeTextFile(join(world.repo, "a.txt"), "first thread\nsecond thread\n");
    }
    session.say(RESULT);
  }, async ({ store, repo, storeRoot }) => {
    const first = await store.addMessage("alpha request");
    ids.push(first.id);
    assert(
      await waitFor(async () => (await leaseFileText(storeRoot)).includes("a.txt")),
    );
    const second = await store.addMessage("beta request");
    ids.push(second.id);
    assert(await waitFor(() => hasNote(store, second.id, "Waiting for")));
    hold.resolve();
    assert(await waitFor(async () => (await store.get(first.id)).status === "fixed"));
    assert(await waitFor(async () => (await store.get(second.id)).status === "fixed"));
    const undo = await store.addMessage(UNDO_MESSAGE);
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    // Both threads started from the original file, so putting it back would remove the other
    // thread's edit: the file is left as it is, and the note says whose edit is in it.
    assertEquals(await Deno.readTextFile(join(repo, "a.txt")), "first thread\nsecond thread\n");
    const note = (await store.get(second.id)).history.map((entry) => entry.text).join("\n");
    assert(note.includes("another thread also changed them"), note);
    assert(note.includes("a.txt"), note);
    // Undo holds no lease: nothing is held once both runs are over. A run lets go of its leases in
    // its closing work, after it says "fixed", so the last of them is waited for, not assumed.
    assert(
      await waitFor(async () => readLeaseFile(await leaseFileText(storeRoot))?.leases.length === 0),
    );
  });
});
