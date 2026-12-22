/**
 * @module
 * The look of the chat's one host element in each shape (agent chat step 4, section 4): where it
 * sits, how it pads what is inside it, and what its backplate and its composer slot look like. Every
 * value is a token read as a CSS variable, so both themes, density and the mirrored language follow
 * without a line here, and every number is the placement's own (`chatGeometry.ts`). The host is one
 * element across the shapes, so only these styles change when the shape does.
 */
import type { CSSProperties } from "react";
import type { ChatRect } from "./chatGeometry.ts";
import type { ChatShape } from "./chatShape.ts";
import { FULL_SCREEN_COLUMN, FULL_SCREEN_PADDING } from "./fullScreenView.ts";

/**
 * The docked column's island, in the same shell as every docked panel (`dockedPanel.tsx`, design
 * specification 4.7): the same radius, material, hairline edge and shadow, `chrome-inset` in from
 * the window's end and foot. The column stands the window's full height beside the title bar
 * (ADR-0631), so its top is the window's top: the island keeps `chrome-inset` from it as it does
 * from the other edges, or clears the caption buttons the page draws over it
 * (`--window-caption-clear`, set by the title bar while they float over the column), whichever is
 * more. The column's reserved rectangle and the board's end strip do not change; the island is
 * drawn inside it, by the host's padding and the backplate's insets.
 */
export function islandTop(): string {
  return "max(var(--chrome-inset), var(--window-caption-clear, var(--chrome-inset)))";
}

/**
 * The island's foot, `chrome-inset` above the window's foot. The zoom stack that stops a docked
 * panel is in the board's column, not in the chat's, so nothing in the chat's column needs the
 * room: the chat is the one member of the family that keeps the full height, on purpose, because it
 * is the main place of work and its messages and approval card need the room (open question 63).
 */
export const ISLAND_BOTTOM = "var(--chrome-inset)";

/**
 * The island's inset from the window's end.
 */
export const ISLAND_END = "var(--chrome-inset)";

/**
 * Where the host sits and how it is laid out in `shape`: a rectangle in the window's pixels, drawn
 * by `left` and `top`, so it needs no measure and holds still while the content changes. Not drawn
 * (`display: none`) for no rectangle, so the composer stays in the page for the next shape.
 */
export function hostStyle(
  shape: ChatShape,
  rect: ChatRect | null,
  shown: boolean,
): CSSProperties {
  const base: CSSProperties = {
    position: "absolute",
    display: rect === null || !shown ? "none" : "flex",
    flexDirection: "column",
    boxSizing: "border-box",
    pointerEvents: "auto",
    isolation: "isolate",
    margin: 0,
    color: "var(--foreground)",
  };
  // Not drawn: the base keeps the composer in the page. Drawn: the rectangle in window pixels.
  if (rect === null) return base;
  const placed: CSSProperties = {
    ...base,
    left: rect.x,
    top: rect.y,
    width: rect.w,
    height: rect.h,
  };
  if (shape === "fullScreen") return { ...placed, padding: FULL_SCREEN_PADDING };
  // The column keeps its reserved rectangle; its padding leaves room for the island inside it.
  if (shape === "docked") {
    return {
      ...placed,
      paddingBlockStart: islandTop(),
      paddingBlockEnd: ISLAND_BOTTOM,
      paddingInlineEnd: ISLAND_END,
    };
  }
  return placed;
}

/**
 * The backplate that fills the host: glass on the floating panel, an island of the same material on
 * the column (the shell of every docked panel, with no blur since only the uniform window ground is
 * under it), the ground under full screen, and nothing under the bar, which is its composer's own
 * card.
 */
