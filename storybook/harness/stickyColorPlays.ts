/// <reference lib="dom" />
/**
 * @module
 * Play steps for a sticky's color from its context toolbar (#214): the Color item is a circle of
 * the color now, split in two for a selection of two colors; it opens the sixteen sticky colors
 * with a + for a custom color (#1800), no hex field until it is pressed, and no No color; a choice colors every selected sticky in one
 * `board.block.style` as the palette closes (#1708), which survives the board loading again; and one Ctrl Z takes all of them
 * back. Each sticky's card is drawn on its color's paper with a lift and no edge (ADR-0442).
 */
import { cssColorToNumber } from "@notorious/canvas";
import { STICKY_COLORS } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness, showUnderTheCards } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { closeStylePopover } from "./popoverPlays.ts";

/**
 * The Color item's button on the bar: the sticky palette's fill section's one control.
 */
const COLOR_ITEM = '[data-control="style.fill.sticky.custom.style"]';

/**
 * Selects `ids` and waits for the bar to be composed for them.
 */
async function selectAndCompose(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  state.select(ids);
  await animationFrames(4);
  expectSameList(state.selection(), ids, "the selection");
}

/**
 * The color the Color item's circle shows: a color's name, or `mixed`.
 */
function itemColor(): string | null {
  const circle = document.querySelector(`${COLOR_ITEM} [data-swatch-button]`);
  return circle?.getAttribute("data-swatch-button") ?? null;
}

/**
 * The Color item shows each of the sixteen colors for a sticky of that color, and Mixed, split,
 * for two stickies of different colors.
 */
export async function colorItemInEveryColor(): Promise<void> {
  const state = await settledHarness();
  for (const color of STICKY_COLORS) {
    await selectAndCompose(state, [`sticky-${color}`]);
    expectTrue(
      itemColor() === color,
      `the Color item to show ${color}, not ${itemColor()}`,
    );
  }
  await selectAndCompose(state, ["sticky-pink", "sticky-blue"]);
  expectTrue(
    itemColor() === "mixed",
    `two colors to show Mixed, not ${itemColor()}`,
  );
  const circle = document.querySelector(`${COLOR_ITEM} [data-swatch-button]`);
  const background = circle instanceof HTMLElement ? circle.style.background : "";
  expectTrue(
    background.includes("linear-gradient"),
    `a mixed circle to be split: ${background}`,
  );
}

/**
 * The paper the canvas draws inside a sticky, as a 0xRRGGBB number, read near its top start: the
 * wash lightens its lower half (ADR-0442), so the paper's own color is the upper half's.
 */
function drawnFill(state: HarnessState, id: string): number {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const [red, green, blue] = state.drawnColorAt({
    x: bounds.x + 8,
    y: bounds.y + 8,
  });
  return (red << 16) | (green << 8) | blue;
}

/**
 * Whether two colors are the same within four steps a channel.
 */
function near(one: number, other: number): boolean {
  return [16, 8, 0].every((shift) =>
    Math.abs(((one >> shift) & 255) - ((other >> shift) & 255)) <= 4
  );
}

/**
 * Three stickies selected, Pink chosen from the Color item: one `board.block.style` colors all
 * three; the board loaded again still draws them pink; one Ctrl Z takes all three back.
 */
export async function threeStickiesTurnPinkAndBack(): Promise<void> {
  const state = await settledHarness();
  // At 34% the canvas draws every sticky, so its pixels say what the board drew.
  await showUnderTheCards(state, { x: 0, y: 0, zoom: 0.34 });
  const three = ["sticky-a", "sticky-b", "sticky-c"];
  await selectAndCompose(state, three);
  const button = document.querySelector(COLOR_ITEM);
  expectTrue(button instanceof HTMLElement, "the Color item on the bar");
  if (!(button instanceof HTMLElement)) return;
  button.click();
  await animationFrames(3);
  const popover = document.querySelector('[data-color-popover="sticky"]');
  expectTrue(popover !== null, "the sticky palette open");
  expectSameList(
    [
      popover?.querySelectorAll("[data-swatch]").length,
      popover?.querySelector('[data-swatch="none"]'),
    ],
    [16, null],
    "sixteen colors and no No color",
  );
  expectTrue(
    popover?.querySelector('[aria-label="Custom color"]') === null,
    "no hex field until + is pressed",
  );
  // Count the runs before the choice, so the choice is seen to add exactly one.
  const runs = state.log().filter((entry) => entry.kind === "run").length;
  const pink = popover?.querySelector('[data-swatch="pink"]');
  expectTrue(pink instanceof HTMLElement, "the Pink swatch");
  if (pink instanceof HTMLElement) pink.click();
  // Closing the palette sets its session as one change (#1708).
  await closeStylePopover();
  await waitUntil(
    () => three.every((id) => state.block(id)?.style.fill === "pink"),
    "three pink",
  );
  const added = state.log().filter((entry) => entry.kind === "run").slice(runs);
  expectSameList(added.map((entry) => JSON.stringify(entry)), [
    JSON.stringify({ kind: "run", commands: ["board.block.style"] }),
  ], "one board.block.style for the three");
  await afterTheChoice(state, three);
}

