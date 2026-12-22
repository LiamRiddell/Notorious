/// <reference lib="dom" />
/**
 * @module
 * Waiting for the page's chrome to stop moving (#3936). A shape's own attribute says where the
 * chat is going; the boxes around it (the title region making way, the docked column) arrive a few
 * frames later, and how many frames that takes depends on the machine. A play that reads the boxes
 * before they stop reads boxes on their way, so it waits for the boxes themselves: the same ones
 * the chrome overlap check reads, unchanged over two frames in a row, with a limit.
 */
import { type ChromeBox, measureChrome } from "./chromeOverlap.ts";
import { animationFrames } from "./gestures.ts";

/**
 * How many frames in a row the boxes must be the same, to count as stopped.
 */
export const STILL_FRAMES = 2;

/**
 * The longest wait for the boxes to stop, in milliseconds. A box that never stops (an animation
 * with no end) ends the wait here instead of holding the play for ever.
 */
export const MAX_BOXES_WAIT_MS = 5_000;

/**
 * The boxes as a comparable line: each one's path and its four edges, in the order read.
 */
export function boxesKey(boxes: readonly ChromeBox[]): string {
  return boxes.map((box) => `${box.path}|${box.left}|${box.right}|${box.top}|${box.bottom}`)
    .join(";");
}

/**
 * Waits until the page's chrome boxes are the same for `STILL_FRAMES` frames in a row, or until
 * `limitMs` has passed, and answers whether they stopped. A limit that is not a finite number
 * counts as `MAX_BOXES_WAIT_MS`, and none is allowed to be longer.
 *
 * @param read Reads the boxes now; the page's own by default.
 * @param limitMs The longest wait, in milliseconds.
 * @param now The clock, in milliseconds.
 * @param nextFrame Waits for one frame.
 */
export async function boxesSettled(
  read: () => readonly ChromeBox[] = () => measureChrome(document),
  limitMs: number = MAX_BOXES_WAIT_MS,
  now: () => number = () => performance.now(),
  nextFrame: () => Promise<void> = () => animationFrames(1),
): Promise<boolean> {
  const limit = Number.isFinite(limitMs)
    ? Math.min(MAX_BOXES_WAIT_MS, Math.max(0, limitMs))
    : MAX_BOXES_WAIT_MS;
  const started = now();
  let last = boxesKey(read());
  let still = 0;
  while (still < STILL_FRAMES) {
    if (now() - started > limit) return false;
    await nextFrame();
    const key = boxesKey(read());
    still = key === last ? still + 1 : 0;
    last = key;
  }
  return true;
}
