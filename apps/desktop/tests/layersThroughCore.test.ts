/**
 * @module
 * Layers end to end through a core composed as the app composes it (#135, ADR-0134, ADR-0364,
 * ADR-0377): the layers plugin's commands in the core's registry and the app's board worker
 * planning their edits. Moving two stickies to a new layer through the bridge reaches the page as a
 * patch with the board's layers and the stickies naming it; hiding the layer sends the layers again
 * and no block, since each block names its layer by id; the layers are in the board's snapshot after
 * the vault is opened again; a board's export names the layer in JSON Canvas and draws its blocks
 * above Default's; discarding an agent's removal brings the stickies back on their layers, a locked
 * one's on Default. The exports and the discard are the core's readers of the stored layers.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { eventually, expectPrototypeUntouched, present } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { exportBoard } from "@notorious/model";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, boardForExport, composeWorkerEntries, PageBridge } from "@notorious/core";
import { type BoardPatchView, type CommandCall, THREAD_DISCARDED } from "@notorious/protocol";
import {
  ask,
  askBoard,
  command,
  cursorNow,
  follow,
  patchOf,
  scanEvents,
  treeChangeOf,
} from "@notorious/core/testing";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

// The board-reading workers start from the app's entries, which join every plugin's model part (a
// sticky's among them, ADR-0384), as the app's core starts them.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * A core on `appState` and the folder `root`, and a bridge to it, closed after `run`.
 */
async function withCore(
  appState: MemoryAppState,
  root: string,
  run: (core: AppCore, bridge: PageBridge) => Promise<void>,
): Promise<void> {
  const core = await AppCore.start(
    {
      appState,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginCommands: CORE_PLUGIN_PACKAGES,
      // The developer switch: this plugin is held back from the public alpha (ADR-0403).
      unreleasedPlugins: true,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await run(core, bridge);
  } finally {
    bridge.close();
    await core.close();
  }
}

/**
 * The first patch after `cursor` that carries the board's layers: a patch of the adds may come
 * first.
 */
async function patchWithLayers(bridge: PageBridge, cursor: number): Promise<BoardPatchView> {
  const found = await scanEvents(bridge, cursor, (event) => {
    if (event.name !== "board.patch") return undefined;
    const patch = patchOf(event);
    return patch.layers === undefined ? undefined : patch;
  }, "a patch with the layers");
  return found.value;
}

/**
 * The cursor after the patches that have brought every block of `ids`, waiting from `cursor`.
 * The caller takes `cursor` before the write: a write is answered only once the vault keeps it
 * (ADR-0317), so its patches can reach the bridge before its answer, and a cursor taken after
 * the answer would wait for patches that already came (#1277).
 */
async function cursorAfterBlocks(
  bridge: PageBridge,
  cursor: number,
  ids: readonly string[],
): Promise<number> {
  const missing = new Set(ids);
  const found = await scanEvents(bridge, cursor, (event) => {
    if (event.name !== "board.patch") return undefined;
    for (const block of patchOf(event).blocks) missing.delete(block.id);
    return missing.size === 0 ? true : undefined;
  }, `the patches of ${ids.join(", ")}`);
  return found.cursor;
}

/**
 * Runs commands on `board` through the bridge, as the page does.
 */
async function run(
  bridge: PageBridge,
  board: string,
  commands: readonly { command: string; input: unknown }[],
): Promise<void> {
  const answer = await ask(bridge, { type: "board.run", board, commands, note: null });
  assertEquals(answer["ok"], true, JSON.stringify(answer));
}

Deno.test("layers: sent to the page, sent again on a hide, saved and exported", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-layers-" });
  const appState = new MemoryAppState();
  let board = "";
  await withCore(appState, root, async (core, bridge) => {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const tree = await askBoard(bridge, { name: "Plan" });
    board = present(treeChangeOf(tree).board, "the new board");
    const opened = await core.openBoard(board);
    assertEquals(opened.layers.map((one) => one.name), ["Default"]);
    await follow(bridge, `board/${board}`);
    const sticky = (id: string, x: number) => ({
      command: "board.block.add",
      input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200, text: `Idea ${id}` } },
    });
    const added = await cursorNow(bridge);
    await run(bridge, board, [sticky("s1", 0), sticky("s2", 300), sticky("s3", 600)]);
    const cursor = await cursorAfterBlocks(bridge, added, ["s1", "s2", "s3"]);
    const move = {
      command: "board.block.move_to_layer",
      input: { ids: ["s1", "s2"], layer: "Top" },
    };
    await run(bridge, board, [move]);
    const moved = await patchWithLayers(bridge, cursor);
    assertEquals(moved.layers?.map((one) => one.name), ["Default", "Top"]);
    const top = present(moved.layers?.[1], "the layer").id;
    assertEquals(moved.blocks.map((block) => [block.id, block.layer]).toSorted(), [
      ["s1", top],
      ["s2", top],
    ]);
    // A hide names no block, and no block comes again: each names its layer by id.
    const next = await cursorNow(bridge);
    await run(bridge, board, [{
      command: "board.layer.set_hidden",
      input: { name: "top", hidden: true },
    }]);
    const hidden = await patchWithLayers(bridge, next);
    assertEquals(hidden.layers?.map((one) => one.hidden), [false, true]);
    assertEquals(hidden.blocks, []);
  });
  await withCore(appState, root, async (core) => {
    await core.reopenLast();
    const snapshot = await core.openBoard(board);
    assertEquals(snapshot.layers.map((one) => [one.name, one.hidden]), [
      ["Default", false],
      ["Top", true],
    ]);
    const canvas = exportBoard(boardForExport("Plan", snapshot), "canvas")[0]?.text ?? "";
    const nodes: unknown = Reflect.get(JSON.parse(canvas), "nodes");
    assert(Array.isArray(nodes));
    const order = nodes.map((one) => [Reflect.get(one, "id"), Reflect.get(one, "notoriousLayer")]);
    assertEquals(order, [["s3", undefined], ["s1", "Top"], ["s2", "Top"]]);
  });
  await Deno.remove(root, { recursive: true });
});

