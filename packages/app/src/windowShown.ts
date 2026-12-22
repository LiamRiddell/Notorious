/**
 * @module
 * Tells the core whether the window is on screen (ADR-0032, docs/architecture/core.md, Fast from
 * the core to the screen): while it is minimized or in the tray the core sends its board only who
 * is here, and when it is shown again, one fresh snapshot. The page says so at start, each time
 * the window is hidden or shown, and again once a core started again is back, since a new core
 * takes every window as shown.
 *
 * ```mermaid
 * flowchart LR
 *   DOCUMENT["visibilitychange"] -->|"shown: false"| CORE["Core: presence only"]
 *   DOCUMENT -->|"shown: true"| SNAPSHOT["Core: one fresh snapshot"]
 *   RECOVERED["core back after a restart"] -->|"said again"| CORE
 * ```
 */
import type { CoreRecoveryState } from "@notorious/protocol";
import { type Bridge, unlessCoreFailed } from "./bridge.ts";

/**
 * What the reporter reads of the page: whether its document is on screen, and the event that
 * says when that changes.
 */
export interface ShownScope {
  readonly document: {
    readonly visibilityState: string;
    addEventListener(type: "visibilitychange", listener: () => void): void;
    removeEventListener(type: "visibilitychange", listener: () => void): void;
  };
}

/**
 * The parts of the bridge the reporter calls.
 */
export type ShownBridge = Pick<Bridge, "call" | "onRecovery">;

/**
 * Starts telling the core whether the window is on screen; answers the function that stops it.
 * Only a change is said, and a call the core cannot answer changes nothing: the next change, or
 * the core's return, says it again.
 */
export function reportWindowShown(bridge: ShownBridge, scope: ShownScope): () => void {
  let said: boolean | null = null;
  const say = (force: boolean) => {
    const shown = scope.document.visibilityState !== "hidden";
    if (!force && shown === said) return;
    said = shown;
    void bridge.call("app.window.shown", { shown }).catch((error) =>
      unlessCoreFailed(error, undefined)
    );
  };
  const changed = () => say(false);
  scope.document.addEventListener("visibilitychange", changed);
  const stopRecovery = bridge.onRecovery((state: CoreRecoveryState) => {
    if (state === "recovered") say(true);
  });
  say(true);
  return () => {
    scope.document.removeEventListener("visibilitychange", changed);
    stopRecovery();
  };
}
