/// <reference lib="dom" />
/**
 * @module
 * Play steps for the states of a block header's pill (design specification 3.3), read from the
 * page's computed styles and compared with the kit's tokens in the theme the story runs in: rest
 * in `muted-foreground`, the block hovered in `foreground`, the title under the pointer on
 * `accent`, a press on it on `accent-pressed` until the release selects the block on
 * `selection-soft`, and a press on the selected block on `selection-soft-pressed`, a header button under the pointer on `accent` and pressed on `accent-pressed`
 * with its glyph shrunk, the focus ring while the keyboard is on the board's stop, and the slide of
 * a name that pins (a jump under reduced motion).
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, hoverOnCanvas, sendPointer } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * Longer than the browser's double press interval, in milliseconds.
 */
const DOUBLE_PRESS_WAIT_MS = 700;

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
 * The computed color a token resolves to for `property`, as the page would paint it.
 */
function painted(token: string, property: "color" | "backgroundColor"): string {
  const probe = document.createElement("div");
  const css = property === "color" ? "color" : "background-color";
  probe.style.setProperty(css, `var(${token})`);
  document.body.appendChild(probe);
  const value = getComputedStyle(probe)[property];
  probe.remove();
  return value;
}

/**
 * Waits until the pill's `property` is the token's color, naming `what` when it never is.
 */
async function waitForPaint(
  pill: HTMLElement,
  property: "color" | "backgroundColor",
  token: string,
  what: string,
): Promise<void> {
  const wanted = painted(token, property);
  await waitUntil(() => getComputedStyle(pill)[property] === wanted, `${what} (${token})`);
}

/**
 * A point on block `id`'s pill, in canvas pixels: inside its start.
 */
function onPill(state: HarnessState, id: string): { x: number; y: number } {
  const box = pillOf(id).getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  return { x: box.left - canvas.left + 50, y: box.top - canvas.top + box.height / 2 };
}

/**
 * A header on its own at rest, then hovered, then touched and pressed on its title, and let go:
 * every step's colors are the tokens of the state.
 */
export async function pillFollowsThePointer(id: string, editsOnClick = true): Promise<void> {
  const state = await settledHarness();
  state.select([]);
  await hoverOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
  const pill = pillOf(id);
  await waitForPaint(pill, "color", "--muted-foreground", "the title at rest");
  await waitForPaint(pill, "backgroundColor", "--card", "the pill at rest");
  // The block hovered: foreground, and the ground stays the card's.
  await hoverOnCanvas(state.canvas, expectDefined(state.blockOnScreen(id), `${id} on screen`));
  await waitForPaint(pill, "color", "--foreground", "the title with the block hovered");
  await waitForPaint(pill, "backgroundColor", "--card", "the pill with the block hovered");
  // The title under the pointer: accent.
  const title = onPill(state, id);
  await hoverOnCanvas(state.canvas, title);
  const words = expectDefined(
    pill.querySelector<HTMLElement>("[data-header-title]") ?? undefined,
    "the title",
  );
  await waitForPaint(words, "backgroundColor", "--accent", "the ground behind the title");
  // A press on a block not selected shows the title pressed, on `accent-pressed`, until the pointer
  // lets go; the release selects the block, and its pill takes the selection's look.
  sendPointer(state.canvas, "pointerdown", title);
  await waitForPaint(
    words,
    "backgroundColor",
    "--accent-pressed",
    "the ground behind the title pressed",
  );
  sendPointer(state.canvas, "pointerup", title);
  await waitForPaint(pill, "backgroundColor", "--selection-soft", "the title let go");
  expectEqual(state.selection().join(), id, "the release selected the block");
  await pressTheSelectedTitle(state, id, title, editsOnClick);
}

/**
 * A press on the selected block's title shows the selection's pressed fill and lets go of it. It comes
 * after the double press interval, or the two presses would be one double press, which renames.
 */
