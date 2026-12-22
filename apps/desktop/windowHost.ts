/**
 * @module
 * The windows of the app and the vault each one holds (#246, ADR-0269): opening a vault in a
 * window of its own, bringing forward the window that already holds it, and acting on the vault a
 * second start names. It joins three things that each have their own tests: the registry of
 * which window holds which vault (`windowVaults.ts`, ADR-0256), the shell's windows
 * (`@notorious/shell`), and a port for the per-window core sessions that show each window its own
 * vault (`WindowSessions`).
 *
 * The sessions are the part the core does not have yet (docs/architecture/core.md lists a second
 * window under Later), so the app starts with `NO_SESSIONS`: the first window works as it always
 * did, the host tracks the vault it shows, a second start naming that vault brings its window
 * forward, and anything that would need a second window is refused by name before a window opens.
 * Everything else here runs in tests against the headless shell and a session port of their own.
 *
 * One vault shows in one window and a window shows one vault, because each change folder has one
 * writer and a vault's worker is fenced to its folder. A vault is opened in a window only when it
 * is on the person's recent list: a folder named by a second start, an agent or a file that the
 * person never opened is refused, not opened.
 *
 * ```mermaid
 * flowchart TD
 *   Ask[Open in new window, or a second start's vault] --> Known{On the recent list?}
 *   Known -->|no| Unknown[Refused: unknown_vault]
 *   Known -->|yes| Held{A window holds it?}
 *   Held -->|the first window, or an open one| Front[Bring it forward: focused]
 *   Held -->|one still closing and saving| Closing[Refused: vault_closing]
 *   Held -->|no| Sessions{Can a window have its own session?}
 *   Sessions -->|no| NoSessions[Refused: sessions_unavailable]
 *   Sessions -->|yes| Claim{Fewer than 16 windows?}
 *   Claim -->|no| Many[Refused: too_many_windows]
 *   Claim -->|yes| Open[Claim, open the window, attach its session]
 *   Open -->|the folder no longer holds it| Moved[Close, release: vault_moved]
 *   Open -->|attached| Opened[opened]
 * ```
 */
