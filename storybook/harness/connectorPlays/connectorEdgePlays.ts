/**
 * @module
 *
 * The connector plays about where lines end and how they are selected, deleted, reversed, reconnected and freed.
 */
import type { Camera, ConnectorPath, Point, Rect } from "@notorious/canvas";
import type { ConnectorTarget } from "@notorious/model/blocks";
import type { HarnessState } from "../harnessState.ts";
import { expectDefined, expectSameList, expectTrue, StoryCheckError } from "../assertions.ts";
import { settledHarness } from "../boardPlays.ts";
import { waitUntil } from "../editSteps.ts";
import { clickOnCanvas, dragOnCanvas, pressKey, rightClickOnCanvas } from "../gestures.ts";
import { menuOpen, menuPanels, openMenuLabels } from "../menuPlays.ts";

/**
 * How far a drawn end may be from the edge it sits on, in canvas pixels.
 */
export const EDGE_PIXELS = 1.5;

/**
 * A board point on the canvas, in canvas pixels.
 */
export function onScreen(camera: Camera, point: Point): Point {
  return {
    x: (point.x - camera.x) * camera.zoom,
    y: (point.y - camera.y) * camera.zoom,
  };
}

/**
 * How far a point is from a rectangle's edge, in the same units.
 */
export function edgeDistance(point: Point, rect: Rect): number {
  const dx = Math.max(rect.x - point.x, 0, point.x - (rect.x + rect.w));
  const dy = Math.max(rect.y - point.y, 0, point.y - (rect.y + rect.h));
  const outside = Math.hypot(dx, dy);
  if (outside > 0) return outside;
  return Math.min(
    point.x - rect.x,
    rect.x + rect.w - point.x,
    point.y - rect.y,
    rect.y + rect.h - point.y,
  );
}

/**
 * Where a side's middle is on a rectangle.
 */
function sideMiddle(rect: Rect, side: string): Point | undefined {
  if (side === "top") return { x: rect.x + rect.w / 2, y: rect.y };
  if (side === "bottom") return { x: rect.x + rect.w / 2, y: rect.y + rect.h };
  if (side === "left") return { x: rect.x, y: rect.y + rect.h / 2 };
  if (side === "right") return { x: rect.x + rect.w, y: rect.y + rect.h / 2 };
  return undefined;
}

/**
 * Checks one end of a drawn connector: on its block's edge, and at the side's middle for a side.
 */
export function checkEnd(
  state: HarnessState,
  point: Point,
  end: ConnectorTarget,
  anchor: unknown,
  what: string,
): void {
  // A free end (ADR-0089) is drawn at its point.
  if (typeof end !== "string") {
    const drawn = onScreen(state.camera(), point);
    const at = onScreen(state.camera(), end);
    const off = Math.hypot(drawn.x - at.x, drawn.y - at.y);
    expectTrue(off <= EDGE_PIXELS, `${what} at its free point (${off} px off)`);
    return;
  }
  const block = end;
  const bounds = expectDefined(
    state.blockBounds(block),
    `the bounds of ${block}`,
  );
  const drawn = onScreen(state.camera(), point);
  const distance = edgeDistance(drawn, bounds);
  expectTrue(
    distance <= EDGE_PIXELS,
    `${what} on the edge of ${block} (${distance} px off)`,
  );
  const middle = typeof anchor === "string" ? sideMiddle(bounds, anchor) : undefined;
  if (middle !== undefined) {
    const off = Math.hypot(drawn.x - middle.x, drawn.y - middle.y);
    expectTrue(
      off <= EDGE_PIXELS,
      `${what} at the middle of ${block}'s ${anchor} (${off} px)`,
    );
  }
}

/**
 * Whether the line of `path` is drawn at its middle, in the layer the zoom draws it in.
 */
