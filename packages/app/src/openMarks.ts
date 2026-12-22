/**
 * @module
 * The timing marks of a board's open (#160, ADR-0275): where the time between the person asking for
 * a board and the board being on the canvas goes. Each mark is a User Timing mark (`performance.mark`),
 * so DevTools, a performance trace and `performance.getEntriesByType("mark")` in the running desktop
 * app read them with no code of ours running. Marks are named `notorious.board.open.<step>`; a mark
 * is made again when the next open reaches the same step, so the page keeps one of each, never a
 * list that grows. A page that cannot make a mark (a test with no `performance`) makes none.
 *
 * ```mermaid
 * flowchart LR
 *   Begin[begin] --> Scene[scene] --> Read[preview.read] --> Shown[preview.shown]
 *   Scene --> Snapshot[snapshot] --> First[first.blocks] --> Frame[first.frame] --> Full[loaded]
 * ```
 *
 * `first.frame` is the first frame the scene drew after the first blocks were put on it, its
 * detail the board's id (#1443): the end of a switch as a person sees it, which the switch probe
 * on the built app (`tools/smoke/switchSteps.ts`) holds to `app.switch.1k-blocks`.
 */
import { ignoreExpected } from "@notorious/validation/errors";

/**
 * The steps of an open, in the order a quick open reaches them.
 */
export const OPEN_STEPS = [
  "begin",
  "scene",
  "preview.read",
  "preview.none",
  "preview.shown",
  "snapshot",
  "first.blocks",
  "first.frame",
  "loaded",
] as const;

/**
 * One step of an open.
 */
export type OpenStep = (typeof OPEN_STEPS)[number];

/**
 * The prefix of every mark's name.
 */
export const OPEN_MARK_PREFIX = "notorious.board.open.";

/**
 * The name of the mark for `step`.
 */
export function openMarkName(step: OpenStep): string {
  return `${OPEN_MARK_PREFIX}${step}`;
}

/**
 * Marks that `step` of an open was reached now, replacing the mark an earlier open left. The
 * `detail` is kept with the mark (for example why no preview showed). Timing is a measurement: a page
 * without User Timing, or that refuses the mark, opens its board all the same.
 */
export function markOpen(step: OpenStep, detail?: string): void {
  try {
    const name = openMarkName(step);
    performance.clearMarks(name);
    performance.mark(name, detail === undefined ? undefined : { detail });
  } catch (error) {
    // Nothing to record in a page without User Timing (a TypeError), or that refuses the mark
    // (a DOMException).
    ignoreExpected(error, DOMException, TypeError);
  }
}

/**
 * Forgets the marks of an earlier open, so a step this open never reaches (a preview that is not
 * there) cannot read as reached.
 */
export function clearOpenMarks(): void {
  for (const step of OPEN_STEPS) {
    try {
      performance.clearMarks(openMarkName(step));
    } catch (error) {
      // As in `markOpen`.
      ignoreExpected(error, DOMException, TypeError);
    }
  }
}

/**
 * How many animation frames `markFirstFrame` looks for the scene's next frame before it gives up:
 * two seconds at 60 frames a second, far past the one or two frames a board takes.
 */
export const FIRST_FRAME_LOOKS = 120;

/**
 * The scene a board's first frame is looked for in, as `markFirstFrame` reads it.
 */
export interface FirstFrameSource {
  /**
   * The board's id, kept as the mark's detail, so a probe reads the frame of the board it
   * asked for.
   */
  readonly board: string;
  /**
   * How many frames the scene has drawn the board in (`BoardScene.boardFrames`).
   */
  readonly frames: () => number;
  /**
   * True once the board was left: nothing is marked for a scene that is gone.
   */
  readonly gone: () => boolean;
}

/**
 * Runs `callback` at the next animation frame, or never in a page without them (a test).
 */
function nextFrame(callback: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(callback);
}

/**
 * Marks `first.frame` at the first animation frame after the scene has drawn a frame since this
 * call, with the board's id as its detail. Called once the first blocks are on the scene, which
 * asked for its own frame first, so the look in the same frame sees it drawn. Nothing is marked
 * for a board left first, or when no frame came within `FIRST_FRAME_LOOKS` frames.
 */
export function markFirstFrame(
  source: FirstFrameSource,
  later: (callback: () => void) => void = nextFrame,
): void {
  const before = source.frames();
  let looks = 0;
  const look = () => {
    if (source.gone()) return;
    if (source.frames() > before) {
      markOpen("first.frame", source.board);
      return;
    }
    looks += 1;
    if (looks < FIRST_FRAME_LOOKS) later(look);
  };
  later(look);
}
