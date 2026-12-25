/**
 * A vault worker restarted while requests to it are in flight (#1234): every request it had
 * not answered settles once, refused by name as VaultRestarted, and nothing is left rejected
 * with nobody listening. Loading a board is made again on the fresh worker, so a board opened
 * across a restart still opens.
 */
import { assert, assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { ProtocolError } from "@notorious/protocol";
import { present, removeWithRetry } from "#test-kit";
import { AppCore } from "../src/appCore.ts";
import { refusalOf } from "../src/pageBridge.ts";
import { VaultThread } from "../src/vaultThread.ts";
import { VaultRestarted } from "../src/vaultRefusals.ts";
import { treeChangeOf } from "../testing.ts";
import { runBoardCommand } from "./projectKit.ts";

/**
 * Runs `body` while counting the rejections nobody handled, and answers how many there were.
 * Each is kept from failing the test on its own, so the count is what the test checks.
 */
async function countUnhandled(body: () => Promise<void>): Promise<number> {
  let unhandled = 0;
  const listener = (event: PromiseRejectionEvent) => {
    unhandled += 1;
    event.preventDefault();
  };
  globalThis.addEventListener("unhandledrejection", listener);
  try {
    await body();
    // A rejection is reported as unhandled once the tasks queued after it have run.
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    globalThis.removeEventListener("unhandledrejection", listener);
  }
  return unhandled;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A temporary folder for one test, removed afterwards.
 */
async function withFolder(prefix: string, body: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix }));
  try {
    await body(root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * A request's outcome: answered, refused by name as a restart, or anything else, which is a
 * fault.
 */
function outcomeOf(settled: PromiseSettledResult<unknown>): "answered" | "restarted" | string {
  if (settled.status === "fulfilled") return "answered";
  if (settled.reason instanceof VaultRestarted) return "restarted";
  return String(settled.reason);
}

Deno.test("VaultRestarted: names the restart and asks for another try", () => {
  const error = new VaultRestarted();
  assertInstanceOf(error, Error);
  assertEquals(error.name, "VaultRestarted");
  assertEquals(error.message, "The vault restarted before it answered. Try again.");
});

Deno.test("refusalOf: a vault restart is refused as unavailable, with its reason", () => {
  const reply = refusalOf(7, new VaultRestarted());
  assertEquals(reply.ok, false);
  if (reply.ok) return;
  assertEquals(reply.error.code, "unavailable");
  assertEquals(reply.error.message, "The vault restarted before it answered. Try again.");
  assertEquals(reply.error.problem, null);
});

Deno.test("VaultThread.kill: every request waiting is refused once as a restart, and so is every later one", async () => {
  await withFolder("notorious-kill-", async (root) => {
    const unhandled = await countUnhandled(async () => {
      const thread = await VaultThread.start(
        join(root, "Vault"),
        newId(),
        new Uint8Array(32).fill(5),
        true,
      );
      // Requests of each kind are waiting when the worker is killed.
      const waiting = [
        thread.health(),
        thread.createProject("Plans", null),
        thread.listThreads(null, 10),
        thread.readTemplate("missing"),
        thread.boardStamp("01HZZZZZZZZZZZZZZZZZZZZZZZ"),
        thread.unsaved(),
      ];
      thread.kill();
      const settled = await Promise.allSettled(waiting);
      assertEquals(settled.map(outcomeOf), waiting.map(() => "restarted"));
      // A request made after the kill is refused the same way, never sent.
      await assertRejects(() => thread.health(), VaultRestarted);
      await assertRejects(() => thread.flushBoard("anything"), VaultRestarted);
      // Killing again changes nothing.
      thread.kill();
      await assertRejects(() => thread.retrySaves(), VaultRestarted);
    });
    assertEquals(unhandled, 0);
  });
});

Deno.test("VaultThread.close: a worker let go is closed, not restarted, and an answered request keeps its answer", async () => {
  await withFolder("notorious-close-", async (root) => {
    const thread = await VaultThread.start(
      join(root, "Vault"),
      newId(),
      new Uint8Array(32).fill(5),
      true,
    );
    const health = await thread.health();
    assertEquals(health.saveProblem, null);
    await thread.close();
    // After close, a request is refused as a closed channel: nothing restarted.
    const error = await assertRejects(() => thread.health(), ProtocolError);
    assertEquals(error.reason, "closed");
  });
});

/**
 * A core with a vault in `root`.
 */
async function startCore(root: string): Promise<AppCore> {
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "app data", "journal"),
  }, () => newId());
  await core.runCommand("app.vault.create", { name: "Restarts", location: root });
  return core;
}

/**
 * One round: a board opened for the first time and two tree edits, all in flight, while the
 * vault worker is restarted after `delayMs`. Answers each request's outcome; the board must
 * open, since loading it is made again on the fresh worker.
 */
async function restartRound(core: AppCore, board: string, delayMs: number): Promise<string[]> {
  // Each caller listens from the moment it asks, as every caller in the core does.
  const settling = Promise.allSettled([
    core.openBoard(board),
    core.runCommand("vault.project.create", { name: "Mid restart" }),
    core.runCommand("vault.project.create", { name: "Also mid restart" }),
  ]);
  await pause(delayMs);
  await core.restartVaultWorker();
  const outcomes = (await settling).map(outcomeOf);
  assertEquals(outcomes[0], "answered", "the board opened across the restart");
  return outcomes;
}

Deno.test("AppCore: the vault worker restarted mid-request many times leaves no rejection unhandled", async () => {
  await withFolder("notorious-restart-requests-", async (root) => {
    const core = await startCore(root);
    const outcomes = new Set<string>();
    const unhandled = await countUnhandled(async () => {
      try {
        for (let round = 0; round < 16; round++) {
          const created = await runBoardCommand(core, { name: `Board ${round}` });
          const board = present(treeChangeOf(created).board, "the new board");
          // The restart lands before, during and after the requests reach the worker.
          for (const outcome of await restartRound(core, board, round % 4 * 3)) {
            outcomes.add(outcome);
          }
        }
        // The core still works on the last fresh worker.
        const after = await runBoardCommand(core, { name: "After" });
        const board = present(treeChangeOf(after).board, "the board made after");
        assertEquals((await core.openBoard(board)).blocks, []);
      } finally {
        await core.close();
      }
    });
    assertEquals(unhandled, 0);
    // Every request was answered or refused by name, nothing else.
    for (const outcome of outcomes) assert(["answered", "restarted"].includes(outcome), outcome);
    // Some restarts did land while a request was in flight.
    assert(outcomes.has("restarted"), [...outcomes].join());
  });
});

Deno.test("AppCore: a tree edit asked for while the vault worker restarts waits for the fresh worker", async () => {
  await withFolder("notorious-restart-wait-", async (root) => {
    const core = await startCore(root);
    try {
      for (let round = 0; round < 3; round++) {
        // The old worker is killed at once; the edits are asked for before the new one is up.
        const settling = Promise.allSettled([
          core.restartVaultWorker(),
          core.runCommand("vault.project.create", { name: `Waited ${round}` }),
        ]);
        assertEquals((await settling).map(outcomeOf), ["answered", "answered"]);
      }
      const names = (await core.snapshot()).entries.map((entry) => entry.name).sort();
      assertEquals(names, ["Waited 0", "Waited 1", "Waited 2"]);
    } finally {
      await core.close();
    }
  });
});
