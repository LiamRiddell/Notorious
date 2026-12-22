/// <reference lib="dom" />
/**
 * @module
 * Play steps for smart drawing (#168, ADR-0255, ADR-0469): the Pen flyout's strip has a Smart
 * drawing toggle that is off and, pressed, on, the same device preference as the board menu's
 * switch. With it on, a
 * rough rectangle drawn with the pen becomes one rectangle shape at the box drawn, no drawing is
 * added, the board offers Keep as drawing, and Ctrl+Z takes the shape away in one step. Keep as
 * drawing takes the shape back and draws the stroke as it was; Ctrl+Z then removes the drawing.
 * With the row Off, the same rough rectangle is drawn as a drawing, as before.
 */
import type { Point, SceneBlock } from "@notorious/canvas";
import { SHAPE } from "@notorious/plugin-shapes/model";
import { STROKE } from "@notorious/plugin-drawings/model";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragAlongCanvas, pressKey } from "./gestures.ts";
import { openFlyout, railButton, railReady } from "./railPlays.ts";

/**
 * The width and height of the rough rectangle, in screen pixels.
 */
const BOX = { w: 200, h: 120 } as const;

/**
 * The Smart drawing toggle of the open Pen flyout's strip, or null.
 */
function smartRow(): HTMLElement | null {
  const items = [
    ...(openFlyout()?.querySelectorAll<HTMLElement>("[data-flyout-item]") ??
      []),
  ];
  return items.find((item) => item.dataset["id"] === "smart:toggle") ?? null;
}

/**
 * Whether the toggle says it is on (pressed): On or Off.
 */
function smartWord(): string {
  const row = smartRow();
  if (row === null) return "";
  return row.getAttribute("aria-pressed") === "true" ? "On" : "Off";
}

/**
 * Picks the pen with its key and opens its flyout from the rail's Pen slot, which already shows
 * the pen.
 */
async function openPenFlyout(): Promise<void> {
  await railReady();
  await pressKey("p");
  await waitUntil(
    () => useBoardStore.getState().tool === STROKE.kind,
    "the pen",
  );
  // A tool key opens its slot's flyout without the keyboard; a press on the slot opens it if not.
  await animationFrames(4);
  if (openFlyout() === null) railButton(STROKE.kind).click();
  await waitUntil(() => smartRow() !== null, "the Smart drawing row");
}

/**
 * Closes the Pen flyout by pressing its slot again.
 */
async function closePenFlyout(): Promise<void> {
  railButton(STROKE.kind).click();
  await waitUntil(() => openFlyout() === null, "the flyout closed");
}

/**
 * Turns Smart drawing on from the Pen flyout: the row says Off, and On once chosen. The flyout
 * stays open for the picture when `leaveOpen`.
 */
export async function turnSmartDrawingOn(leaveOpen: boolean): Promise<void> {
  await openPenFlyout();
  expectEqual(smartWord(), "Off", "Smart drawing starts off");
  expectDefined(smartRow() ?? undefined, "the row").click();
  await waitUntil(() => smartWord() === "On", "the row saying On");
  if (!leaveOpen) await closePenFlyout();
}

/**
 * A rectangle drawn by a shaky hand from `from`: each side wobbles a few pixels, and the end lands
 * a little short of the start, as a hand's does.
 */
function roughRectangle(from: Point): Point[] {
  // A fixed wobble, so the story draws the same box every time.
  const wobble = [0, 2, -3, 1, 3, -2, 2, -1, 0, 3, -2, 1];
  const corners = [
    { x: 0, y: 0 },
    { x: BOX.w, y: 0 },
    { x: BOX.w, y: BOX.h },
    { x: 0, y: BOX.h },
    { x: 0, y: 6 },
  ];
  // Ten points a side, the wobble across it, then a short tail back toward the start.
  const path: Point[] = [];
  let at = 0;
  for (let side = 1; side < corners.length; side++) {
    const start = corners[side - 1];
    const end = corners[side];
    if (start === undefined || end === undefined) continue;
    for (let step = 0; step < 10; step++) {
      const share = step / 10;
      const shake = wobble[at++ % wobble.length] ?? 0;
      path.push({
        x: from.x + start.x + (end.x - start.x) * share +
          (start.y === end.y ? 0 : shake),
        y: from.y + start.y + (end.y - start.y) * share +
          (start.x === end.x ? 0 : shake),
      });
    }
  }
  path.push({ x: from.x + 1, y: from.y + 6 });
  return path;
}

