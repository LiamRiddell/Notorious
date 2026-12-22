import {
  checkPage,
  checkWindowSpecification,
  cleanTitle,
  type CloseReason,
  type Shell,
  type ShellWindow,
  type WindowSpecification,
} from "./shell.ts";
import { HeadlessTray } from "./tray.ts";
import type { WindowNotice } from "./windowNotice.ts";

/**
 * The ways a headless window closes: by the app, by the system, and by its close button.
 */
function closings(
  specification: WindowSpecification,
  closeAs: (reason: CloseReason) => void,
): Pick<HeadlessWindow, "close" | "closeBySystem" | "pressClose"> {
  return {
    close: () => closeAs("app"),
    closeBySystem: () => {
      specification.onSystemClose?.();
      closeAs("system");
    },
    pressClose: () => (specification.onCloseRequest ?? (() => closeAs("app")))(),
  };
}

/**
 * A window the headless shell pretends to show, for tests and for running without a display.
 */
export interface HeadlessWindow extends ShellWindow {
  readonly specification: WindowSpecification;
  readonly title: string;
  readonly isClosed: boolean;
  /**
   * How many times the window was asked to flash its taskbar button.
   */
  readonly flashes: number;
  /**
   * How many times the window was brought to the front.
   */
  readonly forwards: number;
  /**
   * How many times the window's page was reloaded without asking it.
   */
  readonly reloads: number;
  /**
   * The notices shown in place of the page, oldest first.
   */
  readonly notices: readonly WindowNotice[];
  /**
   * The page the window loads next: its first page until the app replaces it.
   */
  readonly page: string;
  /**
   * Whether the window is hidden.
   */
  readonly hidden: boolean;
  /**
   * Closes the window as Windows would on Alt+F4, without the app asking.
   */
  closeBySystem(): void;
  /**
   * Presses the page's own close button: the app is asked when it asked to decide, and the
   * window closes otherwise.
   */
  pressClose(): void;
}

/**
 * A shell with no display: windows load at once and evaluate nothing. Used by tests, by
 * CI on machines without a screen, and by the core when it runs as a plain process.
 */
export class HeadlessShell implements Shell {
  readonly name = "headless";
  readonly windows: HeadlessWindow[] = [];
  /**
   * The tray, once the app has asked for one.
   */
  tray: HeadlessTray | null = null;

  /**
   * The processes this shell let take the foreground.
   */
  readonly allowed: number[] = [];

  /**
   * True once the app asked for its pages to be served first; a headless shell serves none.
   */
  pagesPrepared = false;

  preparePages(): void {
    this.pagesPrepared = true;
  }

  allowForeground(pid: number): void {
    this.allowed.push(pid);
  }

  openTray(_icon: Uint8Array, tooltip: string): HeadlessTray {
    this.tray = new HeadlessTray();
    this.tray.setTooltip(tooltip);
    return this.tray;
  }

  /**
   * Opens a window that exists only here. No real window exists, so the title, the counts and the
   * closed state live in this function and the window's getters read them, letting tests see
   * every change the code under test makes. A closed window neither hides nor shows; showing
   * brings it forward.
   */
  openWindow(specification: WindowSpecification): HeadlessWindow {
    checkWindowSpecification(specification);
    let title = cleanTitle(specification.title), isClosed = false;
    const counts = { flashes: 0, forwards: 0, reloads: 0 };
    const notices: WindowNotice[] = [];
    let hidden = specification.hidden === true || specification.startsHidden === true; // #564, #1225
    let page = specification.html;
    const { promise: closed, resolve: markClosed } = Promise.withResolvers<CloseReason>();
    const closeAs = (reason: CloseReason) => {
      isClosed = true;
      markClosed(reason);
    };
    const window: HeadlessWindow = {
      specification,
      chrome: "native",
      get title() {
        return title;
      },
      get isClosed() {
        return isClosed;
      },
      get flashes() {
        return counts.flashes;
      },
      get forwards() {
        return counts.forwards;
      },
      notices,
      get reloads() {
        return counts.reloads;
      },
      get hidden() {
        return hidden;
      },
      get page() {
        return page;
      },
      loaded: Promise.resolve(),
      closed,
      setTitle: (next) => (title = cleanTitle(next)),
      setPage: (html) => {
        checkPage(html);
        page = html;
      },
      reload: () => void (isClosed || counts.reloads++),
      showNotice: (notice) => void (isClosed || notices.push(notice)),
      evaluate: () => Promise.resolve(null),
      flash: () => void (specification.hidden === true || counts.flashes++),
      bringForward: () => void (specification.hidden === true || counts.forwards++),
      hide: () => void (hidden ||= !isClosed),
      show: () =>
        void (isClosed || specification.hidden === true || (hidden = false, counts.forwards++)),
      ...closings(specification, closeAs),
    };
    this.windows.push(window);
    return window;
  }
}
