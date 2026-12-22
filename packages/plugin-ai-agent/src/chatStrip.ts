/**
 * @module
 * How the docked chat takes the window's end strip (agent chat step 4, ADR-0533, section 7.6). On a
 * board the strip is asked of the board (`reserveEnd`, `releaseEnd`), which clips its card, glides
 * the camera and lays out once; the layer does not also reserve through its window port, or the
 * screen would be laid out twice. On a screen with no board (Home, Settings) the layer reserves
 * through its own window port and the screen lays out beside it at once. Whatever is held is given
 * back when the chat leaves the column, when the screen changes kind, and when the layer unmounts,
 * which is also what happens when its boundary replaces a layer that threw, so a failed chat never
 * leaves a strip behind.
 *
 * ```mermaid
 * flowchart LR
 *   WANT["Docked at width W"] --> BOARD{"A board on screen?"}
 *   BOARD -->|"yes"| END["board.reserveEnd(W): clip, glide, one resize"]
 *   BOARD -->|"no"| PORT["window dock port.reserve(W)"]
 *   LEAVE["Left the column, screen changed, unmounted"] --> GIVE["releaseEnd or port.release"]
 * ```
 */
import type { WindowDockPort } from "@notorious/app/plugin";
import type { ChatBoard } from "./chatBoards.ts";

/**
 * What the strip asks of a board: only the two end strip calls.
 */
export type StripBoard = Pick<ChatBoard, "reserveEnd" | "releaseEnd">;

/**
 * Where the strip is held now.
 */
type Held = { readonly by: "board"; readonly board: StripBoard } | { readonly by: "window" } | null;

/**
 * Runs a callback once the window has laid out the change just made.
 */
export type AfterLayout = (run: () => void) => void;

/**
 * How long a page that draws no frames (it is hidden) is given before the layout is taken as done.
 */
export const LAYOUT_FALLBACK_MS = 100;

/**
 * Runs `run` once, after two animation frames, by which time the screen has laid out beside the
 * strip's new width and the renderer has resized to it. A hidden page runs no animation frames, so
 * a timer races them and the first to come wins; with no frames at all (a test with no window) the
 * timer alone runs it.
 */
export function afterNextLayout(run: () => void): void {
  let done = false;
  let timer: ReturnType<typeof setTimeout> | undefined = undefined;
  const once = () => {
    if (done) return;
    done = true;
    if (timer !== undefined) clearTimeout(timer);
    run();
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => requestAnimationFrame(once));
    timer = setTimeout(once, LAYOUT_FALLBACK_MS);
  } else {
    timer = setTimeout(once, 32);
  }
}

/**
 * The docked chat's hold on the end strip.
 */
export class ChatStrip {
  readonly #port: WindowDockPort;
  readonly #afterLayout: AfterLayout;
  readonly #onLateRefusal: () => void;
  #held: Held = null;
  #width = 0;
  /**
   * Counts the moves to a board that wait for the window's layout; a later call or a release
   * makes the wait it started stale.
   */
  #waiting = 0;
  /**
   * The move to a board that is waiting for the window's layout, if one is.
   */
  #pending: { readonly board: StripBoard; readonly width: number } | null = null;

  /**
   * `afterLayout` runs a callback once the window has laid out what the port just released; the
   * default runs it at once, which suits a test that has no layout. `onLateRefusal` is called when
   * a board refuses the hold it was asked for after that wait, since the call that began the move
   * had already answered true and cannot say so.
   */
  constructor(
    port: WindowDockPort,
    afterLayout: AfterLayout = (run) => run(),
    onLateRefusal: () => void = () => {},
  ) {
    this.#port = port;
    this.#afterLayout = afterLayout;
    this.#onLateRefusal = onLateRefusal;
  }

  /**
   * The width held now, 0 when none is.
   */
  get width(): number {
    return this.#held === null ? 0 : this.#width;
  }

  /**
   * Whether the board holds the strip (as against the window's port).
   */
  get heldByBoard(): boolean {
    return this.#held?.by === "board";
  }

