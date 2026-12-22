/// <reference lib="dom" />
/**
 * @module
 * The overlay's entry (ADR-0562): the one script the feedback server serves. It reads the server's
 * address and token from its own address, stops at once when the switch is off, and starts the
 * overlay; any failure is caught and kept to itself, so it never reaches the app.
 */
import { FEEDBACK_MARKER } from "../marker.ts";
import { readConfig } from "./client.ts";
import { PicturedTransport } from "./pictureTransport.ts";
import { FeedbackOverlay } from "./ui.ts";

/**
 * The key that turns the overlay off for this browser: `localStorage` holds `1`.
 */
export const OFF_KEY = "notorious.feedback.off";

/**
 * Starts the overlay on this page, unless it is switched off or already started.
 */
export function startOverlay(
  script: HTMLScriptElement | null,
  view: Window,
): FeedbackOverlay | null {
  const marked = Reflect.get(view, FEEDBACK_MARKER);
  if (marked === true || script === null) return null;
  const query = new URL(view.location.href).searchParams.get("feedback");
  if (query === "off") view.localStorage.setItem(OFF_KEY, "1");
  if (query === "on") view.localStorage.removeItem(OFF_KEY);
  if (view.localStorage.getItem(OFF_KEY) === "1") return null;
  const config = readConfig(script.src);
  if (config === null) return null;
  Reflect.set(view, FEEDBACK_MARKER, true);
  const overlay = new FeedbackOverlay({
    document: view.document,
    transport: new PicturedTransport(config),
    session: view.sessionStorage,
    local: view.localStorage,
    reload: () => view.location.reload(),
  });
  // A script in a page's head runs before the body exists; the overlay waits for it.
  if (view.document.readyState === "loading") {
    view.document.addEventListener("DOMContentLoaded", () => overlay.start(), { once: true });
  } else overlay.start();
  return overlay;
}

try {
  if (typeof document !== "undefined" && document.currentScript instanceof HTMLScriptElement) {
    startOverlay(document.currentScript, window);
  }
} catch (error) {
  // The overlay never stops the page it is in: a failure to start leaves the page as it was.
  Reflect.set(
    window,
    `${FEEDBACK_MARKER}-failure`,
    error instanceof Error ? error.message : "unknown",
  );
}
