/// <reference lib="dom" />
/**
 * @module
 * The context toolbar's plays (#178, #179), on the real board with the app's toolbar: a click
 * shows it 46 pixels above the selection line, centered; a drag hides it at once and it comes back
 * 150 to 300 ms after the release; Escape mid-drag keeps it hidden until the cancel lands; a
 * click on the empty board takes it away; a pan never draws it in React, nor a move or text typed
 * that leaves what it shows as it was; it stays inside the canvas and off the tool rail at every
 * edge; and its controls each run one command.
 */
import {
  boardToScreen,
  drawingOf,
  type Point,
  type Rect,
  type SceneBlock,
  screenToBoard,
} from "@notorious/canvas";
import { blockDefinition, NO_STYLE } from "@notorious/model/blocks";
import { expectDefined, expectNear, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, typeText, waitForList, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  pointerStep,
  pressKey,
  waitForSteadyCamera,
  wheelOnCanvas,
} from "./gestures.ts";
import type { HarnessEvent } from "./fakeBoard/fakeBoardTypes.ts";
import type { HarnessState } from "./harnessState.ts";
import { settleToolbars, toolbarsAtRest } from "./toolbarSettle.ts";
import { viewOf } from "../../packages/app/src/blocks/registry.ts";
import { SECTION_ORDER } from "../../packages/app/src/blocks/shared/sections.ts";
import { pressPointOf } from "./pressPoints.ts";

/**
 * The gap between the selection line's top and the toolbar's bottom: 30 pixels of anchor, to a
 * connection dot's outer edge at its hover size (the dot 20 past the line, half its 20 hover size
 * more), and 16 of gap, so a bar sits 46 above the selection line and its bottom is 16 above the top
 * dot (#1794, ADR-0419 V52, design philosophy "Selection and hover"). An outset kind's line sits
 * `selection-offset-outset` past the block (ADR-0418), which `lineOutset` adds.
 */
export const TOOLBAR_CLEARANCE = 46;

/**
 * How far the selection line sits outside the selected block, in screen pixels: the kit's
 * `selection-offset-outset` for a kind drawn outset (a sticky), none for the others (ADR-0418).
 */
function lineOutset(state: HarnessState): number {
  if (state.overlay()?.outlines[0]?.outset !== true) return 0;
  const token = getComputedStyle(document.documentElement).getPropertyValue(
    "--selection-offset-outset",
  );
  const pixels = Number.parseFloat(token);
  return Number.isFinite(pixels) ? pixels : 0;
}

/**
 * The bottom of the selection line as the scene drew it, on the canvas: the block's drawn bottom
 * and an outset kind's offset past it. The bar measures from the selection as drawn (#1794).
 */
function lineBottom(state: HarnessState, id: string): number {
  const overlay = expectDefined(state.overlay() ?? undefined, "the overlay the scene drew");
  const outline = expectDefined(overlay.outlines[0], `${id}'s selection line`);
  const bottom = boardToScreen(overlay.camera, { x: outline.x, y: outline.y + outline.h }).y;
  return bottom + lineOutset(state);
}

/**
 * The toolbar's element.
 */
export function toolbarElement(): HTMLElement {
  const element = document.querySelector("[data-context-toolbar]");
  expectTrue(element instanceof HTMLElement, "the context toolbar on the page");
  return element;
}

/**
 * Whether the toolbar shows: the presenter says so and the page draws it.
 */
export function toolbarShown(): boolean {
  const element = toolbarElement();
  return element.dataset["visible"] === "true" &&
    getComputedStyle(element).visibility === "visible";
}

/**
 * The toolbar's rectangle on the canvas, in canvas pixels.
 */
export function toolbarOnCanvas(state: HarnessState): Rect {
  const box = toolbarElement().getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  return {
    x: box.left - canvas.left,
    y: box.top - canvas.top,
    w: box.width,
    h: box.height,
  };
}

/**
 * The top of the selection as drawn: a name drawn above the block (a frame's) sits above it.
 */
