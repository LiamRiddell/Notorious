/// <reference lib="dom" />
/**
 * @module
 * A table that folds (#1507, ADR-0189), in both themes:
 * - Collapsed, a table is the kit's folded header: its title, the count of its rows, the chevron;
 *   none of its rows are drawn. A press on the chevron the scene answers opens it again, one
 *   change a press, and the rows are back as they were.
 * - Untitled, it is named from its first cell with text in it; with none, the kit's placeholder.
 * - Someone else changing what it holds marks it with the activity dot until the person looks; the
 *   person's own change marks nothing.
 * - Resting the pointer on its header shows the table read-only over the board.
 * - Collapsing it while a cell is being typed in keeps what was typed and lets the cell go.
 * - Its name is edited with the table drawn open, and folds again afterwards.
 * - Far out, where the scene draws the card, the folded table is a tile the size of its header.
 */
import { boardToScreen, PEEK_DELAY_MS, type Point } from "@notorious/canvas";
import { gridPlaces, TABLE_BORDER_WIDTH, tableOf } from "@notorious/model/blocks";
import type { CommandCall } from "../../packages/app/src/edits.ts";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness, showUnderTheCards } from "./boardPlays.ts";
import { editorOf, letTypingSend, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, hoverOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The agent's kit table, titled, with four rows.
 */
const KIT_ADD: CommandCall = {
  command: "board.table.add",
  input: {
    id: "kit",
    x: 0,
    y: 0,
    title: "Kit",
    columns: [{ name: "Item" }, { name: "Weight", type: "number" }],
    rows: [["Tent", "2.4"], ["Stove", "1.1"], ["Map", "0.1"], ["Lantern", "0.6"]],
  },
};

/**
 * A table with no title, whose first cell with text is on its second row.
 */
const PLAIN_ADD: CommandCall = {
  command: "board.table.add",
  input: {
    id: "plain",
    x: 0,
    y: 400,
    columns: [{ name: "Item" }, { name: "Weight", type: "number" }],
    rows: [["", ""], ["Hammock", "0.8"], ["Tarp", "1.2"]],
  },
};

/**
 * A table with no rows.
 */
const EMPTY_ADD: CommandCall = {
  command: "board.table.add",
  input: { id: "empty", x: 600, y: 400, columns: [{ name: "Item" }], rows: [] },
};

/**
 * Adds the tables as the agent, shows the board whole and waits for the cards.
 */
async function tablesShown(...adds: readonly CommandCall[]): Promise<HarnessState> {
  const state = await settledHarness();
  expectTrue(state.remote([...adds], "Agent"), "the agent's tables added");
  await state.settled();
  state.fitBoard();
  await animationFrames(4);
  return state;
}

/**
 * The element the page draws block `id` in.
 */
function cardElement(id: string): HTMLElement | undefined {
  const element = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  return element instanceof HTMLElement ? element : undefined;
}

/**
 * The kit's folded table header of block `id`, or null while the table is drawn open.
 */
function foldedHeader(id: string): HTMLElement | null {
  const element = cardElement(id)?.querySelector("[data-slot='table-block']");
  return element instanceof HTMLElement ? element : null;
}

/**
 * The text of the part of block `id`'s folded header that `selector` finds.
 */
function headerText(id: string, selector: string): string {
  return foldedHeader(id)?.querySelector(selector)?.textContent?.trim() ?? "";
}

/**
 * The title of block `id`'s folded header, or "" while it shows the placeholder.
 */
function foldedTitle(id: string): string {
  const title = foldedHeader(id)?.querySelector(".nui-item__title");
  return title?.getAttribute("data-empty") === "true" ? "" : title?.textContent?.trim() ?? "";
}

/**
 * Whether block `id`'s table is drawn open, with its rows.
 */
function drawnOpen(id: string): boolean {
  const card = cardElement(id);
  return card?.querySelector("[data-table-card]") instanceof Element &&
    card.querySelector("[data-table-row]") instanceof Element;
}

/**
 * Collapses block `id` as the person, and waits for its folded header.
 */
async function collapse(state: HarnessState, id: string): Promise<void> {
  state.run("board.block.collapse", { ids: [id] });
  await waitUntil(() => state.block(id)?.collapsed === true, `${id} collapsed`);
  await waitUntil(() => foldedHeader(id) !== null, `${id}'s folded header drawn`);
  await animationFrames(20);
}

/**
 * The middle of block `id`'s header chevron on the canvas: the kit's target runs 4 to 36 across
 * and 12 to 44 down, as a note's does.
 */
function chevronOf(state: HarnessState, id: string): Point {
  const block = expectDefined(state.block(id), `the block ${id}`);
  return boardToScreen(state.camera(), { x: block.x + 20, y: block.y + 28 });
}

/**
 * The activity dot on block `id`'s folded header.
 */
function activityDot(id: string): Element | null {
  return document.querySelector(`[data-block="${CSS.escape(id)}"] .nui-item__activity`);
}

/**
 * A table collapsed is the kit's folded header with its title, its row count and no rows; the
 * chevron the scene answers opens it, one change a press, and the rows are back.
 */
export async function tableFoldsToItsHeader(): Promise<void> {
  const state = await tablesShown(KIT_ADD);
  await waitUntil(() => drawnOpen("kit"), "the open table drawn with its rows");
  const openHeight = expectDefined(cardElement("kit"), "the card").offsetHeight;
  await collapse(state, "kit");
  expectEqual(foldedTitle("kit"), "Kit", "its title");
  expectEqual(headerText("kit", ".nui-item__summary"), "4 rows", "the count of its rows");
  expectTrue(!drawnOpen("kit"), "none of its rows are drawn");
  const folded = expectDefined(cardElement("kit"), "the card").offsetHeight;
  expectTrue(folded >= 56 && folded <= 60, `the card is a header high (${folded})`);
  expectTrue(folded < openHeight, "shorter than open");
  // Its rows are all still on the board.
  expectEqual(tableOf(expectDefined(state.block("kit"), "the table")).rows.length, 4, "four rows");
  // The chevron the scene answers opens it, whatever is selected, as one change.
  const changes = state.log().filter((event) => event.kind === "run").length;
  await clickOnCanvas(state.canvas, chevronOf(state, "kit"));
  await waitUntil(() => state.block("kit")?.collapsed === false, "the chevron opens the table");
  await waitUntil(() => drawnOpen("kit"), "its rows drawn again");
  expectEqual(
    state.log().filter((event) => event.kind === "run").length,
    changes + 1,
    "one change a press",
  );
  // And folds again from the selected table's toolbar-free key, Alt+C.
  state.select(["kit"]);
  await animationFrames(2);
  await pressKey("c", { altKey: true });
  await waitUntil(() => state.block("kit")?.collapsed === true, "Alt+C folds the selected table");
  await waitUntil(() => foldedHeader("kit") !== null, "the folded header drawn again");
}

/**
 * Untitled, a folded table is named from its first cell with text in it; its own title wins when
 * someone gives it one; with no cell to read, the kit's placeholder shows. Its count reads one.
 */
export async function foldedTableNamedFromItsFirstCell(): Promise<void> {
  const state = await tablesShown(PLAIN_ADD, EMPTY_ADD);
  // Both folded: the first is named from a cell, the second has nothing to be named from.
  await collapse(state, "plain");
  await collapse(state, "empty");
  expectEqual(foldedTitle("plain"), "Hammock", "named from its first cell with text");
  expectEqual(headerText("plain", ".nui-item__summary"), "3 rows", "three rows");
  expectEqual(foldedTitle("empty"), "", "no cell to read, so the placeholder");
  expectTrue(
    (foldedHeader("empty")?.textContent ?? "").includes("Untitled table"),
    "the kit's placeholder",
  );
  expectEqual(headerText("empty", ".nui-item__summary"), "0 rows", "no rows");
  expectTrue(
    state.remote([{ command: "board.block.rename", input: { id: "plain", title: "Gear" } }], "Ana"),
    "Ana titles it",
  );
  await waitUntil(() => foldedTitle("plain") === "Gear", "its own title wins");
  const plain = expectDefined(state.block("plain"), "the table");
  const last = expectDefined(tableOf(plain).rows[2], "its third row").id;
  expectTrue(
    state.remote(
      [{ command: "board.table.row.remove", input: { id: "plain", rows: [last] } }],
      "Ana",
    ),
    "Ana removes a row",
  );
  await waitUntil(
    () => headerText("plain", ".nui-item__summary") === "2 rows",
    "the count follows",
  );
}

/**
 * Someone else adding a row to a folded table marks it with the dot and moves its count; looking
 * at it (selecting it) clears the dot; the person's own change marks nothing.
 */
export async function foldedTableDotFromAnotherWriter(): Promise<void> {
  const state = await tablesShown(KIT_ADD);
  await collapse(state, "kit");
  expectEqual(activityDot("kit"), null, "no dot at first");
  expectTrue(
    state.remote([{
      command: "board.table.row.add",
      input: { id: "kit", cells: [{ column: "Item", value: "Fork" }] },
    }], "Ana"),
    "Ana adds a row",
  );
  await waitUntil(() => activityDot("kit") !== null, "the dot once someone else changed it");
  expectEqual(headerText("kit", ".nui-item__summary"), "5 rows", "the count follows");
  expectEqual(tableOf(expectDefined(state.block("kit"), "table")).rows.length, 5, "five rows kept");
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen("kit"), "the table"));
  await waitUntil(() => state.selection().join() === "kit", "the folded table selected");
  await waitUntil(() => activityDot("kit") === null, "the dot gone once looked at");
  // The person's own change, and someone else only sorting it, mark nothing.
  state.run("board.table.row.add", { id: "kit", cells: [{ column: "Item", value: "Pegs" }] });
  await waitUntil(() => headerText("kit", ".nui-item__summary") === "6 rows", "the person's row");
  state.select([]);
  await animationFrames(4);
  expectEqual(activityDot("kit"), null, "no dot for the person's own change");
  expectTrue(
    state.remote([{ command: "board.table.sort", input: { id: "kit", column: "Weight" } }], "Ana"),
    "Ana sorts it",
  );
  await state.settled();
  await animationFrames(4);
  expectEqual(activityDot("kit"), null, "how it is shown is not news");
}

