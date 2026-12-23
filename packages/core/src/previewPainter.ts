/**
 * @module
 * Previews for boards nobody opens (#160, ADR-0280). A board's preview picture is painted by the
 * page that shows the board, so a board never opened on this device has none, and one changed
 * elsewhere (a synced edit, an agent) keeps its old picture. `PreviewPainter` fills those in
 * with the hidden render window (ADR-0273), in the background, politely:
 *
 * - Only the vault the person opened, and only its boards: a session starts when that vault is
 *   shown and ends when it is not.
 * - Only when the app is idle: nothing was edited in the vault (by a person or an agent) and no
 *   window opened a board for `IDLE_MS`, no render window is busy with a picture someone asked for, and the system is not
 *   in battery saver. A board a window shows is left to that window.
 * - One board at a time, `GAP_MS` apart, at most `MAX_ATTEMPTS` in a session, and the session
 *   stops after `MAX_FAILURES` failures in a row (a render window that will not start, a vault
 *   moved away, a disk that is full), so a fault costs three tries, never a loop.
 * - A board whose picture could not be made is tried again in the next pass, after the rescan wait,
 *   while the session lasts.
 * - Only a board whose picture is missing or was painted for other edits than the board holds now
 *   (its stamp, see the vault's `boardStamp`). A board that changes while it is painted is not
 *   saved; the picture is checked and kept by `BoardPreviews`, which trusts nothing it is given.
 * - A board with nothing on it is not painted, and is looked at again only once its stamp moves
 *   on, so a board made empty and filled later (by an agent, say) still gets its picture.
 *
 * It decides when and what; the ports do the work, so the rules are tested without a window.
 *
 * ```mermaid
 * flowchart TD
 *   TICK["step"] --> GATE{"idle, not on battery saver, render window free?"}
 *   GATE -->|"no"| WAIT["wait and look again"]
 *   GATE -->|"yes"| NEXT["next board: stamp, picture kept for it?"]
 *   NEXT -->|"fresh"| NEXT
 *   NEXT -->|"missing or old"| PAINT["render window paints it"]
 *   PAINT --> SAME{"stamp unchanged?"}
 *   SAME -->|"yes"| SAVE["checked and kept"] --> TELL["vault.preview event"]
 *   SAME -->|"no"| DROP["picture dropped"]
 *   NEXT -->|"all fresh"| REST["look again in 5 minutes"]
 * ```
 */
import { logFailure } from "./failureLog.ts";
import type { PreviewLook } from "@notorious/protocol";

/**
 * How long nothing may have been edited in the vault before a board is painted, in milliseconds.
 */
export const IDLE_MS = 15_000;

/**
 * How long after a vault is shown the first board is looked at.
 */
export const START_DELAY_MS = 20_000;

/**
 * How long to wait before looking again when the app is busy.
 */
export const BUSY_RETRY_MS = 10_000;

/**
 * How long to wait before looking again when the system is saving power.
 */
export const POWER_RETRY_MS = 60_000;

/**
 * The pause between one board's picture and the next.
 */
export const GAP_MS = 3_000;

/**
 * The pause between two boards' stamps being read, so reading them never holds the vault worker.
 */
export const CHECK_GAP_MS = 20;

/**
 * How long after every board was found fresh the vault is looked at again, for boards changed by
 * a sync or an agent in the meantime.
 */
export const RESCAN_MS = 300_000;

/**
 * The most boards painted, or tried, in one session of a vault.
 */
export const MAX_ATTEMPTS = 40;

/**
 * The failures in a row after which the session stops.
 */
export const MAX_FAILURES = 3;

/**
 * The most boards the window may ask to have painted first in one session.
 */
export const MAX_HINTS = 64;

/**
 * The painter's timing and limits, as one object so a test can shorten them.
 */
export interface PainterTiming {
  readonly idleMs: number;
  readonly startDelayMs: number;
  readonly busyRetryMs: number;
  readonly powerRetryMs: number;
  readonly gapMs: number;
  readonly checkGapMs: number;
  readonly rescanMs: number;
  readonly maxAttempts: number;
  readonly maxFailures: number;
  readonly maxHints: number;
}

/**
 * The timing and limits the app runs with.
 */
export const PAINTER_TIMING: PainterTiming = Object.freeze({
  idleMs: IDLE_MS,
  startDelayMs: START_DELAY_MS,
  busyRetryMs: BUSY_RETRY_MS,
  powerRetryMs: POWER_RETRY_MS,
  gapMs: GAP_MS,
  checkGapMs: CHECK_GAP_MS,
  rescanMs: RESCAN_MS,
  maxAttempts: MAX_ATTEMPTS,
  maxFailures: MAX_FAILURES,
  maxHints: MAX_HINTS,
});

