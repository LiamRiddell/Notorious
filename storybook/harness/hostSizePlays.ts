/// <reference lib="dom" />
/**
 * @module
 * Play steps for the canvas following the element it fills: when the element changes size and the
 * window does not (a strip that mounts after the board opens), the canvas takes the new size, so
 * what the scene calls its viewport is the room the person sees.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * A strip 120 pixels tall mounts above the board's element, as one does after a board opens, with
 * no window resize; the canvas follows the element down within a few frames, and back up when the
 * strip goes.
 */
export async function canvasFollowsItsHost(): Promise<void> {
  const state = await settledHarness();
  const host = expectDefined(
    state.canvas.parentElement ?? undefined,
    "the canvas's host",
  );
  const column = expectDefined(
    host.parentElement ?? undefined,
    "the host's column",
  );
  // The canvas and its element start at one height, which the strip then takes 120 pixels of.
  const before = host.clientHeight;
  expectTrue(
    state.canvas.clientHeight === before,
    "the canvas fills its host at first",
  );
  const strip = document.createElement("div");
  strip.style.flex = "0 0 120px";
  column.insertBefore(strip, host);
  await waitUntil(
    () =>
      host.clientHeight === before - 120 &&
      state.canvas.clientHeight === host.clientHeight,
    `the canvas to follow its host down to ${before - 120}px`,
  );
  strip.remove();
  await waitUntil(
    () => state.canvas.clientHeight === before,
    "the canvas to follow its host back",
  );
}
