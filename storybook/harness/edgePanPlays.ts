/// <reference lib="dom" />
/**
 * @module
 * Edge auto-pan for the gestures #1308 brought to it, on the real board: a lasso's loop, the text
 * tool's width box, a line's bend handle and a label slid along its line, each held at the right
 * edge of the canvas, scroll the board while the pointer rests there, and what the gesture draws
 * follows the board point under the pointer. A zoom mid-drag redraws the width box at once.
 */
import { boardToScreen, type Point, pointAlong, screenToBoard } from "@notorious/canvas";
import { labelsOf } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  pathBetween,
  pointerStep,
  pressKey,
  wheelOnCanvas,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { endWhereItBegan } from "./steadyEnd.ts";

/**
 * How many frames the pointer rests at the edge.
 */
const HOLD_FRAMES = 12;

/**
 * How far inside the canvas's right edge the pointer rests, in canvas pixels: well inside the
 * 32 pixel zone, so the board scrolls at close to its full speed.
 */
const FROM_EDGE = 2;

/**
 * The point at the canvas's right edge, at the height of `at`.
 */
function rightEdge(state: HarnessState, at: Point): Point {
  return { x: state.canvas.getBoundingClientRect().width - FROM_EDGE, y: at.y };
}

/**
 * Presses the main button at `from` and moves to `to` one frame apart, the button still down.
 */
async function pressAndMove(state: HarnessState, from: Point, to: Point): Promise<void> {
  pointerStep(state.canvas, "pointerdown", from);
  for (const point of pathBetween(from, to, 8)) {
    pointerStep(state.canvas, "pointermove", point);
    await animationFrames(1);
  }
}

/**
 * Rests the pointer for HOLD_FRAMES frames, the button down, and checks the board scrolled to the
 * right while it did; answers how far, in board units.
 */
async function holdAndScroll(state: HarnessState): Promise<number> {
  const before = state.camera().x;
  await animationFrames(HOLD_FRAMES);
  const scrolled = state.camera().x - before;
  expectTrue(scrolled > 0, `the board scrolled while the pointer rested (${scrolled})`);
  return scrolled;
}

/**
 * The lasso's loop held at the right edge scrolls the board, and the loop grows with the board
 * point under the resting pointer; let go, the loop is gone.
 */
export async function lassoScrollsAtEdge(): Promise<void> {
  const state = await settledHarness();
  const opened = state.camera();
  state.run("app.tool.set", { tool: "lasso", variant: "lasso" });
  await waitUntil(() => state.tool() === "lasso", "the lasso picked");
  const from = { x: 120, y: 200 };
  const edge = rightEdge(state, from);
  await pressAndMove(state, from, edge);
  const grown = state.overlay()?.lasso?.length ?? 0;
  await holdAndScroll(state);
  const loop = state.overlay()?.lasso ?? [];
  expectTrue(loop.length > grown, `the loop grew while resting (${grown} to ${loop.length})`);
  const last = expectDefined(loop.at(-1), "the loop's last point");
  const under = screenToBoard(state.camera(), edge);
  expectNear(last.x, under.x, 20, "the loop's last point under the pointer");
  pointerStep(state.canvas, "pointermove", { x: edge.x, y: 320 });
  await animationFrames(1);
  pointerStep(state.canvas, "pointerup", { x: from.x, y: 320 });
  await animationFrames(2);
  expectEqual(state.overlay()?.lasso, undefined, "the loop once let go");
  await pressKey("Escape");
  await endWhereItBegan(state, opened);
}

/**
 * The text tool's width box held at the right edge scrolls the board and widens with it; a zoom
 * mid-drag redraws the box to the board point under the pointer at once, and the block added is
 * as wide as the box drawn.
 */
