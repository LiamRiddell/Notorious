/**
 * @module
 * Presenting the board's frames as slides (#235, ADR-0258): the state a presentation keeps and
 * the steps it takes, over a small view of the scene so every case is proven without a canvas.
 * Starting remembers the view and the selection and clears the selection; every slide is shown
 * by setting the camera at once (a cut, not a glide, so the cover's hole and the board agree on
 * every frame); leaving puts both back. The slides are read again whenever the board's frames
 * change, so a frame removed, hidden or moved by someone else mid-presentation never leaves the
 * screen on a frame that is gone.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Presenting: start, a slide to show
 *   [*] --> [*]: start, no slide: says so
 *   Presenting --> Presenting: step, go to, the frames change
 *   Presenting --> [*]: leave, or no slide is left
 * ```
 */
import { type BoardMessage, failure } from "@notorious/app/plugin";
import { type Camera, type FrameRow, type Rect } from "@notorious/app/plugin";
import { translate } from "./presentationsWords.ts";
import {
  type PresentView,
  settleSlide,
  slideCamera,
  slideIds,
  steppedSlide,
} from "./presentation.ts";

/**
 * What a presentation reads and moves on the board.
 */
export interface PresenterScene {
  /**
   * The frames in the Frames panel's order.
   */
  frames(): readonly FrameRow[];
  /**
   * A frame's rectangle, or undefined for a block the board does not hold.
   */
  rect(id: string): Rect | undefined;
  /**
   * The size of the view in pixels.
   */
  viewport(): { readonly width: number; readonly height: number };
  camera(): Camera;
  setCamera(camera: Camera): void;
  selection(): readonly string[];
  select(ids: readonly string[]): void;
}

/**
 * Where a presentation tells the screen what is on it, and says what it could not do.
 */
export interface PresenterHost {
  /**
   * The slide on screen, or null when the presentation is over.
   */
  publish(view: PresentView | null): void;
  say(message: BoardMessage): void;
}

/**
 * How a start went.
 */
export type PresentStart = "started" | "no_frames" | "unknown_frame";

/**
 * What a presentation puts back when it ends.
 */
interface Restore {
  readonly camera: Camera;
  readonly selection: readonly string[];
}

/**
 * The words said when the board has no frame to present.
 */
export const NO_FRAMES_TO_PRESENT = "There are no frames to present";

/**
 * One presentation at a time on a board.
 */
export class Presenter {
  readonly #scene: PresenterScene;
  readonly #host: PresenterHost;
  #slides: readonly string[] = [];
  #current: { frame: string; index: number } | null = null;
  #restore: Restore | null = null;

  constructor(scene: PresenterScene, host: PresenterHost) {
    this.#scene = scene;
    this.#host = host;
  }

  /**
   * Whether a presentation is on screen.
   */
  get active(): boolean {
    return this.#current !== null;
  }

  /**
   * How many frames are slides now: the frames that are not hidden and have a size to show.
   */
  slideCount(): number {
    return slideIds(this.#scene.frames(), (id) => this.#scene.rect(id)).length;
  }

  /**
   * Starts presenting at `frame`, or at the first slide. A board with no frame to present says so
   * and starts nothing, and so does a frame that is no slide (not a frame, or hiding its
   * content). Started again while presenting, it keeps the view the first start remembered.
   */
  start(frame?: string): PresentStart {
    const slides = slideIds(this.#scene.frames(), (id) => this.#scene.rect(id));
    if (slides.length === 0) {
      this.#host.say(failure(NO_FRAMES_TO_PRESENT));
      return "no_frames";
    }
    const index = frame === undefined ? 0 : slides.indexOf(frame);
    if (index < 0) {
      this.#host.say(failure(translate("prsn.cannot")));
      return "unknown_frame";
    }
    this.#restore ??= { camera: this.#scene.camera(), selection: [...this.#scene.selection()] };
    this.#scene.select([]);
    this.#slides = slides;
    this.#show(index);
    return "started";
  }

  /**
   * Shows the slide `step` places on, held at the first and the last.
   */
  step(step: number): void {
    const current = this.#current;
    if (current === null) return;
    this.#show(steppedSlide(current.index, step, this.#slides.length));
  }

  /**
   * Shows slide `slide`, counting from 1, or the last for a number past the end; with the slide
   * already on show, fits it again, as a window resized needs.
   */
  goTo(slide: number): void {
    if (this.#current === null) return;
    this.#show(steppedSlide(0, Math.trunc(slide) - 1, this.#slides.length));
  }

  /**
   * Shows the slide whose frame is `frame`, as a link to it asks (#1253); false, changing nothing,
   * when no presentation is on screen or that frame is no slide of it.
   */
  showFrame(frame: string): boolean {
    if (this.#current === null) return false;
    const index = this.#slides.indexOf(frame);
    if (index < 0) return false;
    this.#show(index);
    return true;
  }

  /**
   * Shows the first slide (`last` false) or the last.
   */
  end(last: boolean): void {
    if (this.#current === null) return;
    this.#show(last ? this.#slides.length - 1 : 0);
  }

  /**
   * Fits the slide on show again, for a window that changed size.
   */
  refit(): void {
    const current = this.#current;
    if (current !== null) this.#show(current.index);
  }

  /**
   * Reads the slides again after the board's frames changed. The slide on show stays on show
   * while its frame is a slide; a frame removed (or hidden) by someone else gives way to the slide
   * at its place; with none left the presentation ends, saying why.
   */
  refresh(): void {
    const current = this.#current;
    if (current === null) return;
    this.#slides = slideIds(this.#scene.frames(), (id) => this.#scene.rect(id));
    const settled = settleSlide(this.#slides, current.frame, current.index);
    if (settled === null) {
      this.leave();
      this.#host.say(failure(translate("prsn.gone")));
      return;
    }
    this.#show(settled.index);
  }

  /**
   * Ends the presentation: the view and the selection it started from come back. Does nothing
   * when none is on screen.
   */
  leave(): void {
    const restore = this.#restore;
    if (this.#current === null && restore === null) return;
    this.#current = null;
    this.#restore = null;
    this.#slides = [];
    this.#host.publish(null);
    if (restore === null) return;
    this.#scene.setCamera(restore.camera);
    const kept = restore.selection.filter((id) => this.#scene.rect(id) !== undefined);
    this.#scene.select(kept);
  }

  /**
   * Puts slide `index` on screen: fits its frame and tells the host.
   */
  #show(index: number): void {
    const frame = this.#slides[index];
    const rect = frame === undefined ? undefined : this.#scene.rect(frame);
    if (frame === undefined || rect === undefined) return;
    const { width, height } = this.#scene.viewport();
    const { camera, hole } = slideCamera(rect, width, height);
    this.#scene.setCamera(camera);
    this.#current = { frame, index };
    const title = this.#scene.frames().find((row) => row.id === frame)?.name ?? "Frame";
    this.#host.publish({ frame, index, total: this.#slides.length, hole, title });
  }
}
