/**
 * @module
 * The picture a board shows while it opens (#160, ADR-0264), and the keeping of that picture.
 *
 * Showing: as the board opens, the page reads the board's cached preview from the core
 * (`app.board.preview.read`, in the look of the theme on screen) while it reads the camera the
 * board will open at, and puts the picture where that camera shows it, under the Loading pill and
 * over the empty canvas. The picture is a stand-in: it goes, fading over 150 ms, when the board's
 * first blocks are on the canvas. A pan or zoom while it shows moves it with the camera, so input
 * works from the first frame. A board without one shows the canvas as before.
 *
 * Keeping: `PreviewKeeper` paints the whole board small, as Copy as image paints a selection
 * (ADR-0098), once the board has loaded and has been quiet for QUIET_MS, and saves it with the
 * board's change counter (`app.board.preview.save`) unless the counter is the one already kept.
 * Painting goes a slice a moment, so pan, zoom and typing keep their budgets, and a change while
 * it paints throws that picture away.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["open"] --> READ["app.board.preview.read"] --> PLACE["previewPlacement(area, camera)"] --> SHOW["picture under the pill"]
 *   FIRST["first blocks on the canvas"] --> FADE["fade out over 150 ms"]
 *   CHANGE["a change"] --> QUIET["quiet for 3 s, loaded"] --> PAINT["paint the board, 640 px"] --> SAVE["app.board.preview.save"]
 * ```
 */
