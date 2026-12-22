/**
 * @module
 * The board's end strip as the page draws it (agent chat step 3, docs/features/agent-chat.md
 * sections 7.6 and 15): the ports `EndStrip` (`@notorious/canvas`) asks of the board and the
 * window. The strip hides the card's end edge by `clip-path`, which moves on the compositor and
 * never resizes the renderer; the window's layout takes the real width once, through the board's
 * own window dock port, and the renderer resizes once to it. The camera is the scene's.
 *
 * ```mermaid
 * flowchart LR
 *   HOST["BoardPartHost.reserveEnd"] --> STRIP["EndStrip (canvas)"]
 *   STRIP -->|"clip(pixels, ms)"| CARD["The board card: clip-path"]
 *   STRIP -->|"commit(width)"| DOCK["Window dock port: one layout change"]
 *   DOCK --> RESIZE["Renderer resizes once"]
 *   RESIZE -->|"whenResized"| STRIP
 *   STRIP -->|"glide, setCamera"| SCENE["BoardScene"]
 * ```
 */
import {
  type Camera,
  type ChatSeams,
  type EndFocus,
  EndStrip,
  type EndStripPorts,
  type Rect,
} from "@notorious/canvas";
import { DURATION, motionPolicy } from "@notorious/ui/motion";
import type { BoardPartHost } from "./plugins/pagePlugin.ts";
import { type WindowDockPort, windowDockPort } from "./windowDock.ts";

/**
 * How long the layout is waited for to resize the renderer before the move goes on without it,
 * in milliseconds: a screen that is hidden or has no size never resizes.
 */
export const RESIZE_WAIT_MS = 250;

/**
 * What the strip reads of the scene.
 */
export interface EndStripScene {
  readonly camera: Camera;
  readonly viewport: { readonly width: number; readonly height: number };
  glideTo(camera: Camera, duration?: number): void;
  setCamera(camera: Camera): void;
  readonly chat?: { readonly gliding: boolean };
  placeOf(id: string): Rect | undefined;
  blocksMeeting(area: Rect): readonly Rect[];
}

/**
 * What the strip needs of the board's owner.
 */
export interface EndStripDeps {
  scene(): EndStripScene | null;
  selection(): readonly string[];
  /**
   * The board's card, which the clip hides the end of, or null before it is drawn.
   */
  card(): HTMLElement | null;
  /**
   * The strip's own reservation in the window dock.
   */
  dock: WindowDockPort;
  /**
   * Answers when the renderer next resizes, or after `RESIZE_WAIT_MS`.
   */
  whenResized(): Promise<void>;
  rtl(): boolean;
}

/**
 * The bounds of `rects`, or null for none.
 */
export function boundsOfRects(rects: readonly Rect[]): Rect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const rect of rects) {
    if (![rect.x, rect.y, rect.w, rect.h].every(Number.isFinite)) continue;
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.w);
    bottom = Math.max(bottom, rect.y + rect.h);
  }
  return left > right ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * What the refit keeps in view: the bounds of the selection where it is drawn and the bounds of
 * the blocks on screen. An id the board does not draw adds nothing.
 */
export function focusOf(scene: EndStripScene, selection: readonly string[]): EndFocus {
  const picked: Rect[] = [];
  for (const id of selection) {
    const rect = scene.placeOf(id);
    if (rect !== undefined) picked.push(rect);
  }
  const { camera, viewport } = scene;
  const view: Rect = {
    x: camera.x,
    y: camera.y,
    w: viewport.width / camera.zoom,
    h: viewport.height / camera.zoom,
  };
  return { selection: boundsOfRects(picked), content: boundsOfRects(scene.blocksMeeting(view)) };
}

/**
 * The `clip-path` that hides `pixels` of a card at its end edge: the right in a left to right
 * language, the left in a right to left one. No pixels shows the whole card.
 */
export function clipPathOf(pixels: number, rtl: boolean): string {
  const hidden = Number.isFinite(pixels) && pixels > 0 ? pixels : 0;
  return rtl ? `inset(0px 0px 0px ${hidden}px)` : `inset(0px ${hidden}px 0px 0px)`;
}

/**
 * Hides `pixels` of `card` at its end edge by clip, eased over `ms` on `ease-in-out-sharp` from
 * what is hidden now, or shows the whole card with null. The card is never resized by it.
 */
export function clipCard(
  card: HTMLElement,
  pixels: number | null,
  ms: number,
  rtl: boolean,
): void {
  const style = card.style;
  if (pixels === null) {
    style.transition = "";
    style.clipPath = "";
    return;
  }
  const settled = !(ms > 0);
  if (style.clipPath === "") {
    // A transition runs from a value that is written down: the whole card.
    style.transition = "";
    style.clipPath = clipPathOf(0, rtl);
    if (!settled) card.getBoundingClientRect();
  }
  style.transition = settled ? "" : `clip-path ${ms}ms var(--ease-in-out-sharp)`;
  style.clipPath = clipPathOf(pixels, rtl);
}

