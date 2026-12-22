/**
 * @module
 * The render host (#564, ADR-0273): paints a picture of a board that no window shows, with the
 * page and the image code every picture already uses. The core cannot paint (ADR-0142), so when no
 * window follows the board it opens one hidden render window on it through the shell host, waits
 * until that page follows the board, lets the ordinary picture request go to it, and closes it
 * again a moment after the last picture is done.
 *
 * The boundary:
 *
 * - One render window at a time, kept for `lingerMs` after its last picture so the
 *   frames of one export share it, and never longer than `lifetimeMs`. A request for another
 *   board waits for the window to end, for at most `queueMs`; more than `maxWaiting` waiting are
 *   refused `busy`.
 * - A window that does not open in `openMs`, or whose page does not follow the board in `followMs`,
 *   is closed and the request refused `timed_out`. A window that closes on its own (a crash, the
 *   system) ends the run and every picture waiting on it is refused `closed`.
 * - The render window never takes a vault from a visible window: its session is read-only and
 *   does not count as a window showing the vault (appCore.ts). It reaches only the board it was
 *   opened for.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Opening: acquire (no run yet)
 *   Opening --> Ready: the page follows the board
 *   Opening --> Ending: timed out, refused, or closed
 *   Ready --> Ready: acquire for the same board
 *   Ready --> Lingering: the last lease is released
 *   Lingering --> Ready: acquire for the same board
 *   Lingering --> Ending: linger over, another board waits, or the lifetime is up
 *   Ending --> [*]: the window and the session are closed
 * ```
 */
