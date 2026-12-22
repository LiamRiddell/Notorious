/**
 * @module
 * Tags end to end through a core composed as the app composes it (#231, ADR-0123, ADR-0364): the
 * tags plugin's commands in the core's registry and the app's board worker planning their edits.
 * Tagging two stickies through the bridge reaches the page as a patch with the board's tags;
 * renaming the tag sends the tags again with both stickies, which no change named; the tags are in
 * the board's snapshot after the vault is opened again; a board's export writes them as #tags in
 * Markdown, a `tags` column in CSV and `notoriousTags` in JSON Canvas; search finds a sticky by its
 * tag and by the tag's new name; discarding an agent's removal brings the stickies back with their
 * tags. The exports, the search and the discard are the core's readers of the stored tags.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { eventually, expectPrototypeUntouched, present } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { exportBoard } from "@notorious/model";
import {
  type BoardPatchView,
  type CommandCall,
  SEARCH_RESULTS,
  THREAD_DISCARDED,
} from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, boardForExport, composeWorkerEntries, PageBridge } from "@notorious/core";
import {
  ask,
  askBoard,
  command,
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
 * The first patch after `cursor` that carries the board's tags: a patch of the adds or of a note's
 * results may come first.
 */
async function patchWithTags(bridge: PageBridge, cursor: number): Promise<BoardPatchView> {
  const found = await scanEvents(bridge, cursor, (event) => {
    if (event.name !== "board.patch") return undefined;
    const patch = patchOf(event);
    return patch.tags === undefined ? undefined : patch;
  }, "a patch with the tags");
  return found.value;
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

Deno.test("tags: sent to the page, sent again on a rename, saved and exported", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-tags-" });
  const appState = new MemoryAppState();
  let board = "";
  await withCore(appState, root, async (core, bridge) => {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const tree = await askBoard(bridge, { name: "Plan" });
    board = present(treeChangeOf(tree).board, "the new board");
    await core.openBoard(board);
    await follow(bridge, `board/${board}`);
    const sticky = (id: string, x: number) => ({
      command: "board.block.add",
      input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200, text: `Idea ${id}` } },
    });
    await run(bridge, board, [sticky("s1", 0), sticky("s2", 300)]);
    const { cursor } = await bridge.next(-1);
    const tag = { command: "board.block.tag", input: { ids: ["s1", "s2"], name: "Big risk" } };
    await run(bridge, board, [tag]);
    const tagged = await patchWithTags(bridge, cursor);
    assertEquals(tagged.tags?.map((one) => one.name), ["Big risk"]);
    // A rename names no block, yet both stickies come again with the tags.
    const { cursor: next } = await bridge.next(-1);
    await run(bridge, board, [{
      command: "board.tag.rename",
      input: { name: "big risk", to: "Hazard" },
    }]);
    const renamed = await patchWithTags(bridge, next);
    assertEquals(renamed.tags?.map((one) => one.name), ["Hazard"]);
    assertEquals(renamed.blocks.map((block) => block.id).toSorted(), ["s1", "s2"]);
  });
  await withCore(appState, root, async (core) => {
    await core.reopenLast();
    const snapshot = await core.openBoard(board);
    assertEquals(snapshot.tags.map((one) => one.name), ["Hazard"]);
    const tagId = present(snapshot.tags[0], "the tag").id;
    assertEquals(snapshot.blocks.find((block) => block.id === "s1")?.tags, [tagId]);
    const markdown = exportBoard(boardForExport("Plan", snapshot), "markdown");
    assert(markdown.every((file) => file.text.trimEnd().endsWith("#Hazard")), markdown[0]?.text);
    const csv = exportBoard(boardForExport("Plan", snapshot), "csv");
    const stickies = present(csv.find((file) => file.name === "Stickies.csv"), "the stickies").text;
    assert(
      stickies.includes(',"tags","reactions"\r\n') && stickies.includes(',"Hazard",""\r\n'),
      stickies,
    );
    const canvas = exportBoard(boardForExport("Plan", snapshot), "canvas")[0]?.text ?? "";
    const nodes: unknown = Reflect.get(JSON.parse(canvas), "nodes");
    assert(Array.isArray(nodes));
    const node: unknown = nodes.find((one) => Reflect.get(one, "id") === "s1");
    assert(typeof node === "object" && node !== null);
    assertEquals(Reflect.get(node, "notoriousTags"), [{ name: "Hazard", color: "gray" }]);
  });
  await Deno.remove(root, { recursive: true });
});