function drawnAtMiddle(state: HarnessState, path: ConnectorPath): boolean {
  const middle = onScreen(state.camera(), {
    x: (path.start.x + path.lineEnd.x) / 2,
    y: (path.start.y + path.lineEnd.y) / 2,
  });
  if (!state.kitCardsDrawn()) return state.drawnColorAt(middle)[3] > 0;
  const layer = document.querySelector('canvas[data-layer="connectors"]');
  if (!(layer instanceof HTMLCanvasElement)) return false;
  const context = layer.getContext("2d");
  const scale = layer.width / Math.max(1, layer.clientWidth);
  const pixel = context?.getImageData(
    Math.round(middle.x * scale),
    Math.round(middle.y * scale),
    1,
    1,
  );
  return (pixel?.data[3] ?? 0) > 0;
}

/**
 * Checks every connector of the board is drawn between its attach points: each end on its
 * block's edge, a side's end at the side's middle, and the line on screen.
 */
export async function connectorsEndOnEdges(): Promise<void> {
  const state = await settledHarness();
  const paths = state.connectorPaths();
  for (const connector of state.connectors()) {
    const path = expectDefined(
      paths.get(connector.id),
      `the path of ${connector.id}`,
    );
    checkEnd(
      state,
      path.start,
      connector.from,
      connector.fromAnchor,
      `${connector.id}'s start`,
    );
    checkEnd(
      state,
      path.end,
      connector.to,
      connector.toAnchor,
      `${connector.id}'s end`,
    );
    expectTrue(drawnAtMiddle(state, path), `${connector.id} drawn on screen`);
  }
}

/**
 * The middle of a connector's line on the canvas, where a click takes it.
 */
function lineMiddle(state: HarnessState, id: string): Point {
  const path = expectDefined(
    state.connectorPaths().get(id),
    `the path of ${id}`,
  );
  return onScreen(state.camera(), {
    x: (path.start.x + path.lineEnd.x) / 2,
    y: (path.start.y + path.lineEnd.y) / 2,
  });
}

/**
 * Clicks a line and checks it is selected alone and marked by the overlay; Delete removes it and
 * one Ctrl+Z brings it back; a right click on it opens its menu (#31), whose Reverse direction
 * swaps its ends as one change; and when someone else removes it while it is selected, it leaves
 * the selection (#44).
 */
export async function selectAndDeleteAConnector(): Promise<void> {
  const state = await settledHarness();
  const line = "line-auto";
  await clickOnCanvas(state.canvas, lineMiddle(state, line));
  await waitUntil(
    () => state.connectorSelection().includes(line),
    "the line selected",
  );
  expectSameList(state.connectorSelection(), [line], "the line selected alone");
  expectSameList(state.selection(), [], "no block selected with it");
  await waitUntil(
    () => (state.overlay()?.connectors?.selected.length ?? 0) === 1,
    "the overlay to mark the selected line",
  );
  await pressKey("Delete");
  await waitUntil(
    () => !state.connectors().some((each) => each.id === line),
    "the line gone",
  );
  expectSameList(state.connectorSelection(), [], "nothing left selected");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.connectors().some((each) => each.id === line),
    "the line back",
  );
  await openLineMenu(state, line);
  await reverseAndUndo(state, line);
  // Someone else removes it while it is selected: it leaves the selection.
  expectTrue(
    state.remote([{
      command: "board.connectors.remove",
      input: { ids: [line] },
    }]),
    "the remote removal to be taken",
  );
  await waitUntil(
    () => state.connectorSelection().length === 0,
    "the selection let go of it",
  );
}

/**
 * A right click on the line selects it and opens its menu (#31): the line's own rows, then Delete.
 */
async function openLineMenu(state: HarnessState, line: string): Promise<void> {
  // The undo has to have redrawn the line before there is a middle to click.
  await waitUntil(
    () => state.connectorPaths().has(line),
    "the line drawn again",
  );
  await rightClickOnCanvas(state.canvas, lineMiddle(state, line));
  await waitUntil(menuOpen, "the line's menu");
  expectSameList(
    state.connectorSelection(),
    [line],
    "the right-clicked line selected",
  );
  expectSameList(
    openMenuLabels(),
    [
      "Add label",
      "Line type",
      "Line ends",
      "Reverse direction",
      "Add comment",
      "Copy style",
      "Delete",
      "Lock",
    ],
    "the line's menu",
  );
}

