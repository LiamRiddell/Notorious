/**
 * @module
 * Registers a chrome part's rectangle over the canvas with the board's insets for as long as the
 * part is on screen, measured again whenever the part or the canvas changes size, so the
 * context toolbar keeps clear of it (canvasInsets.ts). A ResizeObserver reports the sizes, so a
 * pan or a zoom measures nothing. The page's direction is read at each measure, so a part placed
 * by its start or end registers the side it sits on, and a change of direction measures again
 * (the parts move to the other side without changing size).
 */
import { type RefObject, useEffect } from "react";
import { type CanvasInsets, type InsetEdge, physicalEdge, restingRect } from "./canvasInsets.ts";

/**
 * Keeps `part`'s rectangle, relative to `canvas`, registered under `id` along `edge` while
 * `present` (a part that draws nothing at times, as the minimap of an empty board).
 */
export function useCanvasInset(
  insets: CanvasInsets | null,
  id: string,
  edge: InsetEdge,
  part: RefObject<HTMLElement | null>,
  canvas: RefObject<HTMLElement | null>,
  present = true,
): void {
  useEffect(() => {
    const element = part.current;
    const surface = canvas.current;
    if (insets === null || element === null || surface === null) return;
    // Measured against the canvas, again whenever the part or the canvas changes size.
    const measure = () => {
      const box = element.getBoundingClientRect();
      const origin = surface.getBoundingClientRect();
      // A part sliding in or out is measured where it rests, never mid-motion: the resize
      // observer does not report a transform, so an early measure would stand until the next resize.
      const shift = new DOMMatrixReadOnly(getComputedStyle(element).transform);
      const rect = restingRect(
        { x: box.left - origin.left, y: box.top - origin.top, w: box.width, h: box.height },
        shift.e,
        shift.f,
      );
      const direction = getComputedStyle(surface).direction;
      insets.register(id, { rect, edge: physicalEdge(edge, direction) });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(surface);
    // A language written the other way flips the page's `dir` and moves the parts across.
    const flips = new MutationObserver(measure);
    flips.observe(surface.ownerDocument.documentElement, { attributeFilter: ["dir"] });
    measure();
    return () => {
      observer.disconnect();
      flips.disconnect();
      insets.register(id, null);
    };
  }, [insets, id, edge, part, canvas, present]);
}
