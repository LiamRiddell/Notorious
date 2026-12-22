/**
 * @module
 * The board's minimap (#141, ADR-0094): every block of the board drawn by the canvas's
 * MinimapPainter into the minimap's own small canvas, inside the kit's Minimap glass frame (its
 * `nui-minimap` classes; the kit's own tiles are not used). The blocks are read once per change
 * to the board's shape, at most every MINIMAP_COALESCE_MS while an agent edits fast, and drawn
 * into a picture, a slice at a time on a large board; a camera frame only draws that picture in
 * place and the view's ring, without React, which keeps the `canvas.minimap.frame` budget.
 *
 * ```mermaid
 * flowchart LR
 *   PATCH["A patch that reshapes the board"] -->|"revision, at most every 250 ms"| ITEMS["minimapItems"]
 *   THEME["The theme changes"] --> ITEMS
 *   ITEMS --> PICTURE["painter.paint: whole, or a slice per idle moment"]
 *   CAMERA["A camera frame"] --> FRAME["painter.frame: picture and ring"]
 *   PICTURE --> FRAME
 * ```
 */
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import {
  type Camera,
  clampZoom,
  followContrast,
  MIN_VIEW_SIZE,
  type MinimapBlock,
  minimapItems,
  type MinimapLayout,
  MinimapPainter,
  type MinimapPeerView,
  pageSceneTheme,
  peerColor,
  peerViewAt,
  type Point,
  type Rect,
  rectOnMap,
  type SceneTheme,
} from "@notorious/canvas";
import { SIZE, SPACING } from "@notorious/ui";
import {
  type MapState,
  type MinimapControl,
  MinimapPointer,
  overviewLabel,
  visibleShare,
} from "./minimapGestures.ts";
import { useTranslate } from "./language.ts";
import { useBoardStore } from "./store/boardStore.ts";
import type { PageCall } from "./toolSlots.ts";

/**
 * Where the minimap reads the board's blocks, at the sizes they are drawn at, from: the board's
 * controller, or the Storybook harness's board.
 */
export interface MinimapSource {
  drawnBlocks(): readonly MinimapBlock[];
}

/**
 * The minimap's size in CSS pixels, its glass frame included: as wide as the zoom card it sits above
 * (`zoom-card-width` 238, the reference whiteboard's measured value) and tall enough for a 228 by
 * 160 map (ADR-0462).
 */
export const MINIMAP_SIZE = Object.freeze({ width: SIZE["zoom-card-width"], height: 170 });

/**
 * The frame's inset and border on each side, so the map inside it is this much smaller: the island's
 * `island-padding` and its 1 px edge (#1798).
 */
const FRAME_INSET = SPACING["island-padding"] + 1;

/**
 * The map inside the frame.
 */
export const MAP_SIZE = Object.freeze({
  width: MINIMAP_SIZE.width - FRAME_INSET * 2,
  height: MINIMAP_SIZE.height - FRAME_INSET * 2,
});

/**
 * The shortest time between two readings of the board's blocks while they keep changing.
 */
export const MINIMAP_COALESCE_MS = 250;

/**
 * What the minimap's last frames cost, for the budget probe: each frame's milliseconds, the
 * newest last, at most FRAME_LOG long.
 */
export const MINIMAP_FRAMES: number[] = [];

/**
 * How many frame costs are kept.
 */
const FRAME_LOG = 600;

/**
 * The part of the board on screen, at a camera with a usable zoom (100 per cent otherwise), kept
 * between 1% and 400%.
 */
export function viewOnBoard(camera: Camera, screen: { width: number; height: number }): Rect {
  const zoom = Number.isFinite(camera.zoom) && camera.zoom > 0 ? clampZoom(camera.zoom) : 1;
  return { x: camera.x, y: camera.y, w: screen.width / zoom, h: screen.height / zoom };
}

/**
 * How long to wait before reading the blocks again, `last` being when they were last read: none
 * when the last reading is old enough, else the rest of MINIMAP_COALESCE_MS.
 */
export function coalesceDelay(now: number, last: number): number {
  if (!Number.isFinite(now) || !Number.isFinite(last)) return 0;
  return Math.max(0, Math.min(MINIMAP_COALESCE_MS, last + MINIMAP_COALESCE_MS - now));
}

/**
 * Keeps the newest frame cost, dropping the oldest past FRAME_LOG.
 */
export function logFrame(ms: number, log: number[] = MINIMAP_FRAMES): void {
  if (!Number.isFinite(ms)) return;
  log.push(ms);
  if (log.length > FRAME_LOG) log.splice(0, log.length - FRAME_LOG);
}

/**
 * The view's ring on the map as text, "x y w h" in whole CSS pixels, or "" for none.
 */
