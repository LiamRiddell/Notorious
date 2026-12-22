/// <reference lib="dom" />
/**
 * @module
 * Play steps for a note's height (#46, #3281, ADR-0087), through real gestures. A note shows its
 * four corner handles alone, as the reference whiteboard's does (ADR-0417 addendum, rule R1), so
 * its bottom right corner dragged down adds room, dragged up past its content stops at the content,
 * and a double click on a corner stores nothing. The way back to the content's height is the menu
 * row Fit height to content, which stores the height the card measured, in one undo step, and is
 * dimmed "Locked" on a locked note.
 */
import { fitPlanOf, handlePoints, type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  dragOnCanvas,
  pressKey,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { insideEdgeBand } from "./kindPlays.ts";
import { menuOpen, openRow } from "./menuPlays.ts";

/**
 * Where a block's bottom right corner handle is on the canvas.
 */
function cornerOf(state: HarnessState, id: string): Point {
  const bounds = expectDefined(
    state.blockBounds(id),
    `${id}'s bounds on screen`,
  );
  const point = handlePoints(bounds).find((entry) => entry.handle === "se");
  return expectDefined(point, `the bottom right handle of ${id}`);
}

/**
 * The note's stored height now.
 */
function storedHeight(state: HarnessState, id: string): number {
  return expectDefined(state.block(id), `the block ${id}`).h;
}

/**
 * Drags the note's bottom right corner straight down by `dy` screen pixels, which leaves its
 * width, and waits for its stored height to change from what it was.
 */
async function dragCorner(
  state: HarnessState,
  id: string,
  dy: number,
): Promise<number> {
  const before = storedHeight(state, id);
  // The handle is read once the note is drawn as tall as it is stored: a frame after the press
  // that selects it, its box can still be the height of its content.
  await waitUntil(
    () => Math.abs((state.blockBounds(id)?.h ?? 0) / state.camera().zoom - before) <= 1,
    `${id} drawn at its stored height`,
  );
  const from = cornerOf(state, id);
  // Short of the board's edge band, which would scroll the board for as long as it is held (#1386).
  await dragOnCanvas(
    state.canvas,
    from,
    insideEdgeBand(state.canvas, { x: from.x, y: from.y + dy }),
  );
  await state.settled();
  await waitUntil(
    () => storedHeight(state, id) !== before,
    `${id}'s height to change`,
  );
  return storedHeight(state, id);
}

/**
 * The bottom right corner down, then up past the content, then down and double clicked: the
 * stored height grows, stops at the content, grows again, and a double click on the corner keeps it.
 */
export async function cornerHandleSetsTheHeight(id: string): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id} on screen`),
  );
  const first = storedHeight(state, id);
  // Down adds empty room under the content.
  const taller = await dragCorner(state, id, 120);
  expectTrue(taller > first, `${id} taller than ${first}: ${taller}`);
  // Up, far past the content, stops at the content: the note is drawn as tall as it is stored.
  const content = await dragCorner(state, id, -2_000);
  expectTrue(
    content < taller && content >= 40,
    `${id} stopped at its content: ${content}`,
  );
  const zoom = state.camera().zoom;
  const drawn = expectDefined(state.blockBounds(id), `${id}'s bounds on screen`).h / zoom;
  expectNear(drawn, content, 2, `${id} drawn at its stored height`);
  // Down again, then a double click on the corner stores nothing: only the menu row fits a note
  // to its content (#3281, `menuRowFitsTheHeight`), since a note shows no edge handle (R1).
  const grown = await dragCorner(state, id, 150);
  await doubleClickOnCanvas(state.canvas, cornerOf(state, id));
  await state.settled();
  await animationFrames(4);
  expectNear(storedHeight(state, id), grown, 1, `${id}'s height after a double click on a corner`);
}

/**
 * Grows the note past its content, then runs Fit height to content from the note's menu: the
 * stored height becomes the one the card measured (the one a drag up past the content stops at),
 * the card is drawn at it, and one undo gives the taller height back.
 */
