/// <reference lib="dom" />
/**
 * @module
 * The touch stories' play steps (#233, ADR-0108), with synthetic finger pointers on the small
 * board (fixtures.ts): two fingers spread pan and zoom the view about their midpoint and commit
 * nothing; a finger held still on a sticky and lifted opens its menu; a finger's drag on the
 * empty board pans and keeps the selection, and on a sticky moves it.
 */
import { boardToScreen, type Point, screenToBoard } from "@notorious/canvas";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, clientPoint, pathBetween, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The pointer ids the plays give their two fingers.
 */
const FIRST = 11;
const SECOND = 12;

/**
 * The sticky the plays press.
 */
const STICKY = "sticky-pack";

/**
 * Dispatches one finger's pointer event on the canvas at a canvas point.
 */
function finger(
  canvas: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  at: Point,
  pointerId: number,
): void {
  canvas.dispatchEvent(
    new PointerEvent(type, {
      ...clientPoint(canvas, at),
      button: type === "pointermove" ? -1 : 0,
      buttons: type === "pointerup" ? 0 : 1,
      pointerId,
      pointerType: "touch",
      isPrimary: pointerId === FIRST,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * A finger slid from `from` to `to` in steps, one frame apart, and lifted.
 */
async function swipe(canvas: Element, from: Point, to: Point): Promise<void> {
  finger(canvas, "pointerdown", from, FIRST);
  for (const point of pathBetween(from, to, 8)) {
    finger(canvas, "pointermove", point, FIRST);
    await animationFrames(1);
  }
  // Held still before it is let go, a drag pan throws nothing (pan inertia, design specification
  // 4.18.2: `HELD_MS` 50), so the view has moved by the drag alone.
  await new Promise((resolve) => setTimeout(resolve, 80));
  finger(canvas, "pointerup", to, FIRST);
  await animationFrames(2);
}

/**
 * A point of the canvas no block covers, with room around it for the fingers.
 */
function emptyMiddle(state: HarnessState): Point {
  return expectDefined(state.emptyPoint(), "an empty point on the canvas");
}

/**
 * Two fingers set down either side of an empty point and spread to twice as far apart: the
 * view zooms to twice the zoom about their midpoint, which stays over the same board point,
 * and the gesture ends with nothing selected or moved.
 */
export async function pinchZoomsAboutTheFingers(): Promise<void> {
  const state = await settledHarness();
  const middle = emptyMiddle(state);
  const before = state.camera();
  const anchor = screenToBoard(before, middle);
  const sticky = expectDefined(state.block(STICKY), STICKY);
  // Two fingers land 80 pixels apart, then spread by 5 pixels each a frame for eight frames.
  finger(state.canvas, "pointerdown", { x: middle.x - 40, y: middle.y }, FIRST);
  finger(
    state.canvas,
    "pointerdown",
    { x: middle.x + 40, y: middle.y },
    SECOND,
  );
  for (let step = 1; step <= 8; step++) {
    const spread = 40 + 5 * step;
    finger(
      state.canvas,
      "pointermove",
      { x: middle.x - spread, y: middle.y },
      FIRST,
    );
    finger(
      state.canvas,
      "pointermove",
      { x: middle.x + spread, y: middle.y },
      SECOND,
    );
    await animationFrames(1);
  }
  finger(state.canvas, "pointerup", { x: middle.x + 80, y: middle.y }, SECOND);
  finger(state.canvas, "pointerup", { x: middle.x - 80, y: middle.y }, FIRST);
  await animationFrames(2);
  // The gesture doubled the zoom, kept the midpoint over its board point and moved nothing else.
  const after = state.camera();
  expectNear(
    after.zoom,
    before.zoom * 2,
    before.zoom * 0.01,
    "the zoom after the spread",
  );
  const still = screenToBoard(after, middle);
  expectNear(still.x, anchor.x, 1, "the board point under the fingers, across");
  expectNear(still.y, anchor.y, 1, "the board point under the fingers, down");
  expectSameList(state.selection(), [], "the selection after a pinch");
  expectEqual(state.block(STICKY), sticky, "the sticky after a pinch");
}

/**
 * Dispatches one Safari gesture event on the canvas at a canvas point. Chromium has no
 * `GestureEvent`, so a plain event carries the fields the listeners read.
 */
function gesture(canvas: Element, type: string, at: Point, scale: number): Event {
  const event = new Event(type, { bubbles: true, cancelable: true, composed: true });
  Object.assign(event, { scale, ...clientPoint(canvas, at) });
  canvas.dispatchEvent(event);
  return event;
}

/**
 * A macOS trackpad pinch (`gesturestart`, `gesturechange`, `gestureend`) spreads to twice the
 * scale: the view zooms to twice the zoom about the gesture point, which stays over the same
 * board point; the page is kept from zooming; a hostile scale of 0 changes nothing.
 */
export async function trackpadPinchZoomsAboutThePointer(): Promise<void> {
  const state = await settledHarness();
  const middle = emptyMiddle(state);
  const before = state.camera();
  const anchor = screenToBoard(before, middle);
  expectTrue(gesture(state.canvas, "gesturestart", middle, 1).defaultPrevented, "start kept");
  for (let step = 1; step <= 8; step++) {
    const change = gesture(state.canvas, "gesturechange", middle, 1 + step / 8);
    expectTrue(change.defaultPrevented, "the page is kept from zooming");
    await animationFrames(1);
  }
  gesture(state.canvas, "gesturechange", middle, 0);
  gesture(state.canvas, "gestureend", middle, 2);
  await animationFrames(2);
  const after = state.camera();
  expectNear(after.zoom, before.zoom * 2, before.zoom * 0.01, "the zoom after the pinch");
  const still = screenToBoard(after, middle);
  expectNear(still.x, anchor.x, 1, "the board point under the pointer, across");
  expectNear(still.y, anchor.y, 1, "the board point under the pointer, down");
}

/**
 * A finger held still on a sticky for longer than the long press, then lifted, opens its menu
 * with its rows; Escape closes it.
 */
export async function longPressOpensTheMenu(): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(STICKY), `${STICKY} on screen`);
  finger(state.canvas, "pointerdown", at, FIRST);
  await new Promise((resolve) => setTimeout(resolve, 650));
  expectTrue(!state.menuOpen(), "no menu while the finger is down");
  finger(state.canvas, "pointerup", at, FIRST);
  await animationFrames(3);
  expectTrue(state.menuOpen(), "the menu open at the finger");
  expectSameList(
    state.selection(),
    [STICKY],
    "the sticky selected for its menu",
  );
  await pressKey("Escape");
  await animationFrames(2);
}

/**
 * A finger's drag on the empty board pans the view by the drag and keeps the selection; a drag
 * on the sticky moves it by the drag.
 */
export async function fingerDragPansAndMoves(): Promise<void> {
  const state = await settledHarness();
  state.run("board.selection.set", { ids: [STICKY] });
  await animationFrames(2);
  const middle = emptyMiddle(state);
  const before = state.camera();
  // A swipe on the empty board pans the view and leaves the selection alone.
  await swipe(state.canvas, middle, { x: middle.x - 60, y: middle.y - 40 });
  const panned = state.camera();
  expectNear((panned.x - before.x) * panned.zoom, 60, 1, "the pan across");
  expectNear((panned.y - before.y) * panned.zoom, 40, 1, "the pan down");
  expectSameList(
    state.selection(),
    [STICKY],
    "the selection after a finger's pan",
  );
  // A swipe that starts on the sticky moves it by the drag instead of panning.
  const sticky = expectDefined(state.block(STICKY), STICKY);
  const at = expectDefined(state.blockOnScreen(STICKY), `${STICKY} on screen`);
  await swipe(state.canvas, at, { x: at.x + 50, y: at.y });
  const moved = expectDefined(state.block(STICKY), STICKY);
  expectNear(
    (moved.x - sticky.x) * panned.zoom,
    50,
    2,
    "the sticky moved by the drag",
  );
  expectEqual(moved.y, sticky.y, "the sticky's height on the board");
}

/**
 * Dispatches one event of a pen at a canvas point: `eraser` says whether the pen's eraser end is
 * the one in use (button 5, buttons bit 32), as a Surface pen reports it (#1101).
 */
function penEvent(
  canvas: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  at: Point,
  eraser: boolean,
): void {
  const pressed = type !== "pointerup";
  canvas.dispatchEvent(
    new PointerEvent(type, {
      ...clientPoint(canvas, at),
      button: type === "pointermove" ? -1 : eraser ? 5 : 0,
      buttons: pressed ? (eraser ? 32 : 1) : 0,
      pointerId: 21,
      pointerType: "pen",
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * With the Select tool picked, a pen's eraser end swipes across the wave and the blue line and
 * removes both, one undo brings them back, and the next press of the pen's tip is Select again
 * and erases nothing (#1101).
 */
export async function penEraserEndErases(): Promise<void> {
  const state = await settledHarness();
  const before = state.blocks().length;
  const from = boardToScreen(state.camera(), { x: 150, y: -20 });
  const to = boardToScreen(state.camera(), { x: 370, y: 330 });
  penEvent(state.canvas, "pointerdown", from, true);
  for (const point of pathBetween(from, to, 40)) {
    penEvent(state.canvas, "pointermove", point, true);
    await animationFrames(1);
  }
  penEvent(state.canvas, "pointerup", to, true);
  await animationFrames(3);
  expectEqual(state.blocks().length, before - 2, "the two drawings erased");
  expectEqual(state.block("stroke-wave"), undefined, "the wave erased");
  expectEqual(state.block("stroke-line"), undefined, "the line erased");
  expectEqual(state.block("sticky-under")?.kind, "sticky", "the sticky is never erased");
  await pressKey("z", { ctrlKey: true });
  await animationFrames(3);
  expectEqual(state.blocks().length, before, "undo brings both back at once");
  // The tool picked was never changed: the tip selects, so the same swipe erases nothing.
  penEvent(state.canvas, "pointerdown", from, false);
  for (const point of pathBetween(from, to, 40)) {
    penEvent(state.canvas, "pointermove", point, false);
    await animationFrames(1);
  }
  penEvent(state.canvas, "pointerup", to, false);
  await animationFrames(3);
  expectEqual(state.blocks().length, before, "the pen's tip erases nothing");
  await pressKey("Escape");
}
