/**
 * @module
 * Discarding an agent's work puts back a block's tags, its layer and its place in the front to
 * back order, and the board's own tags and layers, through a core composed as the app composes it
 * (#3925, ADR-0671): the agent tags, untags, moves blocks onto layers, hides a layer and arranges
 * blocks, the person's own edits since stay, and Discard leaves each as it was before the agent
 * began. The tags and layers are the plugins' commands, so the discard runs through a core with
 * those plugins, as `tagsThroughCore.test.ts` and `layersThroughCore.test.ts` do.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { eventually, expectPrototypeUntouched, present, removeWithRetry } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { type BlockView, type CommandCall, THREAD_DISCARDED } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries, PageBridge } from "@notorious/core";
import { ask } from "@notorious/core/testing";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

// The board-reading workers start from the app's entries, which join every plugin's model part, as
// the app's core starts them.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

const THREAD = "t-planner";

/**
 * A core composed with every plugin, a board on it, and a bridge, closed after `run`.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  // A temp folder holds the vault; the core starts with every plugin, as the app does.
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-discard-parts-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      pluginCommands: CORE_PLUGIN_PACKAGES,
      unreleasedPlugins: true,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    // A vault, a project and a board in it, then the test body runs against them.
    await core.createVault("Parts", join(root, "Documents"));
    const project = Reflect.get(await core.createProject("Tests", null, null), "created");
    assert(typeof project === "string");
    const board = (await core.createBoard("Plan", project, null)).board;
    assert(board !== null);
    await run(core, bridge, board);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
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
 * Discards `THREAD` through the page's `command.run`, as the Discard button does.
 */
async function discard(bridge: PageBridge) {
  const answer = await ask(bridge, {
    type: "command.run",
    command: "vault.thread.discard",
    input: { thread: THREAD },
  });
  return THREAD_DISCARDED.read(answer, "discarded");
}

/**
 * A sticky called `id` at `x`.
 */
function sticky(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200 } },
  };
}

/**
 * The block `id` as the core holds it.
 */
async function blockOf(core: AppCore, board: string, id: string): Promise<BlockView> {
  const { blocks } = await core.openBoard(board);
  return present(blocks.find((block) => block.id === id), `block ${id}`);
}

/**
 * The names of the tags block `id` carries, in the board's order.
 */
async function tagNames(core: AppCore, board: string, id: string): Promise<string[]> {
  const { blocks, tags } = await core.openBoard(board);
  const carried = blocks.find((block) => block.id === id)?.tags ?? [];
  return carried.map((tag) => tags.find((one) => one.id === tag)?.name ?? tag).sort();
}

Deno.test("discard puts back a block's tags and the board's tags, and keeps the person's own", async () => {
  await withBoard(async (core, bridge, board) => {
    const person = await writer(core, board);
    const planner = await writer(core, board, THREAD);
    try {
      await by(
        core,
        person,
        board,
        sticky("a", 0),
        sticky("b", 300),
        sticky("c", 600),
        sticky("d", 900),
      );
      await by(
        core,
        person,
        board,
        { command: "board.block.tag", input: { ids: ["a", "d"], name: "Risk", color: "red" } },
      );
      // The agent untags a, tags b and c, makes a tag, recolors Risk and renames nothing.
      await by(
        core,
        planner,
        board,
        { command: "board.block.untag", input: { ids: ["a"], name: "Risk" } },
        { command: "board.block.tag", input: { ids: ["b", "c"], name: "Fresh", color: "green" } },
      );
      await by(
        core,
        planner,
        board,
        { command: "board.tag.recolor", input: { name: "Risk", color: "blue" } },
      );
      // Since then the person tagged d with the agent's tag, and untagged d's Risk.
      await by(
        core,
        person,
        board,
        { command: "board.block.tag", input: { ids: ["d"], name: "Fresh" } },
        { command: "board.block.untag", input: { ids: ["d"], name: "Risk" } },
      );
    } finally {
      planner.close();
      person.close();
    }
    const result = await discard(bridge);
    assertEquals(result.boards.map((each) => each.refused), [null]);
    assertEquals(await tagNames(core, board, "a"), ["Risk"]);
    assertEquals(await tagNames(core, board, "b"), []);
    assertEquals(await tagNames(core, board, "c"), []);
    // The person's own choices stay: d keeps the agent's tag they put on it, and lost Risk.
    assertEquals(await tagNames(core, board, "d"), ["Fresh"]);
    const { tags } = await core.openBoard(board);
    assertEquals(
      tags.map((tag) => [tag.name, tag.color]).sort(),
      [["Fresh", "green"], ["Risk", "red"]],
    );
  });
});

