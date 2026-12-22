/// <reference lib="dom" />
/**
 * @module
 * Play steps for what a block header says besides its name (design specification 3.3) and how it
 * fades (3.9), on the locked board: a locked frame's header draws a lock and a free one does not; a
 * block another person holds draws its edge and a letter disc in their color, an agent's the robot
 * glyph, and both go when the lock is let go; the find bar's match draws the `find-match` edge and
 * the current one a heavier ring; a drag hides the action pill until it ends; and the action pill
 * fades in from `space-1` toward the name pill, in opacity only under reduced motion.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, hoverOnCanvas } from "./gestures.ts";
import { keyOnFocus } from "./railPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The header's pill the board draws for block `id`.
 */
function pillOf(id: string): HTMLElement {
  const element = document.querySelector(
    `[data-name-of="${CSS.escape(id)}"][data-block-header="true"]`,
  );
  return expectDefined(element instanceof HTMLElement ? element : undefined, `the header of ${id}`);
}

/**
 * A part of block `id`'s pill, by its data attribute, or null while it is not made.
 */
function partOf(id: string, attribute: string): HTMLElement | null {
  const part = pillOf(id).querySelector(`[${attribute}]`);
  return part instanceof HTMLElement ? part : null;
}

/**
 * Whether a part of a pill is drawn: made, and not hidden.
 */
function drawn(part: HTMLElement | null): boolean {
  return part !== null && getComputedStyle(part).display !== "none";
}

/**
 * The computed color a token resolves to, as the page would paint it.
 */
function painted(token: string): string {
  const probe = document.createElement("div");
  probe.style.setProperty("color", `var(${token})`);
  document.body.appendChild(probe);
  const value = getComputedStyle(probe).color;
  probe.remove();
  return value;
}

/**
 * A locked frame's header draws the lock after its title, and a free frame's does not; the
 * lock goes when the frame is unlocked.
 */
export async function lockedHeaderDrawsTheLock(): Promise<void> {
  await settledHarness();
  await waitUntil(() => drawn(partOf("frame-locked", "data-lock-mark")), "the lock on the header");
  expectTrue(!drawn(partOf("frame-free", "data-lock-mark")), "no lock on a free frame");
}

/**
 * Someone else holds a note: its header's edge takes their color and it draws their letter; an
 * agent holding it draws the robot glyph with no letter; letting go takes both away.
 */
export async function heldHeaderDrawsTheHolder(id = "note-free"): Promise<void> {
  const state = await settledHarness();
  const rest = getComputedStyle(pillOf(id)).borderTopColor;
  state.lockBy(id, "Sam");
  await waitUntil(() => drawn(partOf(id, "data-holder-mark")), "the holder's mark");
  const mark = expectDefined(partOf(id, "data-holder-mark") ?? undefined, "the mark");
  expectEqual(mark.textContent, "S", "a person's letter");
  // The edge changes color over duration-fast, so it is waited for, then it is the mark's color.
  await waitUntil(
    () => getComputedStyle(pillOf(id)).borderTopColor !== rest,
    "the edge taking their color",
  );
  await waitUntil(
    () => getComputedStyle(pillOf(id)).borderTopColor === getComputedStyle(mark).backgroundColor,
    "the edge and the mark sharing the holder's color",
  );
  state.lockBy(id, "Solver", "agent");
  await waitUntil(() => partOf(id, "data-holder-mark")?.textContent === "", "the robot, no letter");
  state.lockBy(null);
  await waitUntil(() => !drawn(partOf(id, "data-holder-mark")), "the mark gone");
  await waitUntil(() => getComputedStyle(pillOf(id)).borderTopColor === rest, "the edge back");
}

/**
 * Ctrl+F and a word that one note holds: that note's header takes the `find-match` edge and, as
 * the current match, the heavier ring; clearing the word takes both away.
 */
export async function foundHeaderDrawsTheMatch(
  id = "note-free",
  query = "move",
): Promise<void> {
  await settledHarness();
  const rest = getComputedStyle(pillOf(id)).borderTopColor;
  await keyOnFocus("f", { ctrlKey: true });
  await waitUntil(() => document.querySelector("[data-find-bar] input") !== null, "the find bar");
  const field = expectDefined(
    document.querySelector<HTMLInputElement>("[data-find-bar] input") ?? undefined,
    "the field",
  );
  typeInto(field, query);
  await waitUntil(
    () => getComputedStyle(pillOf(id)).borderTopColor === painted("--find-match"),
    "the find edge",
  );
  // Enter steps to the first match, which is then the current one: one pixel heavier.
  const plain = getComputedStyle(pillOf(id)).boxShadow;
  await keyOnFocus("Enter");
  await waitUntil(
    () => getComputedStyle(pillOf(id)).boxShadow !== plain,
    "the current match one pixel heavier",
  );
  typeInto(field, "");
  await waitUntil(() => getComputedStyle(pillOf(id)).borderTopColor === rest, "the edge back");
}

/**
 * A selected block's action pill is drawn; while the block is dragged it is hidden, and it comes
 * back when the drag ends.
 */
export async function dragHidesTheActionPill(): Promise<void> {
  const state = await settledHarness();
  const id = "note-free";
  state.select([id]);
  const pill = () =>
    expectDefined(
      document.querySelector<HTMLElement>(`[data-header-actions="${CSS.escape(id)}"]`) ?? undefined,
      "the action pill",
    );
  await waitUntil(() => getComputedStyle(pill()).display !== "none", "the action pill");
  const from = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  let hiddenMidDrag = false;
  await dragOnCanvas(state.canvas, from, { x: from.x + 60, y: from.y + 40 }, {
    // Twenty steps a frame apart, so the pill's fade-out (120 ms) has ended by the last but two.
    steps: 20,
    onStep: (step) => {
      if (step === 18) hiddenMidDrag = getComputedStyle(pill()).display === "none";
    },
  });
  expectTrue(hiddenMidDrag, "the action pill hidden while the block was dragged");
  await waitUntil(
    () => getComputedStyle(pill()).display !== "none",
    "the pill back after the drop",
  );
}

/**
 * Selecting a block fades its action pill in: it runs an animation of opacity, with a travel
 * toward the name pill unless motion is reduced.
 */
export async function actionPillFadesIn(reduced: boolean): Promise<void> {
  const play = async () => {
    const state = await settledHarness();
    const id = "note-free";
    state.select([]);
    await hoverOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
    await animationFrames(4);
    state.select([id]);
    // Read the pill's running animations for a few frames: a fade, and a travel unless still.
    let traveled = false;
    let faded = false;
    for (let frame = 0; frame < 8; frame++) {
      const pill = document.querySelector(`[data-header-actions="${CSS.escape(id)}"]`);
      for (const animation of pill instanceof HTMLElement ? pill.getAnimations() : []) {
        const effect = animation.effect;
        if (!(effect instanceof KeyframeEffect)) continue;
        const frames = effect.getKeyframes();
        faded ||= frames.some((each) => each["opacity"] !== undefined);
        traveled ||= frames.some((each) => each["translate"] !== undefined);
      }
      await animationFrames(1);
    }
    expectTrue(faded, "the action pill faded in");
    expectEqual(traveled, !reduced, reduced ? "no travel under reduced motion" : "the travel");
  };
  if (reduced) await withReducedMotion(play);
  else await play();
}
