/// <reference lib="dom" />
/**
 * @module
 * A table row's files (#1411, ADR-0331), in both themes:
 * - Attach files from the Files popover of a held cell's row attaches a picture and a PDF as one
 *   change and one undo step; Up and Down on a file's handle move it, the keyboard staying on the
 *   handle; a drag moves it back; Use as cover makes the picture the cover; Download saves the PDF
 *   through the save dialog; shown as cards, the row's card shows its cover.
 * - Files dragged over a row outline the row; dropped there, the picture is attached and a Word
 *   file is refused by name; a file the vault's full drive cannot keep attaches nothing and says
 *   so plainly.
 * - Covers drawn at every level of detail: the picture itself close up, its copy at the middle
 *   level, its color far out; a cover not in this vault yet says so on its card.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import {
  cardPlaces,
  coverBox,
  rowBox,
  type RowFile,
  tableOf,
  type TableRow,
} from "@notorious/model/blocks";
import type { CommandCall } from "../../packages/app/src/edits.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import { fixturePicture } from "./pictureFixtures.ts";
import { pdfBytes } from "./tableFilesHarness.ts";
import { toolbarAtRest, toolbarControl } from "./toolbarPlays.ts";

/**
 * The agent's kit table: an item and whether it is packed.
 */
const KIT: CommandCall = {
  command: "board.table.add",
  input: {
    id: "kit",
    x: 0,
    y: 800,
    title: "Kit",
    columns: [
      { name: "Item" },
      {
        name: "Status",
        type: "choice",
        choices: [{ name: "Packed" }, { name: "To buy" }],
      },
    ],
    rows: [["Tent", "Packed"], ["Stove", "To buy"], ["Map", "Packed"]],
  },
};

/**
 * Adds the kit table and shows it, the camera over its corner.
 */
async function kitShown(): Promise<HarnessState> {
  const state = await settledHarness();
  expectTrue(state.remote([KIT], "Agent"), "the agent's table added");
  await state.settled();
  state.setCamera({ x: -120, y: 640, zoom: 1 });
  await animationFrames(2);
  return state;
}

/**
 * The kit table's row whose item is `item`.
 */
function row(state: HarnessState, item: string): TableRow {
  const table = tableOf(expectDefined(state.block("kit"), "the table"));
  const column = expectDefined(table.columns[0], "the Item column").id;
  return expectDefined(
    table.rows.find((each) => each.cells[column] === item),
    item,
  );
}

/**
 * The names of the files the kit table's row `item` holds, in order.
 */
function fileNames(state: HarnessState, item: string): string[] {
  return (row(state, item).files ?? []).map((file) => file.name);
}

/**
 * The point on the canvas of a board point.
 */
function onCanvas(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * The board point in the middle of the kit table's row `at` (from 0), in its first column.
 */
function rowPoint(state: HarnessState, at: number): Point {
  const block = expectDefined(state.block("kit"), "the table");
  return { x: block.x + 1 + 40, y: block.y + 1 + 44 + 36 + at * 36 + 18 };
}

/**
 * The open popover of the toolbar, once it is drawn.
 */
async function popup(): Promise<HTMLElement> {
  const find = () => document.querySelector<HTMLElement>("[data-toolbar-popup]");
  await waitUntil(() => find() !== null, "the popover open");
  return expectDefined(find() ?? undefined, "the popover");
}

/**
 * The Files popover's line of the file named `name`.
 */
function fileLine(name: string): HTMLElement {
  const lines = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-toolbar-popup] [data-row-file]",
    ),
  ];
  return expectDefined(
    lines.find((line) => (line.textContent ?? "").includes(name)),
    name,
  );
}

/**
 * The names the Files popover lists, in its order.
 */
function listedNames(): string[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      "[data-toolbar-popup] [data-row-file]",
    ),
  ]
    .map((line) => line.querySelector("[dir='auto']")?.textContent ?? "");
}

/**
 * The button of the Files popover's line `name` labeled `label`.
 */
function lineButton(name: string, label: string): HTMLButtonElement {
  const buttons = [
    ...fileLine(name).querySelectorAll<HTMLButtonElement>("button"),
  ];
  return expectDefined(
    buttons.find((button) => button.getAttribute("aria-label") === label),
    `${name}'s ${label}`,
  );
}