export function backplateStyle(shape: ChatShape): CSSProperties {
  const fill: CSSProperties = {
    position: "absolute",
    inset: 0,
    pointerEvents: "none",
    zIndex: "var(--z-canvas)",
  };
  // The panel and the island are the same glass; only their radius and place differ.
  if (shape === "floating") {
    return {
      ...fill,
      background: "var(--material-float-fill)",
      backdropFilter: "blur(var(--material-float-blur)) saturate(var(--material-float-saturate))",
      WebkitBackdropFilter:
        "blur(var(--material-float-blur)) saturate(var(--material-float-saturate))",
      borderRadius: "var(--radius-panel-large)",
      boxShadow: "var(--shadow-float)",
    };
  }
  if (shape === "docked") {
    return {
      ...fill,
      inset: undefined,
      insetBlockStart: islandTop(),
      insetBlockEnd: ISLAND_BOTTOM,
      insetInlineStart: 0,
      insetInlineEnd: ISLAND_END,
      background: "var(--material-float-fill)",
      // A hairline transparent border, as the kit's floating surfaces have: a contrast theme paints it,
      // so the island keeps an edge where the shadow and the fill are dropped.
      border: "var(--stroke-hairline) solid transparent",
      borderRadius: "var(--radius-island)",
      boxShadow: "var(--shadow-float)",
    };
  }
  if (shape === "fullScreen") return { ...fill, background: "var(--background)" };
  return { ...fill, background: "transparent" };
}

/**
 * The composer's slot at the host's foot: the full width in the bar, the panel and the column, and
 * full screen's centered column, which is a style so the composer is never wrapped again.
 */
export function composerSlotStyle(shape: ChatShape): CSSProperties {
  const slot: CSSProperties = {
    position: "relative",
    zIndex: "var(--z-local-raise)",
    flex: "0 0 auto",
  };
  if (shape === "fullScreen") return { ...slot, ...FULL_SCREEN_COLUMN };
  if (shape === "floating") return { ...slot, margin: "0 var(--space-2) var(--space-2)" };
  if (shape === "docked") return { ...slot, margin: "0 var(--space-4) var(--space-4)" };
  return slot;
}

/**
 * The content area's wrapper: the space between the pills and the composer, which keeps the height
 * the host gives it, and in full screen sits in the same centered column as the composer.
 */
export function contentStyle(shape: ChatShape): CSSProperties {
  const content: CSSProperties = {
    display: "flex",
    flexDirection: "column",
    flex: "1 1 auto",
    minHeight: 0,
    position: "relative",
    zIndex: "var(--z-local-raise)",
  };
  return shape === "fullScreen" ? { ...content, ...FULL_SCREEN_COLUMN } : content;
}

/**
 * Where the title row sits across the top: `space-4` from the top and the sides on the panel and the
 * column, `space-6` from the corners in full screen. `space-4` is where the messages start, so the
 * title lines up with them, and it leaves the buttons' rounded group concentric with the floating
 * panel's own corner (`radius-panel-large` less `space-4` is the group's `radius-island-item`). The
 * first message starts below the row (`chat-header-height`).
 */
export function pillsStyle(shape: ChatShape): CSSProperties {
  const inset = shape === "fullScreen" ? "var(--space-6)" : "var(--space-4)";
  // In the column the row sits inside the island: margins move it below the island's top and in
  // from its end inset, so the insets stay the one `inset` on every shape.
  const docked = shape === "docked";
  return {
    position: "absolute",
    insetBlockStart: inset,
    insetInline: inset,
    marginBlockStart: docked ? islandTop() : undefined,
    marginInlineEnd: docked ? ISLAND_END : undefined,
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "var(--space-3)",
    // Above the content, which spans the whole panel and would take every press meant for a pill.
    zIndex: "var(--z-float)",
    pointerEvents: "none",
  };
}

/**
 * How far down the content starts, clear of the title row: `chat-header-height` on the panel and
 * the column, and `space-2` more in full screen, whose row sits further from the corner.
 */
export function contentInsetStart(shape: ChatShape): string {
  return shape === "fullScreen"
    ? "calc(var(--chat-header-height) + var(--space-2))"
    : "var(--chat-header-height)";
}