/**
 * A core with a vault, a project and the board Plan, closed after `run`.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-layers-" }));
  await withCore(new MemoryAppState(), root, async (core, bridge) => {
    await core.createVault("Layers", join(root, "Documents"));
    const project = Reflect.get(await core.createProject("Tests", null, null), "created");
    assert(typeof project === "string");
    const board = (await core.createBoard("Plan", project, null)).board;
    assert(board !== null);
    await run(core, bridge, board);
  });
  await Deno.remove(root, { recursive: true });
}

/**
 * Runs `commands` on `board` as `client`, waits until the core holds the change and its activity
 * stream heard of it, and lets go of the editing locks it took, so another writer can change those
 * blocks straight after.
 */
async function by(
  core: AppCore,
  client: CollaborationClient,
  board: string,
  ...commands: CommandCall[]
): Promise<void> {
  const reply = await client.run(board, commands);
  assert(reply.type === "done", reply.type === "refused" ? reply.message : reply.type);
  const seq = reply.seq ?? 0;
  const vault = (await core.snapshot()).vault?.id ?? "";
  const filter = { board, thread: null, writer: null, name: null, before: null, limit: 500 };
  await eventually(async () => {
    const listed = await core.activityList(vault, filter);
    return listed?.entries.some((entry) => entry.seq >= seq) === true;
  }, "the change reported to the activity stream");
  await eventually(async () => (await core.openBoard(board)).seq >= seq, "the change in the core");
  await client.unlock(board, (await core.openBoard(board)).blocks.map((block) => block.id));
}

/**
 * A writer connected straight to `board`: the person, or an agent working in `thread`.
 */
async function writer(core: AppCore, board: string, thread?: string): Promise<CollaborationClient> {
  const client = new CollaborationClient(await core.connectAgent(board));
  if (thread === undefined) await client.hello({ kind: "person", name: "Sam" });
  else await client.hello({ kind: "agent", name: thread }, thread);
  await client.subscribe(board);
  return client;
}

// Moved from the core's thread discard test (ADR-0377): the layers are made by the plugin's
// commands, so the discard of blocks on them runs through a core composed with the plugin.
Deno.test("layers: discarding an agent's removal brings the stickies back on their layers", async () => {
  await withBoard(async (core, bridge, board) => {
    const person = await writer(core, board);
    const planner = await writer(core, board, "t-planner");
    const sticky = (id: string, x: number, layer: string) => ({
      command: "board.block.add",
      input: {
        block: { id, kind: "sticky", x, y: 0, w: 200, h: 200, style: { fill: "blue" }, layer },
      },
    });
    try {
      // Each run is planned against the board before it, so the layers and the blocks go in two.
      await by(
        core,
        person,
        board,
        { command: "board.layer.add", input: { name: "Notes" } },
        { command: "board.layer.add", input: { name: "__proto__" } },
      );
      await by(core, person, board, sticky("a", 0, "Notes"), sticky("b", 300, "__proto__"));
      const remove = (id: string) => ({ command: "board.block.remove", input: { id } });
      await by(core, planner, board, remove("a"), remove("b"));
      // Since then the person locked a layer.
      await by(core, person, board, {
        command: "board.layer.set_locked",
        input: { name: "__proto__", locked: true },
      });
    } finally {
      planner.close();
      person.close();
    }
    const before = (await core.openBoard(board)).layers.map((one) => one.name);
    await expectPrototypeUntouched(async () => {
      const answer = await ask(bridge, {
        type: "command.run",
        command: "vault.thread.discard",
        input: { thread: "t-planner" },
      });
      const result = THREAD_DISCARDED.read(answer, "discarded");
      assertEquals(result.boards.map((each) => [each.refused, each.restored]), [[null, 2]]);
      assertEquals(result.boards[0]?.layersLeftOut, ["__proto__"]);
    });
    const { layers, blocks } = await core.openBoard(board);
    assertEquals(layers.map((one) => one.name), before);
    const notes = present(layers.find((one) => one.name === "Notes"), "Notes").id;
    // The layer is locked, so the sticky that was on it comes back on Default.
    const placed = blocks.map((block) => [block.id, block.layer] as const).sort();
    assertEquals(placed, [["a", notes], ["b", undefined]]);
  });
});