/**
 * The ports the strip runs on, over the board and the window as the page has them.
 */
export function endStripPorts(deps: EndStripDeps): EndStripPorts {
  return {
    size: () => {
      const size = deps.scene()?.viewport;
      return size === undefined || !Number.isFinite(size.width) || !Number.isFinite(size.height) ||
          !(size.width > 0) || !(size.height > 0)
        ? null
        : size;
    },
    camera: () => deps.scene()?.camera ?? null,
    focus: () => {
      const scene = deps.scene();
      return scene === null ? { selection: null, content: null } : focusOf(scene, deps.selection());
    },
    gliding: () => deps.scene()?.chat?.gliding ?? false,
    glide: (camera, ms) => deps.scene()?.glideTo(camera, ms),
    setCamera: (camera) => deps.scene()?.setCamera(camera),
    clip: (pixels, ms) => {
      const card = deps.card();
      if (card !== null) clipCard(card, pixels, ms, deps.rtl());
    },
    commit: async (width) => {
      // The wait starts before the layout changes, so the resize is never missed.
      const resized = deps.whenResized();
      let taken = 0;
      if (width === null) deps.dock.release();
      else taken = deps.dock.reserve(width);
      await resized;
      return taken;
    },
    motion: () => ({
      reduced: motionPolicy.reduced(),
      clipMs: DURATION["duration-base"],
      glideMs: DURATION["duration-slow"],
    }),
    rtl: deps.rtl,
    later: (run, ms) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    failed: (error) => reportError(error),
  };
}

/**
 * What the board's chat seams read of the board that opened them.
 */
export interface BoardEndStripDeps {
  /**
   * The scene, or null before it is drawn and after it is gone.
   */
  scene(): (EndStripScene & { readonly chat: Pick<ChatSeams, "highlight"> }) | null;
  selection(): readonly string[];
  /**
   * The element the board is drawn in.
   */
  host(): HTMLElement | null;
}

/**
 * The agent chat's seams of one open board, as the board part host offers them: the end strip,
 * which it makes when first asked for, the renderer's resize that the strip waits for, and the
 * highlight (`halo`).
 */
export class BoardEndStrip {
  readonly #deps: BoardEndStripDeps;
  #strip: EndStrip | null = null;
  #waiters: (() => void)[] = [];
  #owner: string | null = null;
  #closed = false;

  constructor(deps: BoardEndStripDeps) {
    this.#deps = deps;
  }

  /**
   * The members of the board part host that the chat uses (`BoardPartHost`).
   */
  host(): Pick<BoardPartHost, "halo" | "reserveEnd" | "releaseEnd"> {
    return {
      halo: (ids, tone) => this.#deps.scene()?.chat.highlight(ids, tone) ?? false,
      reserveEnd: (width, options) => {
        const owner = options?.owner ?? null;
        if (this.#closed || this.#heldByOther(owner)) return false;
        const accepted = this.#own().reserve(width, options);
        if (accepted) this.#owner = owner;
        return accepted;
      },
      releaseEnd: (options) => {
        if (this.#closed || this.#heldByOther(options?.owner ?? null)) return false;
        const accepted = this.#own().release(options);
        if (accepted) this.#owner = null;
        return accepted;
      },
    };
  }

  /**
   * The renderer resized: whatever waited for it goes on, in this frame.
   */
  resized(): void {
    const waiting = this.#waiters;
    this.#waiters = [];
    for (const waiter of waiting) waiter();
  }

  /**
   * The board is closing: the strip ends, gives the room back and refuses what comes after.
   */
  close(): void {
    this.#closed = true;
    this.#strip?.close();
  }

  /**
   * Whether another owner than `owner` holds the strip.
   */
  #heldByOther(owner: string | null): boolean {
    // An owner whose request ended with nothing held (the window granted no room) holds nothing.
    const holds = this.#strip !== null && (this.#strip.held > 0 || !this.#strip.idle);
    return this.#owner !== null && holds && owner !== this.#owner;
  }

  /**
   * The strip, made on first use.
   */
  #own(): EndStrip {
    this.#strip ??= new EndStrip(endStripPorts({
      scene: this.#deps.scene,
      selection: this.#deps.selection,
      card: () => this.#deps.host()?.closest<HTMLElement>(".nui-lifted") ?? null,
      dock: windowDockPort("board.end-strip"),
      whenResized: () => this.#nextResize(),
      rtl: () => document.documentElement.dir === "rtl",
    }));
    return this.#strip;
  }

  /**
   * Answers at the renderer's next resize, or after RESIZE_WAIT_MS when it never comes.
   */
  #nextResize(): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, RESIZE_WAIT_MS);
      this.#waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}
