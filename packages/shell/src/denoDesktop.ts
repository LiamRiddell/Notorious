import { ownField } from "@notorious/validation";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError, loggedFallback } from "@notorious/validation/errorReports";
import {
  checkPage,
  checkWindowSpecification,
  cleanTitle,
  type CloseReason,
  pageUrl,
  type Shell,
  ShellError,
  type ShellWindow,
  type WindowSpecification,
} from "./shell.ts";
import { noticePage, type WindowNotice } from "./windowNotice.ts";
import {
  type Appearance,
  cssColorToHex,
  handleWindowAction,
  WINDOW_BINDING,
  type WindowFrame,
} from "./windowFrame.ts";
import { type FrameColors, loadWin32Api, openWin32Frame, type WindowHandle } from "./win32Frame.ts";
import { loadWin32IconApi, type Win32IconApi, WindowIcon } from "./win32Icon.ts";
import { LocalPageHost, type PageHost, type StartupLog, writeStartupLine } from "./pageServer.ts";
import { cleanMenu, cleanText, menuIdOf, type ShellTray } from "./tray.ts";
import { scriptValue, watchPageLoad } from "./pageLoad.ts";

/**
 * The part of `Deno.BrowserWindow` this adapter uses (lib.deno.desktop.d.ts, Deno 2.9).
 */
export interface DesktopWindow extends EventTarget {
  navigate(url: string): void;
  setTitle(title: string): void;
  executeJs(script: string): Promise<unknown>;
  /**
   * Exposes a function to the page as `window.bindings.<name>`; it always answers a promise.
   */
  bind(name: string, handler: (...args: unknown[]) => unknown): void;
  isClosed(): boolean;
  hide(): void;
  show(): void;
  close(): void;
}

/**
 * The part of `Deno.Tray` this adapter uses, as `deno desktop` 2.9 has it: a menu is a list of
 * `{ item: { id, label, enabled } }` and `"separator"`.
 */
export interface DesktopTray extends EventTarget {
  setIcon(png: Uint8Array): void;
  setTooltip(text: string): void;
  setMenu(items: readonly unknown[]): void;
  onclick: ((event: Event) => void) | null;
  onmenuclick: ((event: Event) => void) | null;
  destroy(): void;
}

/**
 * The shell's tray over a `Deno.Tray`.
 */
export function desktopTray(tray: DesktopTray): ShellTray {
  const menuListeners = new Set<(id: string) => void>();
  const clickListeners = new Set<() => void>();
  tray.onmenuclick = (event) => {
    const id = menuIdOf(event);
    if (id !== null) { for (const listener of menuListeners) listener(id); }
  };
  tray.onclick = () => {
    for (const listener of clickListeners) listener();
  };
  return {
    setTooltip: (text) => tray.setTooltip(cleanText(text)),
    setMenu: (items) =>
      tray.setMenu(cleanMenu(items).map((item) => item === "separator" ? item : { item })),
    onMenu: (listener) => menuListeners.add(listener),
    onClick: (listener) => clickListeners.add(listener),
    close: () => tray.destroy(),
  };
}

/**
 * The constructor of `Deno.BrowserWindow`, or a stand-in for it in tests.
 */
export type DesktopWindowConstructor = new (
  options: {
    title: string;
    width: number;
    height: number;
    x?: number;
    y?: number;
    noActivate?: boolean;
  },
) => DesktopWindow;

/**
 * Hides a window's native title bar and answers the frame that replaces it, or null to keep
 * the native one. It is given the window's title, which is how the platform finds it, and the
 * window's icon (ICO bytes) to give the window it finds, or null to leave it as it is.
 */
export type FrameOpener = (
  title: string,
  colors: FrameColors,
  icon: Uint8Array | null,
) => WindowFrame | null;

/**
 * The page's default title bar colors, the app ground in each theme.
 */
export const DEFAULT_TITLE_BAR_COLORS: FrameColors = Object.freeze({
  light: "#eeedeb",
  dark: "#0a0a0b",
});

/**
 * Reads how the page looks behind the frame's top strip: its theme, and the title bar's
 * background (or the page's, where the bar is transparent), so the strip matches whatever the
 * bar is drawn in.
 */
export const APPEARANCE_SCRIPT = `(() => {
  const clear = (c) => !c || c === "transparent" || /^rgba\\(.*,\\s*0\\)$/.test(c);
  const bar = document.querySelector("[data-titlebar]");
  let edge = bar === null ? "" : getComputedStyle(bar).backgroundColor;
  if (clear(edge)) edge = getComputedStyle(document.body).backgroundColor;
  return { dark: matchMedia("(prefers-color-scheme: dark)").matches, edge: clear(edge) ? "" : edge };
})()`;