/**
 * Reverse direction, from the open menu, swaps the line's ends as one change; one Ctrl+Z puts them
 * back.
 */
async function reverseAndUndo(state: HarnessState, line: string): Promise<void> {
  // The line's ends as text, read fresh each time, to compare before and after.
  const ends = () => {
    const found = state.connectors().find((each) => each.id === line);
    return [String(found?.from), String(found?.to)];
  };
  const before = ends();
  const reverse = expectDefined(
    [...(menuPanels()[0]?.querySelectorAll<HTMLElement>("[data-owner]") ?? [])]
      .find((row) =>
        row.querySelector(".nui-menu__text")?.textContent?.trim() ===
          "Reverse direction"
      ),
    "the Reverse direction row",
  );
  reverse.click();
  await waitUntil(() => !menuOpen(), "the menu closed");
  await waitUntil(
    () => ends().join() === [...before].reverse().join(),
    "the line reversed",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => ends().join() === before.join(),
    "one Ctrl+Z puts it back",
  );
}

/**
 * Selects the line from Plan to Book, drags its arrow end to the middle of Pack's left side and
 * checks it now ends there, `left`; then one Ctrl+Z puts it back on Book (#48).
 */
export async function reconnectAConnector(): Promise<void> {
  const state = await settledHarness();
  const line = "line-auto";
  await clickOnCanvas(state.canvas, lineMiddle(state, line));
  await waitUntil(
    () => state.connectorSelection().includes(line),
    "the line selected",
  );
  const path = expectDefined(
    state.connectorPaths().get(line),
    "the line's path",
  );
  const tip = onScreen(state.camera(), path.end);
  const pack = expectDefined(state.blockBounds("sticky-pack"), "Pack's bounds");
  // A little off the side's middle: the end snaps to it.
  const left = { x: pack.x + 3, y: pack.y + pack.h / 2 + 4 };
  await dragOnCanvas(state.canvas, tip, left, { steps: 12 });
  const moved = () => state.connectors().find((each) => each.id === line);
  await waitUntil(
    () => moved()?.to === "sticky-pack",
    "the line's end on Pack",
  );
  expectTrue(moved()?.toAnchor === "left", "the end on Pack's left side");
  expectTrue(moved()?.from === "sticky-plan", "the other end where it was");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => moved()?.to === "sticky-book", "the end back on Book");
}

/**
 * Selects the line from Plan to Book and drags its arrow end, Shift held, to the empty board
 * below and to the right of Plan: the end stays there, free, on the 45 degree line from Plan's
 * middle, where its `auto` start leaves Plan. One Ctrl+Z puts it back on Book (#109,
 * ADR-0089).
 */
export async function freeAConnectorEnd(): Promise<void> {
  const state = await settledHarness();
  const line = "line-auto";
  await clickOnCanvas(state.canvas, lineMiddle(state, line));
  await waitUntil(
    () => state.connectorSelection().includes(line),
    "the line selected",
  );
  const path = expectDefined(
    state.connectorPaths().get(line),
    "the line's path",
  );
  const tip = onScreen(state.camera(), path.end);
  // A little off the diagonal from Plan's middle at 110,110; Shift puts it back on it.
  const drop = onScreen(state.camera(), { x: 400, y: 425 });
  await dragOnCanvas(state.canvas, tip, drop, { steps: 12, shiftKey: true });
  const moved = () => state.connectors().find((each) => each.id === line);
  await waitUntil(() => typeof moved()?.to !== "string", "the line's end free");
  const end = moved()?.to;
  if (end === undefined || typeof end === "string") {
    throw new StoryCheckError("the end is not free");
  }
  const off = Math.abs((end.x - 110) - (end.y - 110));
  expectTrue(off <= 0.02, `on the 45 degree line from Plan (${off} off)`);
  const drawn = expectDefined(state.connectorPaths().get(line), "the line's path").end;
  checkEnd(state, drawn, end, "auto", "the free end");
  expectTrue(moved()?.from === "sticky-plan", "the other end where it was");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => moved()?.to === "sticky-book", "the end back on Book");
}
