/// <reference lib="dom" />
/**
 * @module
 * Plays for a row dragged between rows in the Layers and Frames panels (#3436, design specification
 * 4.22): the held row takes the pressed fill, the insertion line shows between the rows with its
 * `handle-size` dot, a drop restacks the layer or reorders the frame as Alt with Down does, a drag
 * let go with Escape (no drop) changes nothing and leaves no line, and under reduced motion the rows
 * jump with no glide. The `Mid` plays stop with the drag held so the story's picture shows the line.
 */
import { expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { PANEL_FRAMES } from "./framesPanelBoard.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * One panel's rows: the panel's selector, the attribute that names a row and how to read its name.
 */
interface RowKind {
  readonly panel: string;
  readonly row: string;
}

const LAYERS: RowKind = { panel: "[data-layers-panel]", row: "data-layer-row" };
const FRAMES: RowKind = { panel: "[data-frames-panel]", row: "data-frame-row" };

/**
 * The rows of `kind` as their keys, from the top down.
 */
function keys(kind: RowKind): string[] {
  const panel = document.querySelector<HTMLElement>(kind.panel);
  return [...(panel?.querySelectorAll<HTMLElement>(`[${kind.row}]`) ?? [])]
    .map((row) => row.getAttribute(kind.row) ?? "");
}

/**
 * The row of `kind` with key `key`, or null.
 */
function rowOf(kind: RowKind, key: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `${kind.panel} [${kind.row}="${key}"]`,
  );
}

/**
 * The insertion line a row shows, or null.
 */
function lineOf(kind: RowKind, key: string): HTMLElement | null {
  return rowOf(kind, key)?.querySelector<HTMLElement>(
    ".nui-sidebar-item__drop",
  ) ?? null;
}

/**
 * Sends a drag event of `type` to row `key`, at its upper or lower quarter.
 */
function sendDrag(
  kind: RowKind,
  key: string,
  type: string,
  half: "upper" | "lower",
  data: DataTransfer,
): void {
  const target = rowOf(kind, key);
  if (target === null) return;
  const box = target.getBoundingClientRect();
  target.dispatchEvent(
    new DragEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: box.left + box.width / 2,
      clientY: half === "upper" ? box.top + box.height / 4 : box.bottom - box.height / 4,
      dataTransfer: data,
    }),
  );
}

/**
 * Presses Alt with an arrow key on the button of row `key`.
 */
function altStep(kind: RowKind, key: string, arrow: "ArrowUp" | "ArrowDown"): void {
  const button = rowOf(kind, key)?.querySelector<HTMLElement>("button");
  button?.focus();
  button?.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: arrow,
      altKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
}

/**
 * Opens the Layers panel with Review, Default and two new layers, the newest on top, and answers the
 * layer ids from the top down.
 */
async function openLayers(state: HarnessState): Promise<string[]> {
  state.run("app.layers.toggle", { visible: true });
  await waitUntil(() => keys(LAYERS).length === 2, "the Layers panel");
  state.run("board.layer.add", { name: "Notes" });
  state.run("board.layer.add", { name: "Ideas" });
  await waitUntil(() => keys(LAYERS).length === 4, "four layers");
  await animationFrames(3);
  return keys(LAYERS);
}

/**
 * Opens the Frames panel and answers its frame ids from the top down.
 */
async function openFrames(state: HarnessState): Promise<string[]> {
  state.run("app.frames.toggle", { visible: true });
  await waitUntil(() => keys(FRAMES).length === 3, "the Frames panel");
  await animationFrames(3);
  return keys(FRAMES);
}

/**
 * The line's dot, as the page paints it: its width, which is `handle-size`.
 */
function dotWidth(line: HTMLElement): number {
  return parseFloat(getComputedStyle(line, "::before").width);
}

/**
 * Starts a drag of row `from` and holds it over the `half` of row `over`, the line shown there.
 */
async function holdOver(
  kind: RowKind,
  from: string,
  over: string,
  half: "upper" | "lower" = "lower",
): Promise<DataTransfer> {
  const data = new DataTransfer();
  sendDrag(kind, from, "dragstart", "upper", data);
  sendDrag(kind, over, "dragover", half, data);
  await waitUntil(() => lineOf(kind, over) !== null, "the insertion line");
  return data;
}

/**
 * Drags Layers' top row to below Review and holds it: the row shows pressed, the line and its dot
 * show under Review, and the order has not changed.
 */
export async function layersDragHeld(): Promise<void> {
  const state = await settledHarness();
  const [top, second] = await openLayers(state);
  const before = keys(LAYERS);
  await holdOver(LAYERS, top ?? "", second ?? "");
  const held = rowOf(LAYERS, top ?? "")?.querySelector<HTMLElement>(
    ".nui-sidebar-item",
  );
  expectEqual(held?.dataset["dragging"], "true", "the held row is marked");
  const line = lineOf(LAYERS, second ?? "");
  expectEqual(line?.dataset["position"], "after", "the line is under the row");
  expectTrue(line !== null && dotWidth(line) > 0, "the line has its dot");
  expectSameList(keys(LAYERS), before, "no row has moved yet");
}

