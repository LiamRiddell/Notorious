/**
 * @module
 * Where the docked panel sits while design mode is open (ADR-0647). Docked normally, the panel
 * squeezes the page by its width. In a window narrower than `NARROW_WINDOW` that would squeeze the
 * app under its own minimum and push the picked element out of sight, so during design the panel is
 * the narrowest the dock allows and floats over the page instead, on the side the element is not on.
 */
import { DOCK_WIDTH } from "./dock.ts";

/**
 * The window width below which design mode's panel floats over the page instead of pushing it.
 */
export const NARROW_WINDOW = 1000;

/**
 * Which edge the panel is on.
 */
export type DockSide = "end" | "start";

/**
 * What the layout of the panel is, and the part of the window it leaves to the page.
 */
export interface DockLayout {
  /**
   * True when the panel floats over the page instead of pushing it aside.
   */
  readonly overlay: boolean;
  readonly side: DockSide;
  /**
   * The panel's width in pixels.
   */
  readonly width: number;
  /**
   * The part of the window the page keeps: `left` is its start edge, `width` its end edge.
   */
  readonly area: { readonly left: number; readonly width: number; readonly height: number };
}

/**
 * What the layout depends on.
 */
export interface DockInput {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly open: boolean;
  /**
   * The width the person chose for the panel.
   */
  readonly width: number;
  /**
   * True while design mode is picking or has its view open.
   */
  readonly designing: boolean;
  /**
   * The horizontal center of the picked element in window pixels, or null before there is one.
   */
  readonly center: number | null;
  /**
   * The side the panel was on, which it keeps unless it would cover the element.
   */
  readonly side: DockSide;
}

/**
 * Works out the panel's layout. The side changes only when the element would be under the panel, so
 * it does not jump back and forth while the element moves; a number that is not finite counts as 0.
 */
export function dockLayout(input: DockInput): DockLayout {
  // Docked normally; in a narrow window under design the panel floats and picks a side.
  const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
  const viewWidth = finite(input.viewport.width);
  const height = finite(input.viewport.height);
  const narrow = input.open && input.designing && viewWidth < NARROW_WINDOW;
  const width = narrow ? DOCK_WIDTH.min : input.width;
  if (!input.open) {
    return { overlay: false, side: "end", width, area: { left: 0, width: viewWidth, height } };
  }
  if (!narrow) {
    return {
      overlay: false,
      side: "end",
      width,
      area: { left: 0, width: viewWidth - width, height },
    };
  }
  const center = input.center === null ? null : finite(input.center);
  const under = center !== null &&
    (input.side === "end" ? center >= viewWidth - width : center < width);
  const side: DockSide = under ? (input.side === "end" ? "start" : "end") : input.side;
  const area = side === "end"
    ? { left: 0, width: viewWidth - width, height }
    : { left: width, width: viewWidth, height };
  return { overlay: true, side, width, area };
}