/**
 * A core composed as the app composes it with a vault open holding one board, and a bridge.
 */
async function withBoard(
  run: (core: AppCore, bridge: PageBridge, board: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-tags-" }));
  await withCore(new MemoryAppState(), root, async (core, bridge) => {
    await core.createVault("Tags", join(root, "Documents"));
    const project = Reflect.get(await core.createProject("Tests", null, null), "created");
    assert(typeof project === "string");
    const board = (await core.createBoard("Plan", project, null)).board;
    assert(board !== null);
    await run(core, bridge, board);
  });
  await Deno.remove(root, { recursive: true });
}

/**
 * Asserts a search comes to find exactly `expected` within a few seconds: a change reaches the
 * core's index only when its board sends its batch.
 */
async function expectFound(
  core: AppCore,
  bridge: PageBridge,
  query: string,
  expected: readonly string[],
): Promise<void> {
  const found = async () => {
    await core.searchIdle();
    const answer = await ask(bridge, { type: "search.query", query, limit: 20 });
    return SEARCH_RESULTS.read(answer, "search").hits.map((hit) => hit.id).sort();
  };
  const wanted = JSON.stringify([...expected].sort());
  await eventually(async () => JSON.stringify(await found()) === wanted, `${query}: ${wanted}`);
}

Deno.test("tags: search finds a sticky by its tag, and by the tag's new name after a rename", async () => {
  await withBoard(async (core, bridge, board) => {
    const sticky = { id: "s1", kind: "sticky", x: 900, y: 0, w: 200, h: 200, text: "Ship" };
    const added = await core.run(
      board,
      [{ command: "board.block.add", input: { block: sticky } }],
      null,
    );
    assert(added.ok);
    const tag = { command: "board.block.tag", input: { ids: ["s1"], name: "Risk", color: "red" } };
    const tagged = await core.run(board, [tag], null);
    assert(tagged.ok, JSON.stringify(tagged));
    await expectFound(core, bridge, "risk", ["s1"]);
    // A tag renamed names no block: the board is read whole, so the sticky reads the new name.
    const rename = { command: "board.tag.rename", input: { name: "Risk", to: "Hazard" } };
    assert((await core.run(board, [rename], null)).ok);
    await expectFound(core, bridge, "hazard", ["s1"]);
    await expectFound(core, bridge, "risk", []);
  });
});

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

Deno.test("tags: discarding an agent's removal brings the stickies back with their tags", async () => {
  await withBoard(async (core, bridge, board) => {
    const person = await writer(core, board);
    const planner = await writer(core, board, "t-planner");
    try {
      const sticky = (id: string, x: number) => ({
        command: "board.block.add",
        input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200 } },
      });
      await by(core, person, board, sticky("a", 0), sticky("b", 300));
      await by(
        core,
        person,
        board,
        { command: "board.block.tag", input: { ids: ["a", "b"], name: "constructor" } },
        { command: "board.block.tag", input: { ids: ["a"], name: "Gone" } },
      );
      const remove = (id: string) => ({ command: "board.block.remove", input: { id } });
      await by(core, planner, board, remove("a"), remove("b"));
      // Since then the person took one tag off the board.
      await by(core, person, board, { command: "board.tag.remove", input: { name: "Gone" } });
    } finally {
      planner.close();
      person.close();
    }
    await expectPrototypeUntouched(async () => {
      const answer = await ask(bridge, {
        type: "command.run",
        command: "vault.thread.discard",
        input: { thread: "t-planner" },
      });
      const result = THREAD_DISCARDED.read(answer, "discarded");
      assertEquals(result.boards.map((each) => [each.refused, each.restored]), [[null, 2]]);
      assertEquals(result.boards[0]?.tagsLeftOut, ["Gone"]);
    });
    const { tags, blocks } = await core.openBoard(board);
    const kept = present(tags.find((one) => one.name === "constructor"), "the tag").id;
    const carried = blocks.map((block) => [block.id, block.tags] as const).sort();
    assertEquals(carried, [["a", [kept]], ["b", [kept]]]);
  });
});