function drawnTop(state: HarnessState, id: string): number {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const label = drawingOf(state.block(id)?.kind).nameLabel;
  const top = label !== null && bounds.w >= label.minimumWidth ? bounds.y - label.band : bounds.y;
  return top - lineOutset(state);
}

/**
 * Selects a block alone with a click on its middle and waits for the toolbar.
 */
export async function selectAndSeeToolbar(
  state: HarnessState,
  id: string,
): Promise<Rect> {
  // A frame is taken by its name: its inside is the board's (S1).
  await clickOnCanvas(state.canvas, pressPointOf(state, id));
  await waitForList(
    () => state.selection(),
    [id],
    `the selection after clicking ${id}`,
  );
  await waitUntil(toolbarShown, `the toolbar over ${id}`);
  await toolbarAtRest();
  return toolbarOnCanvas(state);
}

/**
 * A click shows the toolbar 46 pixels above the selection line, centered on the block within a
 * pixel, without taking the keyboard.
 */
export async function toolbarAboveOnClick(id: string): Promise<void> {
  const state = await settledHarness();
  expectTrue(!toolbarShown(), "no toolbar before anything is selected");
  const bar = await selectAndSeeToolbar(state, id);
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  expectNear(
    bar.y + bar.h,
    drawnTop(state, id) - TOOLBAR_CLEARANCE,
    1,
    "the toolbar's bottom",
  );
  expectNear(
    bar.x + bar.w / 2,
    bounds.x + bounds.w / 2,
    1,
    "the toolbar's middle",
  );
  // The kit's ContextToolbar, the reference whiteboard's height: 40 pixel cells in a 4 pixel inset,
  // 48 in all.
  expectNear(bar.h, 48, 1, "the toolbar's height");
  const focus = document.activeElement;
  expectTrue(
    !toolbarElement().contains(focus),
    "the keyboard left where it was",
  );
}

/**
 * Presses on a block and drags it in steps, checking the toolbar is hidden after each; answers
 * where the drag ended. The button stays down.
 */
async function dragHidingToolbar(
  state: HarnessState,
  id: string,
): Promise<Point> {
  // A frame is dragged by its name: a press on its inside is the board's (S1).
  const from = pressPointOf(state, id);
  pointerStep(state.canvas, "pointerdown", from);
  let at = from;
  for (let step = 1; step <= 8; step++) {
    at = { x: from.x + step * 10, y: from.y + step * 6 };
    pointerStep(state.canvas, "pointermove", at);
    await animationFrames(1);
    expectTrue(
      !toolbarShown(),
      `the toolbar hidden at step ${step} of the drag`,
    );
    // It stops taking presses at once (`data-visible`, checked above) and fades out once, so its
    // element is hidden when that exit ends (#1933), not on the frame after the move.
    expectTrue(
      toolbarElement().getAttribute("data-visible") === "false",
      "the toolbar's element no longer taking presses",
    );
    await waitUntil(
      () => toolbarElement().style.visibility === "hidden",
      "the toolbar's element hidden once its exit ends",
    );
  }
  return at;
}

/**
 * Waits for the toolbar to come back and answers how long it took, in milliseconds.
 */
async function msUntilShown(since: number, what: string): Promise<number> {
  await waitUntil(toolbarShown, what);
  return performance.now() - since;
}

/**
 * A drag hides the toolbar at once and it comes back 150 to 300 ms after the release, over the
 * block where it landed.
 */
export async function toolbarHiddenMidDrag(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const at = await dragHidingToolbar(state, id);
  // Timed from before the release, which starts the 150 ms wait as it is handled, with 2 ms
  // for the timer's own rounding (#578).
  const released = performance.now();
  pointerStep(state.canvas, "pointerup", at);
  expectTrue(!toolbarShown(), "the toolbar still hidden as the drag lands");
  const back = await msUntilShown(released, "the toolbar after the drag");
  expectTrue(
    back >= 148 && back <= 300,
    `the toolbar back 150 to 300 ms after, not ${back}`,
  );
  // Its enter (`duration-slow`, a scale and a travel from the anchor) is over before it is measured.
  await toolbarAtRest();
  const bar = toolbarOnCanvas(state);
  expectNear(
    bar.y + bar.h,
    drawnTop(state, id) - TOOLBAR_CLEARANCE,
    1,
    "the bar over the landing",
  );
}

