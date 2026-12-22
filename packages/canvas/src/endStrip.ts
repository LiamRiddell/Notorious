/**
 * @module
 * The canvas end strip (agent chat step 3, docs/features/agent-chat.md sections 7.6 and 15): the
 * room a docked chat takes at the window's end, taken without ever resizing the renderer per
 * frame. `reserveEnd(width, { animate })` and `releaseEnd()` on the board part host run this.
 *
 * Docking: the board card's end edge moves by clip while the renderer keeps its full width, the
 * camera glides toward the refit view centered on the clip's final center, and on the last frame
 * the layout takes its real width, the renderer resizes once, and the camera shifts by the
 * start's move so nothing visibly moves. Undocking is the reverse: the renderer resizes once at
 * the start, while the strip is still covered, the clip opens, and the camera eases back to the
 * view remembered at docking, unless the person moved it while docked, when the refit keeps their
 * view. With reduced motion there is no clip and no ease: one resize and the camera in one frame.
 *
 * A request that comes while one runs hurries the one running to its end state and takes its
 * turn; requests made before that turn replace each other, so the last width wins and a drag of
 * any length costs one resize. A closed strip refuses everything.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Open
 *   Open --> Moving: reserve or release
 *   Moving --> Open: last frame, one resize
 *   Moving --> Moving: a newer request hurries this one, then runs
 *   Open --> Closed: close
 *   Moving --> Closed: close
 * ```
 */
import { type Camera, sameView } from "./camera.ts";
import {
  type EndFocus,
  type EndRegion,
  endShift,
  type EndSize,
  refitCamera,
} from "./endStripRefit.ts";

/**
 * How the strip moves: whether motion is reduced and the time of the clip and of the camera, in
 * milliseconds (`duration-base` and `duration-slow`).
 */
export interface EndStripMotion {
  readonly reduced: boolean;
  readonly clipMs: number;
  readonly glideMs: number;
}

/**
 * What the strip asks of the board and of the window. The board part host's owner makes it.
 */
export interface EndStripPorts {
  /**
   * The canvas's size now, or null before it is drawn.
   */
  size(): EndSize | null;
  /**
   * The camera now, or null before the board is drawn.
   */
  camera(): Camera | null;
  /**
   * What the refit keeps in view.
   */
  focus(): EndFocus;
  /**
   * Whether the camera is gliding now.
   */
  gliding(): boolean;
  /**
   * Glides the camera to `camera` over `ms`.
   */
  glide(camera: Camera, ms: number): void;
  /**
   * Shows `camera` at once.
   */
  setCamera(camera: Camera): void;
  /**
   * Hides `pixels` of the board card at its end edge by clip, eased over `ms` from what is
   * hidden now, or shows the whole card with null. The renderer is never resized by it.
   */
  clip(pixels: number | null, ms: number): void;
  /**
   * Lays the screen out beside a strip `width` wide, or with none for null, and answers the width
   * it took once the renderer has resized to it: 0 when none is held.
   */
  commit(width: number | null): Promise<number>;
  /**
   * How the strip moves now.
   */
  motion(): EndStripMotion;
  /**
   * Whether the language runs right to left, which puts the strip on the canvas's start side.
   */
  rtl(): boolean;
  /**
   * Runs `run` after `ms`; answers what stops it.
   */
  later(run: () => void, ms: number): () => void;
  /**
   * Hears a failure of any port: the strip carries on and the board's watchdog is told.
   */
  failed(error: unknown): void;
}

/**
 * What a request asks.
 */
interface Request {
  readonly width: number;
  readonly animate: boolean;
}

/**
 * The move that is running: how to hurry it to its end.
 */
interface Running {
  /**
   * Whether a newer request asked for this move to end now.
   */
  hurried: boolean;
  hurry(): void;
}

/**
 * A number that is not finite, or not above zero, cannot be a width.
 */
function usable(width: number): boolean {
  return Number.isFinite(width) && width > 0;
}

/**
 * The end strip of one board.
 */
export class EndStrip {
  readonly #ports: EndStripPorts;
  /**
   * The width the layout holds now.
   */
  #laid = 0;
  /**
   * The camera before the first dock, which the last undock goes back to.
   */
  #remembered: Camera | null = null;
  /**
   * The camera the last dock left, to tell whether the person moved it since.
   */
  #docked: Camera | null = null;
  #running: Running | null = null;
  #queued: Request | null = null;
  #scheduled = false;
  #closed = false;