async function pressTheSelectedTitle(
  state: HarnessState,
  id: string,
  title: { x: number; y: number },
  editsOnClick: boolean,
): Promise<void> {
  const pill = pillOf(id);
  await new Promise((resolve) => setTimeout(resolve, DOUBLE_PRESS_WAIT_MS));
  sendPointer(state.canvas, "pointerdown", title);
  await waitForPaint(
    pill,
    "backgroundColor",
    "--selection-soft-pressed",
    "the selected title pressed",
  );
  sendPointer(state.canvas, "pointerup", title);
  // A kind that edits on a click opens its name for renaming in the pill's place on that release,
  // and Escape brings the pill back as the selection's; a frame, which a click only selects, keeps it.
  if (editsOnClick) {
    await waitUntil(() => document.querySelector("[data-header-field]") !== null, "the name field");
    await pressOn(await editorOf(id, "title"), "Escape");
    await waitUntil(
      () =>
        document.querySelector(`[data-name-of="${CSS.escape(id)}"][data-block-header="true"]`) !==
          null,
      "the pill back after Escape",
    );
  } else {
    await animationFrames(4);
    expectTrue(
      document.querySelector("[data-header-field]") === null,
      "no name field after a click",
    );
  }
  await waitForPaint(
    pillOf(id),
    "backgroundColor",
    "--selection-soft",
    "the selected title let go",
  );
}

/**
 * The selected block's header button under the pointer takes `accent`, pressed `accent-pressed`
 * with its glyph shrunk, and loses both when the pointer lets go and leaves.
 */
export async function buttonFollowsThePointer(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(4);
  const button = expectDefined(
    document.querySelector<HTMLElement>(
      `[data-header-actions="${CSS.escape(id)}"] [data-header-action="more"]`,
    ) ?? undefined,
    "More",
  );
  // The pointer over the button's middle, then pressed on it, then let go and away.
  const box = button.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  const at = {
    x: box.left - canvas.left + box.width / 2,
    y: box.top - canvas.top + box.height / 2,
  };
  await hoverOnCanvas(state.canvas, at);
  await waitForPaint(button, "backgroundColor", "--accent", "More under the pointer");
  sendPointer(state.canvas, "pointerdown", at);
  await waitForPaint(button, "backgroundColor", "--accent-pressed", "More pressed");
  // The glyph shrinks to `scale-pressed` while the press is down.
  const glyph = expectDefined(button.firstElementChild ?? undefined, "More's glyph");
  expectTrue(getComputedStyle(glyph).transform !== "none", "the glyph shrunk while pressed");
  sendPointer(state.canvas, "pointerup", at);
  await hoverOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
  await waitUntil(
    () => getComputedStyle(button).backgroundColor === "rgba(0, 0, 0, 0)",
    "More's ground back to clear",
  );
  await waitUntil(
    () => getComputedStyle(glyph).transform === "none",
    "the glyph back to its size",
  );
}

/**
 * The keyboard on the board's stop with one block selected rings its pill, and leaving takes the
 * ring off.
 */
export async function pillTakesTheFocusRing(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(4);
  const pill = pillOf(id);
  const rest = getComputedStyle(pill).boxShadow;
  const stop = expectDefined(
    document.querySelector<HTMLElement>('[data-board-focus][role="application"]') ?? undefined,
    "the board's stop",
  );
  stop.focus();
  await waitUntil(() => getComputedStyle(pill).boxShadow !== rest, "the ring drawn on the pill");
  stop.blur();
  await waitUntil(() => getComputedStyle(pill).boxShadow === rest, "the ring taken off");
}

/**
 * A jump of the camera that pins block `id`'s header slides it over `duration-fast`; under
 * reduced motion it jumps and nothing animates.
 */
export async function pinSlidesOrJumps(id: string, reduced: boolean): Promise<void> {
  const state = await settledHarness();
  const block = expectDefined(state.block(id), id);
  const play = async () => {
    // The corner is on screen, then far off: the header pins to the visible edge in one step.
    state.setCamera({ x: block.x - 40, y: block.y - 80, zoom: 4 });
    await animationFrames(4);
    const pill = pillOf(id);
    state.setCamera({ x: block.x + 60, y: block.y - 80, zoom: 4 });
    let animations = 0;
    for (let frame = 0; frame < 6; frame++) {
      animations = Math.max(animations, pill.getAnimations().length);
      await animationFrames(1);
    }
    if (reduced) expectEqual(animations, 0, "no slide under reduced motion");
    else expectTrue(animations > 0, "the pinned name slid");
  };
  if (reduced) await withReducedMotion(play);
  else await play();
}
