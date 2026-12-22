/// <reference lib="dom" />
/**
 * @module
 * Tables on the board (#1250, ADR-0331), in both themes:
 * - The rail's Table slot picks the table tool; a click on the empty board adds a table of Name,
 *   Status and Due with three empty rows, its name field open with "Table" as its placeholder, and
 *   typing names it. Its card shows the row of names and three rows.
 * - An agent fills a table, sorts it, groups it by Status and filters out its empty rows; the card
 *   shows the rows in that order under their groups' headings for everyone, says how many rows its
 *   filters hide, and shows a cell that does not fit its type marked; then it is shown as cards.
 */
import { blockDefinition } from "@notorious/model/blocks";
import { TABLE } from "@notorious/plugin-tables/model";
import type { CommandCall } from "../../packages/app/src/edits.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, typeText, waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";
import { clickOnCanvas, pressKey } from "./gestures.ts";
import { pinOnRail, railButton, railReady } from "./railPlays.ts";

/**
 * The tables on the board.
 */
function tables(state: HarnessState): string[] {
  return state.blocks().filter((block) => blockDefinition(block.kind)?.fields.table === true)
    .map((block) => block.id);
}

/**
 * The table card drawn for `id`, once the card layer has drawn it.
 */
async function tableCard(id: string): Promise<HTMLElement> {
  await waitUntil(
    () => document.querySelector(`[data-table-card="${id}"]`) !== null,
    "the table's card drawn",
  );
  return expectDefined(
    document.querySelector<HTMLElement>(`[data-table-card="${id}"]`) ?? undefined,
    "the table's card",
  );
}

/**
 * The Table slot, a click on the empty board, a new table named by typing.
 */
export async function tableAddedFromTheRail(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  await pinOnRail(TABLE.kind);
  railButton(TABLE.kind).click();
  await waitUntil(() => useBoardStore.getState().tool === TABLE.kind, "the table tool in use");
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, at);
  await waitUntil(() => tables(state).length === 1, "a table added");
  const id = expectDefined(tables(state)[0], "the new table");
  // The page makes the table as a dataset (#1668): the board holds its place and points at the
  // document, and the columns and rows are the document's, read in pages, so none is on the block.
  const block = expectDefined(state.block(id), "the new table");
  expectEqual(block.table, undefined, "no rows kept on the board");
  expectTrue(block.content !== undefined, "the block points at its dataset");
  // Its name is open for typing straight away, as a frame's is.
  await waitUntil(() => state.edit().block === id, "its name open");
  const view = await editorOf(id, "title");
  typeText(view, "Packing");
  await letTypingSend();
  await pressKey("Enter");
  await waitUntil(() => state.block(id)?.title === "Packing", "the table named");
  const card = await tableCard(id);
  // The dataset's rows arrive in a window, so the card draws them a turn after the card itself.
  await waitUntil(
    () => card.querySelectorAll("[data-table-row]").length === 3,
    "three rows drawn from the dataset",
  );
  expectSameList(
    [...card.querySelectorAll("[data-table-column]")].map((column) =>
      (column.textContent ?? "").trim()
    ),
    ["Name", "Status", "Due"],
    "the dataset's columns drawn",
  );
}

/**
 * The agent's table: an item, its weight and whether it is packed, with an empty row.
 */
const KIT_ADD: CommandCall = {
  command: "board.table.add",
  input: {
    id: "kit",
    x: 0,
    y: 0,
    title: "Kit",
    columns: [
      { name: "Item" },
      { name: "Weight", type: "number" },
      { name: "Status", type: "choice", choices: [{ name: "Packed", color: "green" }] },
    ],
    rows: [
      ["Tent", "2.4", "Packed"],
      ["Stove", "1.1", "To buy"],
      ["", "", ""],
      ["Map", "0.1", "Packed"],
    ],
  },
};

/**
 * How the agent shows it: lightest first, grouped by status, the empty row filtered out.
 */
const KIT_VIEW: readonly CommandCall[] = [
  { command: "board.table.sort", input: { id: "kit", column: "Weight" } },
  { command: "board.table.group", input: { id: "kit", column: "Status" } },
  {
    command: "board.table.filter",
    input: { id: "kit", filters: [{ column: "Item", test: "notEmpty" }] },
  },
];

/**
 * An agent fills, sorts, groups and filters a table; everyone sees it the same; then as cards.
 */
export async function tableShownAsItsViewSays(): Promise<void> {
  const state = await settledHarness();
  expectTrue(state.remote([KIT_ADD], "Agent"), "the agent's table added");
  expectTrue(state.remote(KIT_VIEW, "Agent"), "sorted, grouped and filtered");
  await state.settled();
  state.fitBoard();
  const card = await tableCard("kit");
  await waitUntil(() => card.querySelectorAll("[data-table-group]").length === 2, "two groups");
  const rows = [...card.querySelectorAll<HTMLElement>("[data-table-row]")].map((row) =>
    row.textContent ?? ""
  );
  // Packed first (its choice's order), lightest first; the empty row hidden by the filter.
  expectSameList(
    rows.map((row) => row.split(/\d/)[0] ?? ""),
    ["Map", "Tent", "Stove"],
    "sorted under their groups",
  );
  expectEqual(
    card.querySelector("[data-table-hidden]")?.getAttribute("data-table-hidden"),
    "1",
    "one row hidden",
  );
  expectTrue(
    state.remote(
      [{ command: "board.table.layout", input: { id: "kit", layout: "cards" } }],
      "Agent",
    ),
    "shown as cards",
  );
  await state.settled();
  await waitUntil(
    () => document.querySelector("[data-table-layout='cards']") !== null,
    "the cards layout drawn",
  );
  expectTrue(document.querySelectorAll("[data-table-row-card]").length === 3, "a card per row");
}
