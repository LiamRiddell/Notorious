/// <reference lib="dom" />
/**
 * @module
 * Play steps for borders (#216): each border style read back from the canvas's own pixels along a
 * note's top edge at 20% and 34%, solid as one run of the border's color and dashed or dotted as
 * clean runs of the border and the card with few pixels between, none of it outside the note;
 * far out at 10% nothing drawn outside the note either; and from 100% to 400%, where the kit's
 * cards draw, each card's border in its style and width inside its box. Then a note given a
 * dotted 4 unit red border from its Border item, three choices in one popover session set as one
 * change when it closes (#1708), undone and redone in one step each.
 */
import { cssColorToNumber, type Point } from "@notorious/canvas";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness, showUnderTheCards } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { closeStylePopover, openWithPointer, slideTo } from "./popoverPlays.ts";
import { runsSince, selectAndSeeToolbar, showAt, toolbarAtRest } from "./toolbarPlays.ts";

/**
 * The Border item a note, a shape and a frame share.
 */
const BORDER_ITEM = "style.border.board.none.custom.borderOpacity.borderStyle.borderWidth.style";

/**
 * The border styles, each with the share of a row along its edge drawn in the border's color.
 */
const STYLES = Object.freeze(
  [
    { style: "solid", least: 0.9, most: 1 },
    { style: "dashed", least: 0.3, most: 0.85 },
    { style: "dotted", least: 0.15, most: 0.75 },
  ] as const,
);

/**
 * A color as 0xRRGGBB, from a design token in the theme shown now.
 */
function token(name: string): number {
  const text = getComputedStyle(document.documentElement).getPropertyValue(
    name,
  );
  return expectDefined(cssColorToNumber(text), `${name} as a color`);
}

/**
 * Whether two colors are the same within `slack` steps a channel.
 */
function near(one: number, other: number, slack = 40): boolean {
  return [16, 8, 0].every((shift) =>
    Math.abs(((one >> shift) & 255) - ((other >> shift) & 255)) <= slack
  );
}

/**
 * The color the canvas draws at a point, as 0xRRGGBB.
 */
function drawnAt(state: HarnessState, point: Point): number {
  const [red, green, blue] = state.drawnColorAt(point);
  return (red << 16) | (green << 8) | blue;
}

/**
 * What a row of pixels along a note's top border reads: the share in the border's color, in the
 * card's color, and between the two.
 */
function rowShares(
  state: HarnessState,
  id: string,
  zoom: number,
): { border: number; card: number; between: number } {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const width = Number(state.block(id)?.style.borderWidth ?? 0);
  const y = bounds.y + (width * zoom) / 2;
  // The straight part of the edge, clear of the corners.
  const from = Math.ceil(bounds.x + 24 * zoom + 2);
  const to = Math.floor(bounds.x + bounds.w - 24 * zoom - 2);
  const red = token("--board-color-red");
  const card = token("--card");
  const counts = { border: 0, card: 0, between: 0 };
  for (let x = from; x <= to; x++) {
    const color = drawnAt(state, { x, y });
    if (near(color, red)) counts.border++;
    else if (near(color, card)) counts.card++;
    else counts.between++;
  }
  const total = Math.max(1, to - from + 1);
  return {
    border: counts.border / total,
    card: counts.card / total,
    between: counts.between / total,
  };
}

/**
 * Checks nothing of a note is drawn in the border's color two pixels above its top edge.
 */
function expectNothingOutside(
  state: HarnessState,
  id: string,
  what: string,
): void {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const above = drawnAt(state, { x: bounds.x + bounds.w / 2, y: bounds.y - 2 });
  expectTrue(
    !near(above, token("--board-color-red"), 24),
    `${what}: nothing red above the note, not ${above.toString(16)}`,
  );
}

/**
 * Each style's widest note on the canvas at 20% and 34%: the run along its top edge as its style
 * draws it, crisp, and nothing outside the note; at 10%, far out, nothing outside it either.
 */
async function crispOnTheCanvas(state: HarnessState): Promise<void> {
  for (const zoom of [0.2, 0.34]) {
    // One view holds every style's widest note, so each zoom is shown once (#708).
    await showUnderTheCards(state, { x: -40, y: -40, zoom });
    await animationFrames(4);
    for (const { style, least, most } of STYLES) {
      const id = `border-${style}-24`;
      const shares = rowShares(state, id, zoom);
      const what = `${style} at ${zoom * 100}%: ${JSON.stringify(shares)}`;
      expectTrue(
        shares.border >= least && shares.border <= most,
        `${what}, the border's share`,
      );
      expectTrue(
        shares.between <= 0.3,
        `${what}, few pixels between the border and the card`,
      );
      expectNothingOutside(state, id, what);
    }
  }
  await showUnderTheCards(state, { x: -40, y: -40, zoom: 0.1 });
  await animationFrames(6);
  for (const { style } of STYLES) {
    expectNothingOutside(state, `border-${style}-24`, `${style} at 10%`);
  }
}

/**
 * Each style's note of each width at 100% and 400%, where the kit's cards draw: the card's border
 * in its style and width, inside its box, the box the block's own size.
 */
