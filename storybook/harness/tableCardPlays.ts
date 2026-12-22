/// <reference lib="dom" />
/**
 * @module
 * A table's row opened from its card in the cards layout (#1428, ADR-0331), in both themes:
 * - A click on a card of the selected table holds its row and the field pressed, the card outlined
 *   where it is drawn; the toolbar offers Row and Files for it; Tab moves to the next card.
 * - Enter opens the held field's editor in place; Tab keeps it and opens the row's next field,
 *   one edit and one undo step each, through the card's own fields and the column past them,
 *   named above its editor under the card.
 * - Text a column cannot hold is refused naming the column, the field kept as it was and Edit
 *   again offering the text back.
 * - The Files popover attaches pictures to the held row and makes one its cover, drawn on the
 *   card, which stays outlined whole.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import { cardPlaces, tableOf } from "@notorious/model/blocks";
import type { CommandCall } from "../../packages/app/src/edits.ts";
import { cellValue } from "../../packages/plugin-tables/src/cellReading.ts";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import { toolbarAtRest, toolbarControl } from "./toolbarPlays.ts";

/**
 * The agent's trip table: five columns, so one of them is past the four a card shows.
 */
const TRIP: CommandCall = {
  command: "board.table.add",
  input: {
    id: "trip",
    x: 0,
    y: 0,
    title: "Trip",
    columns: [
      { name: "Item" },
      { name: "Weight", type: "number" },
      {
        name: "Status",
        type: "choice",
        choices: [{ name: "Packed", color: "green" }, {
          name: "To buy",
          color: "orange",
        }],
      },
      { name: "Due", type: "date" },
      { name: "Notes" },
    ],
    rows: [
      ["Tent", "2.4", "Packed", "", ""],
      ["Stove", "", "", "", ""],
      ["Map", "", "To buy", "", ""],
    ],
  },
};

/**
 * Adds the trip table shown as cards, at 100% and selected.
 */
async function tripShown(): Promise<HarnessState> {
  const state = await settledHarness();
  expectTrue(state.remote([TRIP], "Agent"), "the agent's table added");
  expectTrue(
    state.remote([{
      command: "board.table.layout",
      input: { id: "trip", layout: "cards" },
    }]),
    "shown as cards",
  );
  await state.settled();
  state.setCamera({ x: -120, y: -40, zoom: 1 });
  state.select(["trip"]);
  await animationFrames(3);
  return state;
}

/**
 * The trip table's data on the board now.
 */
function tripTable(state: HarnessState) {
  return tableOf(expectDefined(state.block("trip"), "the table"));
}

/**
 * The id of the row whose item is `item`, and of the column named `name`.
 */
function idsOf(
  state: HarnessState,
  item: string,
  name: string,
): { row: string; column: string } {
  const table = tripTable(state);
  const first = expectDefined(table.columns[0], "the Item column").id;
  const row = expectDefined(table.rows.find((each) => each.cells[first] === item), item)
    .id;
  const column = expectDefined(table.columns.find((each) => each.name === name), name).id;
  return { row, column };
}

/**
 * The text of row `item`'s cell in column `name` on the board.
 */
function cellText(state: HarnessState, item: string, name: string): string {
  return cellValue(tripTable(state), idsOf(state, item, name));
}

/**
 * The canvas point inside row `item`'s card, `field` fields down from the top of its fields.
 */
function cardPoint(state: HarnessState, item: string, field: number): Point {
  const block = expectDefined(state.block("trip"), "the table");
  const { row } = idsOf(state, item, "Item");
  const place = expectDefined(
    cardPlaces(tableOf(block), block.w).find((each) => each.row.id === row),
    `${item}'s card`,
  );
  const covered = tripTable(state).rows.some((each) => each.files?.some((file) => file.cover));
  const top = place.y + (covered ? 112 : 0) + field * 24 + 12;
  return boardToScreen(state.camera(), {
    x: block.x + place.x + 30,
    y: block.y + top,
  });
}

/**
 * The held cell's row and column ids as the card draws them, and the layout it is drawn in.
 */
function held(): {
  row: string | null;
  column: string | null;
  layout: string | null;
} {
  const element = document.querySelector("[data-table-cells]");
  return {
    row: element?.getAttribute("data-table-cell-row") ?? null,
    column: element?.getAttribute("data-table-cell-column") ?? null,
    layout: element?.getAttribute("data-table-cell-layout") ?? null,
  };
}

/**
 * Whether the held cell is row `item`'s cell in column `name`.
 */
function holds(state: HarnessState, item: string, name: string): boolean {
  const ids = idsOf(state, item, name);
  const now = held();
  return now.row === ids.row && now.column === ids.column;
}