import { type Camera, IMAGE_PADDING, type ImageSize } from "@notorious/canvas";
import {
  BOARD_PREVIEW,
  type BoardPreviewView,
  MAX_PREVIEW_BYTES,
  MAX_PREVIEW_SIDE,
  type PreviewLook,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import { BridgeError } from "./bridge.ts";
import { DURATION } from "@notorious/ui/motion";

/**
 * How long the board must be quiet, in milliseconds, before its preview is painted.
 */
export const QUIET_MS = 3_000;

/**
 * How long the picture takes to fade out once the board's blocks are on the canvas:
 * `duration-swap`, the time of every exit.
 */
export const FADE_MS: number = DURATION["duration-swap"];

/**
 * The longest side, in pixels, a preview is painted at.
 */
export const PAINT_SIDE = 640;

/**
 * Where a preview is drawn on screen, in CSS pixels from the canvas's top left corner.
 */
export interface Placement {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The size of the screen the board is drawn on.
 */
export interface Screen {
  readonly width: number;
  readonly height: number;
}

/**
 * What the board screen shows of a preview: where, at what size, and whether it is on its way
 * out. `url` is an address of the picture the page owns.
 */
export interface PreviewView {
  readonly url: string;
  readonly placement: Placement;
  readonly fading: boolean;
}

/**
 * A preview read back, checked again in the page: the same fields the core checks, so a core
 * that answers anything else shows none. The picture itself is shown by the browser as a picture
 * and never put into the page as markup.
 */
export function keptPreview(value: unknown, look: PreviewLook): BoardPreviewView | null {
  const preview = check(BOARD_PREVIEW, value);
  if (!preview.ok || preview.value.look !== look) return null;
  return preview.value;
}

/**
 * Where a preview showing board rectangle `area` is drawn when the camera is `camera` (its top
 * left board point and its zoom): the area's corners as the camera puts them on the screen. Null
 * for a camera or area that is not finite, or a picture that would be smaller than a pixel.
 */
export function previewPlacement(
  area: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  camera: Camera,
): Placement | null {
  const numbers = [area.x, area.y, area.w, area.h, camera.x, camera.y, camera.zoom];
  if (!numbers.every(Number.isFinite) || camera.zoom <= 0 || area.w <= 0 || area.h <= 0) {
    return null;
  }
  const placement = {
    left: (area.x - camera.x) * camera.zoom,
    top: (area.y - camera.y) * camera.zoom,
    width: area.w * camera.zoom,
    height: area.h * camera.zoom,
  };
  const finite = Object.values(placement).every(Number.isFinite);
  return finite && placement.width >= 1 && placement.height >= 1 ? placement : null;
}

/**
 * The camera a board with no kept view opens at, until it is fitted: the area centered on the
 * screen at the zoom that fits it whole. Null for a screen or area with no size.
 */
export function fittingCamera(
  area: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  screen: Screen,
): Camera | null {
  if (!(screen.width > 0 && screen.height > 0 && area.w > 0 && area.h > 0)) return null;
  const zoom = Math.min(screen.width / area.w, screen.height / area.h);
  if (!Number.isFinite(zoom) || zoom <= 0) return null;
  return {
    x: area.x + area.w / 2 - screen.width / zoom / 2,
    y: area.y + area.h / 2 - screen.height / zoom / 2,
    zoom,
  };
}

/**
 * The scale a board whose blocks fill `bounds` is painted at so its longest side, with the room
 * round the blocks, is PAINT_SIDE pixels, and never above 1; `shrink` halves it for each time a
 * picture came out too large.
 */
export function previewScale(
  bounds: { readonly w: number; readonly h: number },
  shrink = 0,
): number {
  const longest = Math.max(bounds.w, bounds.h) + IMAGE_PADDING * 2;
  const fit = Number.isFinite(longest) && longest > 0 ? PAINT_SIDE / longest : 1;
  return Math.max(Math.min(1, fit) / 2 ** shrink, 1e-6);
}

/**
 * What the keeper needs from the board and the page.
 */
export interface PreviewPorts {
  /**
   * Whether the board is loaded in full and open: nothing is painted before or after.
   */
  ready(): boolean;
  /**
   * The board's change counter now, and the look of the theme on screen.
   */
  seq(): number;
  look(): PreviewLook;
  /**
   * Paints the whole board at `shrink` halvings of the scale; null for an empty board or where
   * the page cannot paint.
   */
  paint(shrink: number): Promise<{ readonly png: Blob; readonly size: ImageSize } | null>;
  /**
   * The PNG's bytes as base64.
   */
  encode(png: Blob): Promise<string>;
  /**
   * Sends the preview to the core; whether it was kept.
   */
  save(preview: BoardPreviewView): Promise<boolean>;
  /**
   * Runs `run` after `ms` milliseconds; the returned function cancels it.
   */
  later(run: () => void, ms: number): () => void;
}

/**
 * Keeps the board's preview: paints it when the board has loaded and has been quiet, and saves
 * it unless the one kept is for the same change counter and look.
 */
export class PreviewKeeper {
  readonly #ports: PreviewPorts;
  #cancel: (() => void) | null = null;
  #kept = "";
  #painting = false;
  #closed = false;
  #changes = 0;

  constructor(ports: PreviewPorts) {
    this.#ports = ports;
  }

  /**
   * The preview kept for the board before this open, so an unchanged board is not painted again.
   */
  keptAt(seq: number, look: PreviewLook): void {
    this.#kept = `${look}:${seq}`;
  }

  /**
   * The board changed, or finished loading: a preview is painted once it has been quiet.
   */
  changed(): void {
    if (this.#closed) return;
    this.#changes += 1;
    this.#schedule();
  }

  #schedule(): void {
    this.#cancel?.();
    this.#cancel = this.#ports.later(() => {
      this.#cancel = null;
      void this.#keep();
    }, QUIET_MS);
  }

  /**
   * Stops: nothing waiting is painted, and a picture being painted is let go.
   */
  close(): void {
    this.#closed = true;
    this.#cancel?.();
    this.#cancel = null;
  }

  async #keep(): Promise<void> {
    const ports = this.#ports;
    if (this.#closed || this.#painting || !ports.ready()) return;
    const key = `${ports.look()}:${ports.seq()}`;
    if (key === this.#kept) return;
    this.#painting = true;
    const changes = this.#changes;
    try {
      if (await this.#paintAndSave(changes)) this.#kept = key;
    } catch (error) {
      // A preview is a nicety: a board that cannot paint one (a DOMException) or save one (a
      // failed call to the core) opens without it.
      ignoreExpected(error, DOMException, BridgeError, FormatError);
    } finally {
      this.#painting = false;
    }
    // A change while it painted threw the picture away: another is due once the board is quiet.
    if (changes !== this.#changes && !this.#closed) this.#schedule();
  }

  /**
   * Paints and saves the preview of the board as it is now, unless a change comes while it paints.
   */
  async #paintAndSave(changes: number): Promise<boolean> {
    const ports = this.#ports;
    const seq = ports.seq();
    const look = ports.look();
    // A picture past the core's limits is painted again at half the scale, twice at most.
    for (let shrink = 0; shrink < 3; shrink += 1) {
      const painted = await ports.paint(shrink);
      if (painted === null || this.#closed || changes !== this.#changes) return false;
      const { width, height, area } = painted.size;
      if (width > MAX_PREVIEW_SIDE || height > MAX_PREVIEW_SIDE) continue;
      if (painted.png.size > MAX_PREVIEW_BYTES) continue;
      const data = await ports.encode(painted.png);
      if (changes !== this.#changes) return false;
      return await ports.save({ look, seq, area, width, height, data });
    }
    return false;
  }
}
