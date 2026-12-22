/**
 * @module
 * The custom window frame on Windows (ADR-0009). `deno desktop` 2.9 can neither hide a
 * window's title bar reliably on Windows nor minimize or maximize it, so this file asks
 * Windows directly, through two system libraries loaded by their full paths: `user32.dll`
 * for the window and `dwmapi.dll` for the color of its edge. The build grants `--allow-ffi`
 * for exactly those two files and nothing else, and only the core's main thread loads them.
 *
 * It removes the caption from the app's own window and keeps the resizing border, so the
 * window still resizes from its edges, snaps, and minimizes from the taskbar. Every call that
 * would wait on the window's thread is made asynchronously, so a click on the page can never
 * leave the two threads waiting on each other.
 */
import { ArgumentError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import type { Appearance, ResizeEdge, WindowFrame } from "./windowFrame.ts";
import { DIALOG_LIBRARIES } from "./win32Dialog.ts";
import { CREDENTIAL_LIBRARIES } from "./win32Credentials.ts";

/**
 * The frame's two system libraries, by full path. The `--allow-ffi` grant names these, the
 * folder dialog's four (win32Dialog.ts) and Credential Manager's one (win32Credentials.ts).
 * Forward slashes, which Windows accepts, keep the paths the same in JSON and in a shell.
 */
export const WIN32_LIBRARIES = Object.freeze(
  {
    user32: "C:/Windows/System32/user32.dll",
    dwmapi: "C:/Windows/System32/dwmapi.dll",
  } as const,
);

/**
 * The `--allow-ffi` flag every command that runs the app must carry: the frame's two libraries
 * for the core's window, the folder dialog's four for its worker (ADR-0010), and Credential
 * Manager's `advapi32.dll` for the credential worker (#1439, ADR-0207 addendum).
 */
export const WIN32_FFI_FLAG = `--allow-ffi=${
  [
    WIN32_LIBRARIES.user32,
    WIN32_LIBRARIES.dwmapi,
    ...Object.values(DIALOG_LIBRARIES),
    CREDENTIAL_LIBRARIES.advapi32,
  ].join(",")
}`;

/**
 * A rectangle in screen pixels, edges inclusive of left and top.
 */
export interface Rect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * A point in screen pixels.
 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/**
 * An opaque window handle.
 */
export type WindowHandle = NonNullable<Deno.PointerValue>;

/**
 * The Windows calls the frame makes, so tests can stand in for Windows.
 */
export interface Win32Api {
  /**
   * The top-level window with this exact title that belongs to this process. With `skipFramed`,
   * a window that already has the custom frame is passed over, so a second window of the app
   * with the same title is not mistaken for the first (#246).
   */
  findWindow(title: string, pid: number, skipFramed?: boolean): WindowHandle | null;
  getStyle(window: WindowHandle): number;
  /**
   * Sets the style and has Windows redraw the frame to match.
   */
  setStyle(window: WindowHandle, style: number): void;
  /**
   * Shows the window in one of Windows' show states, without waiting on its thread.
   */
  show(window: WindowHandle, command: number): void;
  isZoomed(window: WindowHandle): boolean;
  /**
   * The window's rectangle, including its invisible resizing border.
   */
  windowRect(window: WindowHandle): Rect;
  /**
   * The part of the window that is drawn, without the invisible border.
   */
  visibleRect(window: WindowHandle): Rect;
  /**
   * Where the page's top-left corner is on the screen.
   */
  clientOrigin(window: WindowHandle): Point;
  /**
   * The work area (the screen less the taskbar) of the monitor the window is mostly on.
   */
  workArea(window: WindowHandle): Rect;
  /**
   * Moves and sizes the window, without waiting on its thread.
   */
  setRect(window: WindowHandle, rect: Rect): void;
  cursor(): Point;
  /**
   * Whether the primary mouse button is held now, whichever physical button that is.
   */
  primaryButtonDown(): boolean;
  /**
   * Opens the window's system menu at a point on the screen.
   */
  showSystemMenu(window: WindowHandle, at: Point): void;
  /**
   * Whether the window is the foreground window, or one of this process's windows is.
   */
  isForeground(window: WindowHandle): boolean;
  /**
   * Rounds the window's corners, as Windows 11 does for a restored window, or squares them.
   */
  setRoundCorners(window: WindowHandle, round: boolean): void;
  /**
   * Sets the color Windows draws the frame's top edge in, and whether it is dark.
   */
  setFrameColor(window: WindowHandle, colorRef: number, dark: boolean): void;
  /**
   * Flashes the window's taskbar button, which stays lit until the person comes to the window.
   */
  flash(window: WindowHandle): void;
  isMinimized(window: WindowHandle): boolean;
  /**
   * Asks Windows to make the window the foreground window; Windows allows it only for a
   * process the person is using or one it was allowed for.
   */
  setForeground(window: WindowHandle): void;
  /**
   * Lets another process take the foreground, from this one the person just started.
   */
  allowForeground(pid: number): void;
}

const WS_CAPTION = 0x00c00000;
const WS_THICKFRAME = 0x00040000;
const WS_SYSMENU = 0x00080000;
const WS_MINIMIZEBOX = 0x00020000;
const WS_MAXIMIZEBOX = 0x00010000;
/**
 * The ShowWindow command that restores a minimized or maximized window.
 */
export const SW_RESTORE = 9;

/**
 * The ShowWindow command that minimizes a window.
 */
export const SW_MINIMIZE = 6;

/**
 * The style for a window that draws its own title bar: no caption and no resizing border, so
 * the page fills the window to its top edge, but the system menu and the minimize and maximize
 * boxes, so the window still minimizes and restores from the taskbar. The resizing border is
 * left off because Windows draws its top edge as a strip above the page that the page cannot
 * paint; the shell resizes the window itself instead.
 */
export function customFrameStyle(style: number): number {
  return ((style & ~(WS_CAPTION | WS_THICKFRAME)) | WS_SYSMENU | WS_MINIMIZEBOX |
    WS_MAXIMIZEBOX) >>>
    0;
}

/**
 * The smallest window the shell resizes to, in device pixels (titlebar.md: 500 by 360).
 */
export const MIN_WINDOW_SIZE = Object.freeze({ width: 500, height: 360 } as const);

/**
 * The window's rectangle after its edge or corner has been dragged by (dx, dy), never smaller
 * than the minimum size: a dragged edge stops where the window would get too small.
 */
export function resizedRect(
  origin: Rect,
  edge: ResizeEdge,
  dx: number,
  dy: number,
  min: { readonly width: number; readonly height: number } = MIN_WINDOW_SIZE,
): Rect {
  const x = Number.isFinite(dx) ? Math.round(dx) : 0;
  const y = Number.isFinite(dy) ? Math.round(dy) : 0;
  let { left, top, right, bottom } = origin;
  if (edge === "left" || edge === "topLeft" || edge === "bottomLeft") {
    left = Math.min(origin.left + x, origin.right - min.width);
  }
  if (edge === "right" || edge === "topRight" || edge === "bottomRight") {
    right = Math.max(origin.right + x, origin.left + min.width);
  }
  if (edge === "top" || edge === "topLeft" || edge === "topRight") {
    top = Math.min(origin.top + y, origin.bottom - min.height);
  }
  if (edge === "bottom" || edge === "bottomLeft" || edge === "bottomRight") {
    bottom = Math.max(origin.bottom + y, origin.top + min.height);
  }
  return { left, top, right, bottom };
}

/**
 * A `#rrggbb` color as a Windows COLORREF (0x00bbggrr). Throws an ArgumentError for anything
 * else.
 */
export function colorRef(hex: string): number {
  const match = typeof hex === "string"
    ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
    : null;
  if (match === null) {
    throw new ArgumentError({
      message: `not a #rrggbb color: ${typeof hex === "string" ? hex.slice(0, 16) : typeof hex}`,
      part: "shell",
      context: { argument: "color" },
    });
  }
  const [red, green, blue] = [match[1], match[2], match[3]].map((part) =>
    parseInt(part ?? "0", 16)
  );
  return ((blue ?? 0) << 16 | (green ?? 0) << 8 | (red ?? 0)) >>> 0;
}

/**
 * The window rectangle that fills a work area exactly. The invisible resizing border sits
 * outside the drawn window, so the rectangle grows by that border on every side.
 */
export function maximizedRect(work: Rect, window: Rect, visible: Rect): Rect {
  const inset = (pixels: number) =>
    Number.isFinite(pixels) && pixels > 0 && pixels < 64 ? Math.round(pixels) : 0;
  return {
    left: work.left - inset(visible.left - window.left),
    top: work.top - inset(visible.top - window.top),
    right: work.right + inset(window.right - visible.right),
    bottom: work.bottom + inset(window.bottom - visible.bottom),
  };
}

/**
 * Where the restored window goes when a maximized one is dragged: its restored size, placed so
 * the cursor keeps the same share of the width it had and sits on the title bar.
 */
export function restoreUnderCursor(restored: Rect, maximized: Rect, cursor: Point): Rect {
  const width = Math.max(1, restored.right - restored.left);
  const height = Math.max(1, restored.bottom - restored.top);
  const span = Math.max(1, maximized.right - maximized.left);
  const share = Math.min(1, Math.max(0, (cursor.x - maximized.left) / span));
  const left = Math.round(cursor.x - share * width);
  const top = Math.round(Math.min(cursor.y - 12, maximized.top));
  return { left, top, right: left + width, bottom: top + height };
}

/**
 * Runs a function every few milliseconds until the returned function is called.
 */
export type Repeat = (ms: number, run: () => void) => () => void;

const repeat: Repeat = (ms, run) => {
  const id = setInterval(run, ms);
  return () => clearInterval(id);
};

/**
 * How often a drag follows the pointer: every frame at 120 Hz.
 */
export const DRAG_INTERVAL_MS = 8;

/**
 * Where a window dropped with the pointer at a work area's edge goes, as Windows snaps.
 */
export type Snap = "maximize" | "left" | "right";

/**
 * The snap for a pointer released at a work area's top, left or right edge, or null.
 */
export function snapAt(cursor: Point, work: Rect): Snap | null {
  if (cursor.x < work.left || cursor.x >= work.right) return null;
  if (cursor.y <= work.top) return "maximize";
  if (cursor.x <= work.left) return "left";
  if (cursor.x >= work.right - 1) return "right";
  return null;
}

/**
 * The half of a work area a window snapped to the left or right fills.
 */
export function halfOf(work: Rect, side: "left" | "right"): Rect {
  const middle = Math.round((work.left + work.right) / 2);
  return side === "left" ? { ...work, right: middle } : { ...work, left: middle };
}

function sameRect(first: Rect, second: Rect): boolean {
  return first.left === second.left && first.top === second.top &&
    first.right === second.right && first.bottom === second.bottom;
}

/**
 * The colors the frame's edge takes, to match the page's title bar.
 */
export interface FrameColors {
  readonly light: string;
  readonly dark: string;
}

/**
 * The app window with its caption removed, driven through the Windows calls.
 */
export class Win32Frame implements WindowFrame {
  readonly #api: Win32Api;
  readonly #window: WindowHandle;
  readonly #colors: { readonly light: number; readonly dark: number };
  /**
   * The rectangle to go back to, and the one this frame maximized to, while maximized.
   */
  #maximized: { restored: Rect; target: Rect } | null = null;
  /**
   * Stops the drag in progress.
   */
  #stopDrag: (() => void) | null = null;
  readonly #repeat: Repeat;

  constructor(
    api: Win32Api,
    window: WindowHandle,
    colors: FrameColors,
    every: Repeat = repeat,
  ) {
    this.#repeat = every;
    this.#api = api;
    this.#window = window;
    this.#colors = { light: colorRef(colors.light), dark: colorRef(colors.dark) };
    api.setStyle(window, customFrameStyle(api.getStyle(window)));
    this.refit();
    api.setRoundCorners(window, true);
  }

  /**
   * The web view takes its size from the window only when the window is resized, so a pixel
   * wider and back has it fill the space the frame gave up. The adapter calls this again once
   * the page has loaded, because a web view still being made when the frame changed misses it.
   */
  refit(): void {
    if (this.isMaximized()) return;
    const rect = this.#api.windowRect(this.#window);
    this.#api.setRect(this.#window, { ...rect, right: rect.right + 1 });
    this.#api.setRect(this.#window, rect);
  }

  /**
   * Records the window as maximized to `target`, or restored, and squares or rounds it.
   */
  #setMaximized(state: { restored: Rect; target: Rect } | null): void {
    this.#maximized = state;
    this.#api.setRoundCorners(this.#window, state === null);
  }

  minimize(): void {
    this.#api.show(this.#window, SW_MINIMIZE);
  }

  isMaximized(): boolean {
    if (this.#api.isZoomed(this.#window)) return true;
    if (this.#maximized === null) return false;
    if (sameRect(this.#api.windowRect(this.#window), this.#maximized.target)) return true;
    // Moved or resized since, by snapping or the keyboard: no longer maximized.
    this.#setMaximized(null);
    return false;
  }

  toggleMaximize(): boolean {
    if (this.#api.isZoomed(this.#window)) {
      this.#api.show(this.#window, SW_RESTORE);
      return false;
    }
    if (this.isMaximized() && this.#maximized !== null) {
      this.#api.setRect(this.#window, this.#maximized.restored);
      this.#setMaximized(null);
      return false;
    }
    const restored = this.#api.windowRect(this.#window);
    const target = maximizedRect(
      this.#api.workArea(this.#window),
      restored,
      this.#api.visibleRect(this.#window),
    );
    this.#api.setRect(this.#window, target);
    this.#setMaximized({ restored, target });
    return true;
  }

  /**
   * Moves the window with the pointer while the primary button is held. Windows' own move loop
   * cannot be used: it needs the mouse capture, which the web view's window holds, so the frame
   * follows the pointer itself and snaps to the work area's top, left or right edge on release,
   * as Windows does.
   */
  startDrag(): void {
    // The page asks asynchronously, so a quick click can arrive after the button is up.
    if (this.#stopDrag !== null || !this.#api.primaryButtonDown()) return;
    const start = this.#api.cursor();
    if (this.#maximized !== null && this.isMaximized()) {
      const placed = restoreUnderCursor(this.#maximized.restored, this.#maximized.target, start);
      this.#api.setRect(this.#window, placed);
      this.#setMaximized(null);
      this.#follow(start, placed);
      return;
    }
    this.#follow(start, this.#api.windowRect(this.#window));
  }

  #follow(start: Point, origin: Rect): void {
    let last = start;
    const width = origin.right - origin.left;
    const height = origin.bottom - origin.top;
    this.#stopDrag = this.#repeat(DRAG_INTERVAL_MS, () => {
      const at = this.#api.cursor();
      // The button was released: stop following, then snap where the pointer let go. The
      // window is placed relative to where the drag started, so rounding never accumulates.
      if (!this.#api.primaryButtonDown()) {
        this.#stopDrag?.();
        this.#stopDrag = null;
        this.#snap(
          at,
          {
            left: origin.left + at.x - start.x,
            top: origin.top + at.y - start.y,
            right: 0,
            bottom: 0,
          },
          width,
          height,
        );
        return;
      }
      if (at.x === last.x && at.y === last.y) return;
      last = at;
      const left = origin.left + at.x - start.x;
      const top = origin.top + at.y - start.y;
      this.#api.setRect(this.#window, { left, top, right: left + width, bottom: top + height });
    });
  }

  #snap(at: Point, moved: Rect, width: number, height: number): void {
    const work = this.#api.workArea(this.#window);
    const snap = snapAt(at, work);
    if (snap === null) return;
    const restored = {
      left: moved.left,
      top: moved.top,
      right: moved.left + width,
      bottom: moved.top + height,
    };
    const window = this.#api.windowRect(this.#window);
    const visible = this.#api.visibleRect(this.#window);
    if (snap === "maximize") {
      const target = maximizedRect(work, window, visible);
      this.#api.setRect(this.#window, target);
      this.#setMaximized({ restored, target });
      return;
    }
    this.#api.setRect(this.#window, maximizedRect(halfOf(work, snap), window, visible));
  }

  /**
   * Resizes the window from an edge or corner while the primary button is held, never below
   * the minimum size. A maximized window is not resized; it is restored first by the person.
   */
  startResize(edge: ResizeEdge): void {
    if (this.#stopDrag !== null || !this.#api.primaryButtonDown()) return;
    if (this.isMaximized()) return;
    const start = this.#api.cursor();
    const origin = this.#api.windowRect(this.#window);
    let last = start;
    this.#stopDrag = this.#repeat(DRAG_INTERVAL_MS, () => {
      if (!this.#api.primaryButtonDown()) {
        this.#stopDrag?.();
        this.#stopDrag = null;
        return;
      }
      const at = this.#api.cursor();
      if (at.x === last.x && at.y === last.y) return;
      last = at;
      this.#api.setRect(this.#window, resizedRect(origin, edge, at.x - start.x, at.y - start.y));
    });
  }

  showSystemMenu(): void {
    this.#api.showSystemMenu(this.#window, this.#api.cursor());
  }

  isActive(): boolean {
    return this.#api.isForeground(this.#window);
  }

  /**
   * Flashes the taskbar button when the window is not the one in use; in use, it needs none.
   */
  flash(): void {
    if (!this.#api.isForeground(this.#window)) this.#api.flash(this.#window);
  }

  bringForward(): void {
    if (this.#api.isMinimized(this.#window)) this.#api.show(this.#window, SW_RESTORE);
    this.#api.setForeground(this.#window);
  }

  frameTop(): number {
    const top = this.#api.clientOrigin(this.#window).y - this.#api.visibleRect(this.#window).top;
    return Number.isFinite(top) ? Math.min(64, Math.max(0, Math.round(top))) : 0;
  }

  setAppearance(appearance: Appearance): void {
    let color = appearance.dark ? this.#colors.dark : this.#colors.light;
    if (appearance.edge !== null) {
      try {
        color = colorRef(appearance.edge);
      } catch (error) {
        // Not #rrggbb, which colorRef refuses with an ArgumentError: keep the theme's ground
        // color. Anything else is not the page's color and is thrown on.
        if (!(error instanceof ArgumentError)) throw error;
      }
    }
    this.#api.setFrameColor(this.#window, color, appearance.dark);
  }
}

/**
 * Finds the app's window and gives it the custom frame, or answers null, leaving the native
 * frame, when the window cannot be found or Windows refuses. `found` is then given the window,
 * so the window's icon is set on the same window the frame took (#1224); a `found` that throws
 * leaves the frame in place.
 */
export function openWin32Frame(
  api: Win32Api,
  title: string,
  colors: FrameColors,
  pid: number = Deno.pid,
  skipFramed = false,
  found: (window: WindowHandle) => void = () => {},
): Win32Frame | null {
  const window = api.findWindow(title, pid, skipFramed);
  if (window === null) return null;
  let frame: Win32Frame;
  try {
    frame = new Win32Frame(api, window, colors);
  } catch (error) {
    // The window keeps the runtime's own frame, which still works; why it could not take this
    // one is logged.
    logError(UnexpectedError.from(error, "shell"));
    return null;
  }
  try {
    found(window);
  } catch (error) {
    // The window keeps its frame without the extra (an icon is not worth losing the title bar),
    // and why the extra failed is logged.
    logError(UnexpectedError.from(error, "shell"));
  }
  return frame;
}

/**
 * The most windows sharing the app's title that the search walks past.
 */
export const MAX_TITLE_MATCHES = 4096;

/**
 * Walks the windows that share a title, one after the other, and answers the first that belongs
 * to process `pid` and, with `skipFramed`, still has its native caption: a window the shell has
 * already given the custom frame has none, so the next window of the app with the same title is
 * not taken for it. Answers null when there is no such window, or after MAX_TITLE_MATCHES.
 */
export function firstOwnWindow<Handle>(
  windows: {
    readonly next: (after: Handle | null) => Handle | null;
    readonly ownerOf: (window: Handle) => number;
    readonly styleOf: (window: Handle) => number;
  },
  pid: number,
  skipFramed: boolean,
): Handle | null {
  let after: Handle | null = null;
  for (let i = 0; i < MAX_TITLE_MATCHES; i++) {
    const found = windows.next(after);
    if (found === null) return null;
    const framed = (windows.styleOf(found) & WS_CAPTION) !== WS_CAPTION;
    if (windows.ownerOf(found) === pid && !(skipFramed && framed)) return found;
    after = found;
  }
  return null;
}

const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
const SWP_FRAMECHANGED = 0x0020;
const SWP_NOMOVE = 0x0002;
const SWP_NOSIZE = 0x0001;
const SWP_ASYNCWINDOWPOS = 0x4000;
const GWL_STYLE = -16;
const MONITOR_DEFAULTTONEAREST = 2;
/**
 * Shows the system menu at the point in lParam, as a right-click on a caption does.
 */
const WM_POPUPSYSTEMMENU = 0x0313;
const VK_LBUTTON = 0x01;
const VK_RBUTTON = 0x02;
const SM_SWAPBUTTON = 23;
const DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
const DWMWA_CAPTION_COLOR = 35;
const DWMWA_WINDOW_CORNER_PREFERENCE = 33;
const DWMWCP_DONOTROUND = 1;
const DWMWCP_ROUND = 2;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;

/**
 * A screen point packed as Windows packs one into a message's lParam: x low, y high, signed.
 */
export function pointParam(at: Point): number {
  const clamp = (coordinate: number) =>
    Math.max(-32_768, Math.min(32_767, Math.round(Number.isFinite(coordinate) ? coordinate : 0)));
  return ((clamp(at.y) & 0xffff) << 16 | (clamp(at.x) & 0xffff)) | 0;
}

function wide(text: string): Uint8Array {
  const units = new Uint16Array(text.length + 1);
  for (let i = 0; i < text.length; i++) units[i] = text.charCodeAt(i);
  return new Uint8Array(units.buffer);
}

function readRect(bytes: Uint8Array, offset = 0): Rect {
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 16);
  return {
    left: view.getInt32(0, true),
    top: view.getInt32(4, true),
    right: view.getInt32(8, true),
    bottom: view.getInt32(12, true),
  };
}

const USER32 = {
  FindWindowExW: { parameters: ["pointer", "pointer", "pointer", "buffer"], result: "pointer" },
  GetWindowThreadProcessId: { parameters: ["pointer", "buffer"], result: "u32" },
  GetWindowLongPtrW: { parameters: ["pointer", "i32"], result: "isize" },
  SetWindowLongPtrW: { parameters: ["pointer", "i32", "isize"], result: "isize" },
  SetWindowPos: {
    parameters: ["pointer", "pointer", "i32", "i32", "i32", "i32", "u32"],
    result: "i32",
  },
  ShowWindowAsync: { parameters: ["pointer", "i32"], result: "i32" },
  IsZoomed: { parameters: ["pointer"], result: "i32" },
  GetWindowRect: { parameters: ["pointer", "buffer"], result: "i32" },
  MonitorFromWindow: { parameters: ["pointer", "u32"], result: "pointer" },
  GetMonitorInfoW: { parameters: ["pointer", "buffer"], result: "i32" },
  GetCursorPos: { parameters: ["buffer"], result: "i32" },
  ClientToScreen: { parameters: ["pointer", "buffer"], result: "i32" },
  PostMessageW: { parameters: ["pointer", "u32", "usize", "isize"], result: "i32" },
  GetAsyncKeyState: { parameters: ["i32"], result: "i16" },
  GetSystemMetrics: { parameters: ["i32"], result: "i32" },
  GetForegroundWindow: { parameters: [], result: "pointer" },
  FlashWindow: { parameters: ["pointer", "i32"], result: "i32" },
  IsIconic: { parameters: ["pointer"], result: "i32" },
  SetForegroundWindow: { parameters: ["pointer"], result: "i32" },
  AllowSetForegroundWindow: { parameters: ["u32"], result: "i32" },
} as const;

const DWMAPI = {
  DwmSetWindowAttribute: { parameters: ["pointer", "u32", "buffer", "u32"], result: "i32" },
  DwmGetWindowAttribute: { parameters: ["pointer", "u32", "buffer", "u32"], result: "i32" },
} as const;

/**
 * Loads the two system libraries and wraps the calls the frame needs, or answers null on any
 * platform but Windows, or when the build has not granted them.
 */
export function loadWin32Api(): Win32Api | null {
  if (Deno.build.os !== "windows") return null;
  let user32: Deno.DynamicLibrary<typeof USER32>;
  let dwmapi: Deno.DynamicLibrary<typeof DWMAPI>;
  try {
    user32 = Deno.dlopen(WIN32_LIBRARIES.user32, USER32);
    dwmapi = Deno.dlopen(WIN32_LIBRARIES.dwmapi, DWMAPI);
  } catch (error) {
    // A build without the FFI grant draws the runtime's own frame, as it is meant to; any other
    // failure to load a system library is logged, and the own frame is drawn either way.
    if (!(error instanceof Deno.errors.NotCapable)) logError(UnexpectedError.from(error, "shell"));
    return null;
  }
  // Each group of calls is built from only the library it needs.
  return {
    ...windowCalls(user32.symbols),
    ...geometryCalls(user32.symbols, dwmapi.symbols),
    ...pointerCalls(user32.symbols),
    ...appearanceCalls(dwmapi.symbols),
    // FlashWindow takes the handle itself, not a structure holding it, so no pointer is read.
    flash: (window) => void user32.symbols.FlashWindow(window, 1),
    isMinimized: (window) => user32.symbols.IsIconic(window) !== 0,
    setForeground: (window) => void user32.symbols.SetForegroundWindow(window),
    allowForeground: (pid) => void user32.symbols.AllowSetForegroundWindow(pid >>> 0),
  };
}

/**
 * The calls `user32.dll` answers, as loaded from `USER32`.
 */
type User32Symbols = Deno.DynamicLibrary<typeof USER32>["symbols"];

/**
 * The calls `dwmapi.dll` answers, as loaded from `DWMAPI`.
 */
type DwmapiSymbols = Deno.DynamicLibrary<typeof DWMAPI>["symbols"];

/**
 * The calls that find the window, read and set its style, and show, size or move it.
 */
function windowCalls(
  user32: User32Symbols,
): Pick<Win32Api, "findWindow" | "getStyle" | "setStyle" | "show" | "isZoomed" | "setRect"> {
  return {
    findWindow(title, pid, skipFramed = false) {
      const name = wide(title);
      const owner = new Uint32Array(1);
      const styleOf = (window: WindowHandle) =>
        Number(BigInt.asUintN(32, BigInt(user32.GetWindowLongPtrW(window, GWL_STYLE))));
      // Other processes may have many windows with the same title (File Explorer keeps a
      // window for each tab, so a folder named Notorious open in many tabs is many windows),
      // so walk the matches until one belongs to this process.
      return firstOwnWindow<WindowHandle>(
        {
          next: (after) => user32.FindWindowExW(null, after, null, name),
          ownerOf: (window) => {
            user32.GetWindowThreadProcessId(window, new Uint8Array(owner.buffer));
            return owner[0] ?? 0;
          },
          styleOf,
        },
        pid,
        skipFramed,
      );
    },
    getStyle: (window) =>
      Number(BigInt.asUintN(32, BigInt(user32.GetWindowLongPtrW(window, GWL_STYLE)))),
    setStyle(window, style) {
      user32.SetWindowLongPtrW(window, GWL_STYLE, BigInt(style));
      user32.SetWindowPos(
        window,
        null,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED |
          SWP_ASYNCWINDOWPOS,
      );
    },
    show: (window, command) => void user32.ShowWindowAsync(window, command),
    isZoomed: (window) => user32.IsZoomed(window) !== 0,
    setRect(window, rect) {
      user32.SetWindowPos(
        window,
        null,
        rect.left,
        rect.top,
        rect.right - rect.left,
        rect.bottom - rect.top,
        SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
      );
    },
  };
}

/**
 * The calls that measure the window, its drawn part, its page and its monitor's work area.
 */
function geometryCalls(
  user32: User32Symbols,
  dwmapi: DwmapiSymbols,
): Pick<Win32Api, "windowRect" | "visibleRect" | "clientOrigin" | "workArea"> {
  return {
    windowRect(window) {
      const rect = new Uint8Array(16);
      user32.GetWindowRect(window, rect);
      return readRect(rect);
    },
    visibleRect(window) {
      const rect = new Uint8Array(16);
      // The desktop window manager knows the drawn bounds; when it cannot answer, the full
      // window rectangle is the closest stand-in.
      if (dwmapi.DwmGetWindowAttribute(window, DWMWA_EXTENDED_FRAME_BOUNDS, rect, 16) !== 0) {
        user32.GetWindowRect(window, rect);
      }
      return readRect(rect);
    },
    clientOrigin(window) {
      const point = new Uint8Array(8);
      user32.ClientToScreen(window, point);
      const view = new DataView(point.buffer);
      return { x: view.getInt32(0, true), y: view.getInt32(4, true) };
    },
    workArea(window) {
      const monitor = new Uint8Array(40);
      new DataView(monitor.buffer).setUint32(0, 40, true);
      user32.GetMonitorInfoW(user32.MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), monitor);
      return readRect(monitor, 20);
    },
  };
}