/**
 * Drops Layers' top row below the next and checks the order, then the Alt with Down route gives the
 * same order from the same start, and a drag let go with Escape moves nothing and leaves no line.
 */
export async function layersDragDrops(): Promise<void> {
  const state = await settledHarness();
  const [newest, middle, review, base] = await openLayers(state);
  // Drag the newest layer to below the next one.
  const data = await holdOver(LAYERS, newest ?? "", middle ?? "");
  sendDrag(LAYERS, middle ?? "", "drop", "lower", data);
  sendDrag(LAYERS, newest ?? "", "dragend", "upper", data);
  await waitUntil(
    () => keys(LAYERS).join() === [middle, newest, review, base].join(),
    "the row dropped under Review",
  );
  const dropped = keys(LAYERS);
  // The keyboard route: Alt with Up undoes the drop's step, Alt with Down lands the same order.
  altStep(LAYERS, newest ?? "", "ArrowUp");
  await waitUntil(
    () => keys(LAYERS).join() === [newest, middle, review, base].join(),
    "Alt with Up: the order back",
  );
  altStep(LAYERS, newest ?? "", "ArrowDown");
  await waitUntil(() => keys(LAYERS).join() === dropped.join(), "Alt with Down: the same order");
  // Escape: a drag with no drop.
  const again = await holdOver(LAYERS, review ?? "", middle ?? "");
  sendDrag(LAYERS, review ?? "", "dragend", "upper", again);
  await waitUntil(() => lineOf(LAYERS, middle ?? "") === null, "the line gone");
  expectSameList(keys(LAYERS), dropped, "Escape changed nothing");
  // A drop on the row itself changes nothing and shows no line.
  const own = new DataTransfer();
  sendDrag(LAYERS, review ?? "", "dragstart", "upper", own);
  sendDrag(LAYERS, review ?? "", "dragover", "lower", own);
  await animationFrames(2);
  expectTrue(lineOf(LAYERS, review ?? "") === null, "no line on its own row");
  sendDrag(LAYERS, review ?? "", "drop", "lower", own);
  sendDrag(LAYERS, review ?? "", "dragend", "lower", own);
  expectSameList(
    keys(LAYERS),
    dropped,
    "a drop on its own row changed nothing",
  );
}

/**
 * Under reduced motion a dropped Layers row jumps: no row animates.
 */
export async function layersDragReducedMotion(): Promise<void> {
  await withReducedMotion(async () => {
    const state = await settledHarness();
    const [newest, middle] = await openLayers(state);
    const data = await holdOver(LAYERS, newest ?? "", middle ?? "");
    sendDrag(LAYERS, middle ?? "", "drop", "lower", data);
    sendDrag(LAYERS, newest ?? "", "dragend", "upper", data);
    await waitUntil(() => keys(LAYERS)[0] === middle, "the row dropped");
    const moving = [
      ...document.querySelectorAll("[data-layers-panel] [data-layer-row]"),
    ]
      .flatMap((row) => row.getAnimations())
      .filter((animation) => !(animation instanceof CSSTransition));
    expectEqual(moving.length, 0, "no row glides");
  });
}

/**
 * Drags Frames' last row over the first and holds it: the line shows above the first row.
 */
export async function framesDragHeld(): Promise<void> {
  const state = await settledHarness();
  const [first, , last] = await openFrames(state);
  const data = new DataTransfer();
  sendDrag(FRAMES, last ?? "", "dragstart", "upper", data);
  sendDrag(FRAMES, first ?? "", "dragover", "upper", data);
  await waitUntil(
    () => lineOf(FRAMES, first ?? "") !== null,
    "the insertion line",
  );
  const line = lineOf(FRAMES, first ?? "");
  expectEqual(line?.dataset["position"], "before", "the line is above the row");
  expectTrue(line !== null && dotWidth(line) > 0, "the line has its dot");
  expectEqual(keys(FRAMES)[0], PANEL_FRAMES.plan, "no row has moved yet");
}

/**
 * Frames: a row dropped above the first moves its frame to the top, and a drag let go with Escape
 * (no drop) leaves the order and no line. The Alt with Up route is the same call (a unit test).
 */
export async function framesDragDrops(): Promise<void> {
  const state = await settledHarness();
  const [plan, , later] = await openFrames(state);
  // Escape first: a drag let go with no drop moves nothing and leaves no line.
  const escaped = new DataTransfer();
  sendDrag(FRAMES, later ?? "", "dragstart", "upper", escaped);
  sendDrag(FRAMES, plan ?? "", "dragover", "upper", escaped);
  await waitUntil(() => lineOf(FRAMES, plan ?? "") !== null, "the line above the first");
  sendDrag(FRAMES, later ?? "", "dragend", "upper", escaped);
  await waitUntil(() => lineOf(FRAMES, plan ?? "") === null, "the line gone");
  expectEqual(keys(FRAMES)[0], plan, "Escape changed nothing");
  // Then the drop.
  const data = await holdOver(FRAMES, later ?? "", plan ?? "", "upper");
  sendDrag(FRAMES, plan ?? "", "drop", "upper", data);
  sendDrag(FRAMES, later ?? "", "dragend", "upper", data);
  await waitUntil(() => keys(FRAMES)[0] === later, "the frame dropped at the top");
}