  constructor(ports: EndStripPorts) {
    this.#ports = ports;
  }

  /**
   * The width the layout holds now, 0 with none.
   */
  get held(): number {
    return this.#laid;
  }

  /**
   * Whether nothing is running, queued or about to start.
   */
  get idle(): boolean {
    return this.#running === null && this.#queued === null && !this.#scheduled;
  }

  /**
   * Asks for `width` pixels at the window's end. Answers whether it was accepted: a width that is
   * not above zero, a board that is closed and a canvas that is not drawn are refused.
   */
  reserve(width: number, options: { readonly animate?: boolean } = {}): boolean {
    if (this.#closed || !usable(width)) return false;
    const size = this.#ports.size();
    if (size === null || this.#ports.camera() === null) return false;
    // A strip as wide as the room the canvas has (what it shows and what a strip holds now) would
    // leave nothing of the board: refused, so a column is never drawn over it.
    if (width >= size.width + this.#laid) return false;
    this.#enqueue({ width, animate: options.animate !== false });
    return true;
  }

  /**
   * Gives the strip back. Answers whether it was accepted, which a closed board refuses.
   */
  release(options: { readonly animate?: boolean } = {}): boolean {
    if (this.#closed) return false;
    this.#enqueue({ width: 0, animate: options.animate !== false });
    return true;
  }

  /**
   * Ends what runs, shows the whole card and gives back what the layout holds. Nothing it was
   * asked afterward is accepted. The camera is left where it is: the board is going.
   */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#queued = null;
    if (this.#running !== null) {
      this.#running.hurried = true;
      this.#running.hurry();
    }
    this.#safely(() => this.#ports.clip(null, 0));
    if (this.#laid > 0) {
      this.#laid = 0;
      this.#ports.commit(null).catch((error: unknown) => this.#ports.failed(error));
    }
  }

  /**
   * Runs a request now, or after the one that runs, which it hurries; a request waiting for its
   * turn is replaced by the newer.
   */
  #enqueue(request: Request): void {
    this.#queued = request;
    if (this.#running !== null) {
      this.#running.hurried = true;
      this.#running.hurry();
      return;
    }
    if (this.#scheduled) return;
    // Requests made in the same turn replace each other, so a burst costs one move.
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      this.#next();
    });
  }

  /**
   * Starts the request waiting, if any.
   */
  #next(): void {
    const request = this.#queued;
    this.#queued = null;
    if (request !== null && !this.#closed && this.#running === null) this.#start(request);
  }

  /**
   * Starts `request`, and the queued one when it ends.
   */
  #start(request: Request): void {
    const done = () => {
      this.#running = null;
      this.#next();
    };
    const running: Running = { hurried: false, hurry: () => {} };
    this.#running = running;
    this.#move(request, running).catch((error: unknown) => {
      this.#ports.failed(error);
      this.#safely(() => this.#ports.clip(null, 0));
    }).finally(done);
  }

  /**
   * Calls a port and hands what it throws to `failed`, so a broken port never stops the strip.
   */
  #safely(run: () => void): void {
    try {
      run();
    } catch (error) {
      this.#ports.failed(error);
    }
  }

  /**
   * Waits `ms` and answers; `running.hurry` ends the wait early.
   */
  #wait(running: Running, ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (!(ms > 0) || running.hurried) return resolve();
      const stop = this.#ports.later(resolve, ms);
      running.hurry = () => {
        running.hurried = true;
        stop();
        resolve();
      };
    });
  }

  /**
   * One move: a dock or a change of width grows the strip, so it clips first and lays out last; a
   * smaller strip or none lays out first and opens the clip after.
   */
  async #move(request: Request, running: Running): Promise<void> {
    const size = this.#ports.size();
    const camera = this.#ports.camera();
    if (size === null || camera === null) return;
    const change = request.width - this.#laid;
    if (change === 0) return;
    const motion = this.#ports.motion();
    const animate = request.animate && !motion.reduced;
    if (change > 0) await this.#grow(request.width, change, animate, motion, running);
    else await this.#shrink(request.width, animate, motion, running);
  }

  /**
   * Clips `change` pixels at the end and glides toward the refit view, then lays out once.
   */
  async #grow(
    width: number,
    change: number,
    animate: boolean,
    motion: EndStripMotion,
    running: Running,
  ): Promise<void> {
    const size = this.#ports.size();
    const camera = this.#ports.camera();
    if (size === null || camera === null) return;
    // The view before the first dock is the one the last undock goes back to.
    if (this.#laid === 0) this.#remembered = camera;
    const rtl = this.#ports.rtl();
    // The canvas keeps its full width under the clip; the room that is left is the part the clip
    // does not hide, at the start in a right to left language.
    const from: EndRegion = { offset: 0, width: size.width };
    const to: EndRegion = { offset: rtl ? change : 0, width: size.width - change };
    if (!(to.width > 0)) return;
    const target = refitCamera(camera, from, to, size.height, this.#ports.focus());
    if (animate) {
      this.#safely(() => this.#ports.clip(change, motion.clipMs));
      this.#safely(() => this.#ports.glide(target, motion.glideMs));
      await this.#wait(running, Math.max(motion.clipMs, motion.glideMs));
    }
    // A camera the person took over during the glide is theirs: it is kept, not snapped back.
    const movedInGlide = animate && this.#movedAway(target);
    if (this.#closed) return;
    // The last frame: the layout takes its real width and the renderer resizes, once.
    const sizeBefore = this.#ports.size();
    const wasLaid = this.#laid;
    const taken = await this.#ports.commit(width);
    // The board may have closed while the layout waited, and its renderer is gone then: the canvas is
    // not read again, and the room the layout just granted is given back, as close() promises.
    if (this.#closed) return this.#giveBackAfterClose(taken);
    this.#laid = this.#laidOnCanvas(taken, wasLaid, sizeBefore);
    this.#safely(() => this.#ports.clip(null, 0));
    // A pan or zoom during the layout's own wait is the person's too: the camera is compared with
    // the one this move left it on (the target after a glide, the one it began with without).
    const moved = movedInGlide || this.#movedAway(animate ? target : camera);
    // The window took no room at all: the card is whole and the view goes back.
    if (taken === 0) return this.#giveUp();
    // In the same frame the camera follows the canvas's start, which a start side strip moved.
    const landed = moved ? (this.#ports.camera() ?? target) : target;
    const shift = endShift(rtl ? taken - (width - change) : 0, landed.zoom);
    const shifted: Camera = { ...landed, x: landed.x + shift };
    // The refit was made for the room asked for; the canvas the layout gave may be another size (a
    // window resized during the glide, a grant narrower than asked), so a camera the strip made is
    // refit again to the size read after the commit (#3092). A camera the person took over is left
    // theirs, and so is one when the renderer did not resize to the layout (the size read is the one
    // read before it, which says nothing about the room).
    this.#show(
      moved ? shifted : this.#refitToCanvas(shifted, to.width, size.height, sizeBefore),
    );
  }

  /**
   * Shows the whole card and releases a layout that a commit granted after the strip closed.
   */
  #giveBackAfterClose(taken: number): void {
    this.#safely(() => this.#ports.clip(null, 0));
    if (taken > 0) {
      this.#laid = 0;
      this.#ports.commit(null).catch((error: unknown) => this.#ports.failed(error));
    }
  }

  /**
   * The width the layout holds after a commit, read from the canvas when the renderer resized to it
   * and from the grant when it did not. The grant is what the window gave when the layout changed; a
   * window that narrowed while the commit waited for the renderer cut the strip again, so the
   * canvas is the truth: the board's whole room (the canvas before the commit plus what was held)
   * less the canvas now. Counting the grant alone made the cut count twice, once when the dock
   * refit to the canvas it found and again when the request that followed it shrank the strip
   * (#3745).
   *
   * The grant stands when the canvas cannot be read (none, or a width that is not above zero or not
   * finite) and when the renderer has not resized (the canvas is as wide as before the commit). The
   * answer is clamped between 0 and the whole room, not to the grant: a window that widens during
   * the commit by more than the grant leaves a canvas wider than the whole room, which clamps to 0
   * while the layout still holds the grant; the next commit reads the canvas again and corrects it.
   */
  #laidOnCanvas(
    taken: number,
    wasLaid: number,
    before: { readonly width: number; readonly height: number } | null,
  ): number {
    const actual = this.#ports.size();
    if (taken === 0 || actual === null || before === null) return taken;
    // A canvas that is not a positive width is not a reading: it never reaches `#laid`.
    if (!Number.isFinite(actual.width) || !(actual.width > 0)) return taken;
    // The renderer did not resize to the layout (hidden, or slower than the wait): the grant stands.
    if (actual.width === before.width) return taken;
    const room = before.width + wasLaid;
    return Math.max(0, Math.min(room, room - actual.width));
  }

  /**
   * `camera`, which fits the room that was asked for (`width` and `height`, at the canvas's
   * start), refit to the canvas's size now; the same camera when the canvas cannot be read, is that
   * size, or has not changed since `before`.
   */
  #refitToCanvas(
    camera: Camera,
    width: number,
    height: number,
    before: { readonly width: number; readonly height: number } | null,
  ): Camera {
    const actual = this.#ports.size();
    if (actual === null || (actual.width === width && actual.height === height)) return camera;
    if (before !== null && actual.width === before.width && actual.height === before.height) {
      return camera;
    }
    return refitCamera(
      camera,
      { offset: 0, width },
      { offset: 0, width: actual.width },
      actual.height,
      this.#ports.focus(),
    );
  }

  /**
   * Lays out first, which gives the renderer its room back in one resize while the strip is still
   * covered, then opens the clip and eases the camera back.
   */
  async #shrink(
    width: number,
    animate: boolean,
    motion: EndStripMotion,
    running: Running,
  ): Promise<void> {
    const before = this.#ports.camera();
    const size = this.#ports.size();
    if (before === null || size === null) return;
    const rtl = this.#ports.rtl();
    // Whether the person moved the view while the strip was held decides where the camera goes.
    const keptView = this.#docked !== null && !sameView(before, this.#docked);
    // First frame: the layout gives the room back and the renderer resizes, once.
    const taken = await this.#ports.commit(width > 0 ? width : null);
    if (this.#closed) return;
    const laidNow = this.#laidOnCanvas(taken, this.#laid, size);
    const opened = Math.max(0, this.#laid - laidNow);
    this.#laid = laidNow;
    const after = this.#ports.size();
    if (after === null || opened === 0) return;
    // The strip's room is still covered by the clip while it opens.
    if (animate) this.#safely(() => this.#ports.clip(opened, 0));
    const shift = endShift(rtl ? -opened : 0, before.zoom);
    const shifted: Camera = { ...before, x: before.x + shift };
    this.#safely(() => this.#ports.setCamera(shifted));
    const from: EndRegion = { offset: rtl ? opened : 0, width: after.width - opened };
    const to: EndRegion = { offset: 0, width: after.width };
    const target = this.#undockedCamera(taken, keptView, shifted, from, to, after.height);
    if (animate) {
      this.#safely(() => this.#ports.clip(0, motion.clipMs));
      this.#safely(() => this.#ports.glide(target, motion.glideMs));
      await this.#wait(running, Math.max(motion.clipMs, motion.glideMs));
      this.#safely(() => this.#ports.clip(null, 0));
    }
    this.#show(target);
    if (taken === 0) {
      this.#remembered = null;
      this.#docked = null;
    }
  }

  /**
   * The camera an undock goes to: the one remembered at docking when nothing is held now and the
   * person has not moved the view; otherwise the refit of the view they have.
   */
  #undockedCamera(
    taken: number,
    keptView: boolean,
    current: Camera,
    from: EndRegion,
    to: EndRegion,
    height: number,
  ): Camera {
    if (taken === 0 && !keptView && this.#remembered !== null) return this.#remembered;
    return refitCamera(current, from, to, height, this.#ports.focus());
  }

  /**
   * Whether the person moved the camera away from `target` while it glided there: it is not
   * gliding and is not where the glide was going.
   */
  #movedAway(target: Camera): boolean {
    const now = this.#ports.camera();
    if (now === null || this.#ports.gliding()) return false;
    return !sameView(now, target);
  }

  /**
   * Shows the camera a move ends on and keeps it, to tell later whether the person moved it.
   */
  #show(camera: Camera): void {
    this.#safely(() => this.#ports.setCamera(camera));
    this.#docked = this.#ports.camera() ?? camera;
  }

  /**
   * The window took no room: the card is whole again and the camera goes back.
   */
  #giveUp(): void {
    const kept = this.#remembered;
    this.#remembered = null;
    if (kept !== null) this.#safely(() => this.#ports.setCamera(kept));
  }
}
