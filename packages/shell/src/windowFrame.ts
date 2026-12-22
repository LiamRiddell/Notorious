/**
 * @module
 * The window frame contract: what the page's own title bar may ask the shell to do, and the
 * one function that answers it. The page calls a single bound function with an action name;
 * anything that is not exactly one of these names is refused before it reaches the window.
 */
import { ShellError } from "./shell.ts";

/**
 * The function the page calls, `window.bindings.notoriousWindow(action)`.
 */
export const WINDOW_BINDING = "notoriousWindow";

/**
 * Every action the page may ask for.
 */
export const WINDOW_ACTIONS = Object.freeze(
  [
    "minimize",
    "toggleMaximize",
    "close",
    "quit",
    "startDrag",
    "systemMenu",
    "state",
    "theme",
    "resizeTop",
    "resizeBottom",
    "resizeLeft",
    "resizeRight",
    "resizeTopLeft",
    "resizeTopRight",
    "resizeBottomLeft",
    "resizeBottomRight",
  ] as const,
);

/**
 * An edge or corner of the window that the person drags to resize it.
 */
export type ResizeEdge =
  | "top"
  | "bottom"
  | "left"
  | "right"
  | "topLeft"
  | "topRight"
  | "bottomLeft"
  | "bottomRight";

const RESIZE_ACTIONS: ReadonlyMap<string, ResizeEdge> = new Map<string, ResizeEdge>([
  ["resizeTop", "top"],
  ["resizeBottom", "bottom"],
  ["resizeLeft", "left"],
  ["resizeRight", "right"],
  ["resizeTopLeft", "topLeft"],
  ["resizeTopRight", "topRight"],
  ["resizeBottomLeft", "bottomLeft"],
  ["resizeBottomRight", "bottomRight"],
]);

/**
 * An action the page may ask for.
 */
export type WindowAction = typeof WINDOW_ACTIONS[number];

/**
 * Who draws the window's title bar: the operating system, or the page.
 */
export type WindowChrome = "native" | "custom";

/**
 * What the page is told after every action, so its buttons match the window.
 */
export interface WindowState {
  readonly chrome: WindowChrome;
  readonly maximized: boolean;
  /**
   * Whether this is the active window; the title bar dims when it is not.
   */
  readonly active: boolean;
  /**
   * Device pixels of window frame Windows keeps above the page, the window's top resize band.
   * The title bar is that much shorter, so frame and bar together are the bar's full height.
   */
  readonly frameTop: number;
}

/**
 * A window whose native title bar is hidden, and the operations its replacement needs.
 */
export interface WindowFrame {
  minimize(): void;
  /**
   * Maximizes to the screen's work area, or restores; answers whether it is now maximized.
   */
  toggleMaximize(): boolean;
  isMaximized(): boolean;
  /**
   * Moves the window with the pointer while the primary button is held.
   */
  startDrag(): void;
  /**
   * Resizes the window from an edge or corner while the primary button is held.
   */
  startResize(edge: ResizeEdge): void;
  /**
   * Opens the window's own system menu at the pointer, as a right-click on a title bar does.
   */
  showSystemMenu(): void;
  /**
   * Whether the window is the one the person is using.
   */
  isActive(): boolean;
  /**
   * Asks for the person's attention from the taskbar while the window is not in use.
   */
  flash(): void;
  /**
   * Brings the window to the front, restoring it when minimized.
   */
  bringForward(): void;
  /**
   * Device pixels of frame above the page, from 0 to 64.
   */
  frameTop(): number;
  /**
   * Has the web view fill the window again, after the frame changed under it.
   */
  refit(): void;
  /**
   * Colors the strip of frame above the page to match the title bar behind it.
   */
  setAppearance(appearance: Appearance): void;
}

/**
 * How the page looks behind the frame's top strip.
 */
export interface Appearance {
  /**
   * Whether the page is drawn dark.
   */
  readonly dark: boolean;
  /**
   * The title bar's background as `#rrggbb`, or null to use the theme's ground color.
   */
  readonly edge: string | null;
}

/**
 * A CSS color as the browser reports a computed one, `rgb(r, g, b)` or `rgba(r, g, b, a)`, as
 * `#rrggbb`; null for anything else, and for a fully transparent color.
 */
export function cssColorToHex(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const match =
    /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/
      .exec(value.trim());
  if (match === null) return null;
  const alpha = match[4];
  if (alpha !== undefined && parseFloat(alpha) === 0) return null;
  const parts = [match[1], match[2], match[3]].map((part) => Number(part));
  if (parts.some((channel) => !Number.isInteger(channel) || channel > 255)) return null;
  return "#" + parts.map((channel) => channel.toString(16).padStart(2, "0")).join("");
}

/**
 * Reads an action from the page, refusing anything that is not exactly a known name.
 */
export function parseWindowAction(value: unknown): WindowAction {
  if (typeof value !== "string" || value.length > 32) {
    throw new ShellError("a window action is a short name");
  }
  const action = WINDOW_ACTIONS.find((known) => known === value);
  if (action === undefined) throw new ShellError(`unknown window action: ${value.slice(0, 32)}`);
  return action;
}

/**
 * What the handler needs besides the frame.
 */
export interface WindowHandlers {
  close(): void;
  /**
   * Quits the app, as the tray's Quit does: the main menu's Exit.
   */
  quit(): void;
  /**
   * Asks the page how it looks behind the frame; answers light and no edge if it cannot tell.
   */
  appearance(): Promise<Appearance>;
}

/**
 * Carries out one action from the page and answers with the window's state.
 */
export async function handleWindowAction(
  value: unknown,
  frame: WindowFrame | null,
  handlers: WindowHandlers,
): Promise<WindowState> {
  const action = parseWindowAction(value);
  // Quitting is the app's, not the frame's, so it works under the native title bar too.
  if (action === "quit") {
    handlers.quit();
    return {
      chrome: frame === null ? "native" : "custom",
      maximized: false,
      active: true,
      frameTop: 0,
    };
  }
  // With no frame in place the native title bar is showing, so every action answers that.
  if (frame === null) return { chrome: "native", maximized: false, active: true, frameTop: 0 };
  // Most actions fall through to report the frame's state after them. Toggling answers with
  // the state it just asked for, since Windows applies the change asynchronously, and closing
  // answers without asking a frame that is going away.
  switch (action) {
    case "minimize":
      frame.minimize();
      break;
    case "toggleMaximize":
      return {
        chrome: "custom",
        maximized: frame.toggleMaximize(),
        active: true,
        frameTop: frame.frameTop(),
      };
    case "close":
      handlers.close();
      return { chrome: "custom", maximized: false, active: true, frameTop: 0 };
    case "startDrag":
      frame.startDrag();
      break;
    case "systemMenu":
      frame.showSystemMenu();
      break;
    case "theme":
      frame.setAppearance(await handlers.appearance());
      break;
    case "state":
      break;
    default: {
      const edge = RESIZE_ACTIONS.get(action);
      if (edge !== undefined) frame.startResize(edge);
    }
  }
  return {
    chrome: "custom",
    maximized: frame.isMaximized(),
    active: frame.isActive(),
    frameTop: frame.frameTop(),
  };
}
