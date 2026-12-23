/**
 * @module
 *
 * The watchdog on the real core worker (#1273, ADR-0323): a core that fails, broken by calling
 * the worker's error handler as the runtime does, or that hangs, by dropping every ping the host
 * sends it, is ended and started again in the same app folder. The new core reopens the vault,
 * the board answers again, and the note written before the failure is still on it. How long the
 * restart takes is not held here: this file shares the machine with every other test file in
 * `deno task verify`, where a restart that takes 3.8 s alone took 27 s, its time spent waiting
 * for a processor rather than on its own work (#1355). Its budget, `core.restart.usable-again`,
 * is held by `deno task benchmark:core`, which runs alone (ADR-0323, addendum of 30 October
 * 2026). The test's app folder and vault are its own temporary folders.
 */
import { assert, assertEquals } from "@std/assert";
import { type HostMessage, NO_FOLDER_DIALOG } from "@notorious/core";
import { recordOf } from "@notorious/core/testing";
import { readPageEvents } from "@notorious/protocol";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { CoreHost } from "../coreHost.ts";
import { type CoreWorkerLike, startCoreWorker } from "../coreHostTypes.ts";
import { removeWithRetry } from "#test-kit";

/**
 * Removes a test folder, trying again while Windows still holds a file a worker let go of.
 */
