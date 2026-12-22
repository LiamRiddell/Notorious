/**
 * @module
 * When the context toolbar shows and where (#178), outside React: the scene's selection
 * rectangle (once a frame, only when it changed), its gestures, the camera and the tool come in
 * here, and the toolbar's element is moved and shown by writing its style directly, so a pan or
 * a zoom never draws React and the bar does no layout work while the view moves. As in the
 * reference whiteboard, it hides at once when a drag, a resize, a marquee, a connector, a pan, a
 * zoom or a camera glide starts, and comes back 150 ms after the last of them, placed once, fading
 * in over 100 ms (instantly with reduced motion). A change to the selection while nothing moves
 * (someone else moving the block, text growing) places it again on that frame. It shows only for
 * the local person's selection with the select tool. Holding Shift alone hides it until Shift comes
 * up (#101, `shiftPeek.ts`). With the device set to show it only from the keyboard (#101), it stays
 * away until the keyboard goes to it, and goes again when the selection changes.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Hidden
 *   Hidden --> Shown: a selection on screen, nothing moving, select tool
 *   Shown --> Shown: the selection moved without the camera, placed again
 *   Shown --> Hidden: a gesture or camera move starts, the selection empties or leaves the screen
 *   Hidden --> Settling: the last gesture or camera move ended
 *   Settling --> Shown: 150 ms later, placed once, fading in
 *   Settling --> Hidden: another starts
 * ```
 */
import type { Point, Rect, SceneGesture, Tool } from "@notorious/canvas";
import { snapPointToDevicePixels, SPACING } from "@notorious/ui";
import { type CanvasInsets, safeArea } from "./canvasInsets.ts";
import {
  ANCHOR_CLEARANCE,
  ANCHOR_GROWTH,
  placeToolbar,
  TOOLBAR_GAP,
  type ToolbarSide,
} from "./toolbarPlacement.ts";
import { DURATION, EASING, SCALE } from "@notorious/ui/motion";

/**
 * How long after the last gesture or camera move the toolbar comes back, in milliseconds:
 * `duration-settle`, a hold that reduced motion keeps.
 */
export const SETTLE_MS: number = DURATION["duration-settle"];

/**
 * How the toolbar enters (#1794, design specification 4.4.1): from `scale-menu-enter` and
 * `space-1` away from its anchor, fading in over `duration-slow` on `ease-out-expo`.
 */
export const ENTER_MS: number = DURATION["duration-slow"];

/**
 * How the toolbar leaves on a drag, a pan, a zoom, a cleared selection or a right-click menu: a fade
 * over `duration-swap` on `ease-exit`, once, then hidden through the rest of the gesture.
 */
export const EXIT_MS: number = DURATION["duration-swap"];

/**
 * How the toolbar moves when the selection moves while it shows (#1794): it glides from where it was
 * to where it goes over `duration-base` on `ease-out-soft`, and jumps under reduced motion.
 */
export const GLIDE_MS: number = DURATION["duration-base"];

/**
 * The most other blocks the toolbar weighs when it chooses a side.
 */
export const MAX_NEIGHBORS = 32;

/**
 * What the presenter needs from the board around it.
 */
export interface ToolbarHost {
  /**
   * The canvas's size in pixels, read without a layout.
   */
  viewport(): { readonly width: number; readonly height: number };
  /**
   * The rectangles on the canvas of up to MAX_NEIGHBORS cards other than the selection that meet
   * `area`, for the toolbar to cover as few as it can.
   */
  neighbors(area: Rect): readonly Rect[];
  /**
   * The canvas's top left corner in the window, to bring the caret's line onto the canvas. Read
   * only when the toolbar is placed.
   */
  origin(): Point;
  /**
   * Calls `callback` after `ms`, and answers the function that cancels it.
   */
  later(callback: () => void, ms: number): () => void;
  /**
   * The time now in milliseconds, as `performance.now()` reads it.
   */
  now(): number;
  /**
   * Whether the person asked for reduced motion.
   */
  reducedMotion(): boolean;
  /**
   * How much further from the selection the toolbar keeps, in pixels: TOUCH_CLEARANCE while the
   * board is used with a finger (#233). None when left out.
   */
  clearance?(): number;
}

/**
 * The parts of the toolbar's element the presenter writes.
 */
export interface ToolbarElement {
  readonly style: { transform: string; visibility: string };
  setAttribute(name: string, value: string): void;
  animate?(keyframes: Keyframe[], options: number | KeyframeAnimationOptions): unknown;
}

/**
 * What a popup of the bar is placed against (#70), in canvas pixels.
 */
