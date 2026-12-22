/**
 * @module
 * The words of the notice a window shows when its page never loaded in the tries it gets
 * (ADR-0664). The page's own message catalog is part of the page that failed, so these words are
 * the host's, kept here and read by the code `page.not-loading`. They say first that the work is
 * safe, which the vault guarantees (every change is kept before it counts), then only what is
 * true: the window did not finish opening, and trying again is the way forward.
 */
import type { WindowNotice } from "@notorious/shell";

/**
 * What the person does when Try again does not help, for `os`: quit from the tray icon, which is
 * the one way out on Windows, where the shell removes the native title bar and the page that
 * would draw the close button is the page that failed.
 */
export function pageNotLoadingWayOut(os: string): string {
  if (os === "windows") {
    return "If this screen comes back, right click the Notorious icon in the system tray, which may be under the arrow beside the clock, choose Quit Notorious, and open it again.";
  }
  if (os === "darwin") {
    return "If this screen comes back, choose Quit Notorious from its icon in the menu bar, and open it again.";
  }
  return "If this screen comes back, close this window, or choose Quit Notorious from its tray icon if there is one, and open Notorious again.";
}

/**
 * The notice for `page.not-loading`: the work is safe, the window did not open, Try again, and
 * the way out on `os` (the running system by default).
 */
export function pageNotLoadingNotice(os: string = Deno.build.os): WindowNotice {
  return {
    title: "Notorious could not open this window",
    lines: [
      "Your work is safe. Notorious keeps every change before it counts.",
      "The window did not finish loading, even after Notorious tried again.",
      "Select Try again.",
      pageNotLoadingWayOut(os),
    ],
    retry: "Try again",
  };
}
