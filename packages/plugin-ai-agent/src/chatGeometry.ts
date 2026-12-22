/**
 * @module
 * Where each shape of the chat sits (agent chat step 4, docs/features/agent-chat.md section 4), in
 * the window's pixels, worked out from the screen's frame and the kit's size tokens and never from a
 * measure of the chat itself. The bar and the floating panel share one middle, the lane the open
 * panels and the tool rail leave, and one foot rule: the panel's foot is `space-2` below the bar's
 * foot, so the composer, which sits `space-2` inside the panel, does not move as the bar grows.
 * Only the bar narrows to keep left of the zoom card when the window is too narrow for both
 * (`barLane`); the open panel is a deliberate cover and keeps its own width.
 *
 * ```mermaid
 * flowchart LR
 *   FRAME["Screen frame: canvas, lane"] --> MIDDLE["laneMiddle: the one middle"]
 *   MIDDLE --> BAR["Bar: ask-bar-width, foot chrome-inset up"]
 *   MIDDLE --> PANEL["Panel: chat-panel-width, foot space-2 lower"]
 *   WINDOW["Window size"] --> DOCKED["Docked: the end strip, under the title bar"]
 *   WINDOW --> FULL["Full screen: everything under the title bar"]
 * ```
 */
import { laneMiddle } from "@notorious/app/plugin";
import { SIZE, SPACING } from "@notorious/ui";
import type { ChatShape } from "./chatShape.ts";

/**
 * What the chat reads of a board's screen frame (`WindowLayerProps.frame`): its canvas in the
 * window's pixels and the lane the open panels and the tool rail leave, in the canvas's own pixels.
 * Written as the shape the placement reads, so it is tested with plain numbers and no board.
 */
export interface ScreenFrameShape {
  readonly board: string;
  readonly canvas: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  };
  readonly lane: { readonly left: number; readonly right: number; readonly top: number };
  /**
   * How far the zoom card and its minimap reach in from the canvas's right edge, in the canvas's
   * own pixels; 0 or absent where there is no card.
   */
  readonly footEnd?: number;
}

/**
 * A rectangle in the window's pixels.
 */
export interface ChatRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * The bar's height: a `control-sm` field with `space-2` around it and the 1 px border each side.
 */
export const BAR_HEIGHT: number = SIZE["control-sm"] + 2 * SPACING["space-2"] + 2;

/**
 * The window a chat is placed in: its size and the height of the title bar over it.
 */
export interface ChatWindow {
  readonly width: number;
  readonly height: number;
  readonly titleBar: number;
}

/**
 * What a placement reads: the board's frame (null where there is no canvas), the window and the
 * docked column's width.
 */
export interface ChatPlaceInput {
  readonly frame: ScreenFrameShape | null;
  readonly window: ChatWindow;
  readonly docked: number;
  readonly narrow: boolean;
  readonly rtl: boolean;
}

/**
 * The horizontal place of the bar and the panel on a canvas: a middle and a width.
 */
export interface ChatMiddle {
  readonly middle: number;
  readonly room: number;
}

/**
 * The middle the bar and the panel share, in the window's pixels, and the room the lane leaves
 * them: the canvas's middle when it fits there, else the lane's.
 */
export function chatMiddle(frame: ScreenFrameShape, wide: number): ChatMiddle {
  return middleIn(frame, frame.lane, wide);
}

/**
 * The middle and room for something `wide` wide on `frame`'s canvas within `lane`.
 */
function middleIn(
  frame: ScreenFrameShape,
  lane: ScreenFrameShape["lane"],
  wide: number,
): ChatMiddle {
  const { canvas } = frame;
  const shifted = laneMiddle(canvas.w, lane, wide);
  return shifted === null
    ? { middle: canvas.x + canvas.w / 2, room: canvas.w }
    : { middle: canvas.x + shifted.middle, room: shifted.room };
}

/**
 * The least room, in pixels, worth narrowing into to clear the zoom card; with less the lane is
 * kept, since a sliver of a field is no better than one that overlaps. A window that narrow cannot
 * clear the card at all.
 */
export const BAR_LEAST_ROOM = 160;

/**
 * The lane something `wide` wide, kept `margin` in from its lane's edges, is placed in on `frame`:
 * the frame's own while that thing would end before the zoom card starts, however near; once it
 * would reach the card at all, the lane shrinks to end `space-2` before the card and no wider than
 * the thing needs, so it slides left by only what clears the card and then narrows, at any width,
 * docked or not. The lane is the frame's own again where that room is under `BAR_LEAST_ROOM`.
 */