/**
 * A drag event of `type` carrying `data`, sent to `target`.
 */
function dragOn(
  target: EventTarget,
  type: string,
  data: DataTransfer,
  at?: Point,
): DragEvent {
  const event = new DragEvent(type, {
    bubbles: true,
    cancelable: true,
    dataTransfer: data,
    ...(at === undefined ? {} : { clientX: at.x, clientY: at.y }),
  });
  target.dispatchEvent(event);
  return event;
}

/**
 * The row of the open menu that reads `label`.
 */
function menuRow(label: string): HTMLElement {
  const rows = [
    ...document.querySelectorAll<HTMLElement>(
      "[data-toolbar-popup] [role^='menuitem']",
    ),
  ];
  return expectDefined(
    rows.find((each) => (each.textContent ?? "").trim().startsWith(label)),
    `the menu's ${label}`,
  );
}

/**
 * Undoes the last change on the board.
 */
async function undo(state: HarnessState): Promise<void> {
  await pressKey("z", { ctrlKey: true });
  await state.settled();
}

/**
 * What the story said since `from`.
 */
function said(state: HarnessState, from = 0): string[] {
  return state.log().slice(from).flatMap((entry) => entry.kind === "say" ? [entry.message] : []);
}

/**
 * Holds Tent's cell and opens the Files popover of its row.
 */
async function tentFilesOpen(state: HarnessState): Promise<HTMLElement> {
  state.select(["kit"]);
  await toolbarAtRest();
  await clickOnCanvas(state.canvas, onCanvas(state, rowPoint(state, 0)));
  await waitUntil(
    () => document.querySelector("[data-table-cells]") !== null,
    "Tent's cell held",
  );
  await waitUntil(
    () => document.querySelector('[data-control="table.cell.files"]') !== null,
    "Files on the toolbar",
  );
  toolbarControl("table.cell.files").click();
  return await popup();
}

/**
 * One undo step takes both of Tent's files away; Attach files in the Row menu puts them back.
 */
async function undoneAndAttachedAgain(
  state: HarnessState,
): Promise<void> {
  toolbarControl("table.cell.files").click();
  await waitUntil(
    () => document.querySelector("[data-toolbar-popup]") === null,
    "closed",
  );
  await undo(state);
  await waitUntil(
    () => fileNames(state, "Tent").length === 0,
    "the attach undone",
  );
  toolbarControl("table.cell.row").click();
  await popup();
  menuRow("Attach files").click();
  await waitUntil(
    () => fileNames(state, "Tent").length === 2,
    "attached again",
  );
  await state.settled();
}

/**
 * Attach files, one undo step, the files moved by keyboard and by drag, the cover chosen, the PDF
 * downloaded, and the cover shown on the row's card.
 */
export async function tableFilesAttachedAndOrdered(): Promise<void> {
  // Step 1: Attach files in the popover puts both files on Tent, in order.
  const state = await kitShown();
  const panel = await tentFilesOpen(state);
  expectTrue(
    (panel.textContent ?? "").includes("No files yet"),
    "the row holds no file yet",
  );
  expectDefined(
    document.querySelector<HTMLButtonElement>(
      '[data-part="table-files-attach"]',
    ) ?? undefined,
    "Attach files",
  ).click();
  await waitUntil(
    () => fileNames(state, "Tent").length === 2,
    "two files attached",
  );
  await state.settled();
  expectSameList(
    fileNames(state, "Tent"),
    ["Campsite.png", "Packing list.pdf"],
    "in order",
  );
  // Step 2: undone in one step, attached again, then moved and made the cover.
  await undoneAndAttachedAgain(state);
  toolbarControl("table.cell.files").click();
  await popup();
  await movedByKeyboardAndDrag(state);
  lineButton("Campsite.png", "Use as cover").click();
  await state.settled();
  await waitUntil(
    () => row(state, "Tent").files?.[0]?.cover === true,
    "Campsite the cover",
  );
  // Step 3: the PDF downloaded, then the cover drawn on Tent's card in the cards layout.
  const before = state.log().length;
  lineButton("Packing list.pdf", "Download").click();
  await waitUntil(
    () => said(state, before).includes("Saved as Packing list.pdf"),
    "the PDF saved where the dialog said",
  );
  toolbarControl("table.cell.files").click();
  state.remote([{
    command: "board.table.layout",
    input: { id: "kit", layout: "cards" },
  }]);
  await state.settled();
  await waitUntil(
    () => document.querySelector('[data-table-cover="ready"]') !== null,
    "the cover drawn on Tent's card",
  );
}