/**
 * Where a render window is made: far off every screen, in pixels (#564).
 */
export const OFF_SCREEN = -32_000;

/**
 * How long to look for a new window's native handle before keeping the native frame.
 */
export const FRAME_SEARCH_MS = 3_000;
/**
 * How often to look while it has not appeared.
 */
export const FRAME_RETRY_MS = 10;
/**
 * The event the page receives once its title bar has replaced the native one.
 */
export const FRAME_READY_EVENT = "notorious-window-frame";

/**
 * What a window is made with. A render window is asked not to be activated and to be made far off
 * every screen, so the moment before the runtime honors its hide() shows nothing a person could
 * see (#564). On Windows with Deno 2.9 neither is honored when the window is made (ADR-0280
 * measured it), so the window still takes the foreground for about 15 ms when a window of the
 * app already has it; the options cost nothing and are honored where the runtime does.
 */
function windowOptions(
  specification: WindowSpecification,
  title: string,
): ConstructorParameters<DesktopWindowConstructor>[0] {
  // A window kept ready (#1225) is shown later where it was made, so it is made on screen, and
  // asked not to take the foreground from the window the person is using.
  const where = specification.hidden === true
    ? { x: OFF_SCREEN, y: OFF_SCREEN, noActivate: true }
    : specification.startsHidden === true
    ? { noActivate: true }
    : {};
  return { title, width: specification.width, height: specification.height, ...where };
}

/**
 * The `Deno.BrowserWindow` constructor, when this process runs under `deno desktop`.
 */
export function desktopWindowConstructor(): DesktopWindowConstructor | undefined {
  // Deno's own types do not describe the desktop API yet, so it is read untyped here, the one
  // place that uses it, and checked to be a constructor before it is handed on.
  const candidate = Reflect.get(Deno, "BrowserWindow");
  return typeof candidate === "function" ? candidate : undefined;
}

/**
 * The frame opener for this platform: Windows' own calls, or none.
 */
export function platformFrameOpener(
  loadIconApi: () => Win32IconApi | null = loadWin32IconApi,
): FrameOpener {
  let api: ReturnType<typeof loadWin32Api> | undefined;
  let framed = 0;
  const icons = iconSetter(loadIconApi);
  return (title, colors, icon) => {
    api ??= loadWin32Api();
    if (api === null) return null;
    // The first window is found as it always was. Once a window has its custom frame, the next
    // one with the same title passes over the framed windows (#246).
    const frame = openWin32Frame(api, title, colors, Deno.pid, framed > 0, (window) => {
      if (icon !== null) icons(window, icon);
    });
    if (frame !== null) framed++;
    return frame;
  };
}

/**
 * Gives a window its icon (#1224): the icon is made once for each ICO file and kept for the
 * life of the process, since every window of the app shows the same one.
 */
export function iconSetter(
  loadIconApi: () => Win32IconApi | null,
): (window: WindowHandle, ico: Uint8Array) => boolean {
  let api: Win32IconApi | null | undefined;
  const made = new WeakMap<Uint8Array, WindowIcon>();
  return (window, ico) => {
    api ??= loadIconApi();
    if (api === null) return false;
    let icon = made.get(ico);
    if (icon === undefined) {
      icon = new WindowIcon(api, ico);
      made.set(ico, icon);
    }
    return icon.apply(window);
  };
}

/**
 * The `data:` address of a window's notice, with Try again going to the window's own page.
 */
function noticeUrl(notice: WindowNotice, served: string | null): string {
  return pageUrl(noticePage(notice, served));
}

/**
 * The shell adapter for `deno desktop`. This file is the only one that uses its window API.
 */
export class DenoDesktopShell implements Shell {
  readonly name = "deno-desktop";
  readonly #Window: DesktopWindowConstructor;
  readonly #openFrame: FrameOpener;
  readonly #pages: PageHost;
  readonly #log: StartupLog;

  constructor(
    windowConstructor: DesktopWindowConstructor | undefined = desktopWindowConstructor(),
    openFrame: FrameOpener = platformFrameOpener(),
    pages: PageHost = new LocalPageHost(),
    log: StartupLog = writeStartupLine,
  ) {
    if (windowConstructor === undefined) {
      throw new ShellError("this process is not running under deno desktop");
    }
    this.#Window = windowConstructor;
    this.#openFrame = openFrame;
    this.#pages = pages;
    this.#log = log;
  }