/**
 * Draws the rough rectangle on the empty board with the pen, and answers the ids on the board
 * before it.
 */
export async function drawRoughRectangle(): Promise<Set<string>> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  const from = expectDefined(state.emptyPoint(), "a point on the empty board");
  await dragAlongCanvas(state.canvas, roughRectangle(from));
  return before;
}

/**
 * The blocks on the board that were not there before.
 */
async function addedSince(
  before: ReadonlySet<string>,
): Promise<readonly SceneBlock[]> {
  const state = await settledHarness();
  return state.blocks().filter((block) => !before.has(block.id));
}

/**
 * The Pen flyout's strip has Smart drawing third, after the pen and the highlighter, not pressed;
 * pressing it turns it on and leaves the flyout open. Left open for the picture.
 */
export async function penFlyoutHasSmartDrawing(): Promise<void> {
  await settledHarness();
  await openPenFlyout();
  const items = [
    ...(openFlyout()?.querySelectorAll<HTMLElement>("[data-flyout-item]") ??
      []),
  ];
  expectEqual(
    items.map((item) => item.dataset["id"]).slice(0, 3).join(" "),
    "pen highlighter smart:toggle",
    "Smart drawing is the third tool",
  );
  expectTrue(
    (smartRow()?.getAttribute("aria-label") ?? "").includes("Smart drawing"),
    "the toggle's name",
  );
  expectEqual(smartWord(), "Off", "off until turned on");
  expectDefined(smartRow() ?? undefined, "the row").click();
  await waitUntil(() => smartWord() === "On", "On once chosen");
  expectTrue(openFlyout() !== null, "the flyout stays open");
}

/**
 * With Smart drawing on, a rough rectangle becomes one rectangle shape at the box drawn and no
 * drawing; the board offers Keep as drawing; Ctrl+Z takes the shape away in one step.
 */
export async function roughRectangleBecomesAShape(): Promise<void> {
  await turnSmartDrawingOn(false);
  const state = await settledHarness();
  const before = await drawRoughRectangle();
  await waitUntil(() => state.blocks().length === before.size + 1, "the shape");
  const [added] = await addedSince(before);
  // The new block is a rectangle shape sized to the box drawn, and no stroke was added.
  const shape = expectDefined(added, "the new block");
  expectEqual(shape.kind, SHAPE.kind, "a shape, not a drawing");
  expectEqual(shape.style.shape, "rectangle", "a rectangle");
  const zoom = state.camera().zoom;
  expectNear(shape.w, BOX.w / zoom, 12, "the shape's width is the box drawn");
  expectNear(shape.h, BOX.h / zoom, 12, "the shape's height is the box drawn");
  expectEqual(
    state.blocks().some((block) => !before.has(block.id) && block.kind === STROKE.kind),
    false,
    "no drawing is added",
  );
  expectEqual(
    state.lastAction()?.label,
    "Keep as drawing",
    "the offer to keep the stroke",
  );
  // One undo removes the shape and leaves the board as it began.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.blocks().length === before.size,
    "undo takes the shape away",
  );
  await pressKey("Escape");
}

/**
 * Keep as drawing takes the shape back and draws the stroke as it was; Ctrl+Z then removes the
 * drawing and leaves the board as it began.
 */
export async function keepAsDrawingRestoresTheStroke(): Promise<void> {
  await turnSmartDrawingOn(false);
  const state = await settledHarness();
  const before = await drawRoughRectangle();
  await waitUntil(() => state.blocks().length === before.size + 1, "the shape");
  const keep = expectDefined(
    state.lastAction() ?? undefined,
    "the offer to keep the stroke",
  );
  expectEqual(keep.label, "Keep as drawing", "the offer");
  // Accepting the offer swaps the shape for the stroke as it was drawn.
  keep.run();
  await waitUntil(
    () => state.blocks().some((block) => !before.has(block.id) && block.kind === STROKE.kind),
    "the stroke drawn as it was",
  );
  const added = await addedSince(before);
  expectEqual(added.length, 1, "one block, the drawing");
  expectEqual(
    added.some((block) => block.kind === SHAPE.kind),
    false,
    "the shape is gone",
  );
  // Undo removes the drawing, so the board is back to its start.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.blocks().length === before.size,
    "undo removes the drawing",
  );
  await pressKey("Escape");
}

/**
 * One frame's reading while Keep as drawing swaps the shape for the stroke: the shape's opacity (null
 * once it is gone), whether the stroke is on the board, and when it was read.
 */
