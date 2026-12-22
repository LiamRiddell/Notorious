/**
 * @module
 * The board's start view in the page (#158, ADR-0088): the board rectangle a first visit shows.
 * Shown on any window, it is fitted with no margin and centered, its zoom clamped to the
 * canvas's limits; "Set start view" takes the rectangle on screen now.
 */
import { type Camera, clampZoom } from "@notorious/canvas";
import { MAX_COORDINATE, MAX_SIZE, type StartView } from "@notorious/protocol";
import type { Viewport } from "./cameraKeeper.ts";

/**
 * The camera that shows `rect` whole in `viewport`, centered, with no margin; null for an empty
 * viewport (a hidden window), where nothing can be fitted.
 */
export function cameraForStartView(rect: StartView, viewport: Viewport): Camera | null {
  if (viewport.width <= 0 || viewport.height <= 0) return null;
  const zoom = clampZoom(Math.min(viewport.width / rect.w, viewport.height / rect.h));
  return {
    x: rect.x + rect.w / 2 - viewport.width / zoom / 2,
    y: rect.y + rect.h / 2 - viewport.height / zoom / 2,
    zoom,
  };
}

/**
 * The board rectangle `camera` shows in `viewport`, kept inside what a start view may be; null
 * for an empty viewport or a camera that is not finite.
 */
export function visibleRect(camera: Camera, viewport: Viewport): StartView | null {
  const { x, y, zoom } = camera;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom) || zoom <= 0) {
    return null;
  }
  if (viewport.width <= 0 || viewport.height <= 0) return null;
  const size = (value: number) => Math.min(MAX_SIZE, Math.max(1, value));
  const place = (value: number) => Math.min(MAX_COORDINATE, Math.max(-MAX_COORDINATE, value));
  return {
    x: place(x),
    y: place(y),
    w: size(viewport.width / zoom),
    h: size(viewport.height / zoom),
  };
}