export async function textWidthScrollsAtEdge(): Promise<void> {
  const state = await settledHarness();
  const opened = state.camera();
  await pressKey("t");
  // T picks the text tool, the add tool that draws a width.
  await waitUntil(() => state.tool() !== "select", "the text tool picked");
  const from = expectDefined(state.emptyPoint(), "a point on the empty board");
  const edge = rightEdge(state, from);
  const before = new Set(state.blocks().map((block) => block.id));
  await pressAndMove(state, from, edge);
  const start = expectDefined(state.overlay()?.draft ?? undefined, "the width box drawn");
  await holdAndScroll(state);
  const widened = expectDefined(state.overlay()?.draft ?? undefined, "the box after the scroll");
  expectTrue(widened.w > start.w, `the box widened (${start.w} to ${widened.w})`);
  // The pointer is let back inside the zone's edge, so the zoom is all that moves the view.
  const inside = { x: edge.x - 60, y: edge.y };
  pointerStep(state.canvas, "pointermove", inside);
  await animationFrames(1);
  // Ctrl and the wheel zoom in about a point above the pointer, which itself stays put.
  await wheelOnCanvas(state.canvas, { x: inside.x, y: inside.y - 100 }, -100, { ctrlKey: true });
  const camera = state.camera();
  const zoomed = expectDefined(state.overlay()?.draft ?? undefined, "the box after the zoom");
  const under = screenToBoard(camera, inside);
  expectNear(zoomed.x + zoomed.w, under.x, 2, "the box's right side under the pointer");
  pointerStep(state.canvas, "pointerup", inside);
  await state.settled();
  const added = state.blocks().find((block) => !before.has(block.id));
  const block = expectDefined(added, "the text block added");
  expectNear(block.w, zoomed.w, 2, "the block as wide as the box");
  // The block added is taken back, so the picture never shows a width the scroll chose: it is
  // empty, so the Escape that ends its edit removes it, and a Ctrl+Z would bring it back (#1386).
  await endWhereItBegan(state, opened);
  // An empty text block the Escape left in place is selected and deleted, so no width the scroll
  // chose stays on the board.
  if (state.block(block.id) !== undefined) {
    state.select([block.id]);
    await pressKey("Delete");
  }
  await animationFrames(5);
  // The text tool would draw its next box's preview wherever the pointer was left.
  state.run("app.tool.set", { tool: "select" });
  await waitUntil(() => state.tool() === "select", "the select tool back");
  // The width box's preview ends before the picture is taken (#1386).
  await waitUntil(() => (state.overlay()?.draft ?? null) === null, "the width box gone");
  await state.settled();
  await animationFrames(3);
}

/**
 * A curved line's bend handle held at the right edge scrolls the board, and the waypoint it drops
 * is the board point under the pointer, past where the view first ended.
 */
export async function bendScrollsAtEdge(): Promise<void> {
  const state = await settledHarness();
  const opened = state.camera();
  const path = expectDefined(state.connectorPaths().get("line-moving"), "the line drawn");
  const middle = expectDefined(pointAlong(path.line, 0.5) ?? undefined, "the line's middle");
  const handle = boardToScreen(state.camera(), middle);
  await clickOnCanvas(state.canvas, handle);
  await waitUntil(
    () => state.connectorSelection().includes("line-moving"),
    "the line selected",
  );
  const edge = rightEdge(state, handle);
  const viewEnd = screenToBoard(state.camera(), edge).x;
  await pressAndMove(state, handle, edge);
  await holdAndScroll(state);
  const under = screenToBoard(state.camera(), edge);
  pointerStep(state.canvas, "pointerup", edge);
  await waitUntil(
    () =>
      (state.connectors().find((line) => line.id === "line-moving")?.waypoints ?? []).length === 1,
    "one waypoint stored",
  );
  const line = state.connectors().find((each) => each.id === "line-moving");
  const waypoint = expectDefined(line?.waypoints?.[0], "the waypoint");
  expectTrue(waypoint.x > viewEnd, `the waypoint past the first view (${waypoint.x})`);
  // A waypoint snaps level or upright with a neighbor within 6 pixels.
  expectNear(waypoint.x, under.x, 6 / state.camera().zoom, "the waypoint under the pointer");
  await endWhereItBegan(state, opened, 1);
}

/**
 * The place along `id` of its first label, or NaN when it has none.
 */
function firstLabelPlace(state: HarnessState, id: string): number {
  const line = state.connectors().find((each) => each.id === id);
  return line === undefined ? Number.NaN : labelsOf(line)[0]?.position ?? Number.NaN;
}

/**
 * The short line's label, slid towards the line's end and held at the right edge, scrolls the
 * board; let go, it is set further along its line, one change.
 */
export async function labelScrollsAtEdge(): Promise<void> {
  const state = await settledHarness();
  const opened = state.camera();
  const chip = expectDefined(
    document.querySelector<HTMLElement>('[data-label-of="line-short"][data-label="l1"]') ??
      undefined,
    "the short line's label",
  );
  const box = chip.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  const from = {
    x: box.left + box.width / 2 - canvas.left,
    y: box.top + box.height / 2 - canvas.top,
  };
  const runs = () => state.log().filter((entry) => entry.kind === "run").length;
  const before = runs();
  const start = firstLabelPlace(state, "line-short");
  // Carry the label to the right edge and hold it there while the board scrolls, then let go.
  const edge = rightEdge(state, from);
  await pressAndMove(state, from, edge);
  await holdAndScroll(state);
  pointerStep(state.canvas, "pointerup", edge);
  await waitUntil(() => runs() === before + 1, "the label set, one change");
  const place = firstLabelPlace(state, "line-short");
  expectTrue(place > start, `the label further along its line (${start} to ${place})`);
  await endWhereItBegan(state, opened, 1);
}
