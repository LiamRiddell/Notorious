/**
 * @module
 * The hidden render windows of the app (#564, ADR-0273): when the core must paint a picture of a
 * board that no window shows, it asks the host for a window the person never sees. The window runs
 * the same page as every other, its two bound functions reach the core's render session of that
 * name alone (the same page end a visible window beyond the first has), and the host closes it when
 * the core says or when the shell reports it gone.
 *
 * The boundary: only a name the core makes (`render-` and digits) is opened; at most
 * MAX_RENDER_WINDOWS exist at once and a name already open is refused; the shell opens the window
 * hidden, never shows it and never gives it focus; the page's own close and quit buttons do
 * nothing; a window that closes on its own is told to the core so the pictures waiting on it are
 * refused at once.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as RenderWindows
 *   participant Shell
 *   Core->>Host: render.open (render-1)
 *   Host->>Shell: openWindow (hidden, native frame, the render end)
 *   Shell-->>Host: a window that is never shown
 *   Host-->>Core: opened
 *   Core->>Host: render.close (render-1)
 *   Host->>Shell: close
 *   Shell-->>Host: closed (by the app, so nothing is reported)
 * ```
 */
import type { ShellWindow } from "@notorious/shell";
import type { RenderOpenOutcome } from "@notorious/core";
import type { WindowEnd } from "./windowHost.ts";
import type { WindowHandlers } from "./appLifetime.ts";
import type { RenderRequests } from "./coreHostTypes.ts";

/**
 * The most render windows open at once, as many as the core opens.
 */
export const MAX_RENDER_WINDOWS = 1;

/**
 * A render window's name: only the core makes one.
 */
const RENDER_NAME = /^render-[0-9]{1,9}$/;

/**
 * What the render windows need of the core host: the render end of a window, and a word that a
 * window closed on its own.
 */
export interface RenderCore {
  receive(message: unknown, window?: string): Promise<unknown>;
  next(cursor: unknown, window?: string): Promise<unknown>;
  renderClosed(window: string): void;
}

/**
 * What the render windows need to open a hidden shell window.
 */
export interface RenderWindowsOptions {
  /**
   * Opens a hidden shell window on the app's page with the page end `end`.
   */
  readonly openWindow: (handlers: WindowHandlers, end: WindowEnd) => ShellWindow;
  readonly core: RenderCore;
  /**
   * Where the host says what it did not do, for the person running it from a terminal.
   */
  readonly log?: (line: string) => void;
}

/**
 * The page end of one render window: every call carries the window's name, so the core answers it
 * as that window's session. The core announces a new page build through the first window's end.
 */
export function renderEnd(core: RenderCore, window: string): WindowEnd {
  return {
    receive: (message) => core.receive(message, window),
    next: (cursor) => core.next(cursor, window),
    announceBuild: () => {},
  };
}

/**
 * The handlers of a window the person cannot reach: nothing it asks of the app is done.
 */
const NO_HANDLERS: WindowHandlers = {
  onCloseRequest: () => {},
  onSystemClose: () => {},
  onQuitRequest: () => {},
};

/**
 * The render windows the shell has open.
 */
export class RenderWindows implements RenderRequests {
  readonly available = true;
  readonly #options: RenderWindowsOptions;
  readonly #open = new Map<string, ShellWindow>();
  /**
   * The windows this host is closing itself, whose close is not reported to the core as a crash.
   */
  readonly #closing = new Set<string>();

  constructor(options: RenderWindowsOptions) {
    this.#options = options;
  }

  /**
   * How many render windows are open now.
   */
  get size(): number {
    return this.#open.size;
  }

  open(window: string): Promise<RenderOpenOutcome> {
    if (!RENDER_NAME.test(window) || this.#open.has(window)) return refused("open_failed");
    if (this.#open.size >= MAX_RENDER_WINDOWS) return refused("open_failed");
    let opened: ShellWindow;
    try {
      opened = this.#options.openWindow(NO_HANDLERS, renderEnd(this.#options.core, window));
    } catch (error) {
      this.#say(`render: the hidden window ${window} did not open (${String(error)})`);
      return refused("open_failed");
    }
    this.#open.set(window, opened);
    void opened.closed.then(() => this.#gone(window, opened));
    return Promise.resolve({ kind: "opened" });
  }

  close(window: string): Promise<void> {
    const found = this.#open.get(window);
    if (found === undefined) return Promise.resolve();
    this.#closing.add(window);
    this.#open.delete(window);
    try {
      found.close();
    } catch (error) {
      this.#say(`render: the hidden window ${window} did not close cleanly (${String(error)})`);
    }
    return Promise.resolve();
  }

  /**
   * Closes every render window, as the app quits does.
   */
  async closeAll(): Promise<void> {
    for (const window of [...this.#open.keys()]) await this.close(window);
  }

  /**
   * A window closed: one this host closed is nothing to report; one that closed on its own is told
   * to the core, which refuses the pictures waiting on it.
   */
  #gone(window: string, shell: ShellWindow): void {
    if (this.#closing.delete(window)) return;
    if (this.#open.get(window) !== shell) return;
    this.#open.delete(window);
    this.#say(`render: the hidden window ${window} closed on its own`);
    this.#options.core.renderClosed(window);
  }

  #say(line: string): void {
    this.#options.log?.(line);
  }
}

/**
 * A refusal, by its fixed reason.
 */
function refused(reason: "open_failed"): Promise<RenderOpenOutcome> {
  return Promise.resolve({ kind: "refused", reason });
}

/**
 * The render requests the core host is started with, before the windows can open. The core host
 * starts before the shell's window opener exists, so it is given this first and the real windows
 * are bound once they do; a request that arrives before then is refused by name.
 */
export class LateRenderRequests implements RenderRequests {
  readonly available: boolean;
  #windows: RenderRequests | null = null;

  constructor(available: boolean) {
    this.available = available;
  }

  /**
   * Gives requests to the windows from now on.
   */
  bind(windows: RenderRequests): void {
    this.#windows = windows;
  }

  open(window: string): Promise<RenderOpenOutcome> {
    return this.#windows?.open(window) ?? refused("open_failed");
  }

  close(window: string): Promise<void> {
    return this.#windows?.close(window) ?? Promise.resolve();
  }
}