export interface PopupFrame {
  readonly safe: Rect;
  readonly bar: Rect;
  readonly side: ToolbarSide | null;
  readonly origin: Point;
}

/**
 * The toolbar as tests and the story harness read it.
 */
export interface ToolbarState {
  readonly visible: boolean;
  /**
   * Where it was last placed on the canvas, with its size, or null before it was.
   */
  readonly rect: Rect | null;
  readonly side: ToolbarSide | null;
  /**
   * How many times it has been placed, and the longest one took, in milliseconds.
   */
  readonly placements: number;
  readonly longestPlacementMs: number;
  /**
   * How long the last placements took, oldest first, at most RECENT_PLACEMENTS of them: what the
   * performance probe averages against its budget.
   */
  readonly recentPlacementsMs: readonly number[];
  /**
   * How long placing and showing the toolbar has taken, all told, in milliseconds: what the
   * performance probe divides by the frames drawn against `canvas.context-toolbar.frame` (#94).
   */
  readonly workMs: number;
}

/**
 * How many placement times the presenter keeps.
 */
export const RECENT_PLACEMENTS = 120;

/**
 * The context toolbar's presenter for one board.
 */
export class ContextToolbarPresenter {
  readonly #host: ToolbarHost;
  readonly #insets: CanvasInsets;
  #element: ToolbarElement | null = null;
  #frame: Rect | null = null;
  #gesture: SceneGesture | null = null;
  #tool: Tool = "select";
  #size: { width: number; height: number } | null = null;
  /**
   * The caret's line of an edit, in the window's pixels, or null.
   */
  #caret: Rect | null = null;
  /**
   * Whether the camera moved within SETTLE_MS, and when it last did.
   */
  #settling = false;
  /**
   * Whether Shift held alone hides the toolbar now (#101).
   */
  #peeking = false;
  /**
   * Whether a right-click menu is open over the board: the bar steps aside for it (#1794).
   */
  #menu = false;
  #lastMove = 0;
  /**
   * Whether the toolbar shows only once the keyboard goes to it, and whether it has for this
   * selection (#101).
   */
  #keyboardOnly = false;
  #summoned = false;
  #cancelTimer: (() => void) | null = null;
  #shown = false;
  #side: ToolbarSide | null = null;
  /**
   * The selected blocks now, and those the side was chosen for: the side is kept only while
   * they are the same blocks, so a selection that leaves and comes back before the toolbar is
   * placed again (a click on the empty board and straight back, inside one frame), or a click on
   * the block already selected, keeps it from jumping to the other side at the next change.
   */
  #selected = "";
  #sideFor = "";
  #rect: Rect | null = null;
  #placements = 0;
  #longest = 0;
  readonly #recent: number[] = [];
  /**
   * How long every `#update` has taken, all told, in milliseconds.
   */
  #workMs = 0;
  readonly #roomListeners = new Set<() => void>();
  readonly #placedListeners = new Set<() => void>();
  readonly #dismissListeners = new Set<() => void>();
  readonly #requestListeners = new Set<(item: string) => void>();
  #room = Number.POSITIVE_INFINITY;
  readonly #stopInsets: () => void;

  constructor(host: ToolbarHost, insets: CanvasInsets) {
    this.#host = host;
    this.#insets = insets;
    this.#stopInsets = insets.subscribe(() => this.resized());
  }

  /**
   * The element the toolbar is drawn in, hidden until it has somewhere to be; null when it goes.
   */
  attach(element: ToolbarElement | null): void {
    this.#element = element;
    this.#shown = false;
    if (element === null) return;
    element.style.visibility = "hidden";
    element.setAttribute("data-visible", "false");
    this.#markSettling();
    this.#update(true);
  }

  /**
   * The toolbar's drawn size changed (its sections changed): placed again where it is shown.
   */
  sized(width: number, height: number): void {
    const usable = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
    const next = usable ? { width, height } : null;
    const same = next !== null && this.#size !== null && next.width === this.#size.width &&
      next.height === this.#size.height;
    if (same) return;
    this.#size = next;
    this.#update(!this.#shown);
  }

  /**
   * The selection's rectangle on the canvas, from the scene, or null for none on the board.
   */
  selectionFrame(frame: Rect | null): void {
    this.#frame = frame;
    this.#update(!this.#shown);
  }

  /**
   * A gesture started (hidden at once) or ended (back after SETTLE_MS).
   */
  gesture(kind: SceneGesture | null): void {
    this.#gesture = kind;
    if (kind !== null) {
      this.#hide();
      // A gesture on the board closes an open popup (#70); a pan moves it with the bar.
      if (kind !== "pan") this.#dismiss();
      return;
    }
    this.#settle();
  }

