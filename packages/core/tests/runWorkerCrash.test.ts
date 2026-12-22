/**
 * @module
 * A board worker that fails in the middle of a run of 10,000 calls (#1436): the run is either
 * done, or refused in words that say the worker started again, never a bare "closed" while the
 * core is open; the board holds all of it or none of it, and takes the next run as before.
 */
import { STICKY_CORE } from "#sticky-core";
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { eventually } from "#test-kit";
import { AppCore } from "../src/appCore.ts";
import { BOARD_WORKER_RESTARTED } from "../src/appCoreTypes.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, askBoard, boardOf, command } from "../testing.ts";

/**
 * How many stickies the run adds: the board the budgets name.
 */
const WHOLE = 10_000;

/**
 * The calls that add WHOLE stickies, 100 to a row.
 */
function addCalls(prefix: string) {
  return Array.from({ length: WHOLE }, (_, index) => ({
    command: "board.block.add",
    input: {
      block: {
        id: `${prefix}${index}`,
        kind: "sticky",
        x: (index % 100) * 120,
        y: Math.floor(index / 100) * 120,
        w: 100,
        h: 100,
      },
    },
  }));
}

/**
 * How many blocks of the board have ids starting with `prefix`.
 */
async function countOf(bridge: PageBridge, board: string, prefix: string): Promise<number> {
  const snapshot = boardOf(await ask(bridge, { type: "board.open", board }));
  return snapshot.blocks.filter((block) => block.id.startsWith(prefix)).length;
}

/**
 * How many blocks with ids starting with `prefix` the vault holds on disk: a core started again
 * on the folder opens the board from what the vault kept, not from any view of it.
 */
async function countOnDisk(root: string, board: string, prefix: string): Promise<number> {
  const again = await AppCore.start(
    {
      ...STICKY_CORE,
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
    },
    () => newId(),
  );
  const bridge = new PageBridge(again);
  try {
    await ask(bridge, command("app.vault.open", { path: join(root, "Docs", "V") }));
    return await countOf(bridge, board, prefix);
  } finally {
    bridge.close();
    await again.close();
  }
}

Deno.test("hostile: a board worker failing mid-run answers in words that say so, and keeps all or none", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-run-crash-" });
  const core = await AppCore.start(
    {
      ...STICKY_CORE,
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  let closed = false;
  try {
    await ask(bridge, command("app.vault.create", { name: "V", location: join(root, "Docs") }));
    const board = String((await askBoard(bridge, { name: "Wall" }))["board"]);
    const running = ask(bridge, { type: "board.run", board, commands: addCalls("s"), note: null });
    // The worker is applying the run when it fails, as a crash would end it.
    await new Promise((resolve) => setTimeout(resolve, 150));
    await core.crashBoardWorkerOf(board);
    const reply = await running;
    if (reply["ok"] !== true) {
      assertEquals([reply["code"], reply["message"]], ["not_ready", BOARD_WORKER_RESTARTED]);
    }
    // The person's view shows a large change a slice at a time (#1531), so a count read at once
    // can be the first part of a run that is whole. It settles on the whole run or none of it,
    // and a view that never did, a run kept in part, fails here (#2978). Before the first slice
    // the view reads none of a run that is whole, so a run that was done must settle on all of it.
    const done = reply["ok"] === true;
    const kept = await eventually(async () => {
      const count = await countOf(bridge, board, "s");
      return (count === 0 && !done) || count === WHOLE ? count : null;
    }, "the board holds the whole run or none of it");
    // The next run goes through the new worker as before.
    const again = await ask(bridge, {
      type: "board.run",
      board,
      commands: addCalls("t").slice(0, 10),
      note: null,
    });
    assertEquals(again["ok"], true, JSON.stringify(again));
    await eventually(async () => (await countOf(bridge, board, "t")) === 10, "the next run");
    // What the vault kept on disk is the same: the whole run or none of it, never part.
    bridge.close();
    await core.close();
    closed = true;
    assertEquals(
      await countOnDisk(root, board, "s"),
      kept,
      "the vault keeps what the view settled to",
    );
  } finally {
    if (!closed) {
      bridge.close();
      await core.close();
    }
    await Deno.remove(root, { recursive: true });
  }
});
