/**
 * The person's editing lease through the core (#143, ADR-0187): `board.edit` begins, renews and
 * ends the editing lock on one block; another writer's change to it is refused while it is held;
 * a block that is not there, a block locked in place and requests that are not requests are
 * refused by name.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, askBoard, command, refusalOf, send } from "../testing.ts";

/**
 * A core with a vault and a board holding a note n1 and a sticky s1, closed after `run`.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-edit-" });
  const core = await AppCore.start(
    {
      ...STICKY_CORE,
      appState: new MemoryAppState(),
      person: "Kai",
      defaultLocation: join(root, "Documents"),
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await ask(bridge, command("app.vault.create", { name: "V", location: join(root, "Docs") }));
    const created = await askBoard(bridge, { name: "Trip" });
    const board = String(created["board"]);
    const adds = ["n1", "s1"].map((id) => ({
      command: "board.block.add",
      input: { block: { id, kind: id === "n1" ? "note" : "sticky", x: 0, y: 0, w: 200, h: 200 } },
    }));
    await ask(bridge, { type: "board.run", board, commands: adds, note: null });
    // Adding the blocks took the person an editing lock on each; the tests start without it.
    for (const block of ["n1", "s1"]) {
      await ask(bridge, { type: "board.edit", board, block, phase: "end" });
    }
    await run(core, bridge, board);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("board.edit: begins, renews and ends the lock, each answered done", async () => {
  await withBoard(async (_core, bridge, board) => {
    for (const phase of ["begin", "begin", "end", "end"]) {
      const done = await ask(bridge, { type: "board.edit", board, block: "n1", phase });
      assertEquals(done["ok"], true, phase);
      assertEquals(done["seq"], null, "a lock is not a change to the board");
    }
  });
});

Deno.test("board.edit: a block that is not there, or locked in place, is refused by name", async () => {
  await withBoard(async (_core, bridge, board) => {
    const missing = await ask(bridge, {
      type: "board.edit",
      board,
      block: "ghost",
      phase: "begin",
    });
    assertEquals([missing["ok"], missing["code"]], [false, "missing"]);
    const lock = { command: "board.block.lock", input: { ids: ["s1"] } };
    await ask(bridge, { type: "board.run", board, commands: [lock], note: null });
    const locked = await ask(bridge, { type: "board.edit", board, block: "s1", phase: "begin" });
    assertEquals([locked["ok"], locked["code"]], [false, "locked_block"]);
    // Ending an edit that was never begun is nothing to refuse.
    const ended = await ask(bridge, { type: "board.edit", board, block: "s1", phase: "end" });
    assertEquals(ended["ok"], true);
  });
});

Deno.test("board.edit: hostile requests are refused before they reach a board", async () => {
  await withBoard(async (_core, bridge, board) => {
    const bad: Record<string, unknown>[] = [
      { board, block: "n1", phase: "pause" },
      { board, block: "n1" },
      { board, phase: "begin" },
      { board, block: "", phase: "begin" },
      { board, block: "a".repeat(65), phase: "begin" },
      { board, block: "n 1", phase: "begin" },
      { board, block: "n1​", phase: "begin" },
      { board, block: "<img src=x onerror=alert(1)>", phase: "begin" },
      { board, block: ["n1"], phase: "begin" },
      { board: "not-a-board", block: "n1", phase: "begin" },
      { board, block: "n1", phase: "begin", extra: true },
    ];
    for (const params of bad) {
      const reply = await send(bridge, { type: "board.edit", ...params });
      assert(!reply.ok, JSON.stringify(params));
      assert(refusalOf(reply).length > 0);
    }
    // A prototype word is a block that is not there, never a property of anything.
    for (const word of PROTOTYPE_WORDS) {
      const reply = await ask(bridge, { type: "board.edit", board, block: word, phase: "begin" });
      assertEquals([reply["ok"], reply["code"]], [false, "missing"], word);
    }
  });
});

/**
 * An agent connected straight to `board`, as the gateway connects one.
 */
async function agentOn(core: AppCore, board: string) {
  const client = new CollaborationClient(await core.connectAgent(board));
  await client.hello({ kind: "agent", name: "Scout" });
  await client.subscribe(board);
  return client;
}

Deno.test("board.break: a person breaks an agent's lock and then edits the block", async () => {
  await withBoard(async (core, bridge, board) => {
    const scout = await agentOn(core, board);
    assertEquals((await scout.edit(board, "n1", "begin")).type, "done");
    const held = await ask(bridge, { type: "board.edit", board, block: "n1", phase: "begin" });
    assertEquals([held["ok"], held["code"]], [false, "locked"]);
    assert(String(held["message"]).includes("Scout"), String(held["message"]));
    const broken = await ask(bridge, { type: "board.break", board, blocks: ["n1"] });
    assertEquals(broken["ok"], true);
    const taken = await ask(bridge, { type: "board.edit", board, block: "n1", phase: "begin" });
    assertEquals(taken["ok"], true);
    scout.close();
  });
});

Deno.test("board.break: another person's lock is never broken, and nothing named is refused", async () => {
  await withBoard(async (core, bridge, board) => {
    // The person's own lock, held by an agent's rival, is not an agent's: a second person
    // connected straight to the board holds n1.
    const sam = new CollaborationClient(await core.connectAgent(board));
    await sam.hello({ kind: "person", name: "Sam" });
    await sam.subscribe(board);
    assertEquals((await sam.edit(board, "n1", "begin")).type, "done");
    const refused = await ask(bridge, { type: "board.break", board, blocks: ["n1"] });
    assertEquals([refused["ok"], refused["code"]], [false, "not_allowed"]);
    assert(String(refused["message"]).includes("Sam"), String(refused["message"]));
    // A break that names no block, a duplicate, or a hostile id never reaches the board.
    for (const blocks of [[], ["n1", "n1"], [""], ["a b"], ["x".repeat(65)], [1], "n1"]) {
      assert(
        !(await send(bridge, { type: "board.break", board, blocks })).ok,
        JSON.stringify(blocks),
      );
    }
    for (const word of PROTOTYPE_WORDS) {
      const reply = await ask(bridge, { type: "board.break", board, blocks: [word] });
      assertEquals(reply["ok"], true, word);
    }
    sam.close();
  });
});

Deno.test("board.edit: after the board's worker restarts the lock is taken again", async () => {
  await withBoard(async (core, bridge, board) => {
    const begin = { type: "board.edit", board, block: "n1", phase: "begin" };
    assertEquals((await ask(bridge, begin))["ok"], true);
    assertEquals(await core.restartBoardWorkerOf(board), [board]);
    // The new worker holds no lock yet, and the next renewal retakes it for the person.
    assertEquals((await ask(bridge, begin))["ok"], true);
    // A writer who beats the person to it after another restart holds it, and says so.
    await core.restartBoardWorkerOf(board);
    const scout = await agentOn(core, board);
    assertEquals((await scout.edit(board, "n1", "begin")).type, "done");
    const lost = await ask(bridge, begin);
    assertEquals([lost["ok"], lost["code"]], [false, "locked"]);
    scout.close();
  });
});