/**
 * A preview as the render window painted it.
 */
export interface PaintedPreview {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly area: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

/**
 * What the painter needs of the core, so its rules are tested without a window.
 */
export interface PreviewPainterPorts {
  now(): number;
  /**
   * Runs `run` after `ms` milliseconds; the returned function cancels it.
   */
  later(run: () => void, ms: number): () => void;
  /**
   * The ids of the boards of `vault` now, in the order the vault lists them.
   */
  boards(vault: string): readonly string[];
  /**
   * Whether a window shows `board`, so that window keeps its picture.
   */
  followed(board: string): boolean;
  /**
   * Whether the render window is busy with a picture, or one waits for it.
   */
  renderBusy(): boolean;
  stamp(vault: string, board: string): Promise<string>;
  needsPaint(vault: string, board: string, look: PreviewLook, stamp: string): Promise<boolean>;
  /**
   * Paints `board` in `look` with the render window; "empty" for a board with nothing to paint,
   * null when nothing could be painted.
   */
  paint(
    vault: string,
    board: string,
    look: PreviewLook,
  ): Promise<PaintedPreview | "empty" | null>;
  /**
   * Keeps the picture; whether it was kept.
   */
  save(
    vault: string,
    board: string,
    look: PreviewLook,
    painted: PaintedPreview,
    stamp: string,
  ): Promise<boolean>;
  /**
   * Tells the window a board has a new picture.
   */
  saved(vault: string, board: string): void;
}

/**
 * Why the painter is waiting, or null while it works.
 */
export type PainterPause = "editing" | "busy" | "power" | "starting" | "resting" | "stopped" | null;

/**
 * What the painter has done in the session, for tests and the log.
 */
export interface PainterStatus {
  readonly vault: string | null;
  readonly painted: number;
  readonly attempts: number;
  readonly failures: number;
  readonly pause: PainterPause;
}

/**
 * Paints the previews of the boards of the vault the person opened that have none or whose
 * picture is out of date.
 */
export class PreviewPainter {
  readonly #ports: PreviewPainterPorts;
  readonly #timing: PainterTiming;
  #vault: string | null = null;
  #look: PreviewLook = "light";
  #lowPower = false;
  #lastActivity = Number.NEGATIVE_INFINITY;
  #cancel: (() => void) | null = null;
  #running = false;
  #pause: PainterPause = "stopped";
  #painted = 0;
  #attempts = 0;
  #failures = 0;
  #hinted = 0;
  /**
   * The boards found fresh in this pass, so each is read once a pass.
   */
  #fresh = new Set<string>();
  /**
   * The boards given up on in this pass: failed or changed while painted.
   */
  #given = new Set<string>();
  /**
   * The boards found with nothing to paint, by the stamp they had then. One is looked at again
   * once its stamp changes (an agent fills a board made empty), never at the same stamp (#1223).
   */
  #empty = new Map<string, string>();
  /**
   * The boards left to look at in this pass, the next first; null between passes.
   */
  #queue: string[] | null = null;
  #closed = false;

  constructor(ports: PreviewPainterPorts, timing: Partial<PainterTiming> = {}) {
    this.#ports = ports;
    this.#timing = { ...PAINTER_TIMING, ...timing };
  }

  get status(): PainterStatus {
    return {
      vault: this.#vault,
      painted: this.#painted,
      attempts: this.#attempts,
      failures: this.#failures,
      pause: this.#pause,
    };
  }