function laneClearOfCard(
  frame: ScreenFrameShape,
  wide: number,
  margin: number,
): ScreenFrameShape["lane"] {
  const { canvas, lane } = frame;
  const reach = frame.footEnd;
  if (reach === undefined || !Number.isFinite(reach) || reach <= 0) return lane;
  const placed = middleIn(frame, lane, wide);
  const width = Math.max(0, Math.min(wide, placed.room - 2 * margin));
  const end = placed.middle - canvas.x + width / 2;
  if (end <= canvas.w - reach) return lane;
  // The lane ends `space-2` before the card and starts just far enough in that the thing fills it,
  // so it slides left by only what clears the card; short of room it narrows into what is left.
  const right = Math.max(lane.right, reach + SPACING["space-2"] - margin);
  const left = Math.max(lane.left, canvas.w - right - wide - 2 * margin);
  const clear = { ...lane, left, right };
  return canvas.w - clear.left - clear.right < BAR_LEAST_ROOM ? lane : clear;
}

/**
 * The lane the bar is placed in on `frame` (see `laneClearOfCard`).
 */
export function barLane(frame: ScreenFrameShape): ScreenFrameShape["lane"] {
  return laneClearOfCard(frame, SIZE["ask-bar-width"], SPACING["space-2"]);
}

/**
 * The bar's rectangle on `frame`: `ask-bar-width` wide (less where the lane is narrower, less the
 * two `space-2` the canvas keeps), centered in the lane, its foot `chrome-inset` above the canvas's.
 * The lane keeps left of the zoom card (`barLane`).
 */
export function barRect(frame: ScreenFrameShape): ChatRect {
  const { canvas } = frame;
  const { middle, room } = middleIn(frame, barLane(frame), SIZE["ask-bar-width"]);
  const width = Math.max(0, Math.min(SIZE["ask-bar-width"], room - 2 * SPACING["space-2"]));
  return {
    x: middle - width / 2,
    y: canvas.y + canvas.h - SPACING["chrome-inset"] - BAR_HEIGHT,
    w: width,
    h: BAR_HEIGHT,
  };
}

/**
 * The floating panel's height on a canvas `canvasHeight` tall: `chat-panel-max-height`, or the
 * canvas less `space-16` when that is smaller. Fixed while the panel is open.
 */
export function panelHeight(canvasHeight: number): number {
  return Math.max(
    BAR_HEIGHT,
    Math.min(SIZE["chat-panel-max-height"], canvasHeight - SPACING["space-16"]),
  );
}

/**
 * The floating panel's rectangle on `frame`: `chat-panel-width` wide, or the canvas less
 * `2 x space-4` below `bp-narrow`, centered in the lane that keeps clear of the zoom card, its foot `space-2` below the bar's.
 */
export function panelRect(frame: ScreenFrameShape, narrow: boolean): ChatRect {
  const { canvas } = frame;
  const wanted = narrow ? canvas.w - 2 * SPACING["space-4"] : SIZE["chat-panel-width"];
  const lane = laneClearOfCard(frame, wanted, SPACING["space-1"]);
  const { middle, room } = middleIn(frame, lane, SIZE["chat-panel-width"]);
  const width = Math.max(0, Math.min(wanted, room - 2 * SPACING["space-1"]));
  const height = panelHeight(canvas.h);
  const foot = canvas.y + canvas.h - SPACING["chrome-inset"] + SPACING["space-2"];
  return { x: middle - width / 2, y: foot - height, w: width, h: height };
}

/**
 * The docked column's rectangle: `width` wide at the window's end, from the window's top to its
 * foot, with the title bar beside it (ADR-0631). At the start in a right to left language.
 */
export function dockedRect(window: ChatWindow, width: number, rtl: boolean): ChatRect {
  const wide = Math.min(Math.max(0, width), window.width);
  return {
    x: rtl ? 0 : window.width - wide,
    y: 0,
    w: wide,
    h: Math.max(0, window.height),
  };
}

/**
 * Full screen's rectangle: everything under the title bar.
 */
export function fullScreenRect(window: ChatWindow): ChatRect {
  return {
    x: 0,
    y: window.titleBar,
    w: window.width,
    h: Math.max(0, window.height - window.titleBar),
  };
}

/**
 * Where `shape` sits for `input`, or null where it is not drawn: the bar, the panel and the board
 * need a frame, the column and full screen do not.
 */
export function chatRect(shape: ChatShape, input: ChatPlaceInput): ChatRect | null {
  if (shape === "closed") return null;
  if (shape === "docked") return dockedRect(input.window, input.docked, input.rtl);
  if (shape === "fullScreen") return fullScreenRect(input.window);
  if (input.frame === null) return null;
  return shape === "bar" ? barRect(input.frame) : panelRect(input.frame, input.narrow);
}

/**
 * The width the docked column asks of the end strip: its own width, less nothing; the window never
 * grants more than the room it can lay out.
 */
export function stripWidth(shape: ChatShape, docked: number): number {
  return shape === "docked" ? docked : 0;
}

/**
 * The width the docked column is drawn at: the width the person chose, cut to the room the window
 * grants the end strip (`WindowLayerProps.room`), so the column never draws wider than the strip
 * the screen laid out beside it and never covers the board's zoom card, minimap or toolbar. A room
 * or width that is not a finite number draws no column.
 */
export function dockedWidthIn(width: number, room: number): number {
  if (!Number.isFinite(width) || !Number.isFinite(room)) return 0;
  return Math.max(0, Math.min(width, room));
}