/**
 * The open editor's field, once it is drawn and has the keyboard.
 */
async function openField(): Promise<HTMLInputElement | HTMLTextAreaElement> {
  const find = () =>
    document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      "[data-table-cell-editor] input, [data-table-cell-editor] textarea",
    );
  await waitUntil(
    () => find() !== null && document.activeElement === find(),
    "the editor",
  );
  return expectDefined(find() ?? undefined, "the editor");
}

/**
 * Sets the field's text as typing would, and lets its frame send it.
 */
async function typeInto(
  field: HTMLInputElement | HTMLTextAreaElement,
  text: string,
): Promise<void> {
  field.value = text;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await animationFrames(3);
}

/**
 * A key pressed in the field.
 */
async function keyIn(field: HTMLElement, key: string): Promise<void> {
  field.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
  await animationFrames(3);
}

/**
 * What the board said, from the `from`th entry of its log on.
 */
function said(state: HarnessState, from = 0): string[] {
  return state.log().slice(from).flatMap((entry) => entry.kind === "say" ? [entry.message] : []);
}

/**
 * The rectangle of an element on the page.
 */
function rectOf(selector: string): DOMRect {
  return expectDefined(document.querySelector(selector) ?? undefined, selector)
    .getBoundingClientRect();
}

/**
 * Whether the held card's outline lies on the card drawn for row `item`, within two pixels.
 */
function outlineOnCard(state: HarnessState, item: string): boolean {
  const card = rectOf(
    `[data-table-row-card="${idsOf(state, item, "Item").row}"]`,
  );
  const outline = rectOf("[data-table-cell-outline]");
  return [
    outline.left - card.left,
    outline.top - card.top,
    outline.width - card.width,
    outline.height - card.height,
  ].every((difference) => Math.abs(difference) <= 2);
}

/**
 * A click holds the card's row and field with the card outlined where it is drawn, and Row and
 * Files are offered for it; Tab moves to the next card.
 */
export async function tableRowHeldFromItsCard(): Promise<void> {
  const state = await tripShown();
  // A click on Stove's Weight line holds the card and that field, outlined where it is drawn.
  await toolbarAtRest();
  await clickOnCanvas(state.canvas, cardPoint(state, "Stove", 1));
  await waitUntil(
    () => holds(state, "Stove", "Weight"),
    "Stove's Weight field held",
  );
  expectEqual(held().layout, "cards", "drawn as a card");
  expectTrue(outlineOnCard(state, "Stove"), "the outline is on Stove's card");
  await waitUntil(
    () => document.querySelector('[data-control="table.cell.row"]') !== null,
    "Row on the toolbar",
  );
  expectTrue(
    document.querySelector('[data-control="table.cell.files"]') !== null,
    "Files too",
  );
  await pressKey("Tab");
  await waitUntil(
    () => holds(state, "Map", "Weight"),
    "Tab moves to Map's card, keeping Weight",
  );
  expectTrue(outlineOnCard(state, "Map"), "the outline follows to Map's card");
  await pressKey("Tab", { shiftKey: true });
  await waitUntil(
    () => holds(state, "Stove", "Weight"),
    "Shift+Tab back to Stove",
  );
  await pressKey("Escape");
  await waitUntil(
    () => document.querySelector("[data-table-cells]") === null,
    "let go",
  );
  expectEqual(state.selection().join(), "trip", "the table stays selected");
}

/**
 * A date Due cannot hold is refused naming Due, the field kept as it was and offered back; the
 * corrected date is kept and Tab walks on to Notes, which is past the four fields a card shows.
 */
async function refusedThenWalkedOn(state: HarnessState, card: DOMRect): Promise<void> {
  const due = await openField();
  await typeInto(due, "soon");
  const from = state.log().length;
  await keyIn(due, "Tab");
  await state.settled();
  await waitUntil(
    () => said(state, from).some((line) => line.includes("Due")),
    "refused by name",
  );
  expectTrue(holds(state, "Stove", "Due"), "the person is still on Due");
  expectEqual(cellText(state, "Stove", "Due"), "", "Due is kept as it was");
  const again = expectDefined(state.lastAction() ?? undefined, "Edit again");
  again.run();
  const reopened = await openField();
  expectEqual(reopened.value, "soon", "the text is offered back");
  await typeInto(reopened, "2026-12-01");
  await keyIn(reopened, "Tab");
  // Notes is past the four fields a card shows: its editor opens under the card, named above.
  await waitUntil(() => holds(state, "Stove", "Notes"), "Tab opens Notes");
  const notes = await openField();
  expectEqual(
    document.querySelector("[data-table-card-caption]")?.textContent,
    "Notes",
    "the column is named above its editor",
  );
  expectTrue(
    notes.getBoundingClientRect().top >= card.bottom - 2,
    "the editor is under the card",
  );
  await typeInto(notes, "Ring the bell");
  await keyIn(notes, "Enter");
  await state.settled();
  await waitUntil(
    () => cellText(state, "Stove", "Notes") === "Ring the bell",
    "Notes saved",
  );
  expectTrue(
    document.querySelector("[data-table-cell-editor]") === null,
    "the row's last field",
  );
}