/**
 * Resting on a folded table's header shows the table read-only over the board; Escape closes it.
 */
export async function foldedTablePeeks(): Promise<void> {
  const state = await tablesShown(KIT_ADD);
  await collapse(state, "kit");
  const block = expectDefined(state.block("kit"), "the table");
  const header = boardToScreen(state.camera(), { x: block.x + block.w / 2, y: block.y + 28 });
  await hoverOnCanvas(state.canvas, header);
  await new Promise((resolve) => setTimeout(resolve, PEEK_DELAY_MS + 50));
  await waitUntil(() => document.querySelector("[data-peek='kit']") !== null, "the peek");
  const peek = expectDefined(document.querySelector("[data-peek='kit']") ?? undefined, "the peek");
  expectTrue((peek.textContent ?? "").includes("Tent"), "the peek shows the rows");
  expectTrue(peek.querySelector("[data-table-cells]") === null, "no cell is selected in a peek");
  expectEqual(getComputedStyle(peek).pointerEvents, "none", "it takes no pointer");
  await pressKey("Escape");
  await waitUntil(() => document.querySelector("[data-peek]") === null, "Escape closes it");
  expectTrue(state.block("kit")?.collapsed === true, "the table stays folded for everyone");
}

/**
 * The canvas point inside the grid cell of `row` and `column` (from 0) of the table.
 */
