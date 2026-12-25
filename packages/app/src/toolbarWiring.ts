/**
 * @module
 * The wiring of the context toolbar and the keyboard's menu over a board's scene, shared by the
 * app's board controller and the Storybook harness so the stories run the path the app runs: the
 * presenter's host reads the scene only when it places the toolbar, and Shift F10 finds where
 * the menu opens from the selection's place on screen.
 */
import type { BoardScene, Point, Rect } from "@notorious/canvas";
import { motionPolicy } from "@notorious/ui/motion";
import { type CanvasInsets, safeArea } from "./canvasInsets.ts";
import type { ContextToolbarPresenter, ToolbarHost } from "./contextToolbarPresenter.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { TOUCH_CLEARANCE } from "./toolbarPlacement.ts";

/**
 * The parts of a scene the wiring reads.
 */
export type ToolbarScene = Pick<
  BoardScene,
  "viewport" | "neighborsOnScreen" | "selection" | "block" | "camera" | "pointerKind"
>;

/**
 * Calls `callback` once the next frame is laid out, and answers the function that cancels it. The
 * instances compose a new selection's sections in that frame (`KindInstances`), React draws them
 * before it is laid out, and an observer made in it hears after the ones made before it, so the
 * bar's own observer has told its size by then. The page's root is observed because it always has
 * a size to tell; nothing here reads a layout.
 */
function onceLaidOut(callback: () => void): () => void {
  let observer: ResizeObserver | null = null;
  const frame = requestAnimationFrame(() => {
    observer = new ResizeObserver(() => {
      observer?.disconnect();
      callback();
    });
    observer.observe(document.documentElement);
  });
  return () => {
    cancelAnimationFrame(frame);
    observer?.disconnect();
  };
}

/**
 * The presenter's host over a scene (null before it is made) drawn in `surface`.
 */
export function sceneToolbarHost(
  scene: () => ToolbarScene | null,
  surface: () => HTMLElement | null,
): ToolbarHost {
  return {
    viewport: () => scene()?.viewport ?? { width: 0, height: 0 },
    neighbors: (area) => scene()?.neighborsOnScreen(area) ?? [],
    origin: () => {
      const box = surface()?.getBoundingClientRect();
      return { x: box?.left ?? 0, y: box?.top ?? 0 };
    },
    later: (callback, ms) => {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    laidOut: onceLaidOut,
    now: () => performance.now(),
    reducedMotion: () => motionPolicy.reduced(),
    // A finger would cover a toolbar as close as a mouse's (#233).
    clearance: () => scene()?.pointerKind === "touch" ? TOUCH_CLEARANCE : 0,
  };
}

/**
 * The part of the selection on screen inside `safe`, in canvas pixels, or null when none of it
 * is. One pass, so a selection of 10,000 blocks needs nothing on the stack.
 */
export function visibleSelection(scene: ToolbarScene, safe: Rect): Rect | null {
  const camera = scene.camera;
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const id of scene.selection) {
    const block = scene.block(id);
    if (block === undefined) continue;
    left = Math.min(left, (block.x - camera.x) * camera.zoom);
    top = Math.min(top, (block.y - camera.y) * camera.zoom);
    right = Math.max(right, (block.x + block.w - camera.x) * camera.zoom);
    bottom = Math.max(bottom, (block.y + block.h - camera.y) * camera.zoom);
  }
  const x = Math.max(left, safe.x);
  const y = Math.max(top, safe.y);
  const w = Math.min(right, safe.x + safe.w) - x;
  const h = Math.min(bottom, safe.y + safe.h) - y;
  return [x, y, w, h].every(Number.isFinite) && w >= 0 && h >= 0 ? { x, y, w, h } : null;
}

/**
 * Where Shift F10 opens the menu, on the canvas, and which block it is for: the middle of the
 * part of the selection on screen; with nothing selected or none of it on screen, the board's
 * menu at the middle of the safe area.
 */
export function keyboardMenuPoint(
  scene: ToolbarScene,
  insets: CanvasInsets,
): { readonly at: Point; readonly block: string | undefined } {
  const safe = safeArea(scene.viewport, insets.list());
  const shown = scene.selection.length > 0 ? visibleSelection(scene, safe) : null;
  const area = shown ?? safe;
  const at = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
  return { at, block: shown === null ? undefined : scene.selection[0] };
}

/**
 * Tells `toolbar` when the board's right-click menu opens and closes (#1794), so the bar steps aside
 * while one is open; a menu opened from the bar's own More is not one. Answers the function that
 * stops hearing it.
 */
export function watchBoardMenu(toolbar: Pick<ContextToolbarPresenter, "menuOpen">): () => void {
  return useBoardStore.subscribe((state, before) => {
    if (state.menu === before.menu) return;
    toolbar.menuOpen(state.menu !== null && state.menu.fromMore !== true);
  });
}
