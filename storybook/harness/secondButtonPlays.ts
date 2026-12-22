/// <reference lib="dom" />
/**
 * @module
 * The second button stories' play steps (#470): a mouse's buttons share one pointer, so a
 * middle or right press while the left button drags, resizes, draws a marquee or draws a
 * connector reaches the canvas from the same pointer. Each step presses the other button mid
 * gesture, both as a press and release of its own and as moves carrying the button that
 * changed (chorded buttons, as browsers send them), then lets the left button go: the gesture
 * commits once, at that release, the view does not move and no menu opens.
 */
import { handlePoints, type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames, buttonsFor, clickOnCanvas, clientPoint } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { pressPointOf } from "./pressPoints.ts";
import { keyOnFocus } from "./railPlays.ts";

/**
 * The other button pressed mid-gesture, and how its press and release reach the canvas.
 */
interface SecondButton {
  readonly button: 1 | 2;
  readonly chorded: boolean;
}

/**
 * The middle and the right button, each as its own press and release and as chorded moves.
 */
const SECOND_BUTTONS: readonly SecondButton[] = [
  { button: 1, chorded: false },
  { button: 1, chorded: true },
  { button: 2, chorded: false },
  { button: 2, chorded: true },
];

/**
 * Dispatches one mouse pointer event on the canvas at a canvas point, with Ctrl held on moves
 * so snapping keeps out of the measured distances.
 */
