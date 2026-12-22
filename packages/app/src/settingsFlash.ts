/**
 * @module
 * Brings a setting's row into view and flashes it (design 4.2.6, #1733): the row of the setting a
 * search or `app.settings.open` jumped to scrolls to the middle (smoothly, at once under reduced
 * motion) and takes `selection-soft` for `duration-flash`. The rows carry `data-setting`; the
 * flash is the row's `data-flash` attribute, which the Settings stylesheet draws.
 */
import { DURATION } from "@notorious/ui/motion";
import { prefersReducedMotion } from "./foldMotion.ts";

/**
 * The longest the page waits for a row to be drawn after its section opens, in animation frames.
 */
const WAIT_FRAMES = 30;

/**
 * Flashes the row of setting `id` once it is drawn, and answers a function that stops it. A row
 * that never appears is no error: nothing flashes.
 */
export function flashSetting(id: string, root: ParentNode = document): () => void {
  let frame = 0;
  let waited = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let row: Element | null = null;
  let live = true;
  const look = () => {
    if (!live) return;
    row =
      Array.from(root.querySelectorAll("[data-setting]")).find((each) =>
        each.getAttribute("data-setting") === id
      ) ?? null;
    if (row === null) {
      // A row not drawn yet is looked for again on the next frame, for a short while.
      if (++waited <= WAIT_FRAMES) frame = requestAnimationFrame(look);
      return;
    }
    row.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    row.setAttribute("data-flash", "");
    const flashed = row;
    timer = setTimeout(() => flashed.removeAttribute("data-flash"), DURATION["duration-flash"]);
  };
  frame = requestAnimationFrame(look);
  return () => {
    live = false;
    cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
    row?.removeAttribute("data-flash");
  };
}
