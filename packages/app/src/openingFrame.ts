/**
 * @module
 * Keeps the view a board opened at where it was put while the canvas settles to its size. The
 * opening view (the kept one, the start view or the fit) is worked out against the canvas's size at
 * that moment; a strip or a panel that mounts a moment later changes the size, and a view fixed by
 * its corner then sits off the middle it was put at. The frame is applied again for the new size
 * until the person moves the camera, whose view is then theirs to keep.
 *
 * ```mermaid
 * flowchart LR
 *   OPEN["Board opens"] --> HOLD["hold(frame): applied at the size"]
 *   HOLD --> SIZE["Canvas changes size"]
 *   SIZE --> AGAIN["frame applied again"]
 *   HOLD --> MOVE["The camera moves by anything else"]
 *   MOVE --> LET["Frame let go"]
 * ```
 */
import type { Camera } from "@notorious/canvas";

/**
 * The scene events the frame listens to: the camera's move, and the canvas's new size.
 */
export interface FollowedEvents {
  camera(camera: Camera): void;
  viewport?(): void;
}

/**
 * The opening view of a board and the guard that lets it go once the camera moves otherwise.
 */
export class OpeningFrame {
  readonly #camera: () => Camera | null;
  #frame: (() => void) | null = null;
  #applied: Camera | null = null;
  #applying = false;

  /**
   * `camera` answers the scene's camera now, so the camera a frame leaves is known: the scene tells
   * the app of a move a frame later, and that report is the frame's own, not the person's.
   */
  constructor(camera: () => Camera | null) {
    this.#camera = camera;
  }

  /**
   * Applies `frame` now and, with `follows`, again each time the canvas changes size, until the
   * camera moves for any other reason. A frame already held is let go.
   */
  hold(frame: () => void, follows = true): void {
    this.#frame = follows ? frame : null;
    if (follows) this.#apply();
    else this.#applyOnce(frame);
  }

  /**
   * Lets the held frame go: the view is not the opening one any more.
   */
  release(): void {
    this.#frame = null;
  }

  /**
   * `events` with the camera's move letting the frame go, unless the move is the frame being
   * applied, and the canvas's new size applying it again.
   */
  following<Events extends FollowedEvents>(events: Events): Events {
    return {
      ...events,
      camera: (camera) => {
        if (!this.#applying && !sameView(camera, this.#applied)) this.release();
        events.camera(camera);
      },
      viewport: () => {
        this.#apply();
        events.viewport?.();
      },
    };
  }

  #apply(): void {
    if (this.#frame !== null) this.#applyOnce(this.#frame);
  }

  #applyOnce(frame: () => void): void {
    if (this.#applying) return;
    this.#applying = true;
    try {
      frame();
      this.#applied = this.#camera();
    } finally {
      this.#applying = false;
    }
  }
}

/**
 * Whether `camera` is the camera `applied`, to the last decimal a move can show.
 */
function sameView(camera: Camera, applied: Camera | null): boolean {
  return applied !== null && Math.abs(camera.x - applied.x) < 1e-6 &&
    Math.abs(camera.y - applied.y) < 1e-6 && Math.abs(camera.zoom - applied.zoom) < 1e-9;
}