  /**
   * A vault is shown in the first window: a new session starts for it.
   */
  vaultOpened(vault: string): void {
    if (this.#closed) return;
    this.#reset();
    this.#vault = vault;
    this.#pause = "starting";
    this.#schedule(this.#timing.startDelayMs);
  }

  /**
   * The first window shows no vault now: the session ends.
   */
  vaultClosed(): void {
    this.#reset();
    this.#vault = null;
    this.#pause = "stopped";
  }

  /**
   * Ends the painter for good, as the app closing does.
   */
  stop(): void {
    this.#closed = true;
    this.vaultClosed();
  }

  /**
   * Something was edited in the shown vault, by a person or an agent, an agent asked for a
   * picture, or a window opened a board (#1469): the painter waits `IDLE_MS` from now.
   *
   * When `board` is given, it is the board that was edited. Its picture is out of date, so it is
   * looked at in the next quiet, even when the painter is resting until its next pass: a board an
   * agent made or filled while no window showed it gets its picture within the idle wait, not up
   * to `RESCAN_MS` later (#3973).
   */
  noteActivity(board?: string): void {
    this.#lastActivity = this.#ports.now();
    const vault = this.#vault;
    if (board === undefined || vault === null || this.#pause === "stopped") return;
    const vaultBoards = this.#ports.boards(vault);
    if (!vaultBoards.includes(board)) return;
    this.#given.delete(board);
    this.#empty.delete(board);
    this.#fresh.delete(board);
    if (this.#queue !== null) {
      // A pass is under way: the board goes first in it, even if the pass had already gone by it.
      this.#queue = [board, ...this.#queue.filter((queued) => queued !== board)];
    }
    // Only a resting painter has no pass to wait for, so it starts one, with the board first and
    // then the rest, after the idle wait.
    if (this.#pause !== "resting") return;
    this.#queue = [board, ...vaultBoards.filter((other) => other !== board)];
    this.#schedule(this.#timing.idleMs + this.#timing.checkGapMs);
  }

  /**
   * Whether the system is saving power; nothing is painted while it is.
   */
  setLowPower(low: boolean): void {
    this.#lowPower = low === true;
  }

  /**
   * The look the person's screen is in; previews are painted in it. A new look starts the vault
   * over, since the pictures kept for the other look say nothing about this one.
   */
  setLook(look: PreviewLook): void {
    if (look === this.#look) return;
    this.#look = look;
    this.#fresh.clear();
    this.#queue = null;
    if (this.#vault !== null && this.#pause !== "stopped") {
      this.#schedule(this.#timing.startDelayMs);
    }
  }

  /**
   * The window asks for `board` to be looked at before the others (a card on Home that came into
   * view without a picture). Answers whether it was taken: the session is on, the board is in the
   * vault and fewer than `MAX_HINTS` have been asked.
   */
  hint(board: string): boolean {
    const vault = this.#vault;
    if (vault === null || this.#pause === "stopped" || this.#hinted >= this.#timing.maxHints) {
      return false;
    }
    if (!this.#ports.boards(vault).includes(board)) return false;
    this.#hinted += 1;
    this.#queue ??= [...this.#ports.boards(vault)];
    this.#queue = [board, ...this.#queue.filter((queued) => queued !== board)];
    this.#given.delete(board);
    this.#empty.delete(board);
    this.#fresh.delete(board);
    if (this.#pause === "resting") this.#schedule(this.#timing.checkGapMs);
    return true;
  }

  #reset(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#painted = 0;
    this.#attempts = 0;
    this.#failures = 0;
    this.#hinted = 0;
    this.#fresh = new Set();
    this.#given = new Set();
    this.#empty = new Map();
    this.#queue = null;
  }

  #schedule(ms: number): void {
    this.#cancel?.();
    this.#cancel = this.#ports.later(() => {
      this.#cancel = null;
      void this.#step();
    }, Math.max(0, ms));
  }

  /**
   * How long to wait before the app is quiet enough, or null when it is.
   */
  #wait(): { readonly ms: number; readonly why: Exclude<PainterPause, null> } | null {
    if (this.#lowPower) return { ms: this.#timing.powerRetryMs, why: "power" };
    const quiet = this.#ports.now() - this.#lastActivity;
    if (quiet < this.#timing.idleMs) {
      return { ms: this.#timing.idleMs - quiet + this.#timing.checkGapMs, why: "editing" };
    }
    if (this.#ports.renderBusy()) return { ms: this.#timing.busyRetryMs, why: "busy" };
    return null;
  }

  /**
   * One step: wait if the app is not quiet, else find the next board to paint and paint it.
   */
  async #step(): Promise<void> {
    const vault = this.#vault;
    if (this.#running || vault === null || this.#closed) return;
    this.#running = true;
    try {
      const wait = this.#wait();
      if (wait !== null) {
        this.#pause = wait.why;
        this.#schedule(wait.ms);
        return;
      }
      const found = await this.#next(vault);
      if (this.#vault !== vault) return;
      if (found === "waiting") return;
      if (found !== null && this.#waitAgain(found.board)) return;
      if (found === null) {
        this.#pause = "resting";
        this.#fresh = new Set();
        // A board that failed this pass is tried again in the next, so one failure that was only
        // bad luck (a window that opened late, an answer that came too late) does not cost the
        // board its picture for the whole session. The failures still count in a row, and the
        // attempts are bounded, so a board that always fails ends the session, never a loop.
        this.#given = new Set();
        this.#schedule(this.#timing.rescanMs);
        return;
      }
      this.#pause = null;
      await this.#paintOne(vault, found.board, found.stamp);
    } catch (error) {
      // The painter never throws into the core; a fault counts as a failure, is logged, and the
      // next board is tried after the gap unless that was the last failure allowed.
      logFailure(error);
      this.#failed();
      if (this.#vault === vault && this.#pause !== "stopped") this.#schedule(this.#timing.gapMs);
    } finally {
      this.#running = false;
    }
  }

  /**
   * Before a board is painted, looks once more at whether the app is still quiet: reading its
   * stamp took a moment, and a person who opened a board or edited in that moment is not made to
   * share the core with a picture (#1469). Answers true, with the board put back first in line
   * and a step scheduled for when the app is quiet, when it is not.
   */
  #waitAgain(board: string): boolean {
    const wait = this.#wait();
    if (wait === null) return false;
    this.#queue ??= [];
    this.#queue.unshift(board);
    this.#pause = wait.why;
    this.#schedule(wait.ms);
    return true;
  }

  /**
   * The next board whose picture is missing or out of date, or null when every board is fresh, or
   * "waiting" when the app turned busy while boards were read (a step is then scheduled) or the
   * session ended.
   */
  async #next(vault: string): Promise<{ board: string; stamp: string } | null | "waiting"> {
    this.#queue ??= [...this.#ports.boards(vault)];
    for (let board = this.#queue.shift(); board !== undefined; board = this.#queue.shift()) {
      if (this.#fresh.has(board) || this.#given.has(board) || this.#ports.followed(board)) continue;
      const wait = this.#wait();
      if (wait !== null) {
        // The board is looked at again once the app is quiet.
        this.#queue.unshift(board);
        this.#pause = wait.why;
        this.#schedule(wait.ms);
        return "waiting";
      }
      // A pause between boards, so reading their stamps never holds the vault worker.
      await new Promise<void>((resolve) => this.#ports.later(resolve, this.#timing.checkGapMs));
      if (this.#vault !== vault) return "waiting";
      const stale = await this.#stale(vault, board);
      if (this.#vault !== vault) return "waiting";
      if (typeof stale === "string") return { board, stamp: stale };
      if (this.#pause === "stopped") return "waiting";
    }
    this.#queue = null;
    return null;
  }

  /**
   * The board's stamp when its picture needs painting, false when it is fresh, null when the
   * board cannot be read (a board gone, a vault out of reach), which is given up on.
   */
  async #stale(vault: string, board: string): Promise<string | false | null> {
    try {
      const stamp = await this.#ports.stamp(vault, board);
      if (this.#empty.get(board) === stamp) {
        this.#fresh.add(board);
        return false;
      }
      if (!(await this.#ports.needsPaint(vault, board, this.#look, stamp))) {
        this.#fresh.add(board);
        return false;
      }
      return stamp;
    } catch (error) {
      // A board gone or a vault out of reach is given up on; why is logged unless it was a
      // refusal.
      logFailure(error);
      this.#given.add(board);
      this.#failed();
      return null;
    }
  }

  async #paintOne(vault: string, board: string, stamp: string): Promise<void> {
    if (this.#attempts >= this.#timing.maxAttempts) {
      this.#pause = "stopped";
      return;
    }
    this.#attempts += 1;
    const look = this.#look;
    const painted = await this.#ports.paint(vault, board, look);
    if (this.#vault !== vault) return;
    if (painted === "empty") {
      this.#empty.set(board, stamp);
      this.#fresh.add(board);
    } else if (painted === null) {
      this.#given.add(board);
      this.#failed();
    } else if (await this.#unchanged(vault, board, stamp)) {
      if (await this.#ports.save(vault, board, look, painted, stamp)) {
        this.#painted += 1;
        this.#failures = 0;
        this.#fresh.add(board);
        this.#ports.saved(vault, board);
      } else {
        this.#given.add(board);
        this.#failed();
      }
    } else {
      // The board changed while it was painted: this picture is already old; the board is looked
      // at again once the app is quiet.
      this.#fresh.delete(board);
    }
    if (this.#vault === vault && this.#pause !== "stopped") this.#schedule(this.#timing.gapMs);
  }

  /**
   * Whether the board still has the stamp it was painted at.
   */
  async #unchanged(vault: string, board: string, stamp: string): Promise<boolean> {
    try {
      return (await this.#ports.stamp(vault, board)) === stamp;
    } catch (error) {
      // A board that cannot be read now is not the board that was painted; why is logged.
      logFailure(error);
      return false;
    }
  }

  #failed(): void {
    this.#failures += 1;
    if (this.#failures >= this.#timing.maxFailures) {
      this.#pause = "stopped";
      this.#cancel?.();
      this.#cancel = null;
    }
  }
}