Deno.test("discard takes back a tag the agent made and nobody used, and a hostile tag name is data", async () => {
  await withBoard(async (core, bridge, board) => {
    const planner = await writer(core, board, THREAD);
    const person = await writer(core, board);
    try {
      await by(core, person, board, sticky("a", 0));
      await by(
        core,
        planner,
        board,
        { command: "board.block.tag", input: { ids: ["a"], name: "__proto__", color: "red" } },
        { command: "board.block.tag", input: { ids: ["a"], name: "constructor", color: "blue" } },
      );
    } finally {
      planner.close();
      person.close();
    }
    await expectPrototypeUntouched(async () => {
      const result = await discard(bridge);
      assertEquals(result.boards.map((each) => each.refused), [null]);
    });
    assertEquals((await core.openBoard(board)).tags, []);
    assertEquals(await tagNames(core, board, "a"), []);
  });
});

Deno.test("discard puts back a block's layer, a layer's name and look, and takes off a layer the agent made", async () => {
  await withBoard(async (core, bridge, board) => {
    const person = await writer(core, board);
    const planner = await writer(core, board, THREAD);
    try {
      await by(core, person, board, sticky("a", 0), sticky("b", 300), sticky("c", 600));
      await by(
        core,
        person,
        board,
        { command: "board.block.move_to_layer", input: { ids: ["b"], layer: "Notes" } },
      );
      // The agent moves a to a layer of its own, b back to Default, and hides Notes.
      await by(
        core,
        planner,
        board,
        { command: "board.block.move_to_layer", input: { ids: ["a"], layer: "Plan" } },
        { command: "board.block.move_to_layer", input: { ids: ["b"], layer: "Default" } },
        { command: "board.layer.set_hidden", input: { name: "Notes", hidden: true } },
      );
      // Since then the person moved c to Notes and renamed Notes.
      await by(
        core,
        person,
        board,
        { command: "board.block.move_to_layer", input: { ids: ["c"], layer: "Notes" } },
        { command: "board.layer.rename", input: { name: "Notes", to: "Ideas" } },
      );
    } finally {
      planner.close();
      person.close();
    }
    const result = await discard(bridge);
    assertEquals(result.boards.map((each) => each.refused), [null]);
    const { layers } = await core.openBoard(board);
    assertEquals(
      layers.filter((layer) => layer.id !== "default").map((layer) => [layer.name, layer.hidden]),
      [["Ideas", false]],
    );
    const ideas = present(layers.find((layer) => layer.name === "Ideas"), "the layer").id;
    assertEquals((await blockOf(core, board, "a")).layer, undefined);
    assertEquals((await blockOf(core, board, "b")).layer, ideas);
    assertEquals((await blockOf(core, board, "c")).layer, ideas);
  });
});

Deno.test("discard puts the front to back order back, and keeps an arrange the person made since", async () => {
  await withBoard(async (core, bridge, board) => {
    const person = await writer(core, board);
    const planner = await writer(core, board, THREAD);
    try {
      await by(core, person, board, sticky("a", 0), sticky("b", 300), sticky("c", 600));
      const before = new Map(
        (await core.openBoard(board)).blocks.map((block) => [block.id, block.z] as const),
      );
      await by(
        core,
        planner,
        board,
        { command: "board.block.arrange", input: { blocks: ["a"], to: "front" } },
        { command: "board.block.arrange", input: { blocks: ["c"], to: "back" } },
      );
      const arranged = new Map(
        (await core.openBoard(board)).blocks.map((block) => [block.id, block.z] as const),
      );
      assert(arranged.get("a") !== before.get("a"), "the agent restacked a");
      // The person brings b to the front afterwards: that is theirs.
      await by(
        core,
        person,
        board,
        { command: "board.block.arrange", input: { blocks: ["b"], to: "front" } },
      );
      const mine = present(
        (await core.openBoard(board)).blocks.find((block) => block.id === "b"),
        "b",
      ).z;
      await discard(bridge);
      const after = new Map(
        (await core.openBoard(board)).blocks.map((block) => [block.id, block.z] as const),
      );
      assertEquals(after.get("a"), before.get("a"));
      assertEquals(after.get("c"), before.get("c"));
      assertEquals(after.get("b"), mine);
    } finally {
      planner.close();
      person.close();
    }
  });
});