  /**
   * Shift held alone hides the toolbar, so the person sees what it covers, and its release shows
   * it again where it goes, fading in (#101). An open popup closes with it.
   */
  peek(hidden: boolean): void {
    if (this.#peeking === hidden) return;
    this.#peeking = hidden;
    if (hidden) {
      this.#hide();
      this.#dismiss();
      return;
    }
    this.#update(true);
  }

  /**
   * A right-click menu opened or closed over the board (#1794): the bar leaves while it is open,
   * so the menu never sits over a bar it hides, and comes back where it goes when it closes. A menu
   * opened from the bar's own More is not one of these.
   */
  menuOpen(open: boolean): void {
    if (this.#menu === open) return;
    this.#menu = open;
    this.#update(!open || !this.#shown);
  }

  /**
   * The camera moved: hidden at once, back SETTLE_MS after the last move. It comes back on the
   * side that fits the view it settled on, chosen afresh (#1386): the side it kept was chosen for
   * another view, at whatever frame the move started, so keeping it put the bar above the
   * selection on one run and below it on the next.
   */
  camera(): void {
    this.#lastMove = this.#host.now();
    this.#sideFor = "";
    if (this.#settling) return;
    this.#hide();
    this.#settle();
  }

  /**
   * The tool changed: the toolbar shows only with the select tool.
   */
  tool(tool: Tool): void {
    this.#tool = tool;
    this.#update(!this.#shown);
  }

  /**
   * The caret's line of an open edit, in the window's pixels, or null when no edit is open: the
   * toolbar never covers it.
   */
  editing(caret: Rect | null): void {
    this.#caret = caret;
    if (this.#shown) this.#update(false);
  }

  /**
   * The selection is now `ids`: other blocks than the side was chosen for choose it afresh.
   */
  selectionChanged(ids: readonly string[]): void {
    const selected = ids.join("\n");
    const changed = selected !== this.#selected;
    this.#selected = selected;
    // Other blocks, or none: an open popup no longer works on what it opened for (#70), and a
    // toolbar shown from the keyboard goes until the keyboard asks again.
    if (changed) {
      this.#dismiss();
      if (this.#summoned) {
        this.#summoned = false;
        this.#update(false);
      }
    }
  }

  /**
   * Whether the toolbar shows only once the keyboard goes to it (#101); off, it shows on every
   * selection as before.
   */
  keyboardOnly(only: boolean): void {
    if (this.#keyboardOnly === only) return;
    this.#keyboardOnly = only;
    this.#summoned = false;
    this.#update(!this.#shown);
  }

  /**
   * The keyboard goes to the toolbar (Ctrl+Enter): with the toolbar kept for the keyboard, it
   * shows now, at once, so its first control can take the keyboard.
   */
  summon(): void {
    if (!this.#keyboardOnly || this.#summoned) return;
    this.#summoned = true;
    this.#update(false);
  }

  /**
   * The canvas or the chrome over it changed size: the room the bar has is worked out again and
   * it is placed again where it is shown.
   */
  resized(): void {
    if (!this.#measureRoom()) return;
    if (this.#shown) this.#update(false);
  }

  /**
   * Works out the room the bar has from the canvas's size now and the chrome over it, and tells
   * the bar when it changed. False when the canvas is not measured yet, which leaves the room as it
   * was. The bar's room is read again each time it is placed, so a canvas that changed size with
   * no chrome registering (the chat docking beside it, a window resized) never leaves the bar fit
   * to the old width (#3135).
   */
  #measureRoom(): boolean {
    const viewport = this.#host.viewport();
    if (!(viewport.width > 0 && viewport.height > 0)) return false;
    const safe = safeArea(viewport, this.#insets.list());
    const room = Math.max(0, safe.w - TOOLBAR_GAP * 2);
    if (room !== this.#room) {
      this.#room = room;
      for (const listener of this.#roomListeners) listener();
    }
    return true;
  }

  /**
   * How wide the bar may be, in pixels: the safe area less its margins. Wider sections move into
   * More.
   */
  room = (): number => this.#room;

  /**
   * Hears the room change, for `useSyncExternalStore`.
   */
  subscribeRoom = (listener: () => void): () => void => {
    this.#roomListeners.add(listener);
    return () => this.#roomListeners.delete(listener);
  };

  /**
   * Hears the bar placed anew (shown, or moved where it shows), so an open popup is placed
   * against it again; answers the stop.
   */
  subscribePlaced = (listener: () => void): () => void => {
    this.#placedListeners.add(listener);
    return () => this.#placedListeners.delete(listener);
  };

  /**
   * Hears what closes an open popup: a gesture starting on the board, or other blocks selected
   * (or none); answers the stop.
   */
  subscribeDismiss = (listener: () => void): () => void => {
    this.#dismissListeners.add(listener);
    return () => this.#dismissListeners.delete(listener);
  };

  /**
   * Asks the bar to open the popup of its cell `item`, as a press on the cell would, from the
   * board (a press on a table's column name opens its Column menu, #1410). A cell the bar does
   * not draw yet opens once it does, while nothing else is opened first.
   */
  requestPopup(item: string): void {
    for (const listener of [...this.#requestListeners]) listener(item);
  }

  /**
   * Hears the board ask for a popup (`requestPopup`); answers the stop.
   */
  subscribeRequests = (listener: (item: string) => void): () => void => {
    this.#requestListeners.add(listener);
    return () => this.#requestListeners.delete(listener);
  };

  /**
   * What a popup of the bar is placed against, in canvas pixels: the safe area, the bar's
   * rectangle and its side of the selection, and the canvas's origin in the window; null while
   * the bar is hidden.
   */
  popupFrame(): PopupFrame | null {
    const bar = this.#rect;
    if (!this.#shown || bar === null) return null;
    const safe = safeArea(this.#host.viewport(), this.#insets.list());
    return { safe, bar, side: this.#side, origin: this.#host.origin() };
  }

  /**
   * The toolbar now.
   */
  state(): ToolbarState {
    return {
      visible: this.#shown,
      rect: this.#rect,
      side: this.#side,
      placements: this.#placements,
      longestPlacementMs: this.#longest,
      recentPlacementsMs: [...this.#recent],
      workMs: this.#workMs,
    };
  }

  /**
   * The board closed: nothing waits and nothing is heard.
   */
  close(): void {
    this.#cancelTimer?.();
    this.#cancelTimer = null;
    this.#stopInsets();
    this.#roomListeners.clear();
    this.#placedListeners.clear();
    this.#dismissListeners.clear();
    this.#requestListeners.clear();
    // Nothing will come back now, so nothing waits for it.
    this.#settling = false;
    this.#markSettling();
    this.#element = null;
  }

  /**
   * Waits SETTLE_MS from the last camera move or gesture end, then shows the toolbar again.
   */
  #settle(): void {
    this.#settling = true;
    this.#markSettling();
    this.#cancelTimer?.();
    const wait = (ms: number) => {
      this.#cancelTimer = this.#host.later(() => {
        // The camera may have moved again meanwhile: wait out the rest from its last move.
        const left = SETTLE_MS - (this.#host.now() - this.#lastMove);
        if (left > 0 && Number.isFinite(left)) return wait(left);
        this.#cancelTimer = null;
        this.#settling = false;
        this.#markSettling();
        this.#update(true);
      }, ms);
    };
    this.#lastMove = Math.max(this.#lastMove, this.#host.now());
    wait(SETTLE_MS);
  }

  /**
   * Says on the element whether the toolbar is waiting to come back (`data-settling`), so a story
   * can wait for it to be at rest before it checks the page: shown, it may still be fading in;
   * hidden, it may be about to.
   */
  #markSettling(): void {
    this.#element?.setAttribute("data-settling", this.#settling ? "true" : "false");
  }

  /**
   * Whether anything keeps the toolbar away now.
   */
  #held(): boolean {
    return this.#element === null || this.#frame === null || this.#size === null ||
      this.#gesture !== null || this.#settling || this.#peeking || this.#menu ||
      this.#tool !== "select" ||
      (this.#keyboardOnly && !this.#summoned);
  }

  /**
   * Shows the toolbar where it goes, fading in when `fade` and it was hidden, or hides it, the time
   * it takes added to the work the probe reads (#94).
   */
  #update(fade: boolean): void {
    const started = this.#host.now();
    this.#show(fade);
    const took = this.#host.now() - started;
    if (Number.isFinite(took) && took >= 0) this.#workMs += took;
  }

  /**
   * Shows the toolbar where it goes, as `#update` asks, or hides it.
   */
  #show(fade: boolean): void {
    if (this.#held()) {
      this.#hide();
      return;
    }
    const placement = this.#place();
    const element = this.#element;
    if (placement === null || element === null) {
      this.#hide();
      return;
    }
    // On whole device pixels, so the bar's edges and glyphs stay sharp (#1790).
    const at = snapPointToDevicePixels(placement);
    const from = element.style.transform;
    const to = `translate3d(${at.x}px, ${at.y}px, 0)`;
    element.style.transform = to;
    this.#glide(from, to);
    element.setAttribute("data-side", placement.side);
    // Shown now if it was hidden, faded in unless motion is reduced.
    if (!this.#shown) {
      this.#shown = true;
      element.style.visibility = "visible";
      element.setAttribute("data-visible", "true");
      if (fade && !this.#host.reducedMotion() && typeof element.animate === "function") {
        element.animate(enterFrames(placement.side), {
          duration: ENTER_MS,
          easing: EASING["ease-out-expo"],
        });
      }
    }
    // An open popup is placed again against the bar where it now is.
    for (const listener of this.#placedListeners) listener();
  }

  /**
   * Glides a shown bar from `from` to `to` (#1794): only when it was shown and moved, never under
   * reduced motion or on a page with no Web Animations.
   */
  #glide(from: string, to: string): void {
    const element = this.#element;
    if (!this.#shown || from === "" || from === to || element === null) return;
    if (this.#host.reducedMotion() || typeof element.animate !== "function") return;
    element.animate([{ transform: from }, { transform: to }], {
      duration: GLIDE_MS,
      easing: EASING["ease-out-soft"],
    });
  }

  /**
   * Tells every listener an open popup closes.
   */
  #dismiss(): void {
    for (const listener of this.#dismissListeners) listener();
  }

  /**
   * Works out where the toolbar goes now, timing it.
   */
  #place(): { side: ToolbarSide; x: number; y: number } | null {
    const frame = this.#frame;
    const size = this.#size;
    if (frame === null || size === null) return null;
    const started = this.#host.now();
    this.#measureRoom();
    // The other blocks it might cover: those beside the selection, as high as the bar reaches.
    const reach = ANCHOR_GROWTH + ANCHOR_CLEARANCE + size.height;
    const area = {
      x: frame.x - size.width / 2,
      y: frame.y - reach,
      w: frame.w + size.width,
      h: frame.h + reach * 2,
    };
    const placement = placeToolbar(frame, size, this.#host.viewport(), {
      chrome: this.#insets.list(),
      neighbors: this.#host.neighbors(area).slice(0, MAX_NEIGHBORS),
      keepClear: this.#caretOnCanvas(),
      clearance: this.#host.clearance?.() ?? 0,
    }, this.#sideFor === this.#selected ? this.#side : null);
    const took = this.#host.now() - started;
    this.#placements++;
    this.#longest = Math.max(this.#longest, took);
    this.#recent.push(took);
    if (this.#recent.length > RECENT_PLACEMENTS) this.#recent.shift();
    if (placement === null) return null;
    this.#side = placement.side;
    this.#sideFor = this.#selected;
    this.#rect = { x: placement.x, y: placement.y, w: size.width, h: size.height };
    return placement;
  }

  /**
   * The caret's line on the canvas, or null with no edit open.
   */
  #caretOnCanvas(): Rect | null {
    const caret = this.#caret;
    if (caret === null) return null;
    const origin = this.#host.origin();
    return { x: caret.x - origin.x, y: caret.y - origin.y, w: caret.w, h: caret.h };
  }

  /**
   * Hides the toolbar at once, with no fade.
   */
  #hide(): void {
    if (!this.#shown) return;
    this.#shown = false;
    const element = this.#element;
    if (element === null) return;
    // It stops taking presses at once and fades out once, unless motion is reduced.
    element.setAttribute("data-visible", "false");
    const hidden = () => {
      if (!this.#shown) element.style.visibility = "hidden";
    };
    if (this.#host.reducedMotion() || typeof element.animate !== "function") {
      hidden();
      return;
    }
    const exit = element.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: EXIT_MS,
      easing: EASING["ease-exit"],
    });
    if (!whenFinished(exit, hidden)) hidden();
  }
}

/**
 * The enter's frames: from `scale-menu-enter` and `space-1` further from the anchor (up for a bar
 * above it, down for one below), to where it goes. The individual `scale` and `translate`
 * properties compose with the transform that places it.
 */
export function enterFrames(side: ToolbarSide): Keyframe[] {
  const away = side === "below" ? SPACING["space-1"] : -SPACING["space-1"];
  return [
    { opacity: 0, scale: String(SCALE["scale-menu-enter"]), translate: `0 ${away}px` },
    { opacity: 1, scale: "1", translate: "0 0" },
  ];
}

/**
 * Runs `done` when `animation` finishes, through its `onfinish`; false for a value that is no
 * animation (a page with no Web Animations), which the caller then finishes at once.
 */
function whenFinished(animation: unknown, done: () => void): boolean {
  if (typeof animation !== "object" || animation === null || !("onfinish" in animation)) {
    return false;
  }
  return Reflect.set(animation, "onfinish", done);
}
