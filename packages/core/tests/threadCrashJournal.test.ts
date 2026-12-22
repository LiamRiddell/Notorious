/**
 * @module
 * Thread decisions and messages survive a vault worker that fails (#829, ADR-0032): a discard
 * and a message the person was told were kept, inside the half-second save pause, are there
 * after `restartVaultWorker()` and after the app starts again, since the vault worker keeps
 * them in the thread journals in the app data folder until they are saved. Hundreds of quick
 * posts with a restart in the middle lose none that were answered and duplicate none, and
 * thread names that are not vault ids are refused with Object.prototype left alone.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { THREAD_DISCARDED } from "@notorious/protocol";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask } from "../testing.ts";

/**
 * What each test gets: the core, a page bridge to it, its one board, and a way to start the
 * app again on the same app data.
 */
interface Opened {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly board: string;
  /**
   * Closes this core and opens the same vault in a new one, as quitting and starting again.
   */
  readonly restart: () => Promise<AppCore>;
}

/**
 * A core keeping a crash journal, with a vault holding one board, and a page bridge to it.
 */
async function withVault(run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-thread-crash-" }));
  const appState = new MemoryAppState();
  // Every core of the test shares the app state and the journal folder, as one app data
  // folder does across starts.
  const start = () =>
    AppCore.start({
      appState,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      journalFolder: join(root, "app data", "journal"),
    }, () => newId());
  const core = await start();
  const started = [core];
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Threads", join(root, "Documents"));
    const board = (await boardInProject(core, "Plan")).board ?? "";
    // Starting again closes this core first, so the next one reads what it saved.
    const restart = async () => {
      bridge.close();
      await core.close();
      const next = await start();
      started.push(next);
      assertEquals(await next.reopenLast(), true);
      return next;
    };
    await run({ core, bridge, board, restart });
  } finally {
    bridge.close();
    for (const each of started) await each.close().catch(() => {});
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Adds a note as an agent working in thread `thread`, and waits until the core's activity
 * stream has the change, so the thread is in the vault's index.
 */
async function agentAdds(core: AppCore, board: string, thread: string): Promise<void> {
  const client = new CollaborationClient(await core.connectAgent(board));
  try {
    await client.hello({ kind: "agent", name: "Planner" }, thread);
    await client.subscribe(board);
    const block = { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "plan" };
    const reply = await client.run(board, [{ command: "board.block.add", input: { block } }]);
    assert(reply.type === "done", reply.type);
    for (let tries = 0; tries < 200; tries++) {
      if ((await statesOf(core)).some((state) => state.thread === thread)) return;
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error("the agent's change was never reported");
  } finally {
    client.close();
  }
}

/**
 * Each thread's state in the vault on screen, as the activity panel reads it.
 */
async function statesOf(core: AppCore): Promise<{ thread: string; state: string }[]> {
  const vault = (await core.snapshot()).vault?.id ?? "";
  const filter = { board: null, thread: null, writer: null, name: null, before: null, limit: 50 };
  const states = (await core.activityList(vault, filter))?.states ?? [];
  return states.map(({ thread, state }) => ({ thread, state }));
}

/**
 * Every message id in `thread`, oldest first, read page by page.
 */
async function messageIds(core: AppCore, thread: string): Promise<string[]> {
  const ids: string[] = [];
  let before: string | null = null;
  for (let pages = 0; pages < 1_000; pages++) {
    const page = await core.threadRead(thread, before, 100, null);
    ids.unshift(...page.messages.map((message) => message.id));
    before = page.messages[0]?.id ?? null;
    if (!page.more || before === null) break;
  }
  return ids;
}

Deno.test("thread crash through the core: a discard and a message kept just before a restart are there after it", async () => {
  await withVault(async ({ core, bridge, board, restart }) => {
    await agentAdds(core, board, "t-planner");
    const answer = await ask(bridge, {
      type: "command.run",
      command: "vault.thread.discard",
      input: { thread: "t-planner" },
    });
    assertEquals(THREAD_DISCARDED.read(answer, "discarded").thread, "t-planner");
    const thread = newId();
    const kept = await core.personPost(thread, "remember this", "message");
    // The vault worker stops at once, as a crash would, inside the 500 ms save pause.
    await core.restartVaultWorker();
    assertEquals(await statesOf(core), [{ thread: "t-planner", state: "discarded" }]);
    assertEquals(await messageIds(core, thread), [kept.id]);
    // The new worker saved what it read back, so the app started again finds it too.
    const again = await restart();
    assertEquals(await statesOf(again), [{ thread: "t-planner", state: "discarded" }]);
    assertEquals(await messageIds(again, thread), [kept.id]);
  });
});

Deno.test("thread crash through the core: quick posts with a restart in the middle lose none answered and duplicate none", async () => {
  await withVault(async ({ core, restart }) => {
    const thread = newId();
    const answered: string[] = [];
    let refused = 0;
    // Twelve bursts of fifty posts at once; the worker is stopped in the middle of the sixth.
    for (let burst = 0; burst < 12; burst++) {
      const posts = Array.from(
        { length: 50 },
        (_, index) => core.personPost(thread, `Message ${burst}.${index}`, "message"),
      );
      const restarted = burst === 5 ? core.restartVaultWorker() : Promise.resolve();
      for (const result of await Promise.allSettled(posts)) {
        if (result.status === "fulfilled") answered.push(result.value.id);
        else refused++;
      }
      await restarted;
    }
    assertEquals(answered.length + refused, 600);
    assert(answered.length >= 550, `only ${answered.length} posts were answered`);
    const read = await messageIds(core, thread);
    assertEquals(new Set(read).size, read.length, "none duplicated");
    const missing = answered.filter((id) => !read.includes(id));
    assertEquals(missing, [], "none answered as kept is lost");
    const again = await restart();
    assertEquals(await messageIds(again, thread), read);
  });
});

Deno.test("thread crash through the core: thread names that are not vault ids are refused, and Object.prototype is untouched", async () => {
  await withVault(async ({ core }) => {
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        await assertRejects(() => core.personPost(word, "hello", "message"));
      }
      await core.restartVaultWorker();
    });
    // Nothing was journaled for a refused name, so the restart found nothing to read back.
    const thread = newId();
    const kept = await core.personPost(thread, "after", "message");
    assertEquals(await messageIds(core, thread), [kept.id]);
  });
});