export function ringText(ring: Rect | null): string {
  if (ring === null) return "";
  const values = [ring.x, ring.y, ring.w, ring.h];
  return values.every(Number.isFinite) ? values.map((value) => Math.round(value)).join(" ") : "";
}

/**
 * Reads the scene's colors from the page's tokens.
 */
function pageTheme(): SceneTheme {
  const style = getComputedStyle(document.documentElement);
  return pageSceneTheme((token) => style.getPropertyValue(token));
}

/**
 * Calls `changed` when the page's theme changes: Windows' light or dark, high contrast or more
 * contrast (#230), or the one chosen in Settings (the root's `data-theme`). Returns the function
 * that stops following.
 */
function followTheme(changed: () => void): () => void {
  const colors = typeof matchMedia === "function"
    ? matchMedia("(prefers-color-scheme: dark)")
    : null;
  colors?.addEventListener("change", changed);
  const watch = typeof MutationObserver === "function" ? new MutationObserver(changed) : null;
  watch?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  const stopContrast = followContrast(changed);
  return () => {
    colors?.removeEventListener("change", changed);
    watch?.disconnect();
    stopContrast();
  };
}

/**
 * Runs `work` when the page is idle, or soon; returns the function that cancels it.
 */
function whenIdle(work: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(work, { timeout: 100 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(work, 16);
  return () => clearTimeout(handle);
}

/**
 * Keeps one minimap's painter fed: the blocks on each change (coalesced), the theme, and a frame
 * for each camera change, until stopped.
 */
class MinimapFeed implements MapState {
  readonly #painter: MinimapPainter;
  readonly #canvas: HTMLCanvasElement;
  readonly #holder: HTMLElement;
  #label = "";
  readonly #source: MinimapSource;
  readonly #surface: RefObject<HTMLDivElement | null>;
  #theme: SceneTheme;
  #lastRead = Number.NEGATIVE_INFINITY;
  #readTimer: ReturnType<typeof setTimeout> | null = null;
  #cancelIdle: (() => void) | null = null;
  #stopped = false;

  constructor(
    holder: HTMLElement,
    canvas: HTMLCanvasElement,
    source: MinimapSource,
    surface: RefObject<HTMLDivElement | null>,
  ) {
    this.#theme = pageTheme();
    this.#holder = holder;
    this.#canvas = canvas;
    this.#source = source;
    this.#surface = surface;
    this.#painter = new MinimapPainter(canvas, this.#theme, MAP_SIZE, devicePixelRatio);
  }

  /**
   * The blocks changed: they are read now, or once MINIMAP_COALESCE_MS has passed since the last
   * reading.
   */
  blocksChanged(): void {
    if (this.#stopped || this.#readTimer !== null) return;
    const wait = coalesceDelay(performance.now(), this.#lastRead);
    if (wait === 0) {
      this.#read();
      return;
    }
    this.#readTimer = setTimeout(() => {
      this.#readTimer = null;
      this.#read();
    }, wait);
  }

  /**
   * The theme changed: the blocks are read again in its colors.
   */
  themeChanged(): void {
    this.#theme = pageTheme();
    this.#painter.setTheme(this.#theme);
    this.#lastRead = Number.NEGATIVE_INFINITY;
    this.blocksChanged();
  }

  /**
   * The camera now.
   */
  camera(): Camera | null {
    return useBoardStore.getState().camera;
  }

  /**
   * The board's screen size.
   */
  screen(): { readonly width: number; readonly height: number } {
    const surface = this.#surface.current;
    return { width: surface?.clientWidth ?? 0, height: surface?.clientHeight ?? 0 };
  }

  /**
   * The part of the board on screen now, or null before the first camera.
   */
  view(): Rect | null {
    const camera = this.camera();
    return camera === null ? null : viewOnBoard(camera, this.screen());
  }

  /**
   * How the board maps into the map now.
   */
  layout(): MinimapLayout | null {
    return this.#painter.layout(this.view());
  }

  /**
   * The view's ring on the map now.
   */
  ring(): Rect | null {
    const view = this.view();
    return view === null ? null : rectOnMap(this.#painter.layout(view), view, MIN_VIEW_SIZE);
  }

  /**
   * Everyone else's view, from the board's presence, each in their session's color (#152).
   */
  peerViews(): readonly MinimapPeerView[] {
    return useBoardStore.getState().peers.flatMap((peer) =>
      peer.view === undefined ? [] : [{
        session: peer.session,
        rect: peer.view,
        color: peerColor(this.#theme, peer.session),
        agent: peer.kind === "agent",
      }]
    );
  }

  /**
   * The collaborator's view under a map point, on the board, or null (#152).
   */
  peerViewAt(point: Point): Rect | null {
    const layout = this.layout();
    if (layout === null) return null;
    return peerViewAt(layout, this.peerViews(), point)?.rect ?? null;
  }

  /**
   * Draws a frame for the camera now.
   */
  frame(): void {
    if (this.#stopped) return;
    const view = this.view();
    const peers = this.peerViews();
    logFrame(this.#painter.frame(view, peers));
    // The map's name says how much of the board is in view, written only when it changes.
    const label = overviewLabel(visibleShare(view, this.#painter.extent));
    if (label !== this.#label) {
      this.#label = label;
      this.#holder.setAttribute("aria-label", label);
    }
    // Where the ring is and whether a picture is still being drawn, for stories and the probe.
    this.#canvas.dataset["drawing"] = String(this.#painter.drawing);
    this.#canvas.dataset["view"] = ringText(this.ring());
    this.#canvas.dataset["peers"] = peers.map((peer) => peer.session).join(" ");
  }

  /**
   * Stops every timer; the painter draws nothing more.
   */
  stop(): void {
    this.#stopped = true;
    if (this.#readTimer !== null) clearTimeout(this.#readTimer);
    this.#cancelIdle?.();
  }

  /**
   * Reads the blocks and starts their picture: drawn at once on a small board, in idle moments
   * on a large one, the last picture on show meanwhile.
   */
  #read(): void {
    if (this.#stopped) return;
    this.#lastRead = performance.now();
    this.#painter.resize(MAP_SIZE, devicePixelRatio);
    this.#painter.setBlocks(minimapItems(this.#source.drawnBlocks(), this.#theme));
    this.#cancelIdle?.();
    this.#cancelIdle = null;
    this.#canvas.dataset["drawing"] = "true";
    if (this.#painter.paint()) {
      this.frame();
      return;
    }
    const step = () => {
      this.#cancelIdle = null;
      if (this.#stopped) return;
      if (this.#painter.paint()) this.frame();
      else this.#cancelIdle = whenIdle(step);
    };
    this.#cancelIdle = whenIdle(step);
  }
}

/**
 * The minimap of the board on screen, drawn in the zoom card's `map` slot (ADR-0076), which
 * places it above the card and registers the two with the board's insets together.
 */
export function BoardMinimap(
  props: {
    /**
     * Where the board's blocks are read from (the board's controller), once per revision.
     */
    readonly source: MinimapSource | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly revision: number;
    /**
     * What a drag and the wheel move the view with (#146), or null for a map that only shows.
     */
    readonly control?: MinimapControl | null;
    /**
     * Runs a view command: a click's `app.view.center_on`, and the keys'.
     */
    readonly run?: (call: PageCall) => void;
  },
): ReactNode {
  const { source, revision, surface } = props;
  const translate = useTranslate();
  const control = props.control ?? null;
  const run = props.run ?? null;
  const interactive = control !== null && run !== null;
  // The latest control and runner, read at each gesture, so a new one keeps the same feed.
  const latest = useRef({ control, run });
  latest.current = { control, run };
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const feed = useRef<MinimapFeed | null>(null);
  // One feed per source: it follows the theme and draws a frame for every camera change.
  useEffect(() => {
    const element = canvas.current;
    const frame = holder.current;
    if (source === null || element === null || frame === null) return;
    const fed = new MinimapFeed(frame, element, source, surface);
    feed.current = fed;
    const pointer = !interactive ? null : new MinimapPointer(frame, fed, {
      setCamera: (camera) => latest.current.control?.setCamera(camera),
      zoomAround: (point, factor, smooth) =>
        latest.current.control?.zoomAround(point, factor, smooth),
    }, (call) => latest.current.run?.(call));
    const stopTheme = followTheme(() => fed.themeChanged());
    // A frame for every camera change, and for everyone else's views changing (#152).
    const stopCamera = useBoardStore.subscribe((state, previous) => {
      if (state.camera !== previous.camera || state.peers !== previous.peers) fed.frame();
    });
    fed.blocksChanged();
    return () => {
      pointer?.detach();
      stopCamera();
      stopTheme();
      fed.stop();
      feed.current = null;
    };
  }, [source, surface, interactive]);
  // A patch that reshaped the board.
  useEffect(() => {
    feed.current?.blocksChanged();
  }, [revision]);
  return (
    <div
      ref={holder}
      className="nui-minimap pointer-events-auto"
      style={{ width: MINIMAP_SIZE.width, height: MINIMAP_SIZE.height, touchAction: "none" }}
      data-board-minimap=""
      data-revision={revision}
      {...(!interactive ? { role: "img" } : {
        role: "application",
        tabIndex: 0,
        "aria-roledescription": translate("map.role"),
      })}
      aria-label={translate("map.overview")}
    >
      <div className="nui-minimap__map">
        <canvas
          ref={canvas}
          style={{ width: MAP_SIZE.width, height: MAP_SIZE.height, display: "block" }}
        />
      </div>
    </div>
  );
}
