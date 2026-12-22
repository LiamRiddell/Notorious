/**
 * @module
 * Keeps where a board is viewed, so it reopens there (docs/product/app-flows.md, "Restoring the
 * last session"). The board's view (the board point at the center of the screen, and the zoom,
 * so a smaller window keeps the same middle) goes to the core (`app.board.camera.save`) at most once
 * every half second while it moves, and at once when the board closes or the page goes; the
 * core keeps it in this device's app state. Opening the board reads it back
 * (`app.board.camera.read`) and checks it again here, so a kept camera that is not finite or
 * not a camera at all opens the board fitted instead.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Board
 *   participant Keeper
 *   participant Core
 *   Board->>Keeper: changed(camera) many times
 *   Keeper->>Core: save the last one, 500 ms after the first
 *   Board->>Keeper: flush() (close, quit)
 *   Keeper->>Core: save what is waiting, now
 * ```
 */
import { type Camera, clampZoom } from "@notorious/canvas";
import { ownField } from "@notorious/validation";

/**
 * The shortest time between two saves while the camera moves.
 */
export const SAVE_INTERVAL = 500;

/**
 * The furthest a kept camera may sit from the origin, the limit the core checks too.
 */
const MAX_COORDINATE = 1e9;

/**
 * A camera read back, checked again: three finite numbers in range and a positive zoom; else
 * null. The canvas clamps the zoom to its own limits as it shows the camera.
 */
export function keptCamera(value: unknown): Camera | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const x = ownField(value, "x");
  const y = ownField(value, "y");
  const zoom = ownField(value, "zoom");
  if (typeof x !== "number" || typeof y !== "number" || typeof zoom !== "number") return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(zoom)) return null;
  if (Math.abs(x) > MAX_COORDINATE || Math.abs(y) > MAX_COORDINATE || zoom <= 0) return null;
  return { x, y, zoom };
}

/**
 * The size of the screen the board is drawn on, in screen pixels.
 */
export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/**
 * The camera as it is kept: the board point at the center of the screen, and the zoom.
 */
export function keptView(camera: Camera, viewport: Viewport): Camera {
  return {
    x: camera.x + viewport.width / camera.zoom / 2,
    y: camera.y + viewport.height / camera.zoom / 2,
    zoom: camera.zoom,
  };
}

/**
 * The view a scene shows this moment, as it is kept: null while there is no scene.
 */
export function liveKeptView(
  scene: { readonly camera: Camera; readonly viewport: Viewport } | null,
): Camera | null {
  return scene === null ? null : keptView(scene.camera, scene.viewport);
}

/**
 * The camera that shows a kept view on this screen: the same center and zoom, whatever the
 * screen's size was when it was kept, with the zoom clamped to the canvas's limits.
 */
export function cameraFor(kept: Camera, viewport: Viewport): Camera {
  const zoom = clampZoom(kept.zoom);
  return {
    x: kept.x - viewport.width / zoom / 2,
    y: kept.y - viewport.height / zoom / 2,
    zoom,
  };
}

/**
 * The timer the keeper waits on; a test passes its own.
 */
export interface KeeperClock {
  later(callback: () => void, delay: number): () => void;
}

const REAL_CLOCK: KeeperClock = {
  later(callback, delay) {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  },
};

/**
 * Sends a moving view on to `save`, at most once every SAVE_INTERVAL: the first move starts
 * the wait, and the camera saved when it ends is the latest one.
 */
export class CameraKeeper {
  readonly #save: (camera: Camera) => void;
  readonly #clock: KeeperClock;
  readonly #live: () => unknown;
  #waiting: Camera | null = null;
  #cancel: (() => void) | null = null;
  #closed = false;

  /**
   * `live` answers the view the screen shows right now, in the kept form, for the moment a save is
   * made: a person who quits in the middle of a glide or a pan has the view they last saw kept,
   * never the one a frame or a wait before. A `live` that answers anything but a camera, or none,
   * keeps the view the last move gave.
   */
  constructor(
    save: (camera: Camera) => void,
    clock: KeeperClock = REAL_CLOCK,
    live: () => unknown = () => null,
  ) {
    this.#save = save;
    this.#clock = clock;
    this.#live = live;
  }

  /**
   * The camera moved: it is saved when the current wait ends, or after a new one.
   */
  changed(camera: Camera): void {
    if (this.#closed || keptCamera(camera) === null) return;
    this.#waiting = camera;
    if (this.#cancel !== null) return;
    this.#cancel = this.#clock.later(() => {
      this.#cancel = null;
      this.#send();
    }, SAVE_INTERVAL);
  }

  /**
   * Saves the camera waiting, if any, now: the board is closing or the page is going.
   */
  flush(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#send();
  }

  /**
   * Saves what is waiting and stops: later moves are not saved.
   */
  close(): void {
    this.flush();
    this.#closed = true;
  }

  #send(): void {
    const waiting = this.#waiting;
    this.#waiting = null;
    if (waiting === null) return;
    // Nothing moved since the last save: nothing to save, whatever `live` says.
    this.#save(keptCamera(this.#live()) ?? waiting);
  }
}
