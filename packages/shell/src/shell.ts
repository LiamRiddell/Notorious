/**
 * The shell interface (docs/architecture/desktop-shell.md): everything the app needs from
 * the desktop runtime, and nothing else. Only `@notorious/shell` touches the runtime's
 * window API, so replacing `deno desktop` with a fallback (Electrobun, then Tauri) is a new
 * adapter here, not a change across the app.
 */
import { withoutHiddenCharacters } from "@notorious/protocol";
import { ArgumentError } from "@notorious/validation/errors";
import type { WindowChrome } from "./windowFrame.ts";
import { icoImages, MAX_ICON_FILE_BYTES } from "./iconFile.ts";

/**
 * What a window shows and how big it starts.
 */
export interface WindowSpecification {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  /**
   * A complete HTML document. It is loaded as a data URL, so it needs no local server.
   */
  readonly html: string;
  /**
   * Who draws the title bar. "custom" asks the shell to hide the native one and answer the
   * page's title bar (docs/architecture/desktop-shell.md); where the shell cannot, the window
   * keeps its native title bar. Defaults to "native".
   */
  readonly chrome?: WindowChrome;
  /**
   * A window the person never sees (#564, ADR-0273): it is hidden the moment it exists, is never
   * shown or brought forward, flashes nothing and takes no focus, and has the native frame. The
   * app uses it to paint pictures of boards that no visible window shows. Defaults to false.
   */
  readonly hidden?: boolean;
  /**
   * A window kept ready for the person (#1225): it is hidden the moment it exists, loads its page
   * while hidden, and `show()` brings it forward as it is, with no page or launch screen to wait
   * for. Unlike `hidden`, it has the frame it asks for and can be shown. Defaults to false.
   */
  readonly startsHidden?: boolean;
  /**
   * The page's title bar colors, `#rrggbb`, so the frame's edge can match them.
   */
  readonly titleBarColors?: { readonly light: string; readonly dark: string };
  /**
   * The window's own icon, as the bytes of an ICO file holding PNG images (#1224). Windows shows
   * it on the taskbar button, in Alt+Tab and in the system menu; without it a window the runtime
   * makes has Windows' generic application icon. Where the shell cannot set it, it is ignored.
   */
  readonly icon?: Uint8Array;
  /**
   * Functions the page may call as `window.bindings.<name>(...)`, each answering a promise.
   * Only a page the shell serves itself can reach them (ADR-0009). Every argument comes from
   * the page, so each function must read its arguments as untrusted.
   */
  readonly bindings?: Readonly<Record<string, PageBinding>>;
  /**
   * Called in place of closing when the page's own close button asks to close the window, so
   * the app decides: hide the window into the tray, or quit after saving. `deno desktop` ends
   * the process the moment its last window closes, so a window the app keeps is hidden, never
   * closed. Without it the window closes.
   */
  readonly onCloseRequest?: () => void;
  /**
   * Called at once, before anything else, when Windows closes the window (Alt+F4, the taskbar's
   * Close window). The runtime ends the process right after, so only synchronous work done here
   * is sure to finish.
   */
  readonly onSystemClose?: () => void;
  /**
   * Called when the page asks the app to quit (the main menu's Exit). Without it the window
   * closes, which ends the process.
   */
  readonly onQuitRequest?: () => void;
}

/**
 * A function the page may call.
 */
export type PageBinding = (...args: unknown[]) => unknown;

/**
 * The form of a binding's name: `notorious` and a capitalized word or two.
 */
export const BINDING_NAME = /^notorious[A-Z][A-Za-z]{1,40}$/;

/**
 * An open window.
 */
export interface ShellWindow {
  /**
   * Who draws the title bar now: "custom" only once the shell has hidden the native one.
   */
  readonly chrome: WindowChrome;
  /**
   * Resolves once the page has loaded.
   */
  readonly loaded: Promise<void>;
  /**
   * Resolves once the window has closed: `app` when the app closed it (`close()`, or the
   * page's own close button), `system` when Windows did (Alt+F4, the taskbar's Close window).
   */
  readonly closed: Promise<CloseReason>;
  setTitle(title: string): void;
  /**
   * Replaces the page the window loads from its next load on, a reload included, and leaves
   * the page shown now in place, so the page itself chooses when to reload (ADR-0047). The
   * page is checked as a window's first page is.
   */
  setPage(html: string): void;
  /**
   * Loads the window's page again, the latest one `setPage` gave, without asking the page: the
   * host's watchdog reloads a page that stopped answering this way, since a page stuck in a loop
   * runs no script it is sent (#1275).
   */
  reload(): void;
  /**
   * Replaces the page with a short notice that needs nothing from the app's page or server (a
   * `data:` page), for a page that will not load, so the window is never left blank. The notice
   * offers Try again, which loads the window's page afresh. A closed window shows nothing.
   */
  showNotice(notice: WindowNotice): void;
  /**
   * Runs a script in the page and resolves with its JSON-safe result.
   */
  evaluate(script: string): Promise<unknown>;
  /**
   * Flashes the window's taskbar button while it is not in use, to say something is waiting
   * for the person; where the shell cannot, nothing happens.
   */
  flash(): void;
  /**
   * Brings the window to the front, restoring it when minimized; where the shell cannot,
   * nothing happens.
   */
  bringForward(): void;
  /**
   * Hides the window without closing it, so the app keeps running; where the shell cannot,
   * nothing happens.
   */
  hide(): void;
  /**
   * Shows a hidden window again and brings it to the front.
   */
  show(): void;
  close(): void;
}