/**
 * The calls that read the pointer, open the system menu and tell whether the app is in front.
 */
function pointerCalls(
  user32: User32Symbols,
): Pick<Win32Api, "cursor" | "primaryButtonDown" | "showSystemMenu" | "isForeground"> {
  return {
    cursor() {
      const point = new Uint8Array(8);
      user32.GetCursorPos(point);
      const view = new DataView(point.buffer);
      return { x: view.getInt32(0, true), y: view.getInt32(4, true) };
    },
    primaryButtonDown() {
      const key = user32.GetSystemMetrics(SM_SWAPBUTTON) !== 0 ? VK_RBUTTON : VK_LBUTTON;
      return (user32.GetAsyncKeyState(key) & 0x8000) !== 0;
    },
    showSystemMenu: (window, at) =>
      void user32.PostMessageW(window, WM_POPUPSYSTEMMENU, 0n, BigInt(pointParam(at))),
    // Comparing two handles needs FFI rights the grant does not give, so the window counts as
    // active when the foreground window is this process's: the app has one window per process.
    isForeground() {
      const foreground: Deno.PointerValue = user32.GetForegroundWindow();
      if (foreground === null) return false;
      const owner = new Uint32Array(1);
      user32.GetWindowThreadProcessId(foreground, new Uint8Array(owner.buffer));
      return owner[0] === Deno.pid;
    },
  };
}

/**
 * The calls that round the window's corners and color its top edge.
 */
function appearanceCalls(
  dwmapi: DwmapiSymbols,
): Pick<Win32Api, "setRoundCorners" | "setFrameColor"> {
  return {
    setRoundCorners(window, round) {
      const value = new Uint8Array(4);
      new DataView(value.buffer).setUint32(0, round ? DWMWCP_ROUND : DWMWCP_DONOTROUND, true);
      dwmapi.DwmSetWindowAttribute(window, DWMWA_WINDOW_CORNER_PREFERENCE, value, 4);
    },
    setFrameColor(window, color, dark) {
      const value = new Uint8Array(4);
      const view = new DataView(value.buffer);
      view.setUint32(0, dark ? 1 : 0, true);
      dwmapi.DwmSetWindowAttribute(window, DWMWA_USE_IMMERSIVE_DARK_MODE, value, 4);
      view.setUint32(0, color, true);
      dwmapi.DwmSetWindowAttribute(window, DWMWA_CAPTION_COLOR, value, 4);
    },
  };
}
