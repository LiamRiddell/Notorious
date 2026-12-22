/**
 * @module
 * Search through the core as the app composes it (#1480, ADR-0386): a word in a table's cell is
 * found, its edits are read again, a locked table and hostile words in cells are found as text.
 * The board worker plans `board.table.*` and the search worker reads the table's stored cells
 * through the core's readers, each started from the app's entry, which joins the tables plugin's
 * definition (`apps/desktop/plugins/model.ts`), as the app's core worker starts them.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { assertFasterThan, expectPrototypeUntouched, present } from "#test-kit";
import { SEARCH_RESULTS, type SearchResults } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, composeWorkerEntries, PageBridge } from "@notorious/core";
import { ask } from "@notorious/core/testing";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

// The search, export, history and vault workers start from the app's entries, as in the app.
composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * A core as the app composes it, with a vault and a board, and the page's bridge over it.
 */
interface Opened {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly board: string;
}

/**
 * Runs `run` on a fresh composed core with a board, and closes it after.
 */
async function withBoard(run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-table-search-" }));
  const folder = join(root, "Documents");
  // The core as the app composes it: the plugin packages' commands and the app's board worker.
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: folder,
      pluginCommands: CORE_PLUGIN_PACKAGES,
      // The developer switch: this plugin is held back from the public alpha (ADR-0403).
      unreleasedPlugins: true,
      boardWorker: BOARD_WORKER_URL,
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    // A vault, a project and a board in it, as a person makes them.
    assert((await core.createVault("Search", folder)).vault !== undefined);
    const project = Reflect.get(await core.createProject("Tests", null, null), "created");
    assert(typeof project === "string");
    const board = present((await core.createBoard("Plan", project, null)).board, "the board");
    await run({ core, bridge, board });
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The ids the page's search finds for `query`, best first, once the index has read every change.
 */
async function found(opened: Opened, query: string): Promise<string[]> {
  await opened.core.searchIdle();
  const answer = await ask(opened.bridge, { type: "search.query", query, limit: 20 });
  const results: SearchResults = SEARCH_RESULTS.read(answer, "search");
  return results.hits.map((hit) => hit.id);
}

/**
 * Asserts a search comes to find exactly `expected`, sorted, within a few seconds: a change
 * reaches the core only when its board sends its batch, a few milliseconds after the edit.
 */
async function expectFound(opened: Opened, query: string, expected: readonly string[]) {
  const deadline = performance.now() + 3_000;
  let ids = (await found(opened, query)).sort();
  while (JSON.stringify(ids) !== JSON.stringify([...expected].sort())) {
    if (performance.now() > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
    ids = (await found(opened, query)).sort();
  }
  assertEquals(ids, [...expected].sort(), query);
}

/**
 * Adds a table `id` to `board` with a column `Item`, and a row holding each of `items`.
 */
async function addTable(
  core: AppCore,
  board: string,
  id: string,
  items: readonly string[],
): Promise<void> {
  const input = {
    id,
    x: 0,
    y: 0,
    title: "Kit",
    columns: [{ name: "Item" }, { name: "Notes" }],
    rows: items.map((item) => [item, ""]),
  };
  const result = await core.run(board, [{ command: "board.table.add", input }], null);
  assert(result.ok);
}

Deno.test("search through the core: a word in a table's cell is found, and its edits are re-indexed (#1480)", async () => {
  await withBoard(async (opened) => {
    const { core, board } = opened;
    await addTable(core, board, "t1", ["Tent", "Stove"]);
    await expectFound(opened, "stove", ["t1"]);
    await expectFound(opened, "item", ["t1"]);
    // Board.find reads the same index.
    assertEquals((await core.agentFind(board, "tent", null, null))?.ids, ["t1"]);
    assertEquals((await core.agentFind(board, "tent", ["table"], null))?.ids, ["t1"]);
    // A cell edited: the old word is gone and the new one found, within the edit budget's reach.
    const rowId = await firstRowOf(core, board, "t1");
    const set = {
      command: "board.table.cells.set",
      input: { id: "t1", cells: [{ row: rowId, column: "Item", value: "Lantern" }] },
    };
    const started = performance.now();
    assert((await core.run(board, [set], null)).ok);
    await expectFound(opened, "lantern", ["t1"]);
    const elapsed = performance.now() - started;
    await expectFound(opened, "tent", []);
    // The budget is 200 ms on a mid-range laptop (`search.edit-searchable`); a loaded test
    // machine gets ten times that before the test calls it a failure.
    assertFasterThan(elapsed, 2_000, `${elapsed.toFixed(0)} ms`);
    // A row added, then removed.
    const add = {
      command: "board.table.row.add",
      input: { id: "t1", cells: [{ column: "Item", value: "Compass" }] },
    };
    assert((await core.run(board, [add], null)).ok);
    await expectFound(opened, "compass", ["t1"]);
    const remove = { command: "board.table.row.remove", input: { id: "t1", rows: [rowId] } };
    assert((await core.run(board, [remove], null)).ok);
    await expectFound(opened, "lantern", []);
    // A column renamed: its new name counts as a word of the table's title.
    const rename = {
      command: "board.table.column.update",
      input: { id: "t1", column: "Notes", name: "Warranty" },
    };
    assert((await core.run(board, [rename], null)).ok);
    await expectFound(opened, "warranty", ["t1"]);
    await expectFound(opened, "notes", []);
  });
});

Deno.test("search through the core: a locked table, and hostile words in cells, are found as text (#1480)", async () => {
  await expectPrototypeUntouched(async () => {
    await withBoard(async (opened) => {
      const { core, board } = opened;
      const hostile = ["__proto__", "constructor", "<script>alert(1)</script>", "\u0430dmin"];
      await addTable(core, board, "t1", hostile);
      assert(
        (await core.run(board, [{ command: "board.block.lock", input: { ids: ["t1"] } }], null)).ok,
      );
      await expectFound(opened, "script", ["t1"]);
      await expectFound(opened, "constructor", ["t1"]);
      // The Cyrillic look-alike is a word of its own, found by itself.
      await expectFound(opened, "\u0430dmin", ["t1"]);
    });
  });
});

/**
 * The id of the first row of table `id` on `board`, read from the board's own blocks.
 */
async function firstRowOf(core: AppCore, board: string, id: string): Promise<string> {
  const table = (await core.openBoard(board)).blocks.find((block) => block.id === id)?.table;
  return present(table?.rows[0]?.id, "the table's first row");
}