/**
 * Escape mid-drag puts the block back and keeps the toolbar hidden until the cancel lands; it
 * returns over the block where it was.
 */
export async function escapeMidDragKeepsToolbarHidden(
  id: string,
): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const before = expectDefined(state.block(id), id);
  const at = await dragHidingToolbar(state, id);
  const canceled = performance.now();
  await pressKey("Escape");
  expectTrue(!toolbarShown(), "the toolbar hidden as the cancel lands");
  pointerStep(state.canvas, "pointerup", at);
  const back = await msUntilShown(canceled, "the toolbar after Escape");
  expectTrue(
    back >= 150,
    `the toolbar waited 150 ms after Escape, not ${back}`,
  );
  const after = expectDefined(state.block(id), id);
  expectSameList(
    [after.x, after.y],
    [before.x, before.y],
    "the block back where it was",
  );
}

/**
 * A click on the empty board clears the selection and the toolbar goes.
 */
export async function emptyBoardTakesToolbarAway(): Promise<void> {
  const state = await settledHarness();
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, empty);
  expectSameList(
    state.selection(),
    [],
    "the selection after a click on the empty board",
  );
  await waitUntil(() => !toolbarShown(), "the toolbar gone");
}

/**
 * Every check of the toolbar's life on one block, in turn.
 */
export async function toolbarLifecycle(id: string): Promise<void> {
  await toolbarAboveOnClick(id);
  await toolbarHiddenMidDrag(id);
  await escapeMidDragKeepsToolbarHidden(id);
  await emptyBoardTakesToolbarAway();
}

/**
 * The middle of the canvas, as a fraction of its size.
 */
const HALF = { x: 0.5, y: 0.5 };

/**
 * Zooms the board to 100% about the point `where` (a fraction of the canvas) and selects the block
 * nearest it with the toolbar shown; answers the block's id. A story that keeps the middle covered
 * (the agent chat's open panel) picks its block elsewhere.
 */
export async function selectNear(where: { x: number; y: number }): Promise<string> {
  const state = await settledHarness();
  const point = { x: state.canvas.clientWidth * where.x, y: state.canvas.clientHeight * where.y };
  // To 100% about the point, which stays on the board however far out it fits.
  const center = screenToBoard(state.camera(), point);
  state.setCamera({ x: center.x - point.x, y: center.y - point.y, zoom: 1 });
  await waitForSteadyCamera(() => state.camera());
  const id = expectDefined(nearest(state, point), "a block near the point");
  await selectAndSeeToolbar(state, id);
  return id;
}

/**
 * On the 10,000 block board, a wheel pan with one block selected hides the toolbar and draws it
 * in React not once; it comes back where the block now is. A Ctrl wheel zoom, which draws the
 * cards again every frame, draws it not once either.
 */