function cellPoint(state: HarnessState, row: number, column: number): Point {
  const block = expectDefined(state.block("kit"), "the table");
  const places = gridPlaces(tableOf(block));
  const camera = state.camera();
  const top = expectDefined(places.rows[row], `row ${row}`).top;
  const left = expectDefined(places.columns[column], `column ${column}`).left;
  const x = block.x + TABLE_BORDER_WIDTH + left + 12;
  const y = block.y + TABLE_BORDER_WIDTH + top + 18;
  return { x: (x - camera.x) * camera.zoom, y: (y - camera.y) * camera.zoom };
}

/**
 * Someone collapses the table while a cell is being typed in: the editor closes, what was typed
 * is kept on the board, and the folded header shows.
 */
export async function foldedWhileACellIsEdited(): Promise<void> {
  const state = await tablesShown(KIT_ADD);
  // A cell of the second row selected and typed into, as a person would.
  state.setCamera({ x: -40, y: -40, zoom: 1 });
  state.select(["kit"]);
  await animationFrames(3);
  await clickOnCanvas(state.canvas, cellPoint(state, 1, 0));
  await waitUntil(() => document.querySelector("[data-table-cells]") !== null, "a cell selected");
  await pressKey("F2");
  const find = () =>
    document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      "[data-table-cell-editor] input, [data-table-cell-editor] textarea",
    );
  await waitUntil(() => find() !== null && document.activeElement === find(), "the cell's editor");
  const field = expectDefined(find() ?? undefined, "the editor");
  field.value = "Stove and fuel";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await animationFrames(3);
  expectTrue(
    state.remote([{ command: "board.block.collapse", input: { ids: ["kit"] } }], "Ana"),
    "Ana collapses the table",
  );
  await state.settled();
  await waitUntil(() => foldedHeader("kit") !== null, "the folded header drawn");
  await waitUntil(() => find() === null, "the editor closed");
  expectTrue(document.querySelector("[data-table-cells]") === null, "no cell held");
  const table = tableOf(expectDefined(state.block("kit"), "the table"));
  const stove = table.rows[1];
  const item = table.columns[0];
  expectEqual(
    expectDefined(stove, "the row").cells[expectDefined(item, "the column").id],
    "Stove and fuel",
    "what was typed is kept",
  );
}

