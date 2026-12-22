/// <reference lib="dom" />
/**
 * @module
 * The harness's tables over datasets kept in memory (#1668, goal 6 of 0.21.0): a table that is
 * selected loads its first window through the page's own holder and scroller, a cell edit is
 * applied to the dataset and reaches the rows the page holds as a patch, and what is not a cell
 * edit of such a table is left to the board. Hostile: a row past the dataset, a column it does not
 * have, a run of two calls, prototype names for a block and a dataset that is not registered.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CONTENT_ASSET_PATTERN } from "@notorious/protocol/contentPointer";
import type { SceneBlock } from "@notorious/canvas";
import type { ContentHostState } from "@notorious/plugins";
import { NO_STYLE } from "@notorious/model/blocks";
import { datasetRows, PointedDatasets } from "../harness/pointedDatasetHarness.ts";

const CAMERA = { x: 0, y: 0, zoom: 1 };
const VIEWPORT = { width: 1_200, height: 800 };

/**
 * A table block `id` at the origin.
 */
function table(id: string): SceneBlock {
  return {
    id,
    kind: "table",
    x: 0,
    y: 0,
    w: 640,
    h: 420,
    title: "Dataset",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    content: { asset: "D00000000000000000000000PT" },
  };
}

/**
 * Edits the cell of row `row` and column `column` of block `id` to `value`.
 */
function edit(id: string, row: string, column: string, value: string) {
  return [{
    command: "board.table.cells.set",
    input: { id, cells: [{ row, column, value }] },
  }];
}

/**
 * The first cell of the second row the rows show now.
 */
function cellOf(rows: { readonly state: ContentHostState }): unknown {
  return rows.state.status === "ready" ? rows.state.window.rows[1]?.values[0] : undefined;
}

/**
 * Lets the holder's load and the transport's answer run.
 */
async function turns(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
}

Deno.test("pointed dataset harness: the asset the probe's table points at is an asset id", () => {
  assert(CONTENT_ASSET_PATTERN.test("D00000000000000000000000PT"));
  assertEquals(datasetRows(3, 2), [["Row 1", "1"], ["Row 2", "2"], [
    "Row 3",
    "3",
  ]]);
});

Deno.test("pointed dataset harness: a selected table loads its window and an edit reaches the rows as a patch", async () => {
  const blocks = [table("t")];
  const pointed = new PointedDatasets(() => blocks);
  pointed.register("t", 500, 4);
  assertEquals(pointed.has("t"), true);
  pointed.frame(CAMERA, VIEWPORT, ["t"]);
  await turns();
  const rows = pointed.rowsOf("t");
  assert(rows !== undefined, "the first window arrived");
  assertEquals(cellOf(rows), "Row 2");
  assertEquals(rows.total, 500);
  let heard = 0;
  rows.onChange(() => heard++);
  assertEquals(pointed.run(edit("t", "r1", "c0", "Typed")), true);
  assertEquals(cellOf(rows), "Typed");
  assert(heard > 0, "the rows were told");
  pointed.content.dispose();
});

Deno.test("pointed dataset harness: what is not a cell edit of its tables is the board's", () => {
  const pointed = new PointedDatasets(() => [table("t")]);
  pointed.register("t", 10, 2);
  assertEquals(pointed.run([]), false);
  assertEquals(pointed.run(edit("other", "r0", "c0", "x")), false);
  assertEquals(
    pointed.run([{
      command: "board.block.move",
      input: { id: "t", x: 1, y: 1 },
    }]),
    false,
  );
  assertEquals(
    pointed.run([...edit("t", "r0", "c0", "a"), ...edit("t", "r1", "c0", "b")]),
    false,
  );
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(pointed.has(word), false, word);
    assertEquals(pointed.run(edit(word, "r0", "c0", "x")), false, word);
  }
  pointed.content.dispose();
});

Deno.test("pointed dataset harness: a row past the dataset or a column it lacks changes nothing and breaks nothing", async () => {
  const blocks = [table("t")];
  const pointed = new PointedDatasets(() => blocks);
  pointed.register("t", 5, 2);
  pointed.frame(CAMERA, VIEWPORT, ["t"]);
  await turns();
  assertEquals(pointed.run(edit("t", "r99", "c0", "x")), true);
  assertEquals(pointed.run(edit("t", "r0", "nope", "x")), true);
  assertEquals(pointed.run(edit("t", "not a row", "c0", "x")), true);
  const rows = pointed.rowsOf("t");
  assert(rows?.state.status === "ready");
  assertEquals(rows.state.window.rows[0]?.values, ["Row 1", "1"]);
  pointed.content.dispose();
});

Deno.test("pointed dataset harness: with the probe's stage log on, an edit stamps its key's run, patch and commit; with it off nothing is kept", async () => {
  const blocks = [table("t")];
  const pointed = new PointedDatasets(() => blocks);
  pointed.register("t", 50, 3);
  pointed.frame(CAMERA, VIEWPORT, ["t"]);
  await turns();
  // Off: the page has no log, and an edit leaves none.
  assertEquals(pointed.run(edit("t", "r1", "c0", "a")), true);
  assertEquals(Reflect.get(globalThis, "notoriousProbeStages"), undefined);
  // On: the key's entry gets the stamps, once, in order.
  const log: Record<string, number>[] = [{ key: 1 }, { key: 2 }];
  Reflect.set(globalThis, "notoriousProbeStages", log);
  try {
    assertEquals(pointed.run(edit("t", "r1", "c0", "b")), true);
    await turns();
    await new Promise((done) => setTimeout(done, 20));
    // The last key without a run is the one stamped.
    assertEquals(Object.keys(log[0] ?? {}), ["key"]);
    const stamped = log[1] ?? {};
    assertEquals(Object.keys(stamped).sort(), ["commit", "key", "patch", "run"]);
    assertEquals((stamped["run"] ?? 0) <= (stamped["patch"] ?? -1), true);
    assertEquals((stamped["patch"] ?? 0) <= (stamped["commit"] ?? -1), true);
    // A second edit before a new key stamps no entry twice.
    assertEquals(pointed.run(edit("t", "r2", "c0", "c")), true);
    assertEquals(log[1]?.["run"], stamped["run"]);
  } finally {
    Reflect.deleteProperty(globalThis, "notoriousProbeStages");
  }
  pointed.content.dispose();
});