export async function panDrawsNoToolbar(): Promise<void> {
  const state = await settledHarness();
  const middle = {
    x: state.canvas.clientWidth * HALF.x,
    y: state.canvas.clientHeight * HALF.y,
  };
  const id = await selectNear(HALF);
  await animationFrames(4);
  const renders = state.toolbarRenders();
  await wheelOnCanvas(state.canvas, middle, 8, { repeat: 30 });
  expectTrue(!toolbarShown(), "the toolbar hidden while the board pans");
  expectSameList(
    [state.toolbarRenders()],
    [renders],
    "React draws of the toolbar during the pan",
  );
  await waitUntil(toolbarShown, "the toolbar after the pan");
  expectSameList(
    [state.toolbarRenders()],
    [renders],
    "React draws of the toolbar after the pan",
  );
  // Its enter is over before it is measured: it comes back scaled and `space-1` from its place.
  await toolbarAtRest();
  expectBesideSelection(state, id, "the bar where the block moved");
  // A zoom draws the screen around the bar again each frame (the cards follow the zoom); the
  // bar itself is not drawn once.
  const at = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await wheelOnCanvas(state.canvas, at, -40, { ctrlKey: true, repeat: 12 });
  await wheelOnCanvas(state.canvas, at, 40, { ctrlKey: true, repeat: 12 });
  expectSameList(
    [state.toolbarRenders()],
    [renders],
    "React draws of the toolbar while zooming",
  );
  await waitUntil(toolbarShown, "the toolbar after the zoom");
  expectSameList(
    [state.toolbarRenders()],
    [renders],
    "React draws of the toolbar after the zoom",
  );
}

/**
 * Checks the toolbar sits 46 pixels from the selection line on the side it says it is on: above its
 * drawn top, or below its bottom.
 */
function expectBesideSelection(
  state: HarnessState,
  id: string,
  what: string,
): void {
  const bar = toolbarOnCanvas(state);
  if (toolbarElement().dataset["side"] === "below") {
    expectNear(
      bar.y,
      lineBottom(state, id) + TOOLBAR_CLEARANCE,
      1,
      `${what}, below`,
    );
    return;
  }
  expectNear(
    bar.y + bar.h,
    drawnTop(state, id) - TOOLBAR_CLEARANCE,
    1,
    `${what}, above`,
  );
}

/**
 * The card whose middle is nearest `point`.
 */
function nearest(state: HarnessState, point: Point): string | undefined {
  let best: { id: string; distance: number } | undefined;
  for (const block of state.blocks()) {
    if (blockDefinition(block.kind)?.layer !== "card") continue;
    const at = state.blockOnScreen(block.id);
    if (at === undefined) continue;
    const distance = Math.hypot(at.x - point.x, at.y - point.y);
    if (best === undefined || distance < best.distance) {
      best = { id: block.id, distance };
    }
  }
  return best?.id;
}

/**
 * The rail's rectangle on the canvas.
 */
function railOnCanvas(state: HarnessState): Rect {
  const rail = document.querySelector('[role="toolbar"][aria-label="Tools"]');
  expectTrue(rail instanceof HTMLElement, "the tool rail");
  const box = rail.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  return {
    x: box.left - canvas.left,
    y: box.top - canvas.top,
    w: box.width,
    h: box.height,
  };
}

/**
 * Whether two rectangles share some area.
 */
function overlapping(one: Rect, other: Rect): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w &&
    one.y < other.y + other.h && other.y < one.y + one.h;
}

/**
 * Shows the block with its top left corner at a canvas point, at `zoom`, and waits for the
 * toolbar to settle: shown, or still hidden when the block is off the canvas.
 */
export async function showAt(
  state: HarnessState,
  id: string,
  at: Point,
  zoom = 1,
): Promise<void> {
  const block = expectDefined(state.block(id), id);
  state.setCamera({ x: block.x - at.x / zoom, y: block.y - at.y / zoom, zoom });
  await waitForSteadyCamera(() => state.camera());
  await new Promise((resolve) => setTimeout(resolve, 200));
  await animationFrames(2);
}

/**
 * The block panned across every edge and corner of the canvas: the toolbar stays inside it and
 * off the rail, goes below near the top, and is pinned 8 pixels down over a block taller than
 * the canvas.
 */