export async function menuRowFitsTheHeight(id: string): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id} on screen`),
  );
  // Down adds room; a drag up past the content stops at the height the card measured.
  await dragCorner(state, id, 120);
  const measured = await dragCorner(state, id, -2_000);
  const taller = await dragCorner(state, id, 150);
  expectTrue(
    taller > measured + 20,
    `${id} has room under its content: ${taller} over ${measured}`,
  );
  const row = await openRow(state, id, "Fit height to content");
  expectEqual(row.getAttribute("aria-disabled"), null, "the row is lit on a free note");
  row.click();
  await waitUntil(() => !menuOpen(), "the menu closed after the row ran");
  await state.settled();
  await waitUntil(
    () => storedHeight(state, id) !== taller,
    `${id}'s height to change`,
  );
  // The stored height is the measured one, and the card is drawn at it.
  expectNear(storedHeight(state, id), measured, 1, `${id}'s stored height is the measured one`);
  const zoom = state.camera().zoom;
  const drawn = expectDefined(state.blockBounds(id), `${id}'s bounds on screen`).h / zoom;
  expectNear(drawn, storedHeight(state, id), 2, `${id} drawn at its stored height`);
  // One undo takes the whole fit back.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => storedHeight(state, id) === taller,
    `${id}'s taller height back after one undo`,
  );
  // Fit again, so the picture the story ends on shows the fitted note.
  const again = await openRow(state, id, "Fit height to content");
  again.click();
  await waitUntil(() => !menuOpen(), "the menu closed after the second fit");
  await waitUntil(
    () => Math.abs(storedHeight(state, id) - measured) <= 1,
    `${id} fitted again`,
  );
  await state.settled();
  await animationFrames(30);
}

/**
 * A note locked in place offers the row dimmed "Locked", and running it stores nothing.
 */
export async function menuRowIsDimmedOnALockedNote(id: string): Promise<void> {
  const state = await settledHarness();
  state.remote([{ command: "board.block.lock", input: { ids: [id] } }]);
  await waitUntil(() => state.block(id)?.locked === true, `${id} locked`);
  const before = storedHeight(state, id);
  const row = await openRow(state, id, "Fit height to content");
  expectEqual(row.getAttribute("aria-disabled"), "true", "the row is dimmed on a locked note");
  const said = [...row.querySelectorAll<HTMLElement>("*")].some((part) =>
    part.children.length === 0 && part.textContent?.trim() === "Locked"
  );
  expectTrue(said, "the row says Locked");
  row.click();
  await animationFrames(4);
  expectEqual(storedHeight(state, id), before, "a locked note's height is kept");
  // The story ends with the menu open, so its picture shows the dimmed row and its reason.
  if (!menuOpen()) await openRow(state, id, "Fit height to content");
  await animationFrames(30);
}

/**
 * The real scene's plan for Fit height to content on two notes, one open and one folded: it fits
 * the open note's box with its top, left and width kept, counts the folded one, fits nothing for
 * ids that are no block (prototype names included), for a note someone else holds or on a read
 * only board; then the menu row fits the open note alone, as one undo step.
 */
export async function scenePlansTheFit(): Promise<void> {
  const state = await settledHarness();
  const scene = state.scene();
  const open = expectDefined(state.block("note-open"), "the open note");
  const plan = fitPlanOf(scene, ["note-open", "note-folded"]);
  expectEqual(plan.changes.length, 1, "one note fitted");
  const change = expectDefined(plan.changes[0], "the fitted note");
  expectEqual(change.id, "note-open", "the open note is the one fitted");
  expectEqual(
    [change.x, change.y, change.w].join(),
    [open.x, open.y, open.w].map(Math.round).join(),
    "its top, left and width kept",
  );
  expectEqual(plan.folded, 1, "the folded note is counted");
  const none = fitPlanOf(scene, ["__proto__", "constructor", "toString", "missing", ""]);
  expectEqual(none.changes.length + none.folded + none.held + none.unmeasured, 0, "no block");
  state.lockBy("note-open", "Ana");
  await state.settled();
  const held = fitPlanOf(scene, ["note-open"]);
  expectEqual(
    held.changes.length + held.held * 10,
    10,
    "a note someone holds is counted, not fitted",
  );
  state.lockBy(null);
  await state.settled();
  scene.setReadOnly(true);
  const readOnly = fitPlanOf(scene, ["note-open"]);
  expectTrue(readOnly.readOnly && readOnly.changes.length === 0, "nothing fits when read only");
  scene.setReadOnly(false);
  // The row fits the open note and leaves the folded one; one undo gives the height back.
  state.select(["note-open", "note-folded"]);
  await animationFrames(2);
  const before = storedHeight(state, "note-open");
  const foldedBefore = storedHeight(state, "note-folded");
  const row = await openRow(state, "note-open", "Fit height to content");
  row.click();
  await waitUntil(() => !menuOpen(), "the menu closed after the row ran");
  await waitUntil(() => storedHeight(state, "note-open") === change.h, "the open note fitted");
  expectEqual(storedHeight(state, "note-folded"), foldedBefore, "the folded note kept its height");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => storedHeight(state, "note-open") === before, "one undo took it back");
  // Fit again, so the picture shows the fitted open note beside the folded one.
  const again = await openRow(state, "note-open", "Fit height to content");
  again.click();
  await waitUntil(() => !menuOpen(), "the menu closed after the second fit");
  await waitUntil(
    () => storedHeight(state, "note-open") === change.h,
    "the open note fitted again",
  );
  // The picture is taken at rest: the card and the toolbar have finished moving.
  await state.settled();
  await animationFrames(30);
}