/**
 * Down on Campsite's handle moves it below the PDF, the keyboard staying on it; a drag moves it
 * back to the top.
 */
async function movedByKeyboardAndDrag(state: HarnessState): Promise<void> {
  // The popover opens before it has read the row again after the undo and the second attach, so
  // it first says "No files yet"; the play moves a file once the popover lists both.
  await waitUntil(
    () => listedNames().join() === "Campsite.png,Packing list.pdf",
    "the popover listing both files in order",
  );
  const handle = () =>
    expectDefined(
      fileLine("Campsite.png").querySelector<HTMLButtonElement>(
        "[data-row-file-handle]",
      ) ??
        undefined,
      "Campsite's handle",
    );
  handle().focus();
  handle().dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    }),
  );
  await state.settled();
  await waitUntil(
    () => fileNames(state, "Tent")[1] === "Campsite.png",
    "Campsite moved down by keyboard",
  );
  await waitUntil(
    () => document.activeElement === handle(),
    "the keyboard kept on its handle",
  );
  await waitUntil(
    () => listedNames().join() === "Packing list.pdf,Campsite.png",
    "the popover showing the new order",
  );
  // A drag of Campsite onto the first line's place.
  const data = new DataTransfer();
  dragOn(fileLine("Campsite.png"), "dragstart", data);
  dragOn(fileLine("Packing list.pdf"), "dragover", data);
  dragOn(fileLine("Packing list.pdf"), "drop", data);
  await state.settled();
  await waitUntil(
    () => fileNames(state, "Tent")[0] === "Campsite.png",
    "Campsite dragged back to the top",
  );
  await waitUntil(
    () => listedNames().join() === "Campsite.png,Packing list.pdf",
    "the popover showing it back at the top",
  );
}

/**
 * The kit table's middle of row `at` in the window's pixels, for a drag from another app.
 */
function rowInWindow(state: HarnessState, at: number): Point {
  const screen = onCanvas(state, rowPoint(state, at));
  const box = state.canvas.getBoundingClientRect();
  return { x: box.left + screen.x, y: box.top + screen.y };
}

/**
 * Files dragged over Stove's row outline it; a picture dropped there is attached and a Word file
 * refused by name; a file the full drive cannot keep attaches nothing.
 */
export async function tableFilesDroppedOnARow(): Promise<void> {
  const state = await kitShown();
  const picture = await fixturePicture({
    asset: `${"3c".repeat(32)}.png`,
    width: 600,
    height: 900,
  });
  const data = new DataTransfer();
  data.items.add(
    new File([new Uint8Array(picture)], "Stove.png", { type: "image/png" }),
  );
  data.items.add(new File([new TextEncoder().encode("PK...")], "Manual.docx"));
  const at = rowInWindow(state, 1);
  expectTrue(
    dragOn(state.canvas, "dragover", data, at).defaultPrevented,
    "the drag taken",
  );
  await animationFrames(2);
  const table = expectDefined(state.block("kit"), "the table");
  const box = expectDefined(
    rowBox(tableOf(table), table.w, row(state, "Stove").id) ?? undefined,
    "row",
  );
  const draft = state.overlay()?.draft;
  expectEqual(draft?.y, table.y + box.y, "Stove's row outlined");
  const before = state.log().length;
  dragOn(state.canvas, "drop", data, at);
  await waitUntil(
    () => fileNames(state, "Stove").length === 1,
    "the picture attached",
  );
  await state.settled();
  expectSameList(
    fileNames(state, "Stove"),
    ["Stove.png"],
    "Stove holds its picture",
  );
  await waitUntil(
    () => said(state, before).some((line) => line.startsWith("Manual.docx: A row holds")),
    "the Word file refused by name",
  );
  // A drive with no room keeps nothing, and says so plainly.
  const full = new DataTransfer();
  full.items.add(new File([new Uint8Array(pdfBytes())], "full-disk.pdf"));
  const then = state.log().length;
  dragOn(state.canvas, "drop", full, rowInWindow(state, 2));
  await waitUntil(
    () => said(state, then).some((line) => line.includes("isn't enough space")),
    "the full drive said",
  );
  expectEqual(fileNames(state, "Map").length, 0, "nothing attached to Map");
}

