/**
 * @module
 * A board that another device migrates while this one has it open (#1149, ADR-0304), end to end
 * in the core: the vault worker notices at its next health check, the core refuses the person's
 * and every agent's edit, undo included, with `not_allowed` and the same fixed words, the page's
 * snapshot names the board in the vault's health, an agent holding a lock can still let it go and
 * read, nothing is written to the board in the meantime, and a board that is readable again is
 * let go and opened afresh, which migrates it again.
 */
import { runBoardCommand } from "./projectKit.ts";
import { admittedDevice, coreDevice, testDevice } from "#vault-devices";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { BOARD_MIGRATIONS, BOARD_SCHEMA, migrateBoard } from "@notorious/model";
import { boardFolder, DocumentStore, MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import { READ_ONLY_MESSAGES } from "../src/boardReadOnly.ts";
import { recordOf } from "../testing.ts";
import { removeWithRetry } from "#test-kit";

const OTHER = "01JB8Q00000000000000000BBB";

/**
 * Each test vault's app state by its folder, so the other device can be admitted by the core's.
 */
const STATES = new Map<string, MemoryAppState>();

/**
 * A core with one vault holding one board, its folder's path and the board's id.
 */
async function withBoard(
  run: (core: AppCore, path: string, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-newer-" }));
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
 * What another device on a newer build does to the board: raises its schema by one and saves it
 * as its own chunk in the vault folder, as a sync provider would deliver it. Answers the chunk's
 * path, so a test can take it away again.
 */
async function migratePastUs(path: string, board: string): Promise<string> {
  // The other device is admitted by the core's own, so its signed chunk is one the core reads.
  const owner = await coreDevice(STATES.get(path) ?? new MemoryAppState(), path);
  const storage = await admittedDevice(path, owner, testDevice(OTHER, 9));
  const store = await DocumentStore.open(storage, boardFolder(board), OTHER);
  const next = {
    from: BOARD_SCHEMA,
    describe: "a step of a newer build",
    apply: (root: { map(name: string): { set(key: string, value: string): void } }) =>
      root.map("meta").set("future", "yes"),
  };
  migrateBoard(store.document, [...BOARD_MIGRATIONS, next], BOARD_SCHEMA + 1);
  return join(path, await store.save() ?? "");
}

/**
 * Waits up to ten seconds for `held` to be true, asking the core to check the vault each time.
 */
async function until(core: AppCore, held: () => Promise<boolean> | boolean): Promise<boolean> {
  for (let tries = 0; tries < 200; tries++) {
    await core.runCommand("app.vault.save", {}).catch(() => {});
    if (await held()) return true;
    await new Promise((done) => setTimeout(done, 50));
  }
  return false;
}

/**
 * Waits up to ten seconds for the core's own replica of `board` to hold every block in `ids`. An
 * agent's change is done on the collaboration server first and reaches the core's replica a
 * moment later, longer when the machine is busy, and a board that turns read-only takes no more
 * changes (#1470), so a test waits for what it means to read before it makes the board newer.
 */
async function untilBlocks(core: AppCore, board: string, ids: string[]): Promise<void> {
  let shown: string[] = [];
  for (let tries = 0; tries < 200; tries++) {
    shown = (await core.openBoard(board)).blocks.map((block) => block.id);
    if (ids.every((id) => shown.includes(id))) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  assertEquals(shown.sort(), [...ids].sort(), "the core's replica holds what the agent added");
}

/**
 * The names of this device's chunks of `board`, sorted.
 */
async function ownChunks(path: string, board: string): Promise<string[]> {
  const names: string[] = [];
  const changes = join(path, boardFolder(board), "changes");
  for await (const writer of Deno.readDir(changes)) {
    if (writer.name === OTHER) continue;
    for await (const chunk of Deno.readDir(join(changes, writer.name))) {
      names.push(`${writer.name}/${chunk.name}`);
    }
  }
  return names.sort();
}

Deno.test("newer board: the core refuses the person and an agent by name, lets the agent unlock and read, and writes nothing", async () => {
  await withBoard(async (core, path, board) => {
    const agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Research agent" });
    await agent.subscribe(board);
    assertEquals((await core.run(board, [note("before")], null)).ok, true);
    assertEquals((await agent.run(board, [note("held")])).type, "done");
    assertEquals((await agent.lock(board, ["held"])).type, "done");
    // Let the first edits reach the core's replica and the disk before the news arrives.
    await untilBlocks(core, board, ["before", "held"]);
    await core.runCommand("app.vault.save", {});
    assertEquals(core.readOnlyReason(board), null);
    await migratePastUs(path, board);
    assert(await until(core, () => core.readOnlyReason(board) === "newer_format"));
    const written = await ownChunks(path, board);
    // The page's snapshot names the board, so its banner shows without a reload.
    assertEquals((await core.snapshot()).health.newerBoards, [board]);
    // The person's edit and their undo are refused with the stable words.
    const refused = await core.run(board, [note("after")], null);
    assertEquals(refused, {
      ok: false,
      code: "not_allowed",
      message: READ_ONLY_MESSAGES.newer_format,
    });
    assertEquals(
      READ_ONLY_MESSAGES.newer_format,
      "This board was updated by a newer version of Notorious. Update the app to edit it.",
    );
    const undo = await core.history(board, "undo");
    assertEquals(undo.ok, false);
    // So is the agent's edit, while it still holds its lock.
    const answer = await agent.run(board, [note("agent")]);
    assert(answer.type === "refused", "the agent's edit is refused");
    assertEquals(answer.code, "not_allowed");
    assertEquals(answer.message, READ_ONLY_MESSAGES.newer_format);
    // It can still read, and let go of what it holds.
    assert((await agent.read(board, ["before"])).type !== "refused", "the agent can read");
    assertEquals((await agent.unlock(board, ["held"])).type, "done");
    agent.close();
    // Nothing was written to the board, and the vault does not call this a failing save.
    assertEquals(await ownChunks(path, board), written);
    assertEquals((await core.snapshot()).health.saveProblem, null);
    // The board on screen is still there to look at.
    const shown = (await core.openBoard(board)).blocks.map((block) => block.id).sort();
    assertEquals(shown, ["before", "held"]);
  });
});

Deno.test("newer board: an agent that disconnects holding a lock leaves the board as it was", async () => {
  await withBoard(async (core, path, board) => {
    const agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Research agent" });
    await agent.subscribe(board);
    assertEquals((await agent.run(board, [note("held")])).type, "done");
    assertEquals((await agent.lock(board, ["held"])).type, "done");
    await untilBlocks(core, board, ["held"]);
    await core.runCommand("app.vault.save", {});
    await migratePastUs(path, board);
    assert(await until(core, () => core.readOnlyReason(board) === "newer_format"));
    agent.close();
    // The lock goes with the agent; the board stays read-only and nothing breaks.
    assertEquals(core.readOnlyReason(board), "newer_format");
    assertEquals((await core.run(board, [note("after")], null)).ok, false);
    assertEquals((await core.openBoard(board)).blocks.map((block) => block.id), ["held"]);
  });
});

Deno.test("newer board: once the newer chunk is gone the board reloads, takes edits again and keeps what was in it", async () => {
  await withBoard(async (core, path, board) => {
    assertEquals((await core.run(board, [note("before")], null)).ok, true);
    await core.runCommand("app.vault.save", {});
    // Step 1: another device updates the board, and this core shuts it.
    const chunk = await migratePastUs(path, board);
    assert(await until(core, () => core.readOnlyReason(board) === "newer_format"));
    // Step 2: the newer chunk goes away, so the board is writable and the page is told to load it.
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    await Deno.remove(chunk);
    assert(await until(core, () => core.readOnlyReason(board) === null), "writable again");
    assert(
      await until(
        core,
        () => events.some((event) => event.type === "board.reloaded" && event.board === board),
      ),
      "the page is told to load the board again",
    );
    stop();
    // Step 3: it takes edits again and holds both notes once opened afresh.
    assertEquals((await core.snapshot()).health.newerBoards, undefined);
    assertEquals((await core.run(board, [note("after")], null)).ok, true);
    let blocks: string[] = [];
    for (let tries = 0; tries < 200 && blocks.length < 2; tries++) {
      blocks = (await core.openBoard(board)).blocks.map((block) => block.id).sort();
      if (blocks.length < 2) await new Promise((done) => setTimeout(done, 25));
    }
    assertEquals(blocks, ["after", "before"]);
  });
});

Deno.test("newer board: a board no vault holds and hostile ids are not newer", async () => {
  await withBoard((core) => {
    for (const id of ["", "__proto__", "constructor", "01JB8Q00000000000000000XXX"]) {
      assertEquals(core.readOnlyReason(id), null, id);
    }
    return Promise.resolve();
  });
});