async function insideTheCards(state: HarnessState): Promise<void> {
  for (const zoom of [1, 4]) {
    for (const { style } of STYLES) {
      for (const width of [1, 4, 24]) {
        const id = `border-${style}-${width}`;
        const card = await cardShownAt(state, id, zoom);
        const css = getComputedStyle(card);
        expectSameList(
          [css.borderTopStyle, css.borderTopWidth, css.boxSizing],
          [style, `${width}px`, "border-box"],
          `${id}'s border at ${zoom * 100}%`,
        );
        expectNear(
          card.getBoundingClientRect().width,
          240 * zoom,
          1,
          `${id} as wide as its block`,
        );
      }
    }
  }
}

/**
 * The kit's card of `id` with the camera on it at `zoom`, once it is drawn at that zoom's size.
 * It waits on the card itself rather than a fixed pause, so the play takes as long as the drawing
 * does and no longer (#708).
 */
async function cardShownAt(
  state: HarnessState,
  id: string,
  zoom: number,
): Promise<Element> {
  const block = expectDefined(state.block(id), id);
  state.setCamera({ x: block.x - 80 / zoom, y: block.y - 80 / zoom, zoom });
  // The kit's card is the element with a slot: a note sits in a wrapper of its header's that has
  // none.
  const card = () => document.querySelector(`[data-block="${CSS.escape(id)}"] [data-slot]`) ?? null;
  await waitUntil(
    () =>
      state.kitCardsDrawn() &&
      Math.abs((card()?.getBoundingClientRect().width ?? 0) - block.w * zoom) <=
        1,
    `${id}'s card drawn at ${zoom * 100}%`,
  );
  return expectDefined(card() ?? undefined, `${id}'s card`);
}

/**
 * Every border style read back as it is drawn, from 10% to 400%.
 */
export async function bordersCrispAtEveryZoom(): Promise<void> {
  const state = await settledHarness();
  await crispOnTheCanvas(state);
  await insideTheCards(state);
  await frameRegionBorder(state);
}

/**
 * The dotted frame's kit card at 100%: its region edged dotted, 4 wide, in red, over the kit's
 * own 1 pixel solid edge.
 */
async function frameRegionBorder(state: HarnessState): Promise<void> {
  await showAt(state, "border-frame", { x: 80, y: 80 }, 1);
  await animationFrames(3);
  const wrapper = document.querySelector('[data-block="border-frame"]');
  const region = expectDefined(
    wrapper?.querySelector(".nui-frame__region") ?? undefined,
    "the frame's region",
  );
  const css = getComputedStyle(region);
  expectSameList(
    [css.borderTopStyle, css.borderTopWidth],
    ["dotted", "4px"],
    "the frame's region border",
  );
  const edge = expectDefined(
    cssColorToNumber(css.borderTopColor),
    "the region's edge color",
  );
  expectTrue(
    near(edge, token("--board-color-red"), 8),
    `a red edge, not ${edge.toString(16)}`,
  );
}

/**
 * A plain note given a dotted 4 unit red border from its Border item: the line style, then the
 * Thickness slider to its fourth stop, then Red, each one change with the popover left open; three
 * Ctrl Z take the note back to no border of its own, and three Ctrl Shift Z bring the border back.
 */
export async function dottedRedBorderUndoRedo(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "border-target");
  const popup = await openWithPointer(BORDER_ITEM);
  const from = state.log().length;
  const style = () => state.block("border-target")?.style;
  // The line style, with its name.
  const dotted = expectDefined(
    popup.querySelector<HTMLElement>('[data-line="dotted"]') ?? undefined,
    "the Dotted line style",
  );
  expectEqual(
    dotted.getAttribute("aria-label"),
    "Dotted",
    "the line style's name",
  );
  dotted.click();
  // The Thickness slider through the model's stops: its fourth is 4.
  const part = expectDefined(
    popup.querySelector<HTMLElement>('[data-part="thickness"]') ?? undefined,
    "the Thickness row",
  );
  const slider = expectDefined(
    part.querySelector("input") ?? undefined,
    "the slider",
  );
  expectEqual(slider.max, "8", "nine stops");
  slideTo(slider, 3);
  await animationFrames(2);
  expectEqual(
    part.querySelector("[data-readout]")?.textContent,
    "4",
    "the readout",
  );
  part.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  // Red.
  const red = expectDefined(
    popup.querySelector<HTMLElement>('[data-swatch="red"]') ?? undefined,
    "the Red swatch",
  );
  red.click();
  await animationFrames(2);
  expectSameList(runsSince(state, from), [], "nothing set while the popover is open");
  // Closing the popover sets the session's three choices as one change.
  await closeStylePopover();
  await waitUntil(
    () =>
      style()?.border === "red" && style()?.borderStyle === "dotted" &&
      style()?.borderWidth === 4,
    "the dotted 4 unit red border",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change for the session");
  await undoAndRedo(state);
  await toolbarAtRest();
}

/**
 * Three Ctrl Z take the border back, field by field; three Ctrl Shift Z bring it back.
 */
async function undoAndRedo(state: HarnessState): Promise<void> {
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  const style = () => state.block("border-target")?.style ?? {};
  // One Ctrl Z takes the whole session back, one Ctrl Shift Z puts it again.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => Object.keys(style()).length === 0,
    "no border of its own",
  );
  await pressKey("z", { ctrlKey: true, shiftKey: true });
  await waitUntil(
    () =>
      style().border === "red" && style().borderStyle === "dotted" &&
      style().borderWidth === 4,
    "the dotted 4 unit red border again",
  );
}