function pointer(
  canvas: Element,
  type: "pointerdown" | "pointermove" | "pointerup",
  at: Point,
  button: number,
  buttons: number,
): void {
  canvas.dispatchEvent(
    new PointerEvent(type, {
      ...clientPoint(canvas, at),
      button,
      buttons,
      ctrlKey: type === "pointermove",
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * The other button goes down and comes up at `at` while the left is held, then the menu event
 * a right release brings.
 */
function pressSecondButton(
  canvas: Element,
  at: Point,
  second: SecondButton,
): void {
  // The other button goes down while the left is still held; a chorded press is only a move.
  const held = buttonsFor(0) | buttonsFor(second.button);
  pointer(
    canvas,
    second.chorded ? "pointermove" : "pointerdown",
    at,
    second.button,
    held,
  );
  // It comes up again with only the left still held.
  pointer(
    canvas,
    second.chorded ? "pointermove" : "pointerup",
    at,
    second.button,
    buttonsFor(0),
  );
  // A right release brings the browser's menu event, which the board must not act on.
  if (second.button !== 2) return;
  canvas.dispatchEvent(
    new MouseEvent("contextmenu", {
      ...clientPoint(canvas, at),
      button: 2,
      bubbles: true,
      cancelable: true,
      composed: true,
    }),
  );
}

/**
 * A left drag from `from` through `through`, where the other button is pressed and let go, to
 * `to`, released there. Answers how many commands the board ran before the left release.
 */
async function dragWithSecondButton(
  state: HarnessState,
  path: { readonly from: Point; readonly through: Point; readonly to: Point },
  second: SecondButton,
): Promise<number> {
  const canvas = state.canvas;
  pointer(canvas, "pointerdown", path.from, 0, buttonsFor(0));
  for (const share of [0.25, 0.5, 0.75, 1]) {
    const at = {
      x: path.from.x + (path.through.x - path.from.x) * share,
      y: path.from.y + (path.through.y - path.from.y) * share,
    };
    pointer(canvas, "pointermove", at, -1, buttonsFor(0));
    await animationFrames(1);
  }
  pressSecondButton(canvas, path.through, second);
  await animationFrames(2);
  const before = runCount(state);
  pointer(canvas, "pointermove", path.to, -1, buttonsFor(0));
  await animationFrames(1);
  pointer(canvas, "pointerup", path.to, 0, 0);
  await animationFrames(2);
  return before;
}

/**
 * How many commands the board has run.
 */
function runCount(state: HarnessState): number {
  return state.log().filter((event) => event.kind === "run").length;
}

/**
 * Checks what every second button run shares: the view did not move and no menu opened.
 */
function expectNoPanNorMenu(
  state: HarnessState,
  camera: string,
  name: string,
): void {
  expectEqual(
    JSON.stringify(state.camera()),
    camera,
    `${name}: the view did not move`,
  );
  const menus = state.log().filter((event) => event.kind === "contextMenu");
  expectEqual(menus.length, 0, `${name}: no menu was asked for`);
  expectTrue(!state.menuOpen(), `${name}: no menu is open`);
}

/**
 * A short name for one second button run, for failure messages.
 */
function runName(gesture: string, second: SecondButton): string {
  const button = second.button === 1 ? "middle" : "right";
  return `${gesture} with the ${button} button ${second.chorded ? "chorded" : "pressed"}`;
}

/**
 * Drags the sticky with each other button pressed mid-drag: it lands where the left release
 * put it, moved once.
 */
export async function dragKeepsGoing(): Promise<void> {
  const state = await settledHarness();
  const camera = JSON.stringify(state.camera());
  for (const second of SECOND_BUTTONS) {
    // Drag the sticky 60 across and 30 down, pressing the other button part of the way.
    const name = runName("a drag", second);
    const before = expectDefined(state.block("kind-sticky"), "the sticky");
    const from = expectDefined(
      state.blockOnScreen("kind-sticky"),
      "the sticky on screen",
    );
    const path = {
      from,
      through: { x: from.x + 40, y: from.y + 20 },
      to: { x: from.x + 60, y: from.y + 30 },
    };
    const runsBefore = runCount(state);
    const runsMid = await dragWithSecondButton(state, path, second);
    // Nothing runs until the left release, and then exactly one move.
    expectEqual(
      runsMid,
      runsBefore,
      `${name}: nothing ran before the left release`,
    );
    expectEqual(
      runCount(state),
      runsBefore + 1,
      `${name}: one move at the left release`,
    );
    // The sticky lands where the left release put it, whatever the other button did.
    const after = expectDefined(state.block("kind-sticky"), "the sticky after");
    const zoom = state.camera().zoom;
    expectEqual(
      Math.round(after.x - before.x),
      Math.round(60 / zoom),
      `${name}: moved across`,
    );
    expectEqual(
      Math.round(after.y - before.y),
      Math.round(30 / zoom),
      `${name}: moved down`,
    );
    expectNoPanNorMenu(state, camera, name);
  }
}

/**
 * Resizes the frame by its bottom right handle with each other button pressed mid-resize: it
 * grows once, by the left release.
 */
export async function resizeKeepsGoing(): Promise<void> {
  const state = await settledHarness();
  const camera = JSON.stringify(state.camera());
  for (const second of SECOND_BUTTONS) {
    const name = runName("a resize", second);
    // The frame is selected by a click on its name, its inside being the board's (S1, #2279); its
    // handle is then on screen.
    await clickOnCanvas(state.canvas, pressPointOf(state, "kind-frame"));
    expectSameList(
      state.selection(),
      ["kind-frame"],
      `${name}: the frame selected`,
    );
    const before = expectDefined(state.block("kind-frame"), "the frame");
    const bounds = expectDefined(
      state.blockBounds("kind-frame"),
      "the frame's bounds",
    );
    const corner = handlePoints(bounds).find((entry) => entry.handle === "se");
    const from = expectDefined(corner, "the frame's bottom right handle");
    const path = {
      from,
      through: { x: from.x + 20, y: from.y + 10 },
      to: { x: from.x + 30, y: from.y + 20 },
    };
    // Nothing runs until the left release, and then exactly one resize.
    const runsBefore = runCount(state);
    const runsMid = await dragWithSecondButton(state, path, second);
    expectEqual(
      runsMid,
      runsBefore,
      `${name}: nothing ran before the left release`,
    );
    expectEqual(
      runCount(state),
      runsBefore + 1,
      `${name}: one resize at the left release`,
    );
    const after = expectDefined(state.block("kind-frame"), "the frame after");
    const zoom = state.camera().zoom;
    expectEqual(
      Math.round(after.w - before.w),
      Math.round(30 / zoom),
      `${name}: wider`,
    );
    expectEqual(
      Math.round(after.h - before.h),
      Math.round(20 / zoom),
      `${name}: taller`,
    );
    expectNoPanNorMenu(state, camera, name);
  }
}

/**
 * Draws a marquee around the note from the empty board with each other button pressed mid-way:
 * the note is selected at the left release.
 */
export async function marqueeKeepsGoing(): Promise<void> {
  const state = await settledHarness();
  const camera = JSON.stringify(state.camera());
  for (const second of SECOND_BUTTONS) {
    // Start from an empty board with nothing selected, then marquee round the note.
    const name = runName("a marquee", second);
    await clickOnCanvas(
      state.canvas,
      expectDefined(state.emptyPoint(), "an empty point"),
    );
    expectSameList(state.selection(), [], `${name}: nothing selected`);
    const note = expectDefined(
      state.blockBounds("kind-note"),
      "the note's bounds",
    );
    const from = { x: note.x - 30, y: note.y - 30 };
    const to = { x: note.x + note.w + 20, y: note.y + note.h + 20 };
    const path = { from, through: { x: to.x - 10, y: to.y - 10 }, to };
    // The other button pressed mid-way must not stop the marquee taking the note.
    await dragWithSecondButton(state, path, second);
    expectSameList(
      state.selection(),
      ["kind-note"],
      `${name}: the note is taken`,
    );
    expectNoPanNorMenu(state, camera, name);
  }
}

/**
 * Draws a line from the note to the sticky with each other button pressed mid-way: one
 * connector joins them at the left release.
 */
export async function connectorKeepsGoing(): Promise<void> {
  const state = await settledHarness();
  const camera = JSON.stringify(state.camera());
  for (const second of SECOND_BUTTONS) {
    // Pick the line tool from an empty point, with the connector count noted first.
    const name = runName("a connector", second);
    await clickOnCanvas(
      state.canvas,
      expectDefined(state.emptyPoint(), "an empty point"),
    );
    await keyOnFocus("l");
    expectEqual(state.tool(), "connect", `${name}: the line tool`);
    const count = state.connectors().length;
    const from = expectDefined(
      state.blockOnScreen("kind-note"),
      "the note on screen",
    );
    const to = expectDefined(
      state.blockOnScreen("kind-sticky"),
      "the sticky on screen",
    );
    // Draw from the note to the sticky, pressing the other button at the halfway point.
    const through = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    await dragWithSecondButton(state, { from, through, to }, second);
    const lines = state.connectors();
    expectEqual(lines.length, count + 1, `${name}: one connector`);
    const line = lines.at(-1);
    expectTrue(
      line?.from === "kind-note" && line.to === "kind-sticky",
      `${name}: note to sticky`,
    );
    expectNoPanNorMenu(state, camera, name);
    await keyOnFocus("Escape");
  }
}
