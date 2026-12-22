/**
 * @module
 * The window around the page. When the shell has replaced Windows' title bar with the page's
 * own (ADR-0009), the page draws the kit's TitleBar and asks the shell, through the bound
 * function `notoriousWindow`, to drag, maximize, minimize, close or resize the window; the
 * shell answers each call with the window's state. In a browser tab, or on a platform that
 * keeps the native title bar, the function is missing or says so, and the page draws no
 * caption buttons, so a window never shows two sets.
 *
 * ```mermaid
 * flowchart LR
 *   BAR["Kit TitleBar"] -->|"begin-move, close..."| MAP["windowActionFor"]
 *   MAP -->|"startDrag, close..."| SHELL["Shell: notoriousWindow"]
 *   SHELL -->|"chrome, maximized, active"| STATE["readFrameState"]
 *   STATE --> BAR
 * ```
 */
import { useCallback, useEffect, useState } from "react";
import { TITLE_BAR_ACTIONS, TITLE_BAR_BINDING, TITLE_BAR_READY_EVENT } from "@notorious/ui";
import { boundFunction } from "./pageBindings.ts";

/**
 * What the shell can be asked to do with the window.
 */
export type WindowAction = typeof TITLE_BAR_ACTIONS[number];

/**
 * The window as the page draws it.
 */
export interface FrameState {
  /**
   * The page's title bar replaces Windows' own, so the page draws the caption buttons.
   */
  readonly custom: boolean;
  readonly maximized: boolean;
  /**
   * Another window is in front.
   */
  readonly inactive: boolean;
  /**
   * The CSS pixels of frame Windows keeps above the page, which the title bar gives up.
   */
  readonly frameTop: number;
}

/**
 * The window before the shell has said anything: the native title bar is showing.
 */
export const NATIVE_FRAME: FrameState = {
  custom: false,
  maximized: false,
  inactive: false,
  frameTop: 0,
};

/**
 * The edges the title bar's resize band reports, and what the shell calls them.
 */
const RESIZE_EDGES: Readonly<Record<string, WindowAction>> = {
  "top-left": "resizeTopLeft",
  "top": "resizeTop",
  "top-right": "resizeTopRight",
};

/**
 * What the kit's title bar reports, as the shell's action, or undefined for what the window
 * does not handle (the tabs, Search and the menus are the app's).
 */
export function windowActionFor(name: string, detail?: unknown): WindowAction | undefined {
  // The kit spells its window actions the British way; the shell's are American.
  switch (name.replace(/ise$/, "ize")) {
    case "begin-move":
      return "startDrag";
    case "toggle-maximize":
    case "maximize":
    case "restore":
      return "toggleMaximize";
    case "minimize":
      return "minimize";
    case "close":
      return "close";
    case "system-menu":
      return "systemMenu";
    case "begin-resize": {
      const edge: unknown = detail !== null && typeof detail === "object"
        ? Reflect.get(detail, "edge")
        : undefined;
      return typeof edge === "string" && Object.hasOwn(RESIZE_EDGES, edge)
        ? RESIZE_EDGES[edge]
        : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * The shell's answer, read defensively: anything it does not say keeps the native frame.
 */
export function readFrameState(value: unknown, pixelRatio = 1): FrameState {
  if (value === null || typeof value !== "object") return NATIVE_FRAME;
  const field = (name: string): unknown => Reflect.get(value, name);
  const frameTop = Number(field("frameTop"));
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1;
  return {
    custom: field("chrome") === "custom",
    maximized: field("maximized") === true,
    inactive: field("active") === false,
    frameTop: frameTopOf(frameTop, ratio),
  };
}

/**
 * The frame Windows keeps above the page in CSS pixels: up to 64 device pixels, divided by the
 * page's pixel ratio. A ratio so small that the division overflows keeps no frame, rather than
 * an endless one.
 */
function frameTopOf(devicePixels: number, ratio: number): number {
  if (!Number.isFinite(devicePixels) || devicePixels < 0 || devicePixels > 64) return 0;
  const cssPixels = devicePixels / ratio;
  return Number.isFinite(cssPixels) ? cssPixels : 0;
}

/**
 * The bound function, when the page has one.
 */
function windowBinding(): ((action: WindowAction) => unknown) | undefined {
  const bound = boundFunction(globalThis, TITLE_BAR_BINDING);
  if (bound === undefined) return undefined;
  return (action) => bound(action);
}

/**
 * Closes the window through the shell, as the title bar's close button does once the person
 * has been asked; outside the app there is no window to close.
 */
export function closeWindow(): void {
  // A binding that fails has no window left to close; what it threw goes to the watchdog.
  try {
    void Promise.resolve(windowBinding()?.("close")).catch((error: unknown) => reportError(error));
  } catch (error) {
    reportError(error);
  }
}

/**
 * Quits Notorious through the shell, as the tray's Quit does, once the person has been asked;
 * outside the app there is nothing to quit.
 */
export function quitApp(): void {
  // A binding that fails has no app left to quit; what it threw goes to the watchdog.
  try {
    void Promise.resolve(windowBinding()?.("quit")).catch((error: unknown) => reportError(error));
  } catch (error) {
    reportError(error);
  }
}

/**
 * Follows the window's state and offers the way to act on it.
 */
export function useWindowFrame(): { frame: FrameState; send: (action: WindowAction) => void } {
  const [frame, setFrame] = useState<FrameState>(NATIVE_FRAME);
  const send = useCallback((action: WindowAction) => {
    const bound = windowBinding();
    if (bound === undefined) return;
    Promise.resolve(bound(action)).then(
      (answer) => {
        // A drag or a close answers nothing worth drawing.
        if (answer !== null && typeof answer === "object") {
          setFrame(readFrameState(answer, globalThis.devicePixelRatio));
        }
      },
      // A shell that cannot act leaves the frame as drawn; what it threw goes to the watchdog.
      (error: unknown) => reportError(error),
    );
  }, []);
  useEffect(() => {
    let queued = false;
    const onResize = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        send("state");
      });
    };
    const onFrame = () => send("theme");
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    addEventListener("resize", onResize);
    addEventListener(TITLE_BAR_READY_EVENT, onFrame);
    scheme.addEventListener("change", onFrame);
    send("theme");
    return () => {
      removeEventListener("resize", onResize);
      removeEventListener(TITLE_BAR_READY_EVENT, onFrame);
      scheme.removeEventListener("change", onFrame);
    };
  }, [send]);
  return { frame, send };
}