/**
 * One undo step takes back each field: Notes, then Due, the other fields kept.
 */
async function undoneOneFieldAtATime(state: HarnessState): Promise<void> {
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => cellText(state, "Stove", "Notes") === "",
    "Notes undone alone",
  );
  expectEqual(cellText(state, "Stove", "Due"), "2026-12-01", "Due kept");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => cellText(state, "Stove", "Due") === "",
    "Due undone alone",
  );
  expectEqual(cellText(state, "Stove", "Weight"), "1.8", "the weight kept");
}

/**
 * Enter opens a field and Tab walks the row's fields, one undo step each; a value a column cannot
 * hold is refused by name; the column past the card's fields opens under it, named.
 */
export async function tableRowEditedInPlace(): Promise<void> {
  const state = await tripShown();
  // Enter opens Weight; Tab keeps it and opens Status, whose pick opens Due.
  await clickOnCanvas(state.canvas, cardPoint(state, "Stove", 1));
  await waitUntil(
    () => holds(state, "Stove", "Weight"),
    "Stove's Weight field held",
  );
  await pressKey("Enter");
  const weight = await openField();
  const card = rectOf(
    `[data-table-row-card="${idsOf(state, "Stove", "Item").row}"]`,
  );
  const editor = weight.getBoundingClientRect();
  expectTrue(
    editor.top >= card.top && editor.top < card.bottom,
    "the editor is over the card",
  );
  await typeInto(weight, "1.8");
  await keyIn(weight, "Tab");
  await waitUntil(() => holds(state, "Stove", "Status"), "Tab opens Status");
  const status = await openField();
  await typeInto(status, "pa");
  await keyIn(status, "Enter");
  await waitUntil(
    () => holds(state, "Stove", "Due"),
    "Enter on a choice opens Due",
  );
  await state.settled();
  expectEqual(cellText(state, "Stove", "Weight"), "1.8", "the weight saved");
  expectTrue(cellText(state, "Stove", "Status") !== "", "a status picked");
  await refusedThenWalkedOn(state, card);
  await undoneOneFieldAtATime(state);
}

/**
 * The Files popover opens from a held card, attaches pictures and makes one the cover, drawn on
 * the card, which stays outlined whole.
 */
export async function tableCardFilesAndCover(): Promise<void> {
  const state = await tripShown();
  // Step 1: a click on Tent's card holds it and the bar offers Files; Attach files adds two.
  await toolbarAtRest();
  await clickOnCanvas(state.canvas, cardPoint(state, "Tent", 0));
  await waitUntil(() => holds(state, "Tent", "Item"), "Tent's card held");
  await waitUntil(
    () => document.querySelector('[data-control="table.cell.files"]') !== null,
    "Files on the toolbar",
  );
  toolbarControl("table.cell.files").click();
  await waitUntil(
    () => document.querySelector("[data-toolbar-popup]") !== null,
    "Files open",
  );
  expectDefined(
    document.querySelector<HTMLButtonElement>(
      '[data-part="table-files-attach"]',
    ) ?? undefined,
    "Attach files",
  ).click();
  await waitUntil(
    () =>
      (tripTable(state).rows.find((row) => row.id === idsOf(state, "Tent", "Item").row)
        ?.files?.length ?? 0) === 2,
    "two files attached to Tent",
  );
  await state.settled();
  const coverButton = () =>
    [...document.querySelectorAll<HTMLButtonElement>(
      "[data-toolbar-popup] button",
    )].find(
      (button) => button.getAttribute("aria-label") === "Use as cover",
    );
  await waitUntil(
    () => coverButton() !== undefined,
    "Use as cover on the first picture",
  );
  const cover = expectDefined(coverButton(), "Use as cover");
  cover.click();
  await state.settled();
  await waitUntil(
    () => document.querySelector('[data-table-cover="ready"]') !== null,
    "the cover drawn on Tent's card",
  );
  await animationFrames(3);
  expectTrue(holds(state, "Tent", "Item"), "Tent's card is still held");
  expectTrue(
    outlineOnCard(state, "Tent"),
    "the outline covers the taller card, cover and all",
  );
}