async function removeFolder(path: string): Promise<void> {
  for (let tries = 1;; tries++) {
    try {
      await removeWithRetry(path);
      return;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      if (tries >= 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

let requests = 1;

/**
 * A Core API request from a page, each with its own id.
 */
function call(method: string, params: unknown = {}) {
  return { type: "request", id: requests++, method, params };
}

/**
 * The app on the real core worker, with each worker it starts kept so the test can break it, and
 * a vault with one board holding one note.
 */
async function withCore(
  run: (app: {
    host: CoreHost;
    workers: CoreWorkerLike[];
    board: string;
    ask: (method: string, params?: unknown) => Promise<Record<string, unknown>>;
  }) => Promise<void>,
): Promise<void> {
  // The test's own app folder, never the person's, and every core worker kept to break.
  const appFolder = await Deno.makeTempDir({ prefix: "notorious-core-restart-" });
  const workers: CoreWorkerLike[] = [];
  const host = await CoreHost.start({
    appFolder,
    person: "Sam",
    home: appFolder,
    build: "b",
    agentPort: 0,
    dialog: NO_FOLDER_DIALOG,
    watchdog: {},
    worker: () => {
      const worker = startCoreWorker();
      workers.push(worker);
      return worker;
    },
  });
  const ask = async (method: string, params: unknown = {}) =>
    recordOf(await host.receive(call(method, params)));
  const value = async (method: string, params: unknown = {}) =>
    recordOf((await ask(method, params))["value"]);
  try {
    // A vault in the test's folder, a project, a board and one note on it.
    await value("command.run", {
      command: "app.vault.create",
      input: { name: "Trip", location: appFolder },
    });
    const project = await value("command.run", {
      command: "vault.project.create",
      input: { name: "Plans" },
    });
    const made = await value("command.run", {
      command: "vault.board.create",
      input: { name: "Plan", parent: String(project["created"]) },
    });
    const board = String(made["board"]);
    const block = { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 };
    const wrote = await ask("board.run", {
      board,
      commands: [{ command: "board.block.add", input: { block } }],
      note: null,
    });
    assertEquals(wrote["ok"], true, JSON.stringify(wrote));
    await run({ host, workers, board, ask });
  } finally {
    await host.close();
    await removeFolder(appFolder);
  }
}

/**
 * Writes a second note to `board` and reads it back with the first: the board is usable.
 */
async function usable(
  ask: (method: string, params?: unknown) => Promise<Record<string, unknown>>,
  board: string,
): Promise<void> {
  const block = { id: "n2", kind: "note", x: 400, y: 0, w: 320, h: 120 };
  const wrote = await ask("board.run", {
    board,
    commands: [{ command: "board.block.add", input: { block } }],
    note: null,
  });
  assertEquals(wrote["ok"], true, JSON.stringify(wrote));
  // The board's snapshot catches up with the write a moment after it is answered.
  let opened = "";
  for (let tries = 0; tries < 100 && !opened.includes('"n2"'); tries++) {
    if (tries > 0) await new Promise((done) => setTimeout(done, 20));
    opened = JSON.stringify(await ask("board.open", { board }));
  }
  assert(opened.includes('"n1"'), "the note written before the failure is kept");
  assert(opened.includes('"n2"'), opened.slice(0, 400));
}

Deno.test("core restart: a core that fails is back with its vault, and its board answers again", async () => {
  const restore = routeErrorLog(() => {});
  try {
    await withCore(async ({ host, workers, board, ask }) => {
      // The runtime's own way of saying a worker died: its error event.
      workers[0]?.onerror?.(new ErrorEvent("error", { message: "injected", cancelable: true }));
      await usable(ask, board);
      assertEquals(workers.length, 2);
      assertEquals(host.failed, null);
      // The core's answer is JSON text (#1443), the watchdog's word added inside it.
      const back = readPageEvents(await host.next(5));
      assert(back.ok);
      assertEquals(back.value.core, "recovered");
      assertEquals(back.value.restart, true, "the page follows its topics again");
    });
  } finally {
    restore();
  }
});

Deno.test("core restart: a hung core is ended after three silent seconds and started again", async () => {
  const restore = routeErrorLog(() => {});
  try {
    await withCore(async ({ workers, board, ask }) => {
      const first = workers[0];
      if (first === undefined) throw new Error("no worker");
      // From here on the core reads nothing more: every ping goes unanswered.
      const post = first.postMessage.bind(first);
      first.postMessage = (message: HostMessage) => {
        if (message.type !== "core.ping") post(message);
      };
      for (let waited = 0; workers.length < 2 && waited < 8_000; waited += 50) {
        await new Promise((done) => setTimeout(done, 50));
      }
      assertEquals(workers.length, 2, "a new core was started");
      await usable(ask, board);
    });
  } finally {
    restore();
  }
});

Deno.test("core restart: chaos, notes written while the core is killed twice are all kept when told done", async () => {
  const restore = routeErrorLog(() => {});
  try {
    await withCore(async ({ workers, board, ask }) => {
      const told: string[] = [];
      let writing = true;
      // One writer adds a note after another; each answered ok was told done.
      const writer = (async () => {
        for (let note = 0; writing && note < 400; note++) {
          const block = { id: `c${note}`, kind: "note", x: note * 10, y: 200, w: 120, h: 80 };
          const wrote = await ask("board.run", {
            board,
            commands: [{ command: "board.block.add", input: { block } }],
            note: null,
          });
          if (recordOf(wrote["value"])["ok"] === true) told.push(block.id);
        }
      })();
      for (let kill = 0; kill < 2; kill++) {
        await new Promise((done) => setTimeout(done, 300));
        const count = workers.length;
        workers.at(-1)?.onerror?.(new ErrorEvent("error", { message: `kill ${kill}` }));
        for (let waited = 0; workers.length === count && waited < 2_000; waited += 20) {
          await new Promise((done) => setTimeout(done, 20));
        }
        // Wait until the new core answers before the next kill.
        await ask("app.state");
      }
      await new Promise((done) => setTimeout(done, 300));
      writing = false;
      await writer;
      assertEquals(workers.length, 3, "two restarts");
      assert(told.length > 0, "the writer was told some notes were done");
      let opened = "";
      for (let tries = 0; tries < 100; tries++) {
        opened = JSON.stringify(await ask("board.open", { board }));
        if (told.every((id) => opened.includes(`"${id}"`))) break;
        await new Promise((done) => setTimeout(done, 50));
      }
      const lost = told.filter((id) => !opened.includes(`"${id}"`));
      assertEquals(lost, [], "every note told done is on the board");
    });
  } finally {
    restore();
  }
});