interface SwapReading {
  readonly at: number;
  readonly shape: number | null;
  readonly stroke: boolean;
}

/**
 * The opacity of the shape's card on the page now, or null when no card is drawn for it: the kit
 * draws a shape as a card at this zoom, and a removed block's card stays, fading, until its fade
 * ends (#3031).
 */
function shapeOpacity(id: string): number | null {
  const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  return card === null ? null : Number.parseFloat(getComputedStyle(card).opacity);
}

/**
 * Draws the rough rectangle with Smart drawing on, takes the offer to keep the stroke while a
 * reading is taken on every animation frame, and answers the readings from the press until the
 * shape's picture is gone (or four seconds pass), so a slow frame cannot make a play miss the fade.
 */
async function keepAndWatch(): Promise<readonly SwapReading[]> {
  await turnSmartDrawingOn(false);
  const state = await settledHarness();
  const before = await drawRoughRectangle();
  await waitUntil(() => state.blocks().length === before.size + 1, "the shape");
  const [added] = await addedSince(before);
  const shapeId = expectDefined(added, "the shape").id;
  const keep = expectDefined(
    state.lastAction() ?? undefined,
    "the offer to keep the stroke",
  );
  // The shape's own enter is over before the swap, so only the swap's fade is read.
  await waitUntil(
    () => (shapeOpacity(shapeId) ?? 0) > 0.98,
    "the shape drawn whole",
  );
  const seen: SwapReading[] = [];
  let on = true;
  const read = (): void => {
    if (!on) return;
    seen.push({
      at: performance.now(),
      shape: shapeOpacity(shapeId),
      stroke: state.blocks().some((block) => !before.has(block.id) && block.kind === STROKE.kind),
    });
    requestAnimationFrame(read);
  };
  read();
  keep.run();
  const started = performance.now();
  const gone = (): boolean => seen.some((one) => one.stroke) && seen.at(-1)?.shape === null;
  while (!gone() && performance.now() - started < 4000) {
    await animationFrames(1);
  }
  on = false;
  const from = seen.findIndex((one) => one.stroke || one.shape === null);
  await pressKey("Escape");
  return seen.slice(Math.max(0, from - 1));
}

/**
 * Keep as drawing cross fades: the shape is still drawn, between nothing and whole, while the
 * stroke is already on the board, and then it is let go (#3031, ADR-0514).
 */
export async function keepAsDrawingCrossFades(): Promise<void> {
  const seen = await keepAndWatch();
  const words = seen.map((one) => `${one.shape?.toFixed(2) ?? "gone"}${one.stroke ? "+" : ""}`)
    .join(" ");
  expectTrue(
    seen.at(-1)?.shape === null,
    `the shape is let go at the end (${words})`,
  );
  // Asserted whatever the frame gaps: the fade runs over duration-swap, so a frame lands inside it.
  expectTrue(
    seen.some((one) => one.shape !== null && one.shape > 0.02 && one.shape < 0.98),
    `the shape fades at a share between nothing and whole (${words})`,
  );
  expectTrue(
    seen.some((one) => one.stroke && one.shape !== null && one.shape > 0),
    `the shape is still drawn as the stroke enters (${words})`,
  );
}

/**
 * With motion reduced, Keep as drawing swaps at once: the shape is never drawn at a share between
 * nothing and whole, and is gone once the stroke is on the board.
 */
export async function keepAsDrawingSwapsAtOnceReduced(): Promise<void> {
  const seen = await keepAndWatch();
  const words = seen.map((one) => `${one.shape?.toFixed(2) ?? "gone"}${one.stroke ? "+" : ""}`)
    .join(" ");
  expectTrue(
    seen.every((one) => one.shape === null || one.shape < 0.02 || one.shape > 0.98),
    `no share between nothing and whole is drawn (${words})`,
  );
  expectTrue(seen.at(-1)?.shape === null, `the shape is gone (${words})`);
}

/**
 * With Smart drawing off, the same rough rectangle is drawn as a drawing, as before.
 */
export async function offKeepsTheDrawing(): Promise<void> {
  const state = await settledHarness();
  await openPenFlyout();
  expectEqual(smartWord(), "Off", "off by default");
  await closePenFlyout();
  const before = await drawRoughRectangle();
  await waitUntil(
    () => state.blocks().length === before.size + 1,
    "the drawing",
  );
  const [added] = await addedSince(before);
  expectEqual(added?.kind, STROKE.kind, "a drawing, not a shape");
  await pressKey("Escape");
}