import type { ShellWindow } from "@notorious/shell";
import type { WindowOutcome, WindowRefusal, WindowsState } from "@notorious/core";
import { MAX_WINDOWS, WindowVaults } from "./windowVaults.ts";
import type { WindowHandlers } from "./appLifetime.ts";
import { isLaunchPath } from "./launchRequest.ts";
import { InvalidOperationError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

export { MAX_WINDOWS };

/**
 * The first window's name in the registry.
 */
export const MAIN_WINDOW = "main";

/**
 * A vault's id, as the core writes it.
 */
const VAULT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * What a window's two bound functions reach: the core's page bridge for the window's own vault.
 */
export interface WindowEnd {
  receive(message: unknown): Promise<unknown>;
  next(cursor: unknown): Promise<unknown>;
  announceBuild(build: string): void;
}

/**
 * The answer to attaching a vault's session to a window.
 */
export type SessionAttach =
  | { readonly ok: true; readonly end: WindowEnd }
  | { readonly ok: false; readonly reason: "vault_moved" | "open_failed" };

/**
 * What a window's own core session is (docs/architecture/core.md, Later): the open vault, the
 * board subscriptions and the undo history of one window. The host asks for one when it opens a
 * window and lets it go, saving, when the window closes.
 */
export interface WindowSessions {
  /**
   * Whether windows beyond the first can have a session. When false, the host opens none.
   */
  readonly available: boolean;
  /**
   * Opens the vault's folder for the window. Refuses with `vault_moved` when the folder no longer
   * holds that vault.
   */
  attach(
    window: string,
    vault: { readonly id: string; readonly path: string },
  ): Promise<SessionAttach>;
  /**
   * Saves the window's vault and ends the session. Rejects when the save failed.
   */
  detach(window: string): Promise<void>;
}

/**
 * The sessions of an app whose core has one session: no window beyond the first.
 */
export const NO_SESSIONS: WindowSessions = {
  available: false,
  attach: () => Promise.resolve({ ok: false, reason: "open_failed" }),
  detach: () => Promise.resolve(),
};

/**
 * A vault on the person's recent list, as the core knows it.
 */
export interface KnownVault {
  readonly id: string;
  readonly path: string;
}

/**
 * What the host needs.
 */
export interface WindowHostOptions {
  /**
   * Opens a shell window whose two bound functions reach `end`, telling the app about closes
   * through `handlers`.
   */
  readonly openWindow: (handlers: WindowHandlers, end: WindowEnd) => ShellWindow;
  readonly sessions: WindowSessions;
  /**
   * Brings the first window to the front (showing it again from the tray).
   */
  readonly focusMain: () => void;
  /**
   * The vaults on the person's recent list now.
   */
  readonly known: () => Promise<readonly KnownVault[]>;
  /**
   * Quits the app, for a window's Exit.
   */
  readonly quit: () => void;
  /**
   * Told whenever another window's vaults change, with whether one more window can open.
   */
  readonly announce?: (state: WindowsState) => void;
  /**
   * Told when the last window beyond the first has closed, so the app can end with it when the
   * first window is already gone or hidden.
   */
  readonly onEmpty?: () => void;
  /**
   * Whether the file system ignores case in paths (Windows, macOS).
   */
  readonly caseInsensitive?: boolean;
  /**
   * Where the host says what it did not do, for the person running it from a terminal.
   */
  readonly log?: (line: string) => void;
  /**
   * How long a closing window's claim waits for its vault to save.
   */
  readonly saveWaitMs?: number;
}

/**
 * A window the host opened beyond the first.
 */
interface Held {
  readonly window: ShellWindow;
  readonly vault: KnownVault;
  closed: boolean;
  /**
   * Resolves once the session attached (or did not): what a closing window waits on.
   */
  attached: Promise<SessionAttach>;
  /**
   * The save of the session, started once and shared by every close.
   */
  saving: Promise<void> | null;
}

/**
 * The key two spellings of one folder share: Unicode composed, one kind of separator, no `.` or
 * `..` or doubled or trailing separators, and no case where the file system has none. Look-alike
 * letters (a Cyrillic а for a Latin a, a full width letter) are different folders and keep
 * different keys. Null for a path that is not one a launch may name (not absolute, over 1,024
 * units, or holding a control, invisible or direction character).
 */
export function pathKey(path: string, caseInsensitive: boolean): string | null {
  if (!isLaunchPath(path)) return null;
  const slashed = path.normalize("NFC").replaceAll("\\", "/");
  // A UNC path keeps the two slashes that make it one.
  const unc = slashed.startsWith("//");
  const kept: string[] = [];
  for (const part of slashed.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") kept.pop();
    else kept.push(part);
  }
  const joined = `${unc ? "//" : slashed.startsWith("/") ? "/" : ""}${kept.join("/")}`;
  return caseInsensitive ? joined.toLowerCase() : joined;
}

/**
 * A window's two bound functions before its session has attached: a call waits for the attach,
 * and a window whose attach failed answers every call with why.
 */
class PendingEnd implements WindowEnd {
  readonly #ready: Promise<WindowEnd>;
  #build: string | null = null;
  #end: WindowEnd | null = null;

  constructor(ready: Promise<WindowEnd>) {
    this.#ready = ready;
    // A failed attach is reported to whoever asked to open the window, not as a rejection here:
    // only an attach that went through is taken in.
    void Promise.allSettled([ready]).then(([attached]) => {
      if (attached.status !== "fulfilled") return;
      this.#end = attached.value;
      if (this.#build !== null) attached.value.announceBuild(this.#build);
    });
  }

  async receive(message: unknown): Promise<unknown> {
    return await (await this.#ready).receive(message);
  }

  async next(cursor: unknown): Promise<unknown> {
    return await (await this.#ready).next(cursor);
  }

  announceBuild(build: string): void {
    if (this.#end === null) this.#build = build;
    else this.#end.announceBuild(build);
  }
}

/**
 * The windows beyond the first, and the registry of which window holds which vault.
 */
export class WindowHost {
  readonly #options: WindowHostOptions;
  readonly #registry: WindowVaults;
  readonly #windows = new Map<string, Held>();
  #next = 1;

  constructor(options: WindowHostOptions) {
    this.#options = options;
    this.#registry = new WindowVaults(
      options.saveWaitMs === undefined ? {} : { saveWaitMs: options.saveWaitMs },
    );
  }

  /**
   * Whether windows beyond the first can open: sessions exist and fewer than sixteen windows hold
   * a vault.
   */
  get canOpen(): boolean {
    return this.#options.sessions.available && this.#registry.size < MAX_WINDOWS;
  }

  /**
   * How many windows beyond the first are open: one that has closed, even while its vault still
   * saves, is not.
   */
  get openCount(): number {
    let open = 0;
    for (const held of this.#windows.values()) if (!held.closed) open++;
    return open;
  }

  /**
   * The vaults held by a window other than the first, what the first window's launcher shows as
   * open in another window. Sorted, so the same state always reads the same.
   */
  get elsewhere(): string[] {
    const ids: string[] = [];
    for (const window of this.#windows.keys()) {
      const vault = this.#registry.vaultOf(window);
      if (vault !== null) ids.push(vault);
    }
    return ids.sort();
  }

  /**
   * The first window shows this vault now, or none with null. If another window holds the vault
   * the first window cannot, and the claim is left with that window (the core should not have
   * opened it; the line says so).
   */
  adopt(vault: string | null): void {
    if (vault === null) this.#registry.release(MAIN_WINDOW);
    else {
      const claim = this.#registry.claim(vault, MAIN_WINDOW);
      if (claim.kind !== "held") {
        this.#say(
          `window: the first window shows a vault the registry cannot give it (${claim.kind})`,
        );
      }
    }
    this.announce();
  }

  /**
   * Opens the vault in a window of its own, or brings forward the window that holds it. The
   * vault must be on the recent list, with the folder the list names.
   */
  async open(request: { readonly vault: string; readonly path: string }): Promise<WindowOutcome> {
    if (!VAULT_ID.test(request.vault) || !isLaunchPath(request.path)) {
      return refused("bad_request");
    }
    const known = await this.#options.known();
    const record = known.find((one) => one.id === request.vault);
    if (record === undefined || !this.#samePlace(record.path, request.path)) {
      return refused("unknown_vault");
    }
    return await this.#show(record);
  }

  /**
   * Acts on the vault a later start was started on: the vault on the recent list at that folder
   * is brought forward or opened in a window, and any other folder is refused, since a start's
   * arguments come from outside.
   */
  async launch(path: string): Promise<WindowOutcome> {
    const wanted = pathKey(path, this.#options.caseInsensitive ?? false);
    if (wanted === null) return refused("bad_request");
    const known = await this.#options.known();
    const record = known.find((one) =>
      pathKey(one.path, this.#options.caseInsensitive ?? false) === wanted
    );
    if (record === undefined) return refused("unknown_vault");
    return await this.#show(record);
  }

  /**
   * Closes every window beyond the first, saving each vault, for Quit. A save that does not end
   * in `saveWaitMs` is given up on.
   */
  async closeAll(): Promise<void> {
    const settled: Promise<unknown>[] = [];
    for (const [id, held] of this.#windows) {
      if (!held.closed) held.window.close();
      settled.push(this.#registry.closing(id, this.#saving(id, held)));
    }
    await Promise.all(settled);
  }

  /**
   * Whether two paths name one folder.
   */
  #samePlace(listed: string, asked: string): boolean {
    const insensitive = this.#options.caseInsensitive ?? false;
    const key = pathKey(listed, insensitive);
    return key !== null && key === pathKey(asked, insensitive);
  }

  /**
   * Brings forward the window that holds the vault, or opens one for it. Everything up to the
   * claim runs without waiting, so two requests for one vault at once cannot both open a window.
   */
  async #show(vault: KnownVault): Promise<WindowOutcome> {
    const holder = this.#registry.windowOf(vault.id);
    if (holder === MAIN_WINDOW) {
      this.#options.focusMain();
      return { kind: "focused" };
    }
    if (holder !== null) return this.#focus(holder);
    if (!this.#options.sessions.available) return refused("sessions_unavailable");
    const id = `window-${this.#next++}`;
    const claim = this.#registry.claim(vault.id, id);
    if (claim.kind === "elsewhere") return this.#focus(claim.window);
    if (claim.kind === "refused") {
      return refused(claim.reason === "too_many_windows" ? "too_many_windows" : "bad_request");
    }
    return await this.#openWindow(id, vault);
  }

  /**
   * Brings forward an open window; a window that is closing and saving cannot be.
   */
  #focus(id: string): WindowOutcome {
    if (id === MAIN_WINDOW) {
      this.#options.focusMain();
      return { kind: "focused" };
    }
    const held = this.#windows.get(id);
    if (held === undefined || held.closed) return refused("vault_closing");
    held.window.bringForward();
    return { kind: "focused" };
  }

  /**
   * Opens the shell window for a claimed vault and attaches its session; on any failure the
   * window is closed and the claim let go.
   */
  async #openWindow(id: string, vault: KnownVault): Promise<WindowOutcome> {
    // The page's calls wait on this promise; the session settles it once it has attached.
    let attach: (attached: SessionAttach) => void = () => {};
    const attached = new Promise<SessionAttach>((done) => (attach = done));
    const ready = attached.then((result) => {
      if (!result.ok) throw new InvalidOperationError({ message: "this window has no vault" });
      return result.end;
    });
    let window: ShellWindow;
    try {
      window = this.#options.openWindow(this.#handlers(id), new PendingEnd(ready));
    } catch (error) {
      // The refusal says the window could not open; why is logged.
      logError(UnexpectedError.from(error, "shell"));
      this.#registry.release(id);
      return refused("open_failed");
    }
    // From here the window is tracked: a close at any moment is handled by `#closed`.
    const held: Held = { window, vault, closed: false, attached, saving: null };
    this.#windows.set(id, held);
    void window.closed.then(() => this.#closed(id, held));
    this.announce();
    // The session opens the vault's folder; a throw is a failed open, not a crash.
    const result = await this.#options.sessions.attach(id, vault).catch(
      (error: unknown): SessionAttach => {
        // The window is refused as one that could not open; why is logged.
        logError(UnexpectedError.from(error, "shell"));
        return { ok: false, reason: "open_failed" };
      },
    );
    attach(result);
    if (held.closed) return refused("window_closed");
    if (result.ok) return { kind: "opened" };
    // The vault did not attach: close the window and let the claim go so another can try.
    this.#windows.delete(id);
    this.#registry.release(id);
    held.closed = true;
    window.close();
    this.announce();
    return refused(result.reason);
  }

  /**
   * What a window beyond the first does when the page's own buttons ask: its close button closes
   * it, saving first; Exit quits the app.
   */
  #handlers(id: string): WindowHandlers {
    return {
      onCloseRequest: () => this.#windows.get(id)?.window.close(),
      onSystemClose: () => {},
      onQuitRequest: () => this.#options.quit(),
    };
  }

  /**
   * A window closed: its vault stays held until its session has saved and ended, or the wait is
   * up, and then it is free for another window.
   */
  #closed(id: string, held: Held): void {
    if (held.closed && !this.#windows.has(id)) return;
    held.closed = true;
    void this.#registry.closing(id, this.#saving(id, held)).then(() => {
      this.#windows.delete(id);
      this.announce();
    });
    this.announce();
    if (this.openCount === 0) this.#options.onEmpty?.();
  }

  /**
   * The session's save for a window, started once its attach has settled: a session that never
   * attached has nothing to save.
   */
  #saving(id: string, held: Held): Promise<void> {
    held.saving ??= (async () => {
      const attached = await held.attached;
      if (attached.ok) await this.#options.sessions.detach(id);
    })();
    return held.saving;
  }

  /**
   * Tells the core the state of the windows now: which vaults other windows hold, and whether one
   * more can open.
   */
  announce(): void {
    this.#options.announce?.({ canOpen: this.canOpen, elsewhere: this.elsewhere });
  }

  #say(line: string): void {
    this.#options.log?.(line);
  }
}

/**
 * A refusal, by its fixed reason.
 */
function refused(reason: WindowRefusal): WindowOutcome {
  return { kind: "refused", reason };
}