export async function toolbarStaysOnTheCanvas(
  id: string,
  tall: boolean,
): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const rail = railOnCanvas(state);
  const width = state.canvas.clientWidth;
  const height = state.canvas.clientHeight;
  const spots: readonly Point[] = [
    { x: width / 2 - 100, y: 4 },
    { x: width / 2 - 100, y: height - 120 },
    { x: -120, y: height / 2 },
    { x: width - 100, y: height / 2 },
    { x: -100, y: -100 },
    { x: width - 100, y: -100 },
    { x: -100, y: height - 100 },
    { x: width - 100, y: height - 100 },
  ];
  for (const spot of spots) {
    await showAt(state, id, spot);
    const what = `the toolbar with ${id} at ${spot.x},${spot.y}`;
    expectTrue(toolbarShown(), `${what} shown`);
    const bar = toolbarOnCanvas(state);
    expectTrue(bar.x >= 0 && bar.y >= 0, `${what} inside the canvas`);
    expectTrue(
      bar.x + bar.w <= width && bar.y + bar.h <= height,
      `${what} inside the canvas`,
    );
    expectTrue(!overlapping(bar, rail), `${what} off the tool rail`);
  }
  await showAt(state, id, { x: width / 2 - 100, y: 4 });
  expectSameList(
    [toolbarElement().dataset["side"]],
    ["below"],
    "the side near the top",
  );
  if (!tall) return;
  // At 400% a block runs past the canvas's top and bottom: pinned 8 down.
  await showAt(state, id, { x: width / 2 - 200, y: -60 }, 4);
  expectTrue(
    expectDefined(state.blockBounds(id), id).h > height,
    "the block taller than the canvas at 400%",
  );
  expectSameList(
    [toolbarElement().dataset["side"]],
    ["pinned"],
    "the side over a tall block",
  );
  expectNear(toolbarOnCanvas(state).y, 8, 1, "the pinned toolbar's top");
}

/**
 * The changes the board ran since `from` in its log, each its commands joined by commas.
 */
export function runsSince(state: HarnessState, from: number): string[] {
  return state.log().slice(from).flatMap((event: HarnessEvent) =>
    event.kind === "run" ? [event.commands.join(",")] : []
  );
}

/**
 * The controls a kind's bar folds into More at its width cap (#1794, `docs/product/blocks/README.md`:
 * a sticky's bar is held to 672 at 100%, so its lowest priority sections, Font style, Auto size,
 * Italic, Underline and Strikethrough, wait in More, still commands; a frame's is held to 440, so
 * Hide contents, Clip content, Fit to contents, Select contents, Present from here and Comment
 * wait there,
 * `docs/product/blocks/frame.md` section 6). `toolbarWidthCaps.test.ts` holds each kind's cap.
 */
const FOLDED_AT_THE_CAP: Readonly<Record<string, ReadonlySet<string>>> = Object.freeze({
  frame: new Set([
    "frame.content.hide",
    "frame.clip.clip",
    "frame.fit.fit",
    "frame.select.select",
    "frame.present.present",
    "comment.comment",
  ]),
  sticky: new Set([
    "sticky.fontStyle.fontStyle",
    "style.size.auto.fontSize.style",
    "text.italic.italic",
    "text.underline.underline",
    "text.strike.strike",
  ]),
});

/**
 * One plain block of `kind`, as the scene hands the bar one, for a section that asks whether it
 * shows for the selection.
 */
function plainBlock(kind: string): SceneBlock {
  return {
    id: `one-${kind}`,
    kind,
    x: 0,
    y: 0,
    w: 240,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
  };
}

/**
 * The controls one kind's bar shows, left to right, then More: its view's sections in the one
 * order every kind's bar shares (`SECTION_ORDER`, ADR-0461, `barOrder.test.ts`), with the
 * reaction and Add comment in their slots, as the bar composes them for one block of that kind
 * alone (Align needs two), less a section that is not offered now (Solve's Help while its command
 * is not registered) and what the kind's width cap folds into More.
 */
