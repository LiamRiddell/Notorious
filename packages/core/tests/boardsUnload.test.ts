/**
 * @module
 * Boards load on demand and unload when idle (#257, core step 5), through the real core on a
 * fake clock: a board unloads five minutes after the page stops following it and its agent
 * leaves, and loads again with nothing lost; past the memory budget the board idle longest
 * goes and never one in use; an agent or the page arriving while a board unloads is served
 * from what it saved; and a board whose save fails stays loaded while its vault says why.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  removeWithRetry,
  renameWithRetry,
} from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { IDLE_UNLOAD_MS } from "../src/boardResidency.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { follow, recordOf } from "../testing.ts";
import { FakeClock } from "./fakeClock.ts";

/**
 * A vault with `count` boards, shown in a core whose residency waits on `clock`.
 */
interface Fixture {
  readonly core: AppCore;
  readonly clock: FakeClock;
  readonly root: string;
  readonly path: string;
  readonly boards: readonly string[];
}

/**
 * The text at `key` of an answer, failing the test when it has none.
 */
function textOf(value: unknown, key: string): string {
  const found = recordOf(value)[key];
  if (typeof found !== "string") throw new Error(`no ${key} in ${JSON.stringify(value)}`);
  return found;
}

async function withBoards(
  count: number,
  run: (fixture: Fixture) => Promise<void>,
  budgetBytes?: number,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unload-" }));
  const clock = new FakeClock();
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    residency: budgetBytes === undefined ? { clock } : { clock, budgetBytes },
  }, () => newId());
  try {
    const made = await core.runCommand("app.vault.create", { name: "Trip", location: root });
    const path = textOf(recordOf(made)["vault"], "path");
    const boards: string[] = [];
    for (let index = 0; index < count; index++) {
      boards.push(
        textOf(await runBoardCommand(core, { name: `B${index}` }), "board"),
      );
    }
    await run({ core, clock, root, path, boards });
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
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
 * An agent connected to `board`, as the MCP endpoint connects one.
 */
async function agentOn(core: AppCore, board: string): Promise<CollaborationClient> {
  const agent = new CollaborationClient(await core.connectAgent(board));
  await agent.hello({ kind: "agent", name: "Research agent" });
  await agent.subscribe(board);
  return agent;
}

/**
 * Moves the clock on and waits for every unload it started.
 */
async function wait(core: AppCore, clock: FakeClock, ms: number): Promise<void> {
  clock.advance(ms);
  await core.residencySettled();
}

/**
 * The block ids on a board, sorted.
 */
async function blocksOf(core: AppCore, board: string): Promise<string[]> {
  return (await core.openBoard(board)).blocks.map((block) => block.id).sort();
}

/**
 * The block ids on a board once they are `expected`, waiting up to five seconds for a change
 * to reach the person's view (it arrives from the board worker a moment after it is made).
 */
async function settledBlocks(core: AppCore, board: string, expected: string[]): Promise<string[]> {
  let blocks = await blocksOf(core, board);
  for (let tries = 0; tries < 200 && blocks.join() !== expected.join(); tries++) {
    await new Promise((done) => setTimeout(done, 25));
    blocks = await blocksOf(core, board);
  }
  return blocks;
}

Deno.test("unload: a board unloads five minutes after the page and the agent leave, and loads again with nothing lost", async () => {
  await withBoards(1, async ({ core, clock, boards: [board = ""] }) => {
    const bridge = new PageBridge(core);
    await follow(bridge, `board/${board}`);
    assertEquals((await core.run(board, [note("person")], null)).ok, true);
    const agent = await agentOn(core, board);
    assertEquals((await agent.run(board, [note("agent")])).type, "done");
    // Followed and connected: the board stays loaded however long nothing is typed.
    await wait(core, clock, IDLE_UNLOAD_MS * 3);
    assertEquals(core.residency.loaded, [board]);
    await bridge.receive({ type: "unsubscribe", id: 9, topic: `board/${board}` });
    await wait(core, clock, IDLE_UNLOAD_MS);
    assertEquals(core.residency.loaded, [board], "the agent still holds it");
    agent.close();
    await wait(core, clock, IDLE_UNLOAD_MS - 1);
    assertEquals(core.residency.loaded, [board], "not a moment early");
    await wait(core, clock, 1);
    assertEquals(core.residency.loaded, []);
    assertEquals(core.residency.bytes, 0);
    // The next use loads it again from what it saved.
    assertEquals(await blocksOf(core, board), ["agent", "person"]);
    assertEquals(core.residency.loaded, [board]);
    bridge.close();
  });
});

Deno.test("unload: closing the page lets go of every board it followed", async () => {
  await withBoards(2, async ({ core, clock, boards }) => {
    const bridge = new PageBridge(core);
    for (const board of boards) await follow(bridge, `board/${board}`);
    await wait(core, clock, IDLE_UNLOAD_MS);
    assertEquals(core.residency.loaded.length, 2);
    bridge.close();
    await wait(core, clock, IDLE_UNLOAD_MS);
    assertEquals(core.residency.loaded, []);
  });
});

Deno.test("unload: past the budget the board idle longest unloads, never one in use", async () => {
  // A budget a little over three empty boards: the fourth to load makes room.
  await withBoards(4, async ({ core, clock, boards }) => {
    const [held = "", old = "", newer = "", newest = ""] = boards;
    const bridge = new PageBridge(core);
    await follow(bridge, `board/${held}`);
    clock.advance(10);
    await core.openBoard(old);
    clock.advance(10);
    await core.openBoard(newer);
    await core.residencySettled();
    clock.advance(10);
    await core.openBoard(newest);
    await core.residencySettled();
    assertEquals(core.residency.loaded, [held, newer, newest]);
    // The board the page follows stayed although it was loaded first.
    assertEquals(await blocksOf(core, old), []);
    bridge.close();
  }, 5.5 * 1024 * 1024);
});

Deno.test("unload: an agent connecting while its board unloads is served from what it saved", async () => {
  await withBoards(1, async ({ core, clock, boards: [board = ""] }) => {
    assertEquals((await core.run(board, [note("before")], null)).ok, true);
    clock.advance(IDLE_UNLOAD_MS);
    // The unload is under way; the agent's connection waits for it and loads the board again.
    const agent = await agentOn(core, board);
    assertEquals((await agent.run(board, [note("during")])).type, "done");
    await core.residencySettled();
    assertEquals(core.residency.loaded, [board]);
    assertEquals(await settledBlocks(core, board, ["before", "during"]), ["before", "during"]);
    agent.close();
  });
});

Deno.test("unload: the page following a board while it unloads gets the board with every change", async () => {
  await withBoards(1, async ({ core, clock, boards: [board = ""] }) => {
    assertEquals((await core.run(board, [note("before")], null)).ok, true);
    clock.advance(IDLE_UNLOAD_MS);
    const bridge = new PageBridge(core);
    await follow(bridge, `board/${board}`);
    await core.residencySettled();
    assertEquals((await core.run(board, [note("after")], null)).ok, true);
    assertEquals(await settledBlocks(core, board, ["after", "before"]), ["after", "before"]);
    // Followed now, so it stays.
    await wait(core, clock, IDLE_UNLOAD_MS * 2);
    assertEquals(core.residency.loaded, [board]);
    bridge.close();
  });
});

Deno.test("unload: a board whose save fails stays loaded, its vault says why, and unloads once saving works", async () => {
  await withBoards(1, async ({ core, clock, root, path, boards: [board = ""] }) => {
    assertEquals((await core.run(board, [note("kept")], null)).ok, true);
    // The vault folder goes away, so no save can go through.
    const away = join(root, "Away");
    await renameWithRetry(path, away);
    assertEquals((await core.run(board, [note("unsaved")], null)).ok, true);
    await wait(core, clock, IDLE_UNLOAD_MS);
    assertEquals(core.residency.loaded, [board], "kept with its changes");
    const health = (await core.snapshot()).health;
    assert(health.saveProblem !== null || health.reach !== "ok", "the vault says why");
    // The folder comes back: the next wait saves and unloads it, and nothing was lost.
    await renameWithRetry(away, path);
    await wait(core, clock, IDLE_UNLOAD_MS);
    assertEquals(core.residency.loaded, []);
    assertEquals(await blocksOf(core, board), ["kept", "unsaved"]);
  });
});

Deno.test("unload: hostile: following boards that do not exist holds nothing and changes no prototype", async () => {
  await withBoards(1, async ({ core, clock }) => {
    const bridge = new PageBridge(core);
    await expectPrototypeUntouched(async () => {
      for (const word of [...PROTOTYPE_WORDS, "01JB8Q00000000000000000XXX"]) {
        const reply = await bridge.receive({
          type: "subscribe",
          id: 1,
          topic: `board/${word}`,
          after: null,
        });
        assertEquals(reply.ok, false, word);
      }
    });
    await wait(core, clock, IDLE_UNLOAD_MS);
    assertEquals(core.residency.loaded, []);
    bridge.close();
  });
});
