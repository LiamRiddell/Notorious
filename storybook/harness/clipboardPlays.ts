/// <reference lib="dom" />
/**
 * @module
 * Play steps for copy, cut and paste (#126), with the browser's clipboard events carrying a
 * clipboard of the play's own (a `DataTransfer`), as Ctrl+C, Ctrl+X and Ctrl+V make them: two
 * connected stickies copied, the pointer moved, the paste centered on it with a connector between
 * the copies, the copies selected; a cut taken back by one Ctrl+Z, ids and all; and a cut of a
 * selection holding a locked sticky, which copies both and leaves the locked one, saying so.
 */
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { revealEmptyBoard, settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, hoverOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { screenToBoard } from "@notorious/canvas";

/**
 * What the status line says when a cut leaves locked blocks on the board.
 */
const LOCKED_KEPT = "Locked items were copied but not removed";

/**
 * Sends the browser's `kind` clipboard event to the canvas with `data` as its clipboard, as a
 * key or a menu row makes it; answers whether the board took it.
 */
async function clipboardEvent(
  state: HarnessState,
  kind: "copy" | "cut" | "paste",
  data: DataTransfer,
): Promise<boolean> {
  const event = new ClipboardEvent(kind, {
    clipboardData: data,
    bubbles: true,
    cancelable: true,
  });
  state.canvas.dispatchEvent(event);
  await animationFrames(2);
  return event.defaultPrevented;
}

/**
 * The blocks whose text is `text`.
 */
function reading(state: HarnessState, text: string): string[] {
  return state.blocks().filter((block) => block.text === text).map((block) => block.id);
}

/**
 * Two connected stickies copied, the pointer moved to the empty board, pasted: two copies
 * centered on the pointer, a connector between them, and the copies selected.
 */
export async function copyAndPasteAtThePointer(): Promise<void> {
  const state = await settledHarness();
  state.select(["sticky-flights", "sticky-hotels"]);
  await animationFrames(2);
  const data = new DataTransfer();
  expectTrue(
    await clipboardEvent(state, "copy", data),
    "the board took the copy",
  );
  expectEqual(
    data.getData("text/plain"),
    "Flights\n\nHotels",
    "the Markdown written",
  );
  expectTrue(
    data.getData("text/html").includes("data-notorious-clipboard"),
    "the HTML written",
  );
  // The pointer moves to the empty board, and the paste is centered there.
  const screen = expectDefined(
    state.emptyPoint() ?? await revealEmptyBoard(state),
    "room",
  );
  await hoverOnCanvas(state.canvas, screen);
  const pointer = screenToBoard(state.camera(), screen);
  expectTrue(
    await clipboardEvent(state, "paste", data),
    "the board took the paste",
  );
  await waitUntil(
    () => reading(state, "Flights").length === 2,
    "the copies pasted",
  );
  const flights = expectDefined(
    reading(state, "Flights").find((id) => id !== "sticky-flights"),
    "a copy",
  );
  const hotels = expectDefined(
    reading(state, "Hotels").find((id) => id !== "sticky-hotels"),
    "a copy",
  );
  // The two stickies' bounds were 520 by 160 from 60, 80; their middle is on the pointer.
  const copy = expectDefined(state.block(flights), "the copy");
  expectTrue(
    Math.abs(copy.x - (pointer.x - 260)) <= 1,
    `x at the pointer: ${copy.x}`,
  );
  expectTrue(
    Math.abs(copy.y - (pointer.y - 80)) <= 1,
    `y at the pointer: ${copy.y}`,
  );
  const line = state.connectors().find((one) => one.from === flights && one.to === hotels);
  expectTrue(line !== undefined, "a connector between the copies");
  expectSameList(
    [...state.selection()].sort(),
    [flights, hotels].sort(),
    "the copies selected",
  );
}

/**
 * The lone sticky cut, then Ctrl+Z: it comes back with its own id.
 */
export async function cutAndUndo(): Promise<void> {
  const state = await settledHarness();
  state.select(["sticky-lone"]);
  await animationFrames(2);
  const data = new DataTransfer();
  expectTrue(
    await clipboardEvent(state, "cut", data),
    "the board took the cut",
  );
  await waitUntil(
    () => state.block("sticky-lone") === undefined,
    "the sticky cut",
  );
  expectEqual(
    data.getData("text/plain"),
    "Budget",
    "the cut sticky on the clipboard",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("sticky-lone") !== undefined,
    "the sticky back, its id kept",
  );
}

/**
 * Hotels locked, then Flights and Hotels cut: both on the clipboard, Flights removed, Hotels
 * still there and selected, and the status line saying the locked one stayed.
 */
export async function cutLeavesLocked(): Promise<void> {
  const state = await settledHarness();
  expectTrue(
    state.remote([{
      command: "board.block.lock",
      input: { ids: ["sticky-hotels"] },
    }]),
    "Hotels locked",
  );
  await waitUntil(
    () => state.block("sticky-hotels")?.locked === true,
    "the lock arrived",
  );
  // Cut both: the clipboard takes both, the board gives up only the unlocked one.
  state.select(["sticky-flights", "sticky-hotels"]);
  await animationFrames(2);
  const from = state.log().length;
  const data = new DataTransfer();
  expectTrue(
    await clipboardEvent(state, "cut", data),
    "the board took the cut",
  );
  await waitUntil(
    () => state.block("sticky-flights") === undefined,
    "Flights cut",
  );
  expectEqual(
    data.getData("text/plain"),
    "Flights\n\nHotels",
    "both on the clipboard",
  );
  expectTrue(
    state.block("sticky-hotels") !== undefined,
    "Hotels left on the board",
  );
  expectSameList(state.selection(), ["sticky-hotels"], "Hotels still selected");
  await waitUntil(
    () =>
      state.log().slice(from).some((entry) =>
        entry.kind === "say" && entry.message === LOCKED_KEPT
      ),
    "the status line saying the locked one stayed",
  );
}

/**
 * Two connected stickies copied, the view panned far away, then Ctrl+Shift+V (#129): the copies
 * land where the stickies were, in their frame, selected, with the view moved back to show them.
 */
export async function pasteInPlace(): Promise<void> {
  const state = await settledHarness();
  state.select(["sticky-flights", "sticky-hotels"]);
  await animationFrames(2);
  const data = new DataTransfer();
  expectTrue(
    await clipboardEvent(state, "copy", data),
    "the board took the copy",
  );
  // Far away, where neither sticky is on screen.
  const camera = state.camera();
  state.setCamera({ ...camera, x: camera.x - 20_000, y: camera.y - 20_000 });
  await animationFrames(2);
  state.select([]);
  // The key first, which the dispatcher names and leaves to the browser; then its paste event.
  await pressKey("V", { ctrlKey: true, shiftKey: true });
  expectTrue(
    await clipboardEvent(state, "paste", data),
    "the board took the paste in place",
  );
  await waitUntil(
    () => reading(state, "Flights").length === 2,
    "the copies pasted",
  );
  const flights = expectDefined(
    reading(state, "Flights").find((id) => id !== "sticky-flights"),
    "a copy",
  );
  const copy = expectDefined(state.block(flights), "the copy");
  expectEqual(
    `${copy.x},${copy.y}`,
    "60,80",
    "the copy where the sticky was copied",
  );
  expectEqual(
    copy.parent,
    "frame-plan",
    "in the frame under the copy's middle",
  );
  expectEqual(state.selection().length, 2, "the copies selected");
  await waitUntil(() => {
    const at = state.blockOnScreen(flights);
    return at !== undefined && at.x >= 0 && at.y >= 0 &&
      at.x <= state.canvas.clientWidth &&
      at.y <= state.canvas.clientHeight;
  }, "the view moved to show the copies");
}

/**
 * Markdown, then an address, pasted from another app at the pointer (#193): one note titled by
 * the Markdown's heading, then a link card holding the address (#181), each selected.
 */
export async function pasteTextFromAnotherApp(): Promise<void> {
  const state = await settledHarness();
  state.select([]);
  const screen = expectDefined(
    state.emptyPoint() ?? await revealEmptyBoard(state),
    "room",
  );
  await hoverOnCanvas(state.canvas, screen);
  const before = state.blocks().length;
  const markdown = new DataTransfer();
  markdown.setData("text/plain", "# Trip\n\n- flights\n- hotels");
  expectTrue(
    await clipboardEvent(state, "paste", markdown),
    "the board took the text",
  );
  await waitUntil(
    () => state.blocks().length === before + 1,
    "one note pasted",
  );
  const note = expectDefined(state.blocks().at(-1), "the note");
  expectEqual(
    `${note.kind}|${note.title}|${note.text}`,
    "note|Trip|- flights\n- hotels",
    "note",
  );
  expectSameList(state.selection(), [note.id], "the note selected");
  const address = new DataTransfer();
  address.setData("text/plain", "https://example.com");
  address.setData(
    "text/html",
    "<a href='https://example.com'>Example Domain</a>",
  );
  expectTrue(
    await clipboardEvent(state, "paste", address),
    "the board took the address",
  );
  // A lone address is a link card (#181, ADR-0120).
  await waitUntil(
    () => state.blocks().length === before + 2,
    "a link card pasted",
  );
  const link = expectDefined(state.blocks().at(-1), "the link card");
  expectTrue(
    blockDefinition(link.kind)?.fields.linkCard === true,
    "a link card",
  );
  expectEqual(link.href, "https://example.com/", "its address");
  await pasteScriptShapedHtml(state, before);
}

/**
 * Script-shaped HTML pasted from another app becomes plain text and nothing in it runs. `before`
 * is the block count before the earlier pastes, which added two blocks.
 */
async function pasteScriptShapedHtml(
  state: HarnessState,
  before: number,
): Promise<void> {
  const hostile = new DataTransfer();
  hostile.setData(
    "text/html",
    "<p>Safe</p><img src=x onerror=\"document.title='ran'\">",
  );
  expectTrue(
    await clipboardEvent(state, "paste", hostile),
    "the board took the HTML",
  );
  await waitUntil(
    () => state.blocks().length === before + 3,
    "the HTML pasted",
  );
  expectEqual(
    expectDefined(state.blocks().at(-1), "the HTML note").text,
    "Safe",
    "its text",
  );
  expectTrue(document.title !== "ran", "nothing in the HTML ran");
}

/**
 * A clipboard holding spreadsheet cells as Excel writes them: tab-separated text and a table.
 */
function spreadsheet(rows: readonly (readonly string[])[]): DataTransfer {
  const data = new DataTransfer();
  data.setData(
    "text/plain",
    rows.map((row) => row.join("\t")).join("\r\n") + "\r\n",
  );
  const cells = rows.map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>`);
  data.setData("text/html", `<table>${cells.join("")}</table>`);
  return data;
}

/**
 * Six cells pasted as a grid of six stickies in three rows and two columns, all selected; Paste
 * as text turns them into one note holding a Markdown table, as one change, and Ctrl+Z brings the
 * stickies back. Then five lines pasted as one note, split into five stickies (#194).
 */
export async function pasteCellsAsStickies(): Promise<void> {
  const state = await settledHarness();
  // Paste at the pointer on an empty part of the board, with nothing selected.
  state.select([]);
  const screen = expectDefined(
    state.emptyPoint() ?? await revealEmptyBoard(state),
    "room",
  );
  await hoverOnCanvas(state.canvas, screen);
  const before = state.blocks().length;
  const data = spreadsheet([["Flights", "£300"], ["Hotel", "£450"], [
    "Train",
    "£80",
  ]]);
  expectTrue(
    await clipboardEvent(state, "paste", data),
    "the board took the cells",
  );
  await waitUntil(
    () => state.blocks().length === before + 6,
    "six stickies pasted",
  );
  const pasted = state.blocks().slice(before);
  expectSameList(
    pasted.map((block) => block.kind),
    Array(6).fill("sticky"),
    "all stickies",
  );
  const columns = new Set(pasted.map((block) => block.x));
  const rows = new Set(pasted.map((block) => block.y));
  expectEqual(
    `${rows.size} rows, ${columns.size} columns`,
    "3 rows, 2 columns",
    "the grid",
  );
  expectSameList(
    [...state.selection()].sort(),
    pasted.map((block) => block.id).sort(),
    "selected",
  );
  await pasteAsTextAndUndo(state, before);
  await splitPastedLines(state);
}

/**
 * Paste as text turns the six pasted stickies into one note holding a Markdown table, and Ctrl+Z
 * brings the stickies back. `before` is the block count before the paste.
 */
async function pasteAsTextAndUndo(
  state: HarnessState,
  before: number,
): Promise<void> {
  // Paste as text: one note with the cells as a Markdown table, in one change.
  const asText = expectDefined(
    state.lastAction() ?? undefined,
    "the offer to paste as text",
  );
  expectEqual(asText.label, "Paste as text", "the offer");
  asText.run();
  await waitUntil(
    () => state.blocks().length === before + 1,
    "one note in their place",
  );
  const note = expectDefined(state.blocks().at(-1), "the note");
  expectEqual(
    `${note.kind}\n${note.text}`,
    "note\n| Flights | £300 |\n| --- | --- |\n| Hotel | £450 |\n| Train | £80 |",
    "the table note",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.blocks().length === before + 6,
    "the stickies back after undo",
  );
}

/**
 * Five lines pasted as one note, then split into five stickies, one per line (#194).
 */
async function splitPastedLines(state: HarnessState): Promise<void> {
  // Five lines on the clipboard arrive as one note, which the offer splits.
  const lines = new DataTransfer();
  lines.setData(
    "text/plain",
    "Book flights\nBook hotel\nPack\nInsurance\nVisa",
  );
  const now = state.blocks().length;
  expectTrue(
    await clipboardEvent(state, "paste", lines),
    "the board took the lines",
  );
  await waitUntil(() => state.blocks().length === now + 1, "one note pasted");
  const split = expectDefined(
    state.lastAction() ?? undefined,
    "the offer to split",
  );
  expectEqual(split.label, "Split into stickies", "the offer");
  split.run();
  await waitUntil(
    () => state.blocks().length === now + 5,
    "five stickies in its place",
  );
  expectSameList(
    state.blocks().slice(now).map((block) => block.text),
    ["Book flights", "Book hotel", "Pack", "Insurance", "Visa"],
    "one sticky per line",
  );
}

/**
 * The color of a pixel of a decoded image, as red, green, blue and alpha.
 */
function pixelOf(image: ImageBitmap, x: number, y: number): readonly number[] {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = expectDefined(
    canvas.getContext("2d") ?? undefined,
    "a 2D canvas",
  );
  context.drawImage(image, 0, 0);
  return [...context.getImageData(Math.round(x), Math.round(y), 1, 1).data];
}

/**
 * Three stickies, two of them connected, copied as an image with Ctrl+Shift+C (#197): a PNG twice
 * the size of their bounds and 16 units round them, the padding in the board's color and each
 * sticky painted in its own; with nothing selected the key says to select items first.
 */
export async function copyAsImage(): Promise<void> {
  const state = await settledHarness();
  state.select([]);
  await animationFrames(2);
  const from = state.log().length;
  await pressKey("C", { ctrlKey: true, shiftKey: true });
  await waitUntil(
    () =>
      state.log().slice(from).some((entry) =>
        entry.kind === "say" &&
        entry.message === "Select items to copy as image"
      ),
    "the hint to select items first",
  );
  const ids = ["sticky-flights", "sticky-hotels", "sticky-lone"];
  state.select(ids);
  await animationFrames(2);
  await pressKey("C", { ctrlKey: true, shiftKey: true });
  await waitUntil(() => state.copiedImage() !== null, "the image copied");
  const png = expectDefined(state.copiedImage() ?? undefined, "the PNG");
  expectEqual(png.type, "image/png", "a PNG");
  const image = await createImageBitmap(png);
  // The stickies' bounds, 16 units round them, at two pixels a unit.
  const blocks = ids.map((id) => expectDefined(state.block(id), id));
  const left = Math.min(...blocks.map((block) => block.x));
  const top = Math.min(...blocks.map((block) => block.y));
  const right = Math.max(...blocks.map((block) => block.x + block.w));
  const bottom = Math.max(...blocks.map((block) => block.y + block.h));
  expectEqual(
    `${image.width} by ${image.height}`,
    `${Math.round((right - left + 32) * 2)} by ${Math.round((bottom - top + 32) * 2)}`,
    "the image's size",
  );
  // The padding is the board's color; a sticky's middle is its own, and opaque.
  const corner = pixelOf(image, 4, 4);
  const lone = expectDefined(state.block("sticky-lone"), "the lone sticky");
  const middle = pixelOf(
    image,
    (lone.x - left + 16 + lone.w / 2) * 2,
    (lone.y - top + 16 + 12) * 2,
  );
  expectEqual(corner[3], 255, "the padding is opaque");
  expectEqual(middle[3], 255, "the sticky is opaque");
  expectTrue(
    corner.join(",") !== middle.join(","),
    `the sticky ${middle} on the board ${corner}`,
  );
  await waitUntil(
    () => state.log().some((entry) => entry.kind === "say" && entry.message === "Copied as image"),
    "the notice that it copied",
  );
}