/**
 * Renaming a folded table draws it open while its name is edited, and folds it again after.
 */
export async function foldedTableRenamed(): Promise<void> {
  const state = await tablesShown(KIT_ADD);
  await collapse(state, "kit");
  state.select(["kit"]);
  await animationFrames(2);
  await pressKey("Enter");
  await waitUntil(() => state.edit().block === "kit", "its name open");
  const view = await editorOf("kit", "title");
  await waitUntil(() => drawnOpen("kit"), "the table drawn open while it is named");
  typeText(view, "Camp kit");
  await letTypingSend();
  await waitUntil(() => state.block("kit")?.title === "Camp kit", "the table renamed");
  // A press on the empty board keeps the name and ends the edit.
  await clickOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "room on the board"));
  await waitUntil(() => state.edit().block === null, "the edit ended");
  await waitUntil(() => foldedTitle("kit") === "Camp kit", "folded again with its new name");
  expectTrue(state.block("kit")?.collapsed === true, "it never stopped being folded");
}

/**
 * Far out, where the scene draws the card, a folded table is a tile as tall as its header, with
 * none of its grid.
 */
export async function foldedTableDrawnFarOut(): Promise<void> {
  const state = await tablesShown(KIT_ADD);
  await collapse(state, "kit");
  await showUnderTheCards(state, { ...state.camera(), zoom: 0.25 });
  await waitUntil(() => !state.kitCardsDrawn(), "the scene drawing the cards");
  await animationFrames(4);
  const inside = expectDefined(state.blockOnScreen("kit"), "the table on screen");
  const bounds = expectDefined(state.blockBounds("kit"), "its bounds");
  expectTrue(bounds.h <= 60, `the bounds are the header's (${bounds.h})`);
  const ground = expectDefined(state.emptyPoint(), "the empty board far out");
  expectTrue(
    state.drawnColorAt(inside).join() !== state.drawnColorAt(ground).join(),
    "the tile is drawn where the table is",
  );
}
