/// <reference lib="dom" />
/**
 * @module
 * Play steps for the sticky's states (#1891, sticky.md §5), in the theme shown: hovered, it draws
 * no outline and no dots, as the reference whiteboard's sticky (ADR-0442); held by a person or an
 * agent, the hover outline shows in their color; drawn in the middle form, it casts its lift under
 * its paper; and locked in place, its selection is the muted line with no handles.
 */
import { type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness, showUnderTheCards } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, hoverOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The single board's sticky.
 */
const STICKY = "kind-sticky";

/**
 * The middle of the sticky on screen.
 */
function stickyMiddle(state: HarnessState): Point {
  return expectDefined(state.blockOnScreen(STICKY), "the sticky on screen");
}

/**
 * The pointer over the sticky draws no outline and no dots on it (ADR-0442).
 */
export async function stickyHoverDrawsNothing(): Promise<void> {
  const state = await settledHarness();
  state.select([]);
  await hoverOnCanvas(state.canvas, stickyMiddle(state));
  await animationFrames(4);
  const overlay = state.overlay();
  expectEqual(overlay?.hover ?? null, null, "no hover outline on a sticky");
  expectEqual(overlay?.dots?.length ?? 0, 0, "no dots until it is selected");
}

/**
 * A sticky someone else holds is outlined in their color under the pointer, a person's or an
 * agent's, though a free sticky draws none.
 */
export async function stickyHeldIsOutlined(kind: "person" | "agent"): Promise<void> {
  const state = await settledHarness();
  state.select([]);
  state.lockBy(STICKY, kind === "agent" ? "Scout" : "Ana", kind);
  await hoverOnCanvas(state.canvas, stickyMiddle(state));
  await waitUntil(
    () => state.overlay()?.hover !== undefined && state.overlay()?.hover !== null,
    "the holder's outline",
  );
  state.lockBy(null);
}

/**
 * How opaque the canvas draws a point, from 0 to 255. The canvas draws no ground of its own (the
 * grid is the page's), so the board reads as clear and a drop shadow reads as alpha.
 */
function opacityAt(state: HarnessState, point: Point): number {
  return state.drawnColorAt(point)[3];
}

/**
 * Drawn in the middle form, a sticky is solid paper and casts its lift: just under its box the
 * canvas holds the shadow's alpha, which fades out further down, in both themes.
 */
export async function stickyMiddleCastsItsLift(): Promise<void> {
  const state = await settledHarness();
  await showUnderTheCards(state, { ...state.camera(), zoom: 0.3 });
  await waitUntil(() => !state.kitCardsDrawn(), "the scene drawing the sticky");
  await animationFrames(4);
  const bounds = expectDefined(state.blockBounds(STICKY), "the sticky's bounds");
  const middle = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
  expectEqual(opacityAt(state, middle), 255, "the paper drawn solid");
  // Board units under the paper's foot, in canvas pixels at this zoom.
  const below = (units: number) => ({
    x: middle.x,
    y: bounds.y + bounds.h + units * state.camera().zoom,
  });
  const near = opacityAt(state, below(3));
  const far = opacityAt(state, below(80));
  expectTrue(near > far, `the lift's shadow under the paper (alpha ${near} against ${far})`);
  expectEqual(far, 0, "nothing drawn well below the paper");
}

/**
 * A sticky locked in place shows the muted selection line and no handles.
 */
export async function stickyLockedShowsTheMutedLine(): Promise<void> {
  const state = await settledHarness();
  state.select([STICKY]);
  state.run("app.selection.lock", {});
  await waitUntil(() => state.block(STICKY)?.locked === true, "the sticky locked");
  await waitUntil(() => state.overlay()?.locked === true, "the muted line");
  expectEqual(state.overlay()?.handles?.length ?? 0, 0, "no handles on a locked sticky");
}