/**
 * The board loaded again still draws the three pink, then one Ctrl Z brings them all back.
 */
async function afterTheChoice(
  state: HarnessState,
  three: readonly string[],
): Promise<void> {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  state.reload();
  await animationFrames(4);
  // A sticky is drawn on its color's paper (ADR-0442), not on the board palette's value of the name.
  const token = getComputedStyle(document.documentElement).getPropertyValue(
    "--board-sticky-pink",
  );
  const pink = expectDefined(cssColorToNumber(token), "the pink paper token");
  for (const id of three) {
    expectTrue(
      near(drawnFill(state, id), pink),
      `${id} drawn pink after the board loaded again`,
    );
  }
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => three.every((id) => state.block(id)?.style.fill === undefined),
    "all back",
  );
  // The undo rings the blocks it brought back, and the ring fades; the picture is taken after it.
  await waitUntil(() => (state.overlay()?.flashes?.length ?? 0) === 0, "the undo's ring gone");
}

/**
 * A design token's color in the theme shown now, as 0xRRGGBB.
 */
function tokenColor(name: string): number {
  const text = getComputedStyle(document.documentElement).getPropertyValue(
    name,
  );
  return expectDefined(cssColorToNumber(text), `${name} as a color`);
}

/**
 * A sticky's kit card's computed style, once the card is drawn.
 */
async function cardStyleOf(
  state: HarnessState,
  id: string,
): Promise<CSSStyleDeclaration> {
  const card = () =>
    document.querySelector(
      `[data-block="${CSS.escape(id)}"] [data-slot="sticky"]`,
    );
  await waitUntil(
    () => state.kitCardsDrawn() && card() !== null,
    `${id}'s card drawn`,
  );
  const element = card();
  return getComputedStyle(expectDefined(element ?? undefined, `${id}'s card`));
}

/**
 * The paper a sticky's card is drawn on, as 0xRRGGBB.
 */
async function cardPaper(state: HarnessState, id: string): Promise<number> {
  const paper = (await cardStyleOf(state, id)).backgroundColor;
  return expectDefined(
    cssColorToNumber(paper),
    `${id}'s paper as a color, not "${paper}"`,
  );
}

/**
 * Every sticky's card is drawn on its color's paper token in the theme shown (ADR-0442), one with
 * no color on light yellow's, never the board palette's value of the name; each has no edge, a
 * lift and the wash, as the reference whiteboard's paper does.
 */
export async function eachStickyOnItsPaper(): Promise<void> {
  const state = await settledHarness();
  // The default paper first: the yellow sticky's and a sticky's with no color stored.
  const yellow = await cardPaper(state, "sticky-light_yellow");
  expectEqual(
    yellow,
    tokenColor("--board-sticky-light-yellow"),
    "the yellow sticky's paper",
  );
  expectEqual(
    await cardPaper(state, "sticky-a"),
    yellow,
    "a sticky with no color on yellow paper",
  );
  // Then every color: its paper token, no edge, its lift and the wash.
  for (const color of STICKY_COLORS) {
    const token = `--board-sticky-${color.replaceAll("_", "-")}`;
    expectEqual(
      await cardPaper(state, `sticky-${color}`),
      tokenColor(token),
      `the ${color} paper`,
    );
    const style = await cardStyleOf(state, `sticky-${color}`);
    // No edge: no border drawn, whatever color the zero width border carries.
    expectTrue(
      style.borderTopWidth === "0px" ||
        /rgba\(0, 0, 0, 0\)|transparent/.test(style.borderTopColor),
      `${color}: no edge`,
    );
    expectTrue(style.boxShadow !== "none", `${color}: a lift`);
    expectTrue(
      style.backgroundImage.includes("gradient"),
      `${color}: the wash`,
    );
  }
}