/**
 * Who closed a window: the app, or Windows on the person's behalf without asking the app.
 */
export type CloseReason = "app" | "system";

/**
 * A desktop runtime the app can run on.
 */
export interface Shell {
  /**
   * The adapter's name, for diagnostics and measurements.
   */
  readonly name: string;
  /**
   * Starts serving the app's pages before anything else in the process serves, where the
   * shell serves them, so the server the runtime opens its window on is the page server.
   * Call it first, before any other server or worker starts.
   */
  preparePages(): void;
  openWindow(specification: WindowSpecification): ShellWindow;
  /**
   * Shows the tray icon with `icon` (PNG bytes), or answers null where there is no tray.
   */
  openTray(icon: Uint8Array, tooltip: string): ShellTray | null;
  /**
   * Lets the process `pid` bring its window to the front, as this process may because the
   * person just started it; where the shell cannot, nothing happens.
   */
  allowForeground(pid: number): void;
}

import type { ShellTray } from "./tray.ts";
import type { WindowNotice } from "./windowNotice.ts";

/**
 * Why a window could not be opened, or a window action was refused: a value the shell was given
 * that it cannot use, an ArgumentError with the code `shell.refused`.
 */
export class ShellError extends ArgumentError {
  constructor(message: string, options: { cause?: unknown } = {}) {
    super({ code: "shell.refused", message, part: "shell", ...options });
    this.name = "ShellError";
  }
}

/**
 * The largest window dimension accepted, in CSS pixels.
 */
export const MAX_WINDOW_SIZE = 16_384;

/**
 * The largest page accepted, in characters, before encoding: 16 MiB (ADR-0475). The page is the
 * app's own bundle, read from its own files, so the bound only refuses an empty or runaway page
 * before it reaches the web view. It sits at about twice the page built today (8.7 MB), so the
 * page can grow without the shell refusing it, and the size of every build is printed at bundle
 * time so growth shows.
 */
export const MAX_PAGE_LENGTH = 16 * 1024 * 1024;

/**
 * Refuses a page that is not text, is empty, or is longer than MAX_PAGE_LENGTH.
 */
export function checkPage(html: unknown): void {
  if (typeof html !== "string" || html.length === 0 || html.length > MAX_PAGE_LENGTH) {
    throw new ShellError(`a page is non-empty HTML of at most ${MAX_PAGE_LENGTH} characters`);
  }
}

/**
 * Checks a window spec; throws ShellError naming the first problem.
 */

export function checkWindowSpecification(specification: WindowSpecification): void {
  // Each check names the field it refuses, so a caller sees what to fix, not just that it failed.
  if (typeof specification.title !== "string" || specification.title.length > 200) {
    throw new ShellError("a window title is text of at most 200 characters");
  }
  for (
    const [name, value] of [["width", specification.width], [
      "height",
      specification.height,
    ]] as const
  ) {
    if (!Number.isInteger(value) || value < 200 || value > MAX_WINDOW_SIZE) {
      throw new ShellError(`window ${name} must be a whole number from 200 to ${MAX_WINDOW_SIZE}`);
    }
  }
  checkPage(specification.html);
  if (specification.hidden !== undefined && typeof specification.hidden !== "boolean") {
    throw new ShellError("a window's hidden is true or false");
  }
  if (specification.startsHidden !== undefined && typeof specification.startsHidden !== "boolean") {
    throw new ShellError("a window's startsHidden is true or false");
  }
  // A render window is never shown, so it cannot also be one kept ready to show.
  if (specification.hidden === true && specification.startsHidden === true) {
    throw new ShellError("a window is hidden or starts hidden, not both");
  }
  if (
    specification.chrome !== undefined && specification.chrome !== "native" &&
    specification.chrome !== "custom"
  ) {
    throw new ShellError(`a window's chrome is "native" or "custom"`);
  }
  for (const name of Object.keys(specification.bindings ?? {})) {
    if (!BINDING_NAME.test(name) || name === "notoriousWindow") {
      throw new ShellError(
        `a page binding is named notorious and a word, not ${name.slice(0, 40)}`,
      );
    }
  }
  checkIcon(specification.icon);
  if (specification.titleBarColors !== undefined) {
    for (const color of [specification.titleBarColors.light, specification.titleBarColors.dark]) {
      if (typeof color !== "string" || !/^#[0-9a-f]{6}$/i.test(color)) {
        throw new ShellError("title bar colors are #rrggbb");
      }
    }
  }
}

/**
 * Refuses a window icon that is not an ICO file of PNG images within MAX_ICON_FILE_BYTES.
 */
function checkIcon(icon: unknown): void {
  if (icon === undefined) return;
  let why: unknown = undefined;
  try {
    if (icon instanceof Uint8Array) {
      icoImages(icon);
      return;
    }
  } catch (error) {
    // Refused below with the same words as any other icon, and the reason kept as the cause.
    why = error;
  }
  throw new ShellError(
    `a window icon is an ICO file of PNG images of at most ${MAX_ICON_FILE_BYTES} bytes`,
    why === undefined ? {} : { cause: why },
  );
}

/**
 * Encodes a page as a base64 data URL, so its text cannot break out of the URL.
 */
export function pageUrl(html: string): string {
  const bytes = new TextEncoder().encode(html);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return `data:text/html;charset=utf-8;base64,${btoa(binary)}`;
}

/**
 * Strips characters a window title should never show (controls, zero-width characters,
 * direction overrides and half of a broken character) and trims it to 200 whole characters.
 */
export function cleanTitle(title: string): string {
  return withoutHiddenCharacters(title, 200);
}