export function kindControls(kind: string): string[] {
  const view = viewOf(kind);
  const folded = Object.hasOwn(FOLDED_AT_THE_CAP, kind) ? FOLDED_AT_THE_CAP[kind] : undefined;
  // A selection with an unlocked block shows Lock; Unlock shows alone on one locked whole. The
  // text sections show only while a block is edited (#203).
  const sections = [...(view?.toolbar ?? [])]
    .filter((section) =>
      section.mode === "block" && section.id !== "unlock" &&
      (section.minBlocks ?? 1) <= 1 && (section.shows?.({ blocks: [plainBlock(kind)] }) ?? true)
    )
    .flatMap((section) =>
      section.controls.map((control) => ({
        order: section.order,
        id: `${section.id}.${control.id}`,
      }))
    );
  // Every selection of blocks can be reacted to (#232) and one block commented on (#208), each in
  // its own slot of the one order.
  const shown = [
    ...sections,
    { order: SECTION_ORDER.react, id: "react.react" },
    { order: SECTION_ORDER.comment, id: "comment.comment" },
  ].sort((one, other) => one.order - other.order);
  return [
    ...shown.map((control) => control.id).filter((id) => folded?.has(id) !== true),
    "more",
  ];
}

/**
 * The toolbar's control `id` (a section and control, "collapse.collapse").
 */
export function toolbarControl(id: string): HTMLButtonElement {
  const control = toolbarElement().querySelector(
    `[data-control="${CSS.escape(id)}"]`,
  );
  expectTrue(control instanceof HTMLButtonElement, `the toolbar's ${id}`);
  return control;
}

/**
 * The ids of the toolbar's controls, in order.
 */
export function toolbarControls(): string[] {
  return [...toolbarElement().querySelectorAll("[data-control]")].map((
    element,
  ) => element.getAttribute("data-control") ?? "");
}

/**
 * A note's Collapse or expand toggle: off, one change of one command when pressed, then on; and
 * pressed again, off.
 */
export async function noteToggleRunsOneCommand(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  expectSameList(
    toolbarControls(),
    kindControls("note"),
    "the note's controls",
  );
  const toggle = toolbarControl("collapse.collapse");
  expectSameList(
    [toggle.getAttribute("aria-pressed")],
    ["false"],
    "the toggle off",
  );
  // The first press folds the note in one command, and the toggle then reads on.
  const from = state.log().length;
  toggle.click();
  await waitUntil(() => state.block(id)?.collapsed === true, `${id} folded`);
  expectSameList(
    runsSince(state, from),
    ["board.block.collapse"],
    "the change one press ran",
  );
  await waitUntil(
    () =>
      toolbarControl("collapse.collapse").getAttribute("aria-pressed") ===
        "true",
    "the toggle on",
  );
  // A second press unfolds it with the opposite command.
  toolbarControl("collapse.collapse").click();
  await waitUntil(() => state.block(id)?.collapsed === false, `${id} unfolded`);
  const runs = runsSince(state, from);
  expectSameList(
    runs,
    ["board.block.collapse", "board.block.expand"],
    "two presses, two runs",
  );
}

/**
 * Two notes, one folded: the toggle shows mixed, and a press folds the open one in one change,
 * leaving both folded.
 */
export async function mixedToggleFoldsBoth(): Promise<void> {
  const state = await settledHarness();
  state.select(["note-open", "note-folded"]);
  await waitUntil(toolbarShown, "the toolbar over the two notes");
  const toggle = () => toolbarControl("collapse.collapse");
  await waitUntil(
    () => toggle().getAttribute("aria-pressed") === "mixed",
    "the toggle mixed",
  );
  // One press folds only the open note, so a single command folds both.
  const from = state.log().length;
  toggle().click();
  await waitUntil(
    () => state.block("note-open")?.collapsed === true,
    "both folded",
  );
  expectSameList(
    runsSince(state, from),
    ["board.block.collapse"],
    "one change that folds the open note",
  );
  await waitUntil(
    () => toggle().getAttribute("aria-pressed") === "true",
    "the toggle on",
  );
  await toolbarAtRest();
}

/**
 * A frame's Rename opens its name for editing and runs no command; Escape leaves.
 */
