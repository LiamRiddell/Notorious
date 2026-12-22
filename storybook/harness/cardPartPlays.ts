/// <reference lib="dom" />
/**
 * @module
 * Parts of the cards the canvas draws or answers for that no other story played, for the coverage
 * check (#1377): the chevron on a note's header pill, which folds and opens it; the activity dot a folded note shows when someone else edits it
 * (unseenChanges.ts); a note painted into a picture of the board with its kit icon
 * (notePicture.ts, iconPicture.ts); and a link card drawn by the scene far out (blocks/linkCard.ts).
 */
import type { Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness, showUnderTheCards } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, hoverOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { pasteText } from "./linkCardPlays.ts";

/**
 * The middle of block `id`'s header chevron on the canvas, which the header's action pill draws
 * while the block is selected (design specification §3.1).
 */
function chevronOf(state: HarnessState, id: string): Point {
  const button = document.querySelector<HTMLElement>(
    `[data-header-actions="${CSS.escape(id)}"] [data-header-action="fold"]`,
  );
  const box = expectDefined(button ?? undefined, `the chevron of ${id}`).getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  return { x: box.left - canvas.left + box.width / 2, y: box.top - canvas.top + box.height / 2 };
}

/**
 * Whether block `id` is folded on the board.
 */
function folded(state: HarnessState, id: string): boolean {
  return state.block(id)?.collapsed === true;
}

/**
 * The selected note's header chevron folds it, and a press on it again opens the folded note, each
 * as one change (the chevron is the header pill's, ADR-0456).
 */
export async function chevronFoldsAndOpens(): Promise<void> {
  const state = await settledHarness();
  state.select(["note-open"]);
  await animationFrames(4);
  expectTrue(!folded(state, "note-open"), "the note open at first");
  const changes = state.log().filter((event) => event.kind === "run").length;
  await clickOnCanvas(state.canvas, chevronOf(state, "note-open"));
  await waitUntil(() => folded(state, "note-open"), "the chevron folds the selected note");
  await animationFrames(4);
  await clickOnCanvas(state.canvas, chevronOf(state, "note-open"));
  await waitUntil(() => !folded(state, "note-open"), "the chevron opens the folded note");
  expectEqual(
    state.log().filter((event) => event.kind === "run").length,
    changes + 2,
    "one change a press",
  );
}

/**
 * The activity dot on a folded note's header.
 */
function activityDot(id: string): Element | null {
  return document.querySelector(`[data-block="${CSS.escape(id)}"] .nui-item__activity`);
}

/**
 * Someone else renames the folded note: its header shows the activity dot; the person selecting
 * it has looked, and the dot goes. A change the person makes themselves shows none.
 */
export async function activityDotOnAFoldedNote(): Promise<void> {
  const state = await settledHarness();
  expectEqual(activityDot("note-folded"), null, "no dot at first");
  const renamed = state.remote([
    { command: "board.block.rename", input: { id: "note-folded", title: "Hotels, booked" } },
  ]);
  expectTrue(renamed, "the other person's rename taken");
  await waitUntil(() => activityDot("note-folded") !== null, "the dot once someone else edits it");
  await clickOnCanvas(state.canvas, expectDefined(state.blockOnScreen("note-folded"), "the note"));
  await waitForList(() => state.selection(), ["note-folded"], "the folded note selected");
  await waitUntil(() => activityDot("note-folded") === null, "the dot gone once looked at");
  state.run("board.block.rename", { id: "note-folded", title: "Hotels" });
  await waitUntil(() => state.block("note-folded")?.title === "Hotels", "the person's own rename");
  await animationFrames(4);
  expectEqual(activityDot("note-folded"), null, "no dot for the person's own change");
}

/**
 * The note copied as a picture (Ctrl+Shift+C): a PNG the size of the note and 16 units round it at
 * two pixels a unit, painted, not blank.
 */
export async function noteCopiedAsPicture(): Promise<void> {
  const state = await settledHarness();
  state.select(["kind-note"]);
  await waitForList(() => state.selection(), ["kind-note"], "the note selected");
  await animationFrames(2);
  await pressKey("C", { ctrlKey: true, shiftKey: true });
  await waitUntil(() => state.copiedImage() !== null, "the picture copied");
  const png = expectDefined(state.copiedImage() ?? undefined, "the PNG");
  expectEqual(png.type, "image/png", "a PNG");
  const image = await createImageBitmap(png);
  const note = expectDefined(state.block("kind-note"), "the note");
  expectEqual(image.width, Math.round((note.w + 32) * 2), "as wide as the note and its margin");
  const canvas = new OffscreenCanvas(image.width, image.height);
  const pen = expectDefined(canvas.getContext("2d") ?? undefined, "a 2D canvas");
  pen.drawImage(image, 0, 0);
  const pixels = pen.getImageData(0, 0, image.width, image.height).data;
  const corner = pixels.slice(0, 4).join();
  let painted = 0;
  for (let at = 0; at < pixels.length; at += 4 * 97) {
    if (pixels.slice(at, at + 4).join() !== corner) painted++;
  }
  expectTrue(painted > 50, `the note painted into the picture (${painted} samples)`);
}

/**
 * A link card pasted on the board and seen far out, where the scene draws it: a tile in its fill
 * where the card is, not the board's ground.
 */
export async function linkCardDrawnFarOut(): Promise<void> {
  const state = await settledHarness();
  const empty = expectDefined(state.emptyPoint(), "room on the board");
  await hoverOnCanvas(state.canvas, empty);
  const before = new Set(state.blocks().map((block) => block.id));
  expectTrue(await pasteText(state, "https://example.com/far"), "the board took the paste");
  // The address pasted is the one block the board did not hold before: its link card.
  const cardId = () => state.blocks().find((block) => !before.has(block.id))?.id;
  await waitUntil(() => cardId() !== undefined, "the link card pasted");
  const id = expectDefined(cardId(), "the link card");
  await showUnderTheCards(state, { ...state.camera(), zoom: 0.25 });
  await waitUntil(() => !state.kitCardsDrawn(), "the scene drawing the cards");
  await animationFrames(4);
  const card = expectDefined(state.blockOnScreen(id), "the card on screen");
  const ground = expectDefined(state.emptyPoint(), "the empty board far out");
  expectTrue(
    state.drawnColorAt(card).join() !== state.drawnColorAt(ground).join(),
    "the card drawn where it is, apart from the ground",
  );
}
