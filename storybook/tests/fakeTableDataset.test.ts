/// <reference lib="dom" />
/**
 * @module
 * A table the page makes is made with its dataset, as the core makes it (#1668, ADR-0477): the
 * fake board runs the command's own `contentCreate`, keeps the block pointing at a document with
 * no rows on it and tells the page's holder of pointed content the dataset's first content, which
 * serves the columns and rows through the tables plugin's own query. Hostile: the same call
 * without the flag (an agent's, planned on the board), an input the command refuses, a refused
 * add that leaves no dataset, and a dataset value that is not one.
 */
import "../harness/pluginComposition.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { FakeBoard } from "../harness/fakeBoard/fakeBoard.ts";
import { smallBoard } from "../harness/fixtures/baseBoards.ts";
import { HARNESS_ASSET, PointedDatasets } from "../harness/pointedDatasetHarness.ts";

const CAMERA = { x: 0, y: 0, zoom: 1 };
const VIEWPORT = { width: 1_200, height: 800 };

/**
 * A board whose dataset tables are kept by `pointed`, as the harness wires them.
 */
function boardWithDatasets(): { readonly board: FakeBoard; readonly pointed: PointedDatasets } {
  const board = new FakeBoard(smallBoard());
  const pointed = new PointedDatasets(() => board.blocks());
  board.onDatasetMade = (id, value) => pointed.create(id, value);
  return { board, pointed };
}

/**
 * Adds table `id` with its dataset, the way the page's rail does.
 */
function add(board: FakeBoard, input: Readonly<Record<string, unknown>>) {
  return board.runGroup([{
    command: "board.table.add",
    input: { x: 0, y: 0, dataset: true, ...input },
  }], null);
}

/**
 * Lets the holder's load and the transport's answer run.
 */
async function turns(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
}

Deno.test("fake table dataset: a table added with its dataset is a block that points and keeps no rows", () => {
  const { board, pointed } = boardWithDatasets();
  assertEquals(add(board, { id: "made" }).ok, true);
  const block: SceneBlock | undefined = board.block("made");
  assertEquals(block?.kind, "table");
  assertEquals(block?.table, undefined);
  assertEquals(block?.content, { asset: HARNESS_ASSET });
  assertEquals(pointed.has("made"), true);
  pointed.content.dispose();
});

Deno.test("fake table dataset: the default table's window has its three columns and three empty rows", async () => {
  const { board, pointed } = boardWithDatasets();
  assertEquals(add(board, { id: "made" }).ok, true);
  pointed.frame(CAMERA, VIEWPORT, ["made"]);
  await turns();
  const rows = pointed.rowsOf("made");
  assert(rows?.state.status === "ready", "the first window arrived");
  const window = rows.state.window;
  assertEquals(window.columns?.map((column) => column.name), ["Name", "Status", "Due"]);
  assertEquals(window.columns?.map((column) => column.type), ["text", "choice", "date"]);
  assertEquals(window.total, 3);
  assertEquals(window.rows.map((row) => row.values), [["", "", ""], ["", "", ""], ["", "", ""]]);
  pointed.content.dispose();
});

Deno.test("fake table dataset: a given table's cells reach the window and a typed cell patches the row it is in", async () => {
  const { board, pointed } = boardWithDatasets();
  const columns = [{ name: "Item" }, { name: "Weight", type: "number" }];
  assertEquals(
    add(board, { id: "kit", columns, rows: [["Tent", "2.4"], ["Map", "0.1"]] }).ok,
    true,
  );
  pointed.frame(CAMERA, VIEWPORT, ["kit"]);
  await turns();
  const rows = pointed.rowsOf("kit");
  assert(rows?.state.status === "ready");
  assertEquals(rows.state.window.rows.map((row) => row.values), [["Tent", "2.4"], ["Map", "0.1"]]);
  const [first, second] = rows.state.window.rows;
  const [name] = rows.state.window.columns ?? [];
  assert(first !== undefined && second !== undefined && name !== undefined);
  assert(first.id !== second.id, "each row has its own id");
  const edit = [{
    command: "board.table.cells.set",
    input: { id: "kit", cells: [{ row: second.id, column: name.id, value: "Compass" }] },
  }];
  assertEquals(pointed.run(edit), true);
  assertEquals(rows.state.status === "ready" && rows.state.window.rows[1]?.values[0], "Compass");
  pointed.content.dispose();
});

Deno.test("fake table dataset: a table asked for without a dataset is planned on the board as before", () => {
  const { board, pointed } = boardWithDatasets();
  const added = board.runGroup([{
    command: "board.table.add",
    input: { id: "inline", x: 0, y: 0 },
  }], null);
  assertEquals(added.ok, true);
  assertEquals(board.block("inline")?.table?.columns.length, 3);
  assertEquals(board.block("inline")?.content, undefined);
  assertEquals(pointed.has("inline"), false);
  pointed.content.dispose();
});