  /**
   * Starts the page server now: `deno desktop` opens its window on the process's first
   * server, and delivers bound functions only to pages from it.
   */
  preparePages(): void {
    this.#pages.start();
  }

  /**
   * Lets the running copy take the foreground through Windows, from this start the person
   * just made; elsewhere nothing happens.
   */
  allowForeground(pid: number): void {
    if (!Number.isInteger(pid) || pid <= 0 || pid > 0xffffffff) return;
    loadWin32Api()?.allowForeground(pid);
  }

  /**
   * Shows the tray icon through `Deno.Tray`, or answers null where this runtime has none.
   */
  openTray(icon: Uint8Array, tooltip: string): ShellTray | null {
    // As with the window, Deno's types do not describe `Deno.Tray`, so it is read untyped.
    const Tray = Reflect.get(Deno, "Tray");
    if (typeof Tray !== "function") return null;
    const tray: DesktopTray = Reflect.construct(Tray, [{ tooltip: cleanText(tooltip) }]);
    tray.setIcon(icon);
    return desktopTray(tray);
  }

  /**
   * Opens a window. The page is served from the app's own localhost server, where its calls to
   * bound functions are delivered. Without it the title bar's buttons could not reach the shell,
   * and a window with its title bar hidden and dead buttons could not be closed, so a page that
   * cannot be served loads as a data: URL under the native frame. Reloading it (#1275) loads the
   * served address again, which answers the latest page, or the latest page as a data: URL.
   */
  openWindow(specification: WindowSpecification): ShellWindow {
    checkWindowSpecification(specification);
    const title = cleanTitle(specification.title);
    const served = this.#pages.add(specification.html);
    const window = new this.#Window(windowOptions(specification, title));
    const { closed, close } = watchLifecycle(window, specification.onSystemClose);
    // Settles on the page's own load, not a blank page's before it (#1584), and logs where from.
    const loaded = watchPageLoad(window, this.#log);
    // A render window (#564) is hidden before anything else happens to it, and stays so.
    const hidden = specification.hidden === true;
    // So is a window kept ready (#1225), which loads its page hidden until the app shows it.
    if (hidden || specification.startsHidden === true) window.hide();

    const state: FrameState = { frame: null };
    closed.then(() => {
      if (served !== null) this.#pages.remove(served);
    });
    // The page's own functions are bound before it loads, so its first call finds them.
    const names = Object.keys(specification.bindings ?? {});
    for (const [name, binding] of Object.entries(specification.bindings ?? {})) {
      window.bind(name, binding);
    }
    if (specification.chrome === "custom" && served !== null && !hidden) {
      const colors = specification.titleBarColors ?? DEFAULT_TITLE_BAR_COLORS;
      const buttons = frameButtons(specification, close);
      const icon = specification.icon ?? null;
      this.#useCustomFrame(window, { title, colors, icon, state, ...buttons, loaded });
      names.push(WINDOW_BINDING);
    }
    this.#log(`window: bound ${names.length === 0 ? "nothing" : names.join(", ")}`);
    this.#log(
      served === null
        ? "window: loading the page as a data: URL, so it has no bound functions"
        : `window: loading ${served}`,
    );
    let page = specification.html;
    window.navigate(served ?? pageUrl(page));
    return {
      get chrome() {
        return state.frame === null ? "native" : "custom";
      },
      loaded,
      closed,
      setTitle: (next) => window.setTitle(cleanTitle(next)),
      setPage: (html) => {
        checkPage(html);
        page = html;
        // A page loaded as a data: URL cannot be served anew, so it moves to the new one now.
        if (served === null || !this.#pages.replace(served, html)) window.navigate(pageUrl(html));
      },
      reload: () => window.navigate(served ?? pageUrl(page)),
      showNotice: (notice) =>
        void (window.isClosed() || window.navigate(noticeUrl(notice, served))),
      evaluate: (script) => window.executeJs(script),
      flash: () => state.frame?.flash(),
      bringForward: () => state.frame?.bringForward(),
      ...(hidden ? { hide: () => {}, show: () => {} } : visibilityOf(window, state)),
      close,
    };
  }

  /**
   * Replaces a window's native title bar with the page's own: binds the page's window calls,
   * looks for the native window until it appears, and reports activation to the page.
   */
  #useCustomFrame(window: DesktopWindow, setup: CustomFrameSetup): void {
    const { title, colors, icon, state, close, quit, loaded } = setup;
    const appearance = () => readAppearance(window);
    // Bound before the page loads, so the title bar finds it on its first call. Until the
    // frame is in place it answers that the native title bar is showing.
    window.bind(
      WINDOW_BINDING,
      (action) => handleWindowAction(action, state.frame, { close, quit, appearance }),
    );
    // The native window appears a moment after it is constructed, so look for it until then.
    const started = performance.now();
    const attach = () => {
      if (state.frame !== null || window.isClosed()) return;
      state.frame = this.#openFrame(title, colors, icon);
      if (state.frame !== null) {
        // A page that has already asked is told its title bar is now in charge.
        announceFrame(window);
      } else if (performance.now() - started < FRAME_SEARCH_MS) {
        setTimeout(attach, FRAME_RETRY_MS);
      }
    };
    attach();
    loaded.then(() => {
      attach();
      state.frame?.refit();
    });
    // Activation is the host's to report (titlebar.md section 4.2): the page's own focus and
    // blur do not fire reliably inside WebView2.
    const refresh = () => {
      if (state.frame !== null && !window.isClosed()) announceFrame(window);
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("blur", refresh);
  }
}

/**
 * The frame a window has, shared between the window's handle and the code that attaches it.
 * It stays null while the native title bar is showing.
 */
interface FrameState {
  frame: WindowFrame | null;
}

/**
 * What `#useCustomFrame` needs besides the window itself.
 */
interface CustomFrameSetup {
  /**
   * The cleaned window title, which is how the platform finds the native window.
   */
  readonly title: string;
  /**
   * The title bar colors to paint until the page reports its own.
   */
  readonly colors: FrameColors;
  /**
   * The window's icon as ICO bytes, or null to leave the window's icon as the runtime made it.
   */
  readonly icon: Uint8Array | null;
  /**
   * Where the attached frame is kept.
   */
  readonly state: FrameState;
  /**
   * Closes the window.
   */
  readonly close: () => void;
  /**
   * Quits the app, when the page's main menu asks.
   */
  readonly quit: () => void;
  /**
   * Settles once the page has loaded.
   */
  readonly loaded: Promise<void>;
}

/**
 * Watches a window's load and close, and answers a close function that settles `closed` even
 * when the window was already gone.
 */
/**
 * What the page's close button and Exit do: ask the app when it wants to decide, else close.
 */
function frameButtons(
  specification: WindowSpecification,
  close: () => void,
): { readonly close: () => void; readonly quit: () => void } {
  return {
    close: specification.onCloseRequest ?? close,
    quit: specification.onQuitRequest ?? close,
  };
}

/**
 * Hides and shows a window that is still open; a closed window does neither.
 */
function visibilityOf(
  window: DesktopWindow,
  state: FrameState,
): Pick<ShellWindow, "hide" | "show"> {
  return {
    hide: () => {
      if (!window.isClosed()) window.hide();
    },
    show: () => {
      if (window.isClosed()) return;
      window.show();
      state.frame?.bringForward();
    },
  };
}

function watchLifecycle(
  window: DesktopWindow,
  onSystemClose: (() => void) | undefined,
): { closed: Promise<CloseReason>; close: () => void } {
  // A close the app did not start came from Windows: Alt+F4 or the taskbar.
  let reason: CloseReason = "system";
  let markClosed = (_: CloseReason) => {};
  const closed = new Promise<CloseReason>((resolve) => (markClosed = resolve));
  window.addEventListener("close", () => {
    // The runtime ends the process right after a system close, so the app hears it at once.
    if (reason === "system") {
      try {
        onSystemClose?.();
      } catch (error) {
        // The app's last word failed: it is logged, and the window is closing either way.
        logError(UnexpectedError.from(error, "shell"));
      }
    }
    markClosed(reason);
  }, { once: true });
  const close = () => {
    reason = "app";
    if (!window.isClosed()) window.close();
    markClosed(reason);
  };
  return { closed, close };
}

/**
 * Asks the page how it looks behind the title bar: its theme and the bar's background color.
 */
async function readAppearance(window: DesktopWindow): Promise<Appearance> {
  const read = scriptValue(await window.executeJs(APPEARANCE_SCRIPT));
  return { dark: ownField(read, "dark") === true, edge: cssColorToHex(ownField(read, "edge")) };
}

/**
 * Tells the page its title bar has replaced the native one, passing over a window that is gone
 * and logging any other failure.
 */
function announceFrame(window: DesktopWindow): void {
  window.executeJs(`dispatchEvent(new Event("${FRAME_READY_EVENT}"))`).catch((error) =>
    loggedFallback(error, undefined, "shell", Deno.errors.BadResource)
  );
}
