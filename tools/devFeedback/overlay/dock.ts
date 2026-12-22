/// <reference lib="dom" />
/**
 * @module
 * The dock of the overlay (ADR-0562, ADR-0566, ADR-0618): what is kept of its open state and width,
 * the width limits the keyboard and the pointer resize within, and the push that makes room for it
 * at the end side of the window. The surface itself is drawn by the kit views in `kit/`.
 */

/**
 * The key the dock's open state and width are kept under in local storage.
 */
export const DOCK_KEY = "notorious.feedback.dock";

/**
 * The narrowest, widest and first width of the dock in pixels.
 */
export const DOCK_WIDTH = { min: 280, max: 640, initial: 360, step: 16 } as const;

/**
 * Keeps a width inside the dock's limits and, on a small window, leaves room for the page.
 */
export function clampWidth(width: number, viewportWidth: number): number {
  if (!Number.isFinite(width)) return DOCK_WIDTH.initial;
  const roomy = Math.max(DOCK_WIDTH.min, Math.floor(viewportWidth * 0.6));
  return Math.round(Math.min(Math.max(width, DOCK_WIDTH.min), Math.min(DOCK_WIDTH.max, roomy)));
}

/**
 * What is remembered of the dock.
 */
export interface DockState {
  open: boolean;
  width: number;
}

/**
 * Reads the remembered dock state; anything unreadable gives the first state, closed.
 */
export function readDockState(stored: string | null): DockState {
  const first: DockState = { open: false, width: DOCK_WIDTH.initial };
  if (stored === null) return first;
  try {
    const value: unknown = JSON.parse(stored);
    if (typeof value !== "object" || value === null) return first;
    const open: unknown = Reflect.get(value, "open");
    const width: unknown = Reflect.get(value, "width");
    return {
      open: open === true,
      width: typeof width === "number" && Number.isFinite(width)
        ? Math.min(Math.max(width, DOCK_WIDTH.min), DOCK_WIDTH.max)
        : DOCK_WIDTH.initial,
    };
  } catch (error) {
    // Text that is not JSON is dropped and the dock starts closed.
    if (!(error instanceof SyntaxError)) throw error;
    return first;
  }
}

/**
 * Writes to a storage and carries on when the browser refuses (a full or blocked storage): what is
 * kept is a convenience, so a refusal costs only the memory of it, never the tool.
 */
export function rememberSafely(
  storage: Pick<Storage, "setItem">,
  key: string,
  value: string,
): void {
  try {
    storage.setItem(key, value);
  } catch (error) {
    // Only the browser's own refusal is expected; anything else is a mistake of ours.
    if (!(error instanceof DOMException)) throw error;
  }
}

/**
 * Pushes the page's content aside by `width` pixels at the end side, or puts it back. The body's
 * margin shrinks the area the app lays out in, and layout containment makes the body the box its
 * fixed children (dialogs, toolbars) are placed in, so they center in the shrunk area. A resize
 * event tells canvases and charts to measure again, unless a drag in progress asks to wait.
 */
export function pushPage(
  document: Document,
  open: boolean,
  width: number,
  notify = true,
): void {
  const body = document.body;
  if (body === null) return;
  if (open) {
    body.style.setProperty("margin-inline-end", `${width}px`);
    body.style.setProperty("contain", "layout");
  } else {
    body.style.removeProperty("margin-inline-end");
    body.style.removeProperty("contain");
  }
  if (notify) document.defaultView?.dispatchEvent(new Event("resize"));
}
