/**
 * @module
 * The key the timer's island answers when it has focus itself (#1908): Space pauses the person's
 * running timer and resumes a paused one, as the Pause and Resume buttons do. The island is focused
 * by Ctrl+Alt+T while the person's own timer runs. A press that lands on one of its buttons is the
 * button's own, and someone else's or an ended timer takes none.
 */
import type { PageCall } from "@notorious/app/plugin";
import type { ShownTimer } from "./boardTimer.ts";

/**
 * The command Space runs on `shown` with `left` milliseconds left, or null when the press is not
 * Space, is not the island's own (it landed on a button, or the key came from elsewhere), the
 * timer is someone else's or it has ended.
 */
export function islandSpace(
  key: string,
  onIsland: boolean,
  shown: ShownTimer,
  left: number,
): PageCall | null {
  if (key !== " " || !onIsland || !shown.own || !(left > 0)) return null;
  return { command: shown.timer.paused ? "app.timer.resume" : "app.timer.pause", input: {} };
}

/**
 * What the island's key handler reads of a key press: the key, where it landed and where the
 * handler is, and the way to stop the browser's own answer. A React key event has all of it.
 */
export interface IslandKeyEvent {
  readonly key: string;
  readonly target: object;
  readonly currentTarget: object;
  preventDefault(): void;
}

/**
 * The island's own props for its keys: it can take focus by script, and Space on it runs
 * `islandSpace`'s command through `run`.
 */
export function islandKeyProps(
  shown: ShownTimer,
  left: number,
  run: (call: PageCall) => void,
): { readonly tabIndex: -1; readonly onKeyDown: (event: IslandKeyEvent) => void } {
  return {
    tabIndex: -1,
    onKeyDown: (event) => {
      const call = islandSpace(event.key, event.target === event.currentTarget, shown, left);
      if (call === null) return;
      event.preventDefault();
      run(call);
    },
  };
}
