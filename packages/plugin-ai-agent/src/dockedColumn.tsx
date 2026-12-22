/**
 * @module
 * The docked column's resize edge (agent chat step 4, section 5.29): a strip as wide as
 * `hit-target-min` on the column's start side, full height, that a pointer drag, a double press and
 * the arrow keys resize. It is a `separator` with its value attributes. A drag runs
 * `app.chat.resize` as the pointer moves, which the store keeps within the column's range, and the
 * board takes its width once when the strip is held at the end (step 3's end strip), never per frame.
 */
import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef } from "react";
import { SIZE, SPACING } from "@notorious/ui";
import { DOCK_WIDTH_MAX, DOCK_WIDTH_MIN } from "./chatStore.ts";
import { useTranslate } from "./aiAgentWords.ts";

/**
 * How far an arrow key steps the width: `space-8`.
 */
export const RESIZE_STEP: number = SPACING["space-8"];

/**
 * The width after a key press on the edge, or null for a key that does nothing: the arrows toward
 * the board widen the column and away narrow it (the start side is the board's), Home and End go to
 * the ends of the range. `rtl` flips the arrows.
 */
export function widthAfterKey(key: string, width: number, rtl: boolean): number | null {
  if (key === "Home") return DOCK_WIDTH_MIN;
  if (key === "End") return DOCK_WIDTH_MAX;
  const widen = rtl ? "ArrowRight" : "ArrowLeft";
  const narrow = rtl ? "ArrowLeft" : "ArrowRight";
  if (key === widen) return Math.min(DOCK_WIDTH_MAX, width + RESIZE_STEP);
  if (key === narrow) return Math.max(DOCK_WIDTH_MIN, width - RESIZE_STEP);
  return null;
}

/**
 * Runs a key press on the edge: a key that resizes is handled here and goes no further, so an arrow
 * on the separator widens the column and does not also pan the board the page's own keys move. A
 * key that does nothing here is left for the page. Answers whether the key was taken.
 */
export function keyOnEdge(
  event: Pick<KeyboardEvent, "key" | "preventDefault" | "stopPropagation">,
  width: number,
  rtl: boolean,
  onResize: (width: number) => void,
): boolean {
  const next = widthAfterKey(event.key, width, rtl);
  if (next === null) return false;
  event.preventDefault();
  event.stopPropagation();
  onResize(next);
  return true;
}

/**
 * The width a drag leaves: the width when it began plus how far the pointer moved toward the board.
 */
export function widthAfterDrag(start: number, moved: number, rtl: boolean): number {
  const toward = rtl ? moved : -moved;
  return Math.min(DOCK_WIDTH_MAX, Math.max(DOCK_WIDTH_MIN, start + toward));
}

/**
 * The resize edge. `onResize` runs `app.chat.resize` with a width, `onReset` runs it with reset.
 */
export function ResizeEdge(
  props: {
    readonly width: number;
    readonly rtl: boolean;
    readonly onResize: (width: number) => void;
    readonly onReset: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  const drag = useRef<{ readonly x: number; readonly width: number } | null>(null);
  const press = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width: props.width };
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const started = drag.current;
    if (started === null) return;
    props.onResize(widthAfterDrag(started.width, event.clientX - started.x, props.rtl));
  };
  const release = () => {
    drag.current = null;
  };
  const key = (event: KeyboardEvent<HTMLDivElement>) => {
    keyOnEdge(event, props.width, props.rtl, props.onResize);
  };
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={translate("agentChat.resize")}
      aria-valuenow={props.width}
      aria-valuemin={DOCK_WIDTH_MIN}
      aria-valuemax={DOCK_WIDTH_MAX}
      data-chat-resize=""
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={release}
      onDoubleClick={props.onReset}
      onKeyDown={key}
      style={{
        position: "absolute",
        insetBlock: 0,
        insetInlineStart: 0,
        width: SIZE["hit-target-min"],
        cursor: "col-resize",
        touchAction: "none",
      }}
    />
  );
}
