/**
 * @module
 * The table half of the keystroke probe (#1409): on the 10,000 block board, an agent adds a table
 * at its limit of 1,000 rows and 50 columns (ADR-0331) beside the blocks, a click selects one of
 * its cells and F2 opens the cell's editor, and keys are typed into it at each of KEYSTROKE_ZOOMS,
 * each measured from its `keydown` to the end of the frame showing it (keystrokeProbe.ts), against
 * the canvas.keystroke budget. Each key is sent to the board as it happens and its change drawn on
 * the table's card, so the reading holds the whole round a person waits on.
 *
 * Then (#1428) the table is shown as cards, a click selects a card's second field and F2 opens its
 * editor, and keys are typed there at each of KEYSTROKE_ZOOMS under the same budget, the table
 * then shown as a grid again.
 *
 * Then (#1410) the table is sorted, filtered and grouped by an agent while the board is panned,
 * as its toolbar sorts it, and the board is panned and zoomed with the table in view, against
 * canvas.pan-zoom.fps (performanceProbe.ts measures it with these scripts).
 */
import { delay } from "../../packages/common/module.ts";
import { KEYSTROKE_ZOOMS, type ZoomTyping } from "./blockProbe.ts";
import { keystrokeStatistics, typeMeasured } from "./keystrokeProbe.ts";
import { stageStatistics, START_STAGES, type StepStatistics, STOP_STAGES } from "./stageProbe.ts";
import { showBlockScript } from "./probeGestures.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";

/**
 * The id of the table the probe adds.
 */
export const PROBE_TABLE = "probe-table";

/**
 * The table's rows: its limit (ADR-0331).
 */
export const PROBE_TABLE_ROWS = 1_000;

/**
 * The table's columns: its limit (ADR-0331).
 */
export const PROBE_TABLE_COLUMNS = 50;

/**
 * The row and column of the cell typed into, counted from 0: a row near the top and a column
 * near the middle, so the cell is on screen once the table is shown.
 */
export const PROBE_CELL = Object.freeze({ row: 1, column: 25 });

/**
 * True once the keyboard is in a table cell's editor.
 */
export const CELL_EDITOR_FOCUSED =
  `document.activeElement?.closest?.("[data-table-cell-editor]") != null`;

/**
 * The probe's table as `board.table.add` takes it, at `x` and the board's top: a first column of
 * item names and 49 one-digit columns, about 57,000 characters of cells in all, under the 100,000
 * a table holds.
 */
export function probeTableInput(x: number): {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly columns: readonly { readonly name: string }[];
  readonly rows: readonly (readonly string[])[];
} {
  const columns = Array.from({ length: PROBE_TABLE_COLUMNS }, (_, at) => ({
    name: at === 0 ? "Item" : `Column ${at + 1}`,
  }));
  const rows = Array.from(
    { length: PROBE_TABLE_ROWS },
    (_, row) =>
      Array.from(
        { length: PROBE_TABLE_COLUMNS },
        (_, at) => at === 0 ? `Row ${row + 1}` : String((row + at) % 10),
      ),
  );
  return {
    id: PROBE_TABLE,
    x: Number.isFinite(x) ? x : 0,
    y: 0,
    title: "Inventory",
    columns,
    rows,
  };
}

/**
 * A script for the page that has an agent add the probe's table 400 board units to the right of
 * every block. True once the board took it.
 */
export function tableAddScript(): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    if (harness === undefined) return false;
    let right = 0;
    for (const block of harness.blocks()) right = Math.max(right, block.x + block.w);
    const input = { ...${JSON.stringify(probeTableInput(0))}, x: right + 400 };
    return harness.remote([{ command: "board.table.add", input }], "Agent");
  })()`;
}

/**
 * A script for the page that selects the probe's table alone and answers where on the page the
 * middle of the probe's cell is drawn, or null when the table is not there.
 */
export function cellPointScript(
  table: string = PROBE_TABLE,
  cell: { readonly row: number; readonly column: number } = PROBE_CELL,
): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    const block = harness?.block(${JSON.stringify(table)});
    if (block === undefined) return null;
    harness.select([block.id]);
    const camera = harness.camera();
    const box = harness.canvas.getBoundingClientRect();
    // Inside the border, under the 44 of the title and the 36 of the names; rows 36, columns 160.
    const x = block.x + 1 + ${cell.column} * 160 + 80;
    const y = block.y + 1 + 44 + 36 + ${cell.row} * 36 + 18;
    return { x: box.left + (x - camera.x) * camera.zoom, y: box.top + (y - camera.y) * camera.zoom };
  })()`;
}