export async function frameRenameOpensItsName(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  expectSameList(
    toolbarControls(),
    kindControls("frame"),
    "the frame's controls",
  );
  const from = state.log().length;
  toolbarControl("name.rename").click();
  await waitUntil(
    () => state.edit().phase === "editing" && state.edit().block === id,
    "the edit",
  );
  expectSameList(runsSince(state, from), [], "no change from opening the name");
  await pressOn(await editorOf(id, "title"), "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit over");
}

/**
 * A sticky offers its style items, its color and its text, then Lock (#136) and More (#214).
 */
export async function stickyOffersItsStyle(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  expectSameList(
    toolbarControls(),
    kindControls("sticky"),
    "the sticky's controls",
  );
  // The bar's first cells, then its last. Shape and Edit are not cells of the sticky's bar
  // (`docs/product/blocks/sticky.md` section 6: Enter and the menu's Edit row edit, the menu's
  // Shape row sets the shape); Font style, Auto size and the marks after Bold wait in More at its
  // width cap (`docs/product/blocks/README.md`, #1794).
  expectSameList(
    toolbarControls().slice(0, 2),
    ["switch-type.switch-type", "text.marks.bold"],
    "Switch type, then the text marks that fit the bar's width cap",
  );
  // The last eight, in the one order every kind shares (ADR-0461, `barOrder.test.ts`): Size and
  // the color, Show author, Tags and the reaction, then Add comment, Lock and More.
  expectSameList(
    toolbarControls().slice(-8),
    [
      "sticky.size.size",
      "style.fill.sticky.custom.style",
      "sticky.author.author",
      "sticky.tags.tags",
      "react.react",
      "comment.comment",
      "lock.lock",
      "more",
    ],
    "the sticky's Size and color, Show author, Tags, Add reaction, Add comment, Lock and More",
  );
}

/**
 * How many times each change is made while the toolbar is watched for React draws.
 */
const QUIET_CHANGES = 12;

/**
 * Checks React drew the toolbar not once since `from` draws, for `what`.
 */
function expectNoToolbarDraw(
  state: HarnessState,
  from: number,
  what: string,
): void {
  expectSameList(
    [state.toolbarRenders()],
    [from],
    `React draws of the toolbar ${what}`,
  );
}

/**
 * Someone else moves the note and types into it, a frame apart, for `QUIET_CHANGES` rounds.
 */
async function moveAndTypeRemotely(state: HarnessState, id: string): Promise<void> {
  const block = expectDefined(state.block(id), id);
  for (let change = 1; change <= QUIET_CHANGES; change++) {
    const x = block.x + (change % 2) * 4;
    state.remote([{
      command: "board.block.move",
      input: { id, x, y: block.y },
    }]);
    state.remote([{
      command: "board.text.insert",
      input: { id, at: 0, text: "a" },
    }]);
    await animationFrames(2);
  }
}

/**
 * Changes to the selected note that leave what the toolbar shows as it was draw it in React not
 * once: someone else moving it or typing into it, and the person typing in an edit open on it
 * (opening the edit swaps the bar for the note's text sections, which draws it once).
 * A change to what it shows (someone else folding it) draws it again, its toggle now on.
 */
