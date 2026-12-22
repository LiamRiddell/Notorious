/// <reference lib="dom" />
/**
 * @module
 * Play steps for a block's fill from its context toolbar (#215): a note, a shape and a frame each
 * offer one Fill item, the same section, that opens the palette with No color and an Opacity
 * slider reading its percent; a frame set light blue and then 50% in one popover session is one
 * change when the popover closes (#1708), drawn under the blocks it holds, still drawn so after the
 * board loads again, and taken back by one Ctrl Z; a frame with No color draws no fill at all.
 */
import { cssColorToNumber, type Point } from "@notorious/canvas";
import { FRAME } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness, showUnderTheCards } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { closeStylePopover, openPopup, openWithPointer, slideTo } from "./popoverPlays.ts";
import {
  runsSince,
  selectAndSeeToolbar,
  toolbarAtRest,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The Fill item a note, a shape and a frame share: a board palette with No color, a custom
 * color and an opacity.
 */
export const FILL_ITEM = "style.fill.board.none.custom.fillOpacity.style";

/**
 * Selects `id`, opens its Fill item with the pointer and checks the popover: No color first, the
 * palette, and the Opacity slider reading 100% for a block with no fill of its own.
 */
async function openFill(state: HarnessState, id: string): Promise<HTMLElement> {
  if (state.block(id)?.kind === FRAME.kind) {
    // A frame's inside is board: it is taken by its name band or selected as a command does.
    state.select([id]);
    await waitUntil(toolbarShown, `the toolbar over ${id}`);
    await toolbarAtRest();
  } else {
    await selectAndSeeToolbar(state, id);
  }
  expectTrue(
    toolbarControls().includes(FILL_ITEM),
    `${id}'s bar to offer Fill`,
  );
  const popup = await openWithPointer(FILL_ITEM);
  const swatches = [...popup.querySelectorAll("[data-swatch]")].map((swatch) =>
    swatch.getAttribute("data-swatch")
  );
  expectEqual(swatches[0], "none", "No color first");
  expectTrue(swatches.includes("light_blue"), "the board palette");
  const opacity = expectDefined(
    popup.querySelector<HTMLElement>('[data-part="opacity"]') ?? undefined,
    "the Opacity row",
  );
  expectTrue(opacity.querySelector("input") !== null, "the Opacity slider");
  return popup;
}

/**
 * A block's Fill popover left open over it, for the picture: the note's, the shape's or the
 * frame's.
 */
export function fillPopoverOpen(id: string): () => Promise<void> {
  return async () => {
    const state = await settledHarness();
    const popup = await openFill(state, id);
    const readout = popup.querySelector('[data-part="opacity"] [data-readout]');
    expectEqual(
      readout?.textContent,
      "100%",
      "the opacity of a block with no fill of its own",
    );
    await toolbarAtRest();
  };
}

/**
 * A point inside a block clear of its text, its border and anything it holds: a little in from
 * its lower right corner.
 */
function fillPoint(state: HarnessState, id: string): Point {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const inset = Math.max(4, Math.min(bounds.w, bounds.h) / 8);
  return { x: bounds.x + bounds.w - inset, y: bounds.y + bounds.h - inset };
}

/**
 * The color the canvas draws at a point, as red, green and blue, and its alpha.
 */
function drawnAt(
  state: HarnessState,
  point: Point,
): { rgb: number; alpha: number } {
  const [red, green, blue, alpha] = state.drawnColorAt(point);
  return { rgb: (red << 16) | (green << 8) | blue, alpha };
}

/**
 * Whether two colors are the same within six steps a channel.
 */
function near(one: number, other: number): boolean {
  return [16, 8, 0].every((shift) =>
    Math.abs(((one >> shift) & 255) - ((other >> shift) & 255)) <= 6
  );
}

/**
 * A design token's color in the theme shown now, as 0xRRGGBB.
 */
function token(name: string): number {
  const text = getComputedStyle(document.documentElement).getPropertyValue(
    name,
  );
  return expectDefined(cssColorToNumber(text), `${name} as a color`);
}

/**
 * The frame holding a sticky set light blue, then to 50%: two changes, the frame drawn light
 * blue at half alpha under the sticky, which stays its own color; the board loaded again draws
 * the same; two Ctrl Z take the frame back to no fill of its own.
 */
export async function frameLightBlueAtHalf(): Promise<void> {
  const state = await settledHarness();
  const popup = await openFill(state, "fill-held");
  const from = state.log().length;
  // Light blue first, the popover left open.
  const blue = expectDefined(
    popup.querySelector<HTMLElement>('[data-swatch="light_blue"]') ?? undefined,
    "the Light blue swatch",
  );
  blue.click();
  const part = expectDefined(
    popup.querySelector<HTMLElement>('[data-part="opacity"]') ?? undefined,
    "the Opacity row",
  );
  const slider = expectDefined(
    part.querySelector("input") ?? undefined,
    "the slider",
  );
  // Then the opacity: nothing sent while the slider moves or when it is let go.
  slideTo(slider, 70);
  slideTo(slider, 50);
  await animationFrames(2);
  expectEqual(
    part.querySelector("[data-readout]")?.textContent,
    "50%",
    "the readout",
  );
  expectSameList(runsSince(state, from), [], "nothing sent while it moves");
  part.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  await animationFrames(2);
  expectTrue(openPopup() !== undefined, "the popover still open");
  expectSameList(runsSince(state, from), [], "nothing sent while it is open");
  // Closing it sets the color and the opacity as one change (#1708).
  await closeStylePopover();
  await waitUntil(
    () =>
      state.block("fill-held")?.style.fill === "light_blue" &&
      state.block("fill-held")?.style.fillOpacity === 0.5,
    "the frame light blue at 50%",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change for the session");
  await afterTheFill(state);
}

/**
 * The board loaded again at 34%, where the canvas draws every block: the frame light blue at half
 * alpha, its sticky its own color over it; then two Ctrl Z bring the frame back.
 */
async function afterTheFill(state: HarnessState): Promise<void> {
  // The board loaded again from what it stored, with nothing selected over the frame.
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  state.reload();
  state.select([]);
  await showUnderTheCards(state, { x: 0, y: 0, zoom: 0.34 });
  await animationFrames(4);
  const frame = drawnAt(state, fillPoint(state, "fill-held"));
  expectTrue(
    frame.alpha > 110 && frame.alpha < 145,
    `the frame at half alpha, not ${frame.alpha}`,
  );
  // The sticky it holds is drawn over the fill, in its own color: its paper (ADR-0442, ADR-0461),
  // read at the foot where its wash lies a few steps over it, inside the plays' tolerance.
  const child = drawnAt(state, fillPoint(state, "fill-child"));
  expectTrue(
    child.alpha > 240,
    `the sticky opaque over the frame, not ${child.alpha}`,
  );
  expectTrue(
    near(child.rgb, token("--board-sticky-light-yellow")),
    `the sticky its own color over the frame, not ${child.rgb.toString(16)}`,
  );
  // No color draws nothing inside the frame.
  const none = drawnAt(state, fillPoint(state, "fill-none"));
  expectTrue(
    none.alpha < 8,
    `a frame with No color to draw no fill, not ${none.alpha}`,
  );
  // One Ctrl Z takes the whole session back, the opacity and the color.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () =>
      state.block("fill-held")?.style.fillOpacity === undefined &&
      state.block("fill-held")?.style.fill === undefined,
    "the fill and its opacity back",
  );
}