/**
 * A script for the page that has an agent show the probe's table as `layout`, as the toolbar's
 * Layout does (`board.table.layout`). True once the board took it.
 */
export function tableLayoutScript(layout: "grid" | "cards"): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    if (harness === undefined) return false;
    const input = { id: ${JSON.stringify(PROBE_TABLE)}, layout: ${JSON.stringify(layout)} };
    return harness.remote([{ command: "board.table.layout", input }], "Agent");
  })()`;
}

/**
 * A script for the page that selects the probe's table alone, shown as cards, and answers where
 * on the page the first card's second field is drawn, or null when the table is not there.
 */
export function cardPointScript(): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    const block = harness?.block(${JSON.stringify(PROBE_TABLE)});
    if (block === undefined) return null;
    harness.select([block.id]);
    const camera = harness.camera();
    const box = harness.canvas.getBoundingClientRect();
    // The first card: a gap of 12 in from the table's corner, under its title bar of 44 and a gap;
    // its fields are 24 apart, the second being the probe's column 2.
    const x = block.x + 12 + 30;
    const y = block.y + 44 + 12 + 24 + 12;
    return { x: box.left + (x - camera.x) * camera.zoom, y: box.top + (y - camera.y) * camera.zoom };
  })()`;
}

/**
 * True once the board draws a held card's outline (the cards layout's held cell).
 */
export const CARD_HELD = `document.querySelector('[data-table-cell-layout="cards"]') != null`;

/**
 * Answers a page script's value, failing with `what` when it is null or false.
 */
async function needed<Value>(page: PlaywrightPage, script: string, what: string): Promise<Value> {
  const value = await page.evaluate<Value | null>(script);
  if (value === null || value === false) {
    throw new NotFoundError({ message: `the table probe found no ${what}` });
  }
  return value;
}

/**
 * Presses and lets go of one key.
 */
async function pressKey(page: PlaywrightPage, key: string): Promise<void> {
  await page.keyboard.down(key);
  await page.keyboard.up(key);
}

/**
 * Has an agent add the probe's table beside the board's blocks and shows it at 100%, once its
 * card of fifty thousand cells is drawn.
 */
export async function addProbeTable(page: PlaywrightPage): Promise<void> {
  await needed<boolean>(page, tableAddScript(), "table added");
  await needed<boolean>(page, showBlockScript(PROBE_TABLE, 1), "table at 100%");
  await page.waitForFunction(
    `document.querySelector('[data-table-card="${PROBE_TABLE}"]') != null`,
    undefined,
    { timeout: 60_000, polling: 100 },
  );
  await delay(1_000);
}

/**
 * Adds the probe's table, opens one of its cells with a click and F2 at 100%, types into it at
 * each of KEYSTROKE_ZOOMS, measuring each key, and leaves with Escape, which puts the cell back.
 */
export async function measureTableTyping(page: PlaywrightPage): Promise<ZoomTyping[]> {
  await addProbeTable(page);
  const at = await needed<{ x: number; y: number }>(page, cellPointScript(), "cell");
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(`document.querySelector("[data-table-cells]") != null`, undefined, {
    timeout: 10_000,
    polling: "raf",
  });
  await pressKey(page, "F2");
  await page.waitForFunction(CELL_EDITOR_FOCUSED, undefined, { timeout: 10_000, polling: "raf" });
  const typing: ZoomTyping[] = [];
  for (const zoom of KEYSTROKE_ZOOMS) {
    await needed<boolean>(page, showBlockScript(PROBE_TABLE, zoom), `table at ${zoom * 100}%`);
    await delay(600);
    typing.push({ zoom, statistics: keystrokeStatistics(await typeMeasured(page)) });
  }
  await pressKey(page, "Escape");
  return typing;
}

