/**
 * @module
 * How long Notorious runs (ADR-0036): closing the window leaves it running in the tray, so
 * agents keep working, until the person chooses Quit from the tray menu, or, with Settings,
 * General set to quit, until the window closes. `deno desktop` ends the process the moment its
 * last window closes, so the window the app keeps is hidden into the tray, never closed, and
 * Quit saves everything before anything closes. A close by Windows (Alt+F4, the taskbar) ends
 * the process at once; the app records it, so the next start does not call it a crash. The
 * tray says whether agents are working and whether one is asking to connect, and opens the
 * window again: the same window, shown as it was left, never a new one loading its page (#1225).
 * The one time the first window is gone while the app runs on, Windows closed it while other
 * windows were open, and the app at once opens a stand-in for it, hidden, so the tray still
 * shows a window that has its page drawn.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Window: start
 *   Window --> Tray: the close button (keep running): hidden
 *   Window --> [*]: the close button (quit), or Alt+F4
 *   Tray --> Window: Open Notorious, a click on the icon, or a second start
 *   Window --> [*]: Quit in the tray
 *   Tray --> [*]: Quit in the tray
 * ```
 */
import { APPROVAL_REQUEST } from "@notorious/protocol";
import type { Shell, ShellTray, ShellWindow, TrayMenuItem } from "@notorious/shell";
import { check, fieldsOf, list, unknownValue } from "@notorious/validation";
import { type LaunchRequest, NO_LAUNCH } from "./launchRequest.ts";
import { isNotoriousError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * What the app's lifetime reads from the core: how agents are getting on, and the choice for
 * the last window.
 */
export interface LifetimeCore {
  listen(listener: (event: { readonly type: string }) => void): () => void;
  snapshot(): Promise<{
    readonly working?: readonly string[];
    readonly approvals?: readonly unknown[];
    readonly preferences?: { readonly close?: string };
  }>;
}

/**
 * What the lifetime asks of the window it opens: to be told when the page's close button asks
 * to close it, and at once when Windows closes it.
 */
export interface WindowHandlers {
  readonly onCloseRequest: () => void;
  readonly onSystemClose: () => void;
  readonly onQuitRequest: () => void;
}

/**
 * How the lifetime asks for its window: shown at once, or kept ready behind the tray (#1225).
 */
export interface KeptWindowLook {
  /**
   * Opens the window hidden; its page loads, and `show()` brings it forward as it is.
   */
  readonly startsHidden?: boolean;
}

/**
 * What the lifetime needs: the shell, a way to open the window, the tray's icon, the core and
 * what quitting does.
 */
export interface LifetimeOptions {
  readonly shell: Shell;
  readonly openWindow: (handlers: WindowHandlers, look?: KeptWindowLook) => ShellWindow;
  readonly trayIcon: Uint8Array | null;
  readonly core: LifetimeCore;
  /**
   * Saves every board, ends each agent session and stops the core; the process then exits.
   */
  readonly quit: () => Promise<void>;
  /**
   * Records, synchronously, that Windows closed the window (Alt+F4, the taskbar): the runtime
   * ends the process right after, before anything asynchronous can run.
   */
  readonly closedByWindows?: () => void;
  /**
   * Told what a later start was started on (a vault folder, ADR-0256), once the window has come
   * forward. Nothing opens the vault yet, so the app only says what it was asked.
   */
  readonly onLaunch?: (launch: LaunchRequest) => void;
  /**
   * How many windows beyond the first are open (#246, ADR-0271). While one is, closing the first
   * window never ends the app: it hides, and the others carry on.
   */
  readonly otherWindows?: () => number;
}

/**
 * The tray menu for how agents are getting on: Open Notorious, a line on agents, a line for an
 * agent asking to connect, then Quit.
 */
export function trayMenu(working: number, asking: number): TrayMenuItem[] {
  const agents = working === 0
    ? "No agents are working"
    : working === 1
    ? "An agent is working on 1 board"
    : `Agents are working on ${working} boards`;
  return [
    { id: "open", label: "Open Notorious", enabled: true },
    "separator",
    { id: "agents", label: agents, enabled: false },
    ...(asking === 0
      ? []
      : [{ id: "asking", label: "An agent is asking to connect", enabled: true }]),
    "separator",
    { id: "quit", label: "Quit Notorious", enabled: true },
  ];
}

/**
 * The tray's tooltip for how agents are getting on.
 */
export function trayTooltip(working: number, asking: number): string {
  if (asking > 0) return "Notorious, an agent is asking to connect";
  return working === 0 ? "Notorious" : "Notorious, agents are working";
}

/**
 * The most requests one `agent.approvals` event is read for: far past the few that may wait at
 * once, so a real event is never cut short.
 */
const MAX_APPROVALS = 1_000;

/**
 * The requests of an `agent.approvals` event, as a list read entry by entry below.
 */
const APPROVALS = fieldsOf({ approvals: list(unknownValue(), { max: MAX_APPROVALS }) });

/**
 * The ids of the agent requests in an `agent.approvals` event that are still waiting. A request
 * that is not a well formed `APPROVAL_REQUEST` is skipped, so one bad entry hides only itself.
 */
export function waitingRequests(event: unknown): string[] {
  const read = check(APPROVALS, event);
  if (!read.ok) return [];
  return read.value.approvals.flatMap((entry) => {
    const request = check(APPROVAL_REQUEST, entry);
    return request.ok && request.value.status === "waiting" ? [request.value.id] : [];
  });
}

/**
 * The app's windows, its tray and when it quits.
 */
export class AppLifetime {
  readonly #options: LifetimeOptions;
  #window: ShellWindow | null = null;
  /**
   * Whether the window is hidden in the tray.
   */
  #hidden = false;
  /**
   * Whether the window kept is a stand-in for a first window Windows closed while other windows
   * were open (#1225): opened hidden, and not yet shown.
   */
  #standIn = false;
  #tray: ShellTray | null = null;
  #quitting: Promise<void> | null = null;
  /**
   * The agent requests already flashed for, so each one flashes the taskbar once.
   */
  #flashed = new Set<string>();

  constructor(options: LifetimeOptions) {
    this.#options = options;
  }

  /**
   * Opens the window and the tray, and keeps the tray's menu up to date.
   */
  start(): void {
    this.openWindow();
    const icon = this.#options.trayIcon;
    this.#tray = icon === null ? null : this.#options.shell.openTray(icon, "Notorious");
    this.#tray?.onClick(() => this.openWindow());
    this.#tray?.onMenu((id) => {
      if (id === "open" || id === "asking") this.openWindow();
      if (id === "quit") void this.quit();
    });
    this.#options.core.listen((event) => {
      if (event.type === "agent.approvals") this.#flashFor(waitingRequests(event));
      if (event.type === "boards.working" || event.type === "agent.approvals") {
        void this.#refresh();
      }
    });
    void this.#refresh();
  }

  /**
   * Opens the window, shows it again from the tray, or brings the open one to the front, and then
   * tells `onLaunch` what a later start was started on, when it was started on something.
   */
  openWindow(launch: LaunchRequest = NO_LAUNCH): void {
    if (this.#quitting !== null) return;
    this.#showWindow();
    if (launch.vault !== null) this.#options.onLaunch?.(launch);
  }

  /**
   * Opens the window, shows it again from the tray, or brings the open one to the front.
   */
  #showWindow(): void {
    if (this.#window !== null && this.#hidden) {
      this.#hidden = false;
      this.#standIn = false;
      return this.#window.show();
    }
    if (this.#window !== null) return this.#window.bringForward();
    this.#open(false);
  }

  /**
   * Opens the first window, shown, or hidden as a stand-in kept ready for the tray.
   */
  #open(startsHidden: boolean): void {
    const handlers: WindowHandlers = {
      onCloseRequest: () => void this.#closeRequested(),
      // With other windows open the app goes on, so there is no close to record as a quit.
      onSystemClose: () => {
        if (this.#others() === 0) this.#options.closedByWindows?.();
      },
      onQuitRequest: () => void this.quit(),
    };
    const window = startsHidden
      ? this.#options.openWindow(handlers, { startsHidden: true })
      : this.#options.openWindow(handlers);
    this.#window = window;
    this.#hidden = startsHidden;
    this.#standIn = startsHidden;
    void window.closed.then(() => this.#closed(window));
  }

  /**
   * Whether the window is on screen now: open and not hidden in the tray.
   */
  get windowOpen(): boolean {
    return this.#window !== null && !this.#hidden;
  }

  /**
   * Quits once: hides the window and closes the tray, then saves and stops everything. The
   * window is never closed first, since the runtime would end the process before the save.
   */
  quit(): Promise<void> {
    this.#quitting ??= (async () => {
      this.#window?.hide();
      this.#hidden = true;
      this.#tray?.close();
      await this.#options.quit();
    })();
    return this.#quitting;
  }

  /**
   * The page's close button, once the person has agreed to close: the window hides into the
   * tray, unless the person chose to quit with the last window, or there is no tray to keep
   * running in.
   */
  async #closeRequested(): Promise<void> {
    const window = this.#window;
    if (window === null || this.#quitting !== null) return;
    // Other windows are still open: only this one goes, and the app ends with the last of them.
    if (this.#others() > 0) {
      window.hide();
      this.#hidden = true;
      return;
    }
    const snapshot = await this.#snapshot();
    if (snapshot?.preferences?.close !== "quit" && this.#tray !== null) {
      window.hide();
      this.#hidden = true;
      return;
    }
    await this.quit();
  }

  /**
   * The window is gone: Windows closed it, which ends the process, or it closed some other way.
   * With no other window open nothing is left to show, so Notorious quits, saving what it can.
   * With others open the app runs on, and a stand-in is opened hidden at once, so the tray, a
   * click on its icon or a second start shows a window whose page is already drawn rather than
   * one that starts its page and the launch screen over (#1225).
   */
  #closed(window: ShellWindow): void {
    if (this.#window !== window) return;
    // A stand-in that closed before anyone showed it is not replaced, so no loop of them opens.
    const replace = !this.#standIn && this.#quitting === null;
    this.#window = null;
    this.#standIn = false;
    // Windows beyond the first keep the app running; the last of them ends it (`othersClosed`).
    if (this.#others() === 0) return void this.quit();
    if (!replace) return;
    try {
      this.#open(true);
    } catch (error) {
      // No stand-in: the tray opens a new window when asked, as it did before one was kept. Why
      // the stand-in failed is logged.
      logError(UnexpectedError.from(error, "shell"));
    }
  }

  /**
   * The last window beyond the first has closed. With the first window gone too, nothing is left
   * to show and Notorious quits; with it hidden, it quits when closing is set to quit or there is
   * no tray, and otherwise stays in the tray as it does after the first window's close button.
   */
  async othersClosed(): Promise<void> {
    if (this.#quitting !== null || this.#others() > 0) return;
    // A stand-in nobody has shown counts as the gone first window it stands in for.
    if (this.#window === null || this.#standIn) return await this.quit();
    if (!this.#hidden) return;
    const snapshot = await this.#snapshot();
    if (snapshot?.preferences?.close === "quit" || this.#tray === null) await this.quit();
  }

  /**
   * The core's snapshot, or null while the core cannot answer (starting, restarting or stopped),
   * which the callers read as the defaults: close to the tray, nothing working or asking. A
   * refusal the core gave on purpose (a NotoriousError) is expected then; anything else is
   * logged.
   */
  async #snapshot(): Promise<Awaited<ReturnType<LifetimeCore["snapshot"]>> | null> {
    try {
      return await this.#options.core.snapshot();
    } catch (error) {
      if (!isNotoriousError(error)) logError(UnexpectedError.from(error, "shell"));
      return null;
    }
  }

  /**
   * How many windows beyond the first are open.
   */
  #others(): number {
    return this.#options.otherWindows?.() ?? 0;
  }

  /**
   * Flashes the window's taskbar button for a request that just started waiting, so a person
   * working elsewhere sees an agent is asking; the window flashes only while not in use.
   */
  #flashFor(waiting: readonly string[]): void {
    const fresh = waiting.some((id) => !this.#flashed.has(id));
    this.#flashed = new Set(waiting);
    if (fresh) this.#window?.flash();
  }

  async #refresh(): Promise<void> {
    const tray = this.#tray;
    if (tray === null) return;
    const snapshot = await this.#snapshot();
    const working = snapshot?.working?.length ?? 0;
    const asking = snapshot?.approvals?.length ?? 0;
    tray.setMenu(trayMenu(working, asking));
    tray.setTooltip(trayTooltip(working, asking));
  }
}