  /**
   * Holds `width` pixels at the window's end: through `board` when one is on screen, else through
   * the window's port; a width that is not above zero gives the strip back. `animate` is false for
   * reduced motion and for a window that is only changing its mind. Answers whether the hold was
   * taken, which a board still being drawn may refuse (the layer asks again as its frame changes).
   */
  hold(width: number, board: StripBoard | null, animate: boolean): boolean {
    // Asked again for the move that is waiting for the layout: it is left to finish, at the width
    // asked last. A new width asked at once would read the canvas still as narrow as the window's
    // strip left it, as the first ask would have (#3175), and refit from that width (#3745).
    if (this.#pending?.board === board && Number.isFinite(width) && width > 0) {
      this.#pending = { board, width };
      return true;
    }
    this.#waiting++;
    this.#pending = null;
    if (!Number.isFinite(width) || width <= 0) {
      this.release(animate);
      return true;
    }
    if (board?.reserveEnd !== undefined) return this.#holdOnBoard(width, board, animate);
    return this.#holdInWindow(width);
  }

  /**
   * Gives back whatever is held; nothing held changes nothing.
   */
  release(animate = false): void {
    this.#waiting++;
    this.#pending = null;
    const held = this.#held;
    this.#held = null;
    this.#width = 0;
    if (held === null) return;
    if (held.by === "board") held.board.releaseEnd?.({ animate });
    else this.#port.release();
  }

  /**
   * Asks the board for the strip, first giving back the window's if that held it.
   */
  #holdOnBoard(width: number, board: StripBoard, animate: boolean): boolean {
    const held = this.#held;
    // Already held at this width through this board: asking again would glide the camera again.
    if (held?.by === "board" && held.board === board && this.#width === width) return true;
    if (held?.by === "board" && held.board !== board) held.board.releaseEnd?.({ animate: false });
    if (held?.by === "window") return this.#moveToBoard(width, board, animate);
    return this.#reserveOnBoard(width, board, animate);
  }

  /**
   * The window held the strip (a chat docked before its board was drawn) and the board now wants
   * it: the window's share is given back, and the board is asked once the window has laid out
   * without it. Asked at once, the board would read the canvas still as narrow as the strip left
   * it, refit from that width and leave the board at about half the room (#3175). Answers true,
   * the hold being on its way; a board that then refuses is reported through `onLateRefusal`.
   */
  #moveToBoard(width: number, board: StripBoard, animate: boolean): boolean {
    this.#port.release();
    this.#held = null;
    this.#width = 0;
    const turn = ++this.#waiting;
    this.#pending = { board, width };
    this.#afterLayout(() => {
      if (turn !== this.#waiting) return;
      // The width asked last while the move waited: a window that narrowed in the meantime.
      const wanted = this.#pending?.board === board ? this.#pending.width : width;
      this.#pending = null;
      if (!this.#reserveOnBoard(wanted, board, animate)) this.#onLateRefusal();
    });
    return true;
  }

  /**
   * Asks the board for the strip.
   */
  #reserveOnBoard(width: number, board: StripBoard, animate: boolean): boolean {
    const accepted = board.reserveEnd?.(width, { animate }) === true;
    this.#held = accepted ? { by: "board", board } : null;
    this.#width = accepted ? width : 0;
    return accepted;
  }

  /**
   * Reserves through the window's port, first giving back a board's strip if that held it.
   */
  #holdInWindow(width: number): boolean {
    const held = this.#held;
    if (held?.by === "board") held.board.releaseEnd?.({ animate: false });
    const granted = this.#port.reserve(width);
    this.#held = granted > 0 ? { by: "window" } : null;
    this.#width = granted;
    return granted > 0;
  }
}

/**
 * The docked chat's strip with the memory the layer needs: whether the board refused the last ask
 * (still drawing), so a new frame asks again, and the signal that makes the layer ask again when
 * the refusal comes after the layout wait. `useChatStrip` is this and nothing else but React.
 */
export class ChatStripKeeper {
  readonly strip: ChatStrip;
  #refused = false;

  /**
   * `retry` is called when a late refusal means the layer should ask again.
   */
  constructor(port: WindowDockPort, afterLayout: AfterLayout, retry: () => void) {
    this.strip = new ChatStrip(port, afterLayout, () => {
      this.#refused = true;
      retry();
    });
  }

  /**
   * The key that changes the layer's effect: the board's frame while a refusal is outstanding, so a
   * hold that was taken is never asked for twice and the camera is not refit again.
   */
  keyFor(retryKey: string): string {
    return this.#refused ? retryKey : "";
  }

  /**
   * Asks for the hold at `width` through `board`, remembering a refusal.
   */
  ask(width: number, board: StripBoard | null, animate: boolean): void {
    this.#refused = !this.strip.hold(width, board, animate);
  }
}