/**
 * The probe's table over a dataset (#1668): its id.
 */
export const POINTED_TABLE = "probe-dataset";

/**
 * How many rows the probe's dataset holds.
 */
export const POINTED_ROWS = 50_000;

/**
 * How many columns the probe's dataset holds.
 */
export const POINTED_COLUMNS = 20;

/**
 * The cell typed into, in a column the table's box shows.
 */
export const POINTED_CELL = Object.freeze({ row: 1, column: 1 });

/**
 * A script for the page that adds the probe's table over a dataset of 50,000 rows to the right of
 * every block, as a table the page adds is. True once the board took it.
 */
export function pointedAddScript(): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    if (harness === undefined) return false;
    let right = 0;
    for (const block of harness.blocks()) right = Math.max(right, block.x + block.w);
    return harness.addPointedTable(${
    JSON.stringify(POINTED_TABLE)
  }, right + 400, 0, ${POINTED_ROWS}, ${POINTED_COLUMNS});
  })()`;
}

/**
 * Adds the probe's table over a dataset, opens one of its cells with a click and F2 at 100%, types
 * into it at each of KEYSTROKE_ZOOMS, measuring each key, and leaves with Escape. The page's whole
 * way for a table the dataset holds: the cell editor, the run, the patch of its window and the
 * redraw of the rows (the core's share is `benchmark:dataset-keystroke`).
 */
export async function measurePointedTableTyping(
  page: PlaywrightPage,
  stages: boolean = false,
): Promise<{ typing: ZoomTyping[]; stages: PointedStages[] }> {
  await needed<boolean>(page, pointedAddScript(), "pointed table added");
  await needed<boolean>(page, showBlockScript(POINTED_TABLE, 1), "pointed table at 100%");
  // Its rows are there once its first window has arrived, drawn in the card.
  await page.waitForFunction(
    `document.querySelector('[data-table-card="${POINTED_TABLE}"]')?.textContent?.includes("Row 2") === true`,
    undefined,
    { timeout: 60_000, polling: 100 },
  );
  await delay(500);
  const at = await needed<{ x: number; y: number }>(
    page,
    cellPointScript(POINTED_TABLE, POINTED_CELL),
    "pointed cell",
  );
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(`document.querySelector("[data-table-cells]") != null`, undefined, {
    timeout: 10_000,
    polling: "raf",
  });
  await pressKey(page, "F2");
  await page.waitForFunction(CELL_EDITOR_FOCUSED, undefined, { timeout: 10_000, polling: "raf" });
  const typing: ZoomTyping[] = [];
  const staged: PointedStages[] = [];
  for (const zoom of KEYSTROKE_ZOOMS) {
    await needed<boolean>(
      page,
      showBlockScript(POINTED_TABLE, zoom),
      `pointed table at ${zoom * 100}%`,
    );
    await delay(600);
    // The stamps are taken for the keys of this zoom alone, when the flag asks for them.
    if (stages) await page.evaluate<boolean>(START_STAGES);
    typing.push({ zoom, statistics: keystrokeStatistics(await typeMeasured(page)) });
    if (stages) {
      staged.push({ zoom, steps: stageStatistics(await page.evaluate<unknown>(STOP_STAGES)) });
    }
  }
  await pressKey(page, "Escape");
  return { typing, stages: staged };
}

/**
 * Where the time of a keystroke into the table over a dataset went at one zoom (`--stages`): each
 * step between the stages a key passes (stageProbe.ts), at the median and the 95th percentile.
 */
export interface PointedStages {
  readonly zoom: number;
  readonly steps: Record<string, StepStatistics>;
}

/**
 * What `--table` types into: a cell of the grid, a field of the cards and a cell of a table over a
 * dataset (#1668).
 */
export interface TableTypings {
  readonly tableTyping: readonly ZoomTyping[];
  readonly tableCardTyping: readonly ZoomTyping[];
  readonly pointedTyping: readonly ZoomTyping[];
  /**
   * Where a keystroke's time went, with `--stages` only.
   */
  readonly pointedStages?: readonly PointedStages[];
}

/**
 * The keystrokes of `run`, each kind by its name.
 */
export function typingsOf(run: TableTypings): TableTypings {
  const { tableTyping, tableCardTyping, pointedTyping } = run;
  return { tableTyping, tableCardTyping, pointedTyping };
}

/**
 * Types into the grid, the cards and a table over a dataset, in that order: each adds its table,
 * and the later ones need the earlier's.
 */
export async function measureTableTypings(
  page: PlaywrightPage,
  stages: boolean = false,
): Promise<TableTypings> {
  const tableTyping = await measureTableTyping(page);
  const tableCardTyping = await measureTableCardTyping(page);
  const pointed = await measurePointedTableTyping(page, stages);
  return {
    tableTyping,
    tableCardTyping,
    pointedTyping: pointed.typing,
    ...(stages ? { pointedStages: pointed.stages } : {}),
  };
}

/**
 * What `--table` reports of `run`: its keystrokes, and where the pointed table's time went when
 * `--stages` asked.
 */
export function reportOf(run: TableTypings): TableTypings {
  return run.pointedStages === undefined
    ? typingsOf(run)
    : { ...typingsOf(run), pointedStages: run.pointedStages };
}

/**
 * Shows the probe's table as cards, selects the second field of its first card with a click and
 * opens its editor with F2 at 100%, types into it at each of KEYSTROKE_ZOOMS, measuring each key,
 * and leaves with Escape, which puts the field back; the table is then shown as a grid again.
 * Needs the table the grid's measurement added (#1428).
 */
export async function measureTableCardTyping(page: PlaywrightPage): Promise<ZoomTyping[]> {
  await needed<boolean>(page, tableLayoutScript("cards"), "table shown as cards");
  await needed<boolean>(page, showBlockScript(PROBE_TABLE, 1), "table at 100%");
  await delay(1_000);
  const at = await needed<{ x: number; y: number }>(page, cardPointScript(), "card");
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(CARD_HELD, undefined, { timeout: 10_000, polling: "raf" });
  await pressKey(page, "F2");
  await page.waitForFunction(CELL_EDITOR_FOCUSED, undefined, { timeout: 10_000, polling: "raf" });
  const typing: ZoomTyping[] = [];
  for (const zoom of KEYSTROKE_ZOOMS) {
    await needed<boolean>(page, showBlockScript(PROBE_TABLE, zoom), `table at ${zoom * 100}%`);
    await delay(600);
    typing.push({ zoom, statistics: keystrokeStatistics(await typeMeasured(page)) });
  }
  await pressKey(page, "Escape");
  await pressKey(page, "Escape");
  await needed<boolean>(page, tableLayoutScript("grid"), "table shown as a grid");
  await delay(600);
  return typing;
}

/**
 * The view changes the probe makes to its table while the board is panned (#1410), each one
 * `board.table.*` change as the toolbar's Sort, Filter and Group make it: sorted by a column of
 * digits descending, the rows whose next column is above 4 shown, grouped by a third column.
 */
export const PROBE_VIEW_CALLS: readonly { readonly command: string; readonly input: unknown }[] =
  Object.freeze([
    {
      command: "board.table.sort",
      input: { id: PROBE_TABLE, column: "Column 2", direction: "descending" },
    },
    {
      command: "board.table.filter",
      input: { id: PROBE_TABLE, filters: [{ column: "Column 3", test: "above", value: "4" }] },
    },
    { command: "board.table.group", input: { id: PROBE_TABLE, column: "Column 4" } },
  ]);

/**
 * A script for the page that has an agent make the probe table's view change `index` of
 * PROBE_VIEW_CALLS: true once the board took it, false for no such change.
 */
export function tableViewScript(index: number): string {
  const call = PROBE_VIEW_CALLS[index];
  if (call === undefined) return "false";
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    return harness === undefined ? false : harness.remote([${JSON.stringify(call)}], "Agent");
  })()`;
}