Deno.test("fake table dataset: a refused add leaves no block and no dataset", () => {
  const { board, pointed } = boardWithDatasets();
  assertEquals(add(board, { id: "made" }).ok, true);
  // The same id again, a cell that is not its column's type, and an input the schema refuses.
  const again = add(board, { id: "made" });
  assertEquals(again.ok, false);
  const wrong = add(board, {
    id: "wrong",
    columns: [{ name: "Weight", type: "number" }],
    rows: [["heavy"]],
  });
  assertEquals(wrong.ok, false);
  assertEquals(board.block("wrong"), undefined);
  const odd = add(board, { id: "odd", columns: "not a list" });
  assertEquals(odd.ok, false);
  assertEquals(board.block("odd"), undefined);
  pointed.content.dispose();
});

/**
 * What the window of block `id` holds once it has arrived: its column names and its row count, or
 * null when no window came.
 */
async function windowOf(
  pointed: PointedDatasets,
  id: string,
): Promise<{ readonly names: readonly string[]; readonly total: number } | null> {
  pointed.frame(CAMERA, VIEWPORT, [id]);
  await turns();
  const rows = pointed.rowsOf(id);
  if (rows?.state.status !== "ready") return null;
  const { columns, total } = rows.state.window;
  return { names: (columns ?? []).map((column) => column.name), total };
}

Deno.test("fake table dataset: a prototype name as an id or a column name is a table of that name, held as data", async () => {
  for (const word of PROTOTYPE_WORDS) {
    // As the id: the table is made with its default columns and three rows, under that id only.
    const byId = boardWithDatasets();
    assertEquals(add(byId.board, { id: word }).ok, true, word);
    assertEquals(byId.board.block(word)?.content, { asset: HARNESS_ASSET }, word);
    assertEquals(byId.pointed.has(word), true, word);
    assertEquals(
      await windowOf(byId.pointed, word),
      { names: ["Name", "Status", "Due"], total: 3 },
      word,
    );
    byId.pointed.content.dispose();
    // As a column and a title: the name is data, drawn as typed, and nothing else is made.
    const byName = boardWithDatasets();
    const named = add(byName.board, { id: "named", columns: [{ name: word }], title: word });
    assertEquals(named.ok, true, word);
    assertEquals(await windowOf(byName.pointed, "named"), { names: [word], total: 3 }, word);
    assertEquals(byName.pointed.has(word), false, word);
    byName.pointed.content.dispose();
    assertEquals(Object.getPrototypeOf({}), Object.prototype, word);
  }
});

Deno.test("fake table dataset: input past the command's bounds is refused by name, with no block and no dataset", () => {
  const cases: readonly [string, Record<string, unknown>, string][] = [
    [
      "more rows than a table holds",
      { rows: Array.from({ length: 100_000 }, () => ["a"]) },
      "rows",
    ],
    ["a cell of a million characters", { rows: [["x".repeat(1_000_000)]] }, "1000 characters"],
    ["more columns than a table holds", {
      columns: Array.from({ length: 500 }, (_value, at) => ({ name: `c${at}` })),
    }, "columns"],
  ];
  for (const [what, input, words] of cases) {
    const { board, pointed } = boardWithDatasets();
    const outcome = add(board, { id: "big", ...input });
    assertEquals(outcome.ok, false, what);
    assert(!outcome.ok && outcome.message.includes(words), `${what}: ${JSON.stringify(outcome)}`);
    assertEquals(board.block("big"), undefined, what);
    assertEquals(pointed.has("big"), false, what);
    pointed.content.dispose();
  }
});

Deno.test("fake table dataset: a value that is not a dataset makes a table with no columns and only the rows that have a key", async () => {
  const blocks: SceneBlock[] = [{
    id: "t",
    kind: "table",
    x: 0,
    y: 0,
    w: 640,
    h: 420,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    content: { asset: HARNESS_ASSET },
  }];
  // Each value is shaped wrong in its own way: nothing, wrong types, items with no usable key and
  // prototype names where a column id belongs. The outcome is what a reader of the real document
  // gives: no column the value did not name, and a row only where an item has a text key.
  const hostile: readonly [Record<string, unknown>, number][] = [
    [{}, 0],
    [{ columns: null, rows: "x", cells: 5 }, 0],
    [{ columns: [], rows: [null, 3, { key: 4 }, { key: "r1" }], cells: [] }, 1],
    [{ columns: { "__proto__.name": "x", "constructor.type": "text" }, rows: [], cells: {} }, 0],
  ];
  for (const [value, rows] of hostile) {
    const pointed = new PointedDatasets(() => blocks);
    pointed.create("t", value);
    assertEquals(pointed.has("t"), true);
    const found = await windowOf(pointed, "t");
    assertEquals(found?.total, rows, JSON.stringify(value));
    assertEquals(found?.names.includes("x"), false, JSON.stringify(value));
    assertEquals(Object.getPrototypeOf({}), Object.prototype);
    pointed.content.dispose();
  }
});