import { InvalidOperationError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { logFailure } from "./failureLog.ts";
import { RENDER_OPEN_TIMEOUT_MS, RENDER_REFUSAL_TEXT, type RenderPort } from "./renderPort.ts";
import type { RenderRefusal } from "./renderPort.ts";

/**
 * The numbers the render host keeps to.
 */
export interface RenderLimits {
  readonly followMs: number;
  readonly lingerMs: number;
  readonly lifetimeMs: number;
  readonly queueMs: number;
  readonly maxWaiting: number;
}

/**
 * The limits of the render host, in milliseconds except the counts.
 */
export const RENDER_LIMITS: RenderLimits = Object.freeze({
  /**
   * How long the page has to follow the board once the window is open.
   */
  followMs: 20_000,
  /**
   * How long a window is kept after its last picture.
   */
  lingerMs: 2_000,
  /**
   * The longest a render window lives.
   */
  lifetimeMs: 120_000,
  /**
   * How long a request waits for the window of another board to end.
   */
  queueMs: 60_000,
  /**
   * How many requests may wait for a window.
   */
  maxWaiting: 8,
});

/**
 * What the render host needs of the core: the session of a render window, whether a page follows
 * a board, and refusing the pictures waiting on a window that ended.
 */
export interface RenderSessions {
  /**
   * Gives the render window its session, read-only on `board` of `vault`. Rejects with a
   * `RenderRefused` saying why not.
   */
  open(window: string, vault: string, board: string): Promise<void>;
  /**
   * Ends the session once the window is closed, refusing the pictures still waiting on `board`
   * when no other window follows it.
   */
  close(window: string, board: string, message: string): Promise<void>;
  /**
   * Whether a page follows `board` now.
   */
  followed(board: string): boolean;
}

/**
 * A render window the core would not give a session, or could not open: an
 * InvalidOperationError (`core.render-refused`) whose `reason` is the refusal an agent is told.
 */
export class RenderRefused extends InvalidOperationError {
  readonly reason: RenderRefusal;

  constructor(reason: RenderRefusal, cause?: unknown) {
    super({
      code: "core.render-refused",
      message: RENDER_REFUSAL_TEXT[reason],
      context: { reason },
      ...(cause === undefined ? {} : { cause }),
    });
    this.name = "RenderRefused";
    this.reason = reason;
  }
}

/**
 * The right to use the render window until released.
 */
export interface RenderLease {
  /**
   * Lets the window go; it closes shortly after the last lease is released. Safe to call twice.
   */
  release(): void;
}

/**
 * The window, or why there is none.
 */
export type RenderAcquired =
  | { readonly ok: true; readonly lease: RenderLease }
  | { readonly ok: false; readonly reason: RenderRefusal; readonly message: string };

/**
 * The options of a render host.
 */
export interface RenderHostOptions {
  readonly limits?: Partial<RenderLimits>;
  /**
   * How long the host may take to open the window; RENDER_OPEN_TIMEOUT_MS unless given.
   */
  readonly openMs?: number;
}

/**
 * One render window and the work using it.
 */
interface Run {
  readonly window: string;
  readonly vault: string;
  readonly board: string;
  leases: number;
  /**
   * Settles once the window is open and its page follows the board: null, or why not.
   */
  ready: Promise<RenderRefusal | null>;
  /**
   * Settles the wait for a page to follow the board: null when one does, why not otherwise.
   */
  follow: ((why: RenderRefusal | null) => void) | null;
  linger: ReturnType<typeof setTimeout> | null;
  lifetime: ReturnType<typeof setTimeout> | null;
  ending: Promise<void> | null;
}

/**
 * A refusal with its fixed words.
 */
function refused(reason: RenderRefusal): RenderAcquired {
  return { ok: false, reason, message: RENDER_REFUSAL_TEXT[reason] };
}

/**
 * The render windows of the app.
 */
export class RenderHost {
  readonly #port: RenderPort;
  readonly #sessions: RenderSessions;
  readonly #limits: RenderLimits;
  readonly #openMs: number;
  #run: Run | null = null;
  #waiting = 0;
  #next = 1;
  #closed = false;
  /**
   * Told whenever a run has ended, so a request waiting for the window can start its own.
   */
  readonly #ended = new Set<() => void>();

  constructor(port: RenderPort, sessions: RenderSessions, options: RenderHostOptions = {}) {
    this.#port = port;
    this.#sessions = sessions;
    this.#limits = { ...RENDER_LIMITS, ...options.limits };
    this.#openMs = options.openMs ?? RENDER_OPEN_TIMEOUT_MS;
  }

  /**
   * Whether the host can open a render window at all.
   */
  get available(): boolean {
    return this.#port.available && !this.#closed;
  }

  /**
   * Whether a render window is open or a request waits for one, so a picture nobody asked for
   * (a preview painted in the background) should wait.
   */
  get busy(): boolean {
    return this.#run !== null || this.#waiting > 0;
  }

  /**
   * The board the render window is open on now, or null.
   */
  get board(): string | null {
    return this.#run?.board ?? null;
  }

  /**
   * Asks for the render window on `board` of `vault`: the one already open on it, or a new one
   * once the one open on another board has ended.
   */
  async acquire(vault: string, board: string): Promise<RenderAcquired> {
    if (!this.available) return refused("unavailable");
    if (this.#waiting >= this.#limits.maxWaiting) return refused("busy");
    this.#waiting++;
    try {
      return await this.#take(vault, board);
    } finally {
      this.#waiting--;
    }
  }

  /**
   * Tells the host a page now follows `board`.
   */
  followed(board: string): void {
    const run = this.#run;
    if (run !== null && run.board === board) run.follow?.(null);
  }

  /**
   * Tells the host the shell closed the window `window` on its own (a crash, the system): the run
   * ends and the pictures waiting on it are refused.
   */
  windowClosed(window: string): void {
    const run = this.#run;
    if (run !== null && run.window === window) {
      void this.#end(run, RENDER_REFUSAL_TEXT.closed);
    }
  }

  /**
   * Ends the render window, as the app closes does.
   */
  async closeAll(): Promise<void> {
    this.#closed = true;
    const run = this.#run;
    if (run !== null) await this.#end(run, "the app is closing");
    for (const wake of [...this.#ended]) wake();
  }

  /**
   * Joins the run on the board, or waits for the run on another board to end and starts a new one.
   */
  async #take(vault: string, board: string): Promise<RenderAcquired> {
    const deadline = Date.now() + this.#limits.queueMs;
    while (!this.#closed) {
      const run = this.#run;
      if (run === null) return await this.#start(vault, board);
      if (run.board === board && run.vault === vault && run.ending === null) {
        return await this.#join(run);
      }
      // Another board has the window: it ends as soon as its pictures are done.
      if (run.leases === 0) void this.#end(run, RENDER_REFUSAL_TEXT.closed);
      if (!(await this.#untilEnded(deadline))) return refused("timed_out");
    }
    return refused("unavailable");
  }

  /**
   * Waits until a run has ended or the deadline passes; true when one ended.
   */
  #untilEnded(deadline: number): Promise<boolean> {
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.#ended.delete(wake);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.#ended.delete(wake);
        resolve(false);
      }, Math.max(0, deadline - Date.now()));
      this.#ended.add(wake);
    });
  }

  /**
   * Uses the run already open.
   */
  async #join(run: Run): Promise<RenderAcquired> {
    this.#hold(run);
    const why = await run.ready;
    if (why !== null) {
      this.#let(run);
      return refused(why);
    }
    return { ok: true, lease: this.#leaseOn(run) };
  }

  /**
   * Opens a render window and holds it for the first request.
   */
  async #start(vault: string, board: string): Promise<RenderAcquired> {
    const run: Run = {
      window: `render-${this.#next++}`,
      vault,
      board,
      leases: 1,
      ready: Promise.resolve(null),
      follow: null,
      linger: null,
      lifetime: null,
      ending: null,
    };
    // Set before anything waits, so a second request sees this run and joins it.
    this.#run = run;
    run.ready = this.#boot(run);
    const why = await run.ready;
    if (why !== null) {
      await this.#end(run, RENDER_REFUSAL_TEXT[why]);
      return refused(why);
    }
    return { ok: true, lease: this.#leaseOn(run) };
  }

  /**
   * Gives the run its session and its hidden window, then waits for the page to follow the board.
   */
  async #boot(run: Run): Promise<RenderRefusal | null> {
    try {
      await this.#sessions.open(run.window, run.vault, run.board);
    } catch (error) {
      return error instanceof RenderRefused ? error.reason : "open_failed";
    }
    const opened = await this.#port.open(run.window, this.#openMs)
      .catch((error) => loggedFallback(error, null, "core"));
    if (opened === null || opened.kind === "refused") {
      return opened?.kind === "refused" ? opened.reason : "open_failed";
    }
    run.lifetime = setTimeout(
      () => void this.#end(run, RENDER_REFUSAL_TEXT.timed_out),
      this.#limits.lifetimeMs,
    );
    return await this.#untilFollowed(run);
  }

  /**
   * Waits for a page to follow the run's board, for at most `followMs`.
   */
  #untilFollowed(run: Run): Promise<RenderRefusal | null> {
    if (this.#sessions.followed(run.board)) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        run.follow = null;
        resolve("timed_out");
      }, this.#limits.followMs);
      run.follow = (why) => {
        clearTimeout(timer);
        run.follow = null;
        resolve(why);
      };
    });
  }

  /**
   * Counts a user of the run and stops it lingering.
   */
  #hold(run: Run): void {
    run.leases++;
    if (run.linger !== null) clearTimeout(run.linger);
    run.linger = null;
  }

  /**
   * Counts a user of the run as gone; the window closes shortly after the last one.
   */
  #let(run: Run): void {
    run.leases = Math.max(0, run.leases - 1);
    if (run.leases > 0 || run.ending !== null) return;
    // A request for another board is waiting: nothing lingers.
    const wait = this.#waiting > 0 ? 0 : this.#limits.lingerMs;
    run.linger = setTimeout(() => void this.#end(run, RENDER_REFUSAL_TEXT.closed), wait);
  }

  /**
   * The lease a request holds: released once, whatever the caller does.
   */
  #leaseOn(run: Run): RenderLease {
    let released = false;
    return {
      release: () => {
        if (released) return;
        released = true;
        this.#let(run);
      },
    };
  }

  /**
   * Closes the run's window and session, once.
   */
  #end(run: Run, why: string): Promise<void> {
    run.ending ??= (async () => {
      if (run.linger !== null) clearTimeout(run.linger);
      if (run.lifetime !== null) clearTimeout(run.lifetime);
      run.follow?.("closed");
      await this.#port.close(run.window).catch((error) => logFailure(error));
      await this.#sessions.close(run.window, run.board, why).catch((error) => logFailure(error));
      if (this.#run === run) this.#run = null;
      for (const wake of [...this.#ended]) wake();
    })();
    return run.ending;
  }
}