export async function quietChangesDrawNoToolbar(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  expectSameList(
    toolbarControls(),
    kindControls("note"),
    "the note's controls",
  );
  await animationFrames(4);
  const renders = state.toolbarRenders();
  await moveAndTypeRemotely(state, id);
  expectNoToolbarDraw(
    state,
    renders,
    "while someone else moves and types into the note",
  );
  // The person opens an edit and types, each key sent as its own change.
  await pressKey("Enter");
  const view = await editorOf(id, "text");
  await waitUntil(() => state.edit().phase === "editing", "the edit open");
  // Opening the edit swaps the bar for the note's text sections (#203), which draws it; the keys
  // after it do not.
  await waitUntil(
    () => toolbarControls().some((control) => control.startsWith("edit.markdown")),
    "the note's text sections",
  );
  await animationFrames(4);
  const typing = state.toolbarRenders();
  for (let key = 0; key < QUIET_CHANGES; key++) {
    typeText(view, "n");
    await letTypingSend();
  }
  expectNoToolbarDraw(state, typing, "while the person types into the note");
  await pressOn(view, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit over");
  // Folding the note changes what the toggle shows: that draws the bar.
  state.remote([{ command: "board.block.collapse", input: { ids: [id] } }]);
  await waitUntil(
    () =>
      toolbarControl("collapse.collapse").getAttribute("aria-pressed") ===
        "true",
    "the toggle on once someone else folded the note",
  );
  expectTrue(
    state.toolbarRenders() > renders,
    "the toolbar drawn again for its new state",
  );
}

/**
 * How many frames the toolbar is watched for after a change once a zoom has come to rest.
 */
const WATCHED_FRAMES = 12;

/**
 * After a Ctrl wheel zoom has come to rest and the toolbar is back, the board is drawn at the
 * camera the zoom ended on, and a change someone else makes to the selected block moves the
 * toolbar with it without hiding it: no camera move left untold by the zoom's last frame
 * reaches the toolbar with that change.
 */
export async function zoomAtRestKeepsToolbar(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const at = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  // Mouse notches, which ease the zoom over several frames.
  await wheelOnCanvas(state.canvas, at, 120, { ctrlKey: true, repeat: 3 });
  await waitForSteadyCamera(() => state.camera());
  await waitUntil(toolbarShown, "the toolbar after the zoom");
  const frames = state.boardFrames();
  const block = expectDefined(state.block(id), id);
  state.remote([{
    command: "board.block.move",
    input: { id, x: block.x + 4, y: block.y },
  }]);
  for (let frame = 1; frame <= WATCHED_FRAMES; frame++) {
    await animationFrames(1);
    expectTrue(
      toolbarShown(),
      `the toolbar still shown ${frame} frames after the change`,
    );
  }
  expectTrue(state.boardFrames() > frames, "the change drew the board");
  // The bar glides to its new place (`duration-base`, #1794); it is measured where it came to rest.
  await toolbarAtRest();
  expectBesideSelection(state, id, "the bar where the block moved");
}

/**
 * Waits until the toolbar is at rest, so what is checked next (a play's last check, a picture)
 * sees the bar whole rather than half drawn: not waiting to come back after a gesture, and not
 * in its 100 ms fade. The preview waits the same way before every accessibility check (#578).
 */
export async function toolbarAtRest(): Promise<void> {
  toolbarElement();
  await settleToolbars();
  expectTrue(toolbarsAtRest(), "the toolbar at rest");
}

/**
 * Presses the bar's control `id`, or, when the bar is full at its width cap and has folded it into
 * More (design specification K4, `docs/product/blocks/frame.md` section 6), the row of More's menu
 * labeled one of `labels` (a toggle may read either way). Answers where it was pressed. A row that is not there fails with the rows More
 * does hold, so a change of label or of what folds is named at once.
 */
export async function pressOnBarOrInMore(
  id: string,
  ...labels: readonly string[]
): Promise<"bar" | "more"> {
  const onBar = toolbarElement().querySelector(`[data-control="${CSS.escape(id)}"]`);
  if (onBar instanceof HTMLButtonElement) {
    onBar.click();
    return "bar";
  }
  // A menu left by the last press is still leaving with its exit motion; it is waited out.
  await waitUntil(() => document.querySelector('[role="menu"]') === null, "the last menu gone");
  toolbarControl("more").click();
  await waitUntil(() => document.querySelector('[role="menu"]') !== null, "More's menu");
  const rows = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  // A row is named by its words, apart from the shortcut drawn beside them.
  const nameOf = (each: HTMLElement) =>
    (each.querySelector(".nui-menu__text")?.textContent ?? each.textContent ?? "").trim();
  const row = rows.find((each) => labels.includes(nameOf(each)));
  expectTrue(
    row !== undefined,
    `a ${labels.join(" or ")} row in More (it has ${rows.map(nameOf).join(", ")})`,
  );
  row.click();
  return "more";
}