/**
 * The covers an agent gives the kit table: Tent's picture, and Stove's, which has not reached this
 * vault yet.
 */
const COVERS: readonly RowFile[] = Object.freeze([
  {
    asset: `${"7a".repeat(32)}.png`,
    name: "Tent.png",
    bytes: 2048,
    width: 1600,
    height: 900,
  },
  {
    asset: `${"d4".repeat(32)}.png`,
    name: "Stove.png",
    bytes: 2048,
    width: 800,
    height: 800,
  },
]);

/**
 * The color the board draws at the middle of Tent's cover and in its card's field under it.
 */
function coverAndField(
  state: HarnessState,
): { readonly cover: readonly number[]; readonly field: readonly number[] } {
  const table = expectDefined(state.block("kit"), "the table");
  const tent = row(state, "Tent").id;
  const card = expectDefined(
    cardPlaces(tableOf(table), table.w).find((place) => place.row.id === tent),
    "Tent's card",
  );
  const box = coverBox(card);
  const cover = {
    x: table.x + box.x + box.w / 2,
    y: table.y + box.y + box.h / 2,
  };
  const field = {
    x: table.x + box.x + box.w / 2,
    y: table.y + card.y + card.h - 8,
  };
  return {
    cover: state.drawnColorAt(onCanvas(state, cover)),
    field: state.drawnColorAt(onCanvas(state, field)),
  };
}

/**
 * Whether two colors differ plainly.
 */
function differ(one: readonly number[], other: readonly number[]): boolean {
  return one.slice(0, 3).some((part, at) => Math.abs(part - (other[at] ?? 0)) > 24);
}

/**
 * Covers drawn at every level of detail: close up the picture on Tent's card and Stove's saying
 * it is on its way, at the middle level and far out the cover's place unlike the card's field.
 */
export async function tableCoversAtEveryZoom(): Promise<void> {
  const state = await kitShown();
  // The agent attaches a picture to Tent and Stove, makes each the cover, shows cards.
  const tent = row(state, "Tent").id;
  const stove = row(state, "Stove").id;
  const [first, second] = COVERS;
  expectTrue(
    state.remote([
      {
        command: "board.table.row.attach",
        input: { id: "kit", row: tent, files: [first] },
      },
      {
        command: "board.table.row.attach",
        input: { id: "kit", row: stove, files: [second] },
      },
      {
        command: "board.table.row.cover",
        input: { id: "kit", row: tent, asset: first?.asset },
      },
      {
        command: "board.table.row.cover",
        input: { id: "kit", row: stove, asset: second?.asset },
      },
      { command: "board.table.layout", input: { id: "kit", layout: "cards" } },
    ], "Agent"),
    "the agent's covers",
  );
  await state.settled();
  await waitUntil(
    () => document.querySelector('[data-table-cover="ready"]') !== null,
    "Tent's cover drawn close up",
  );
  await waitUntil(
    () => document.querySelector('[data-table-cover="missing"]') !== null,
    "Stove's cover on its way",
  );
  // At the middle level and far out, the cover's place is drawn unlike the card's field.
  for (const zoom of [0.3, 0.06]) {
    state.setCamera({ x: -40 / zoom, y: 800 - 40 / zoom, zoom });
    await state.settled();
    await waitUntil(
      () => differ(coverAndField(state).cover, coverAndField(state).field),
      `cover at ${zoom}`,
    );
  }
  state.setCamera({ x: -120, y: 640, zoom: 1 });
  await state.settled();
}
