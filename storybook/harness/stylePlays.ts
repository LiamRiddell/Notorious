/// <reference lib="dom" />
/**
 * @module
 * Play steps for block styles as the board draws them (#213): each style's fill read back from
 * the canvas's own pixels against the theme's token for its color, opacity read as the pixel's
 * alpha, a style applied through the board as someone else would apply it and seen drawn, and
 * the same colors from the canvas just below the zoom where the kit's cards take over (34%) and
 * from the cards just above it (36%). Every story runs in both themes, so a palette name is
 * checked in the dark theme's value too, and a custom color in the same value in both.
 */
import { cssColorToNumber, type Point } from "@notorious/canvas";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness, showUnderTheCards } from "./boardPlays.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * A color as red, green and blue from 0 to 255.
 */
type Channels = readonly [number, number, number];

/**
 * The zoom just below the kit's cards (35%), where the canvas draws every card itself.
 */
export const CANVAS_ZOOM = 0.34;

/**
 * The zoom just above it, where the kit's cards are drawn.
 */
export const CARD_ZOOM = 0.36;

/**
 * The channels of a 0xRRGGBB number.
 */
function channelsOf(value: number): Channels {
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/**
 * The channels of a color the page writes: a token's value or a computed color.
 */
function colorChannels(text: string, what: string): Channels {
  return channelsOf(
    expectDefined(cssColorToNumber(text), `${what} as a color, not ${text}`),
  );
}

/**
 * The channels of a design token on the page's root, in the theme shown now.
 */
function tokenChannels(token: string): Channels {
  const text = getComputedStyle(document.documentElement).getPropertyValue(
    token,
  );
  return colorChannels(text, token);
}

/**
 * Whether two colors are the same within four steps a channel.
 */
function sameColor(one: Channels, other: Channels): boolean {
  return one.every((channel, at) => Math.abs(channel - (other[at] ?? -99)) <= 4);
}

/**
 * Shows the board at `zoom` around its middle and lets two frames draw; a zoom under the kit
 * cards' level is reached from below, so the scene draws the cards.
 */
async function showAt(state: HarnessState, zoom: number): Promise<void> {
  if (zoom < CARD_ZOOM) await showUnderTheCards(state, { x: 0, y: 0, zoom });
  else state.setCamera({ x: 0, y: 0, zoom });
  await animationFrames(3);
}

/**
 * A point inside a block clear of its text and its border: a little in from its upper right
 * corner, where only its fill is drawn. A sticky's lower half carries its wash (ADR-0442), which
 * is not its paper, so the point is in the upper half.
 */
function fillPoint(state: HarnessState, id: string): Point {
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const inset = Math.max(4, Math.min(bounds.w, bounds.h) / 8);
  return { x: bounds.x + bounds.w - inset, y: bounds.y + inset };
}

/**
 * The color the canvas draws inside a block, and its alpha.
 */
function drawnFill(
  state: HarnessState,
  id: string,
): { color: Channels; alpha: number } {
  const [red, green, blue, alpha] = state.drawnColorAt(fillPoint(state, id));
  return { color: [red, green, blue], alpha };
}

/**
 * Checks the canvas draws a block's fill in `expected`, opaque.
 */
function expectFill(
  state: HarnessState,
  id: string,
  expected: Channels,
  what: string,
): void {
  const drawn = drawnFill(state, id);
  expectTrue(
    drawn.alpha > 240,
    `${id}'s fill to be opaque, not ${drawn.alpha}`,
  );
  expectTrue(
    sameColor(drawn.color, expected),
    `${id}'s fill to be ${what} ${expected}, not ${drawn.color}`,
  );
}

/**
 * Every style on the styles board drawn as stored: palette names in the theme's values, the
 * custom color as stored, the opacities as the fill's alpha, a sticky in its color.
 */
export async function stylesDrawnAsStored(): Promise<void> {
  const state = await settledHarness();
  await showAt(state, CANVAS_ZOOM);
  expectFill(
    state,
    "style-opacity-100",
    tokenChannels("--board-color-blue"),
    "blue",
  );
  expectFill(
    state,
    "style-custom",
    [0x1a, 0x2b, 0x3c],
    "#1a2b3c, in either theme",
  );
  expectFill(
    state,
    "style-sticky-pink",
    tokenChannels("--board-sticky-pink"),
    "pink paper",
  );
  expectFill(
    state,
    "style-sticky-dark",
    tokenChannels("--board-sticky-dark-blue"),
    "dark blue paper",
  );
  expectFill(
    state,
    "style-frame",
    tokenChannels("--board-color-light-green"),
    "light green",
  );
  expectFill(state, "style-frame-custom", [0xf0, 0xe6, 0xd2], "#f0e6d2");
  expectFill(state, "style-plain", tokenChannels("--card"), "the kit's card");
  // Half the fill is half its alpha, none is none.
  const half = drawnFill(state, "style-opacity-50").alpha;
  expectTrue(
    half > 110 && half < 145,
    `a fill at 50% to draw at half alpha, not ${half}`,
  );
  const clear = drawnFill(state, "style-opacity-0").alpha;
  expectTrue(clear < 8, `a fill at 0% to draw nothing, not ${clear}`);
}

/**
 * A style applied through the board, as an agent would apply it, is drawn at once; resetting it
 * draws the kind's own fill again.
 */
export async function styleAppliedThroughTheBoard(): Promise<void> {
  const state = await settledHarness();
  await showAt(state, CANVAS_ZOOM);
  const plain = "style-plain";
  expectFill(state, plain, tokenChannels("--card"), "the kit's card");
  const style = (patch: Readonly<Record<string, unknown>>) => [{
    command: "board.block.style",
    input: { ids: [plain], patch },
  }];
  // A named color is accepted and drawn from its board token.
  expectTrue(
    state.remote(style({ fill: "pink" })),
    "the board to take a pink fill",
  );
  await animationFrames(3);
  expectFill(state, plain, tokenChannels("--board-color-pink"), "pink");
  // A raw color function is refused, and a null fill resets to the kind's own card.
  expectTrue(
    !state.remote(style({ fill: "rgb(1,2,3)" })),
    "the board to refuse rgb()",
  );
  expectTrue(
    state.remote(style({ fill: null })),
    "the board to reset the fill",
  );
  await animationFrames(3);
  expectFill(state, plain, tokenChannels("--card"), "the kit's card again");
}

/**
 * The background of a block's kit card, as the page computed it.
 */
function cardBackground(id: string): Channels {
  const wrapper = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  // The kit's card is the first element with a slot: a note sits in a wrapper that has none.
  const card = wrapper?.querySelector("[data-frame-fill]") ??
    wrapper?.querySelector(".nui-frame__region") ?? wrapper?.querySelector("[data-slot]") ??
    wrapper?.firstElementChild;
  const element = expectDefined(card ?? undefined, `the card of ${id}`);
  return colorChannels(
    getComputedStyle(element).backgroundColor,
    `${id}'s card background`,
  );
}

/**
 * The canvas at 34% and the kit's cards at 36% draw each styled block in one color, so crossing
 * the zoom where one hands over to the other never changes a color.
 */
export async function sameColorsAcrossTheCardZoom(): Promise<void> {
  const state = await settledHarness();
  const ids = [
    "style-sticky-pink",
    "style-custom",
    "style-opacity-100",
    "style-frame",
    "style-plain",
  ];
  await showAt(state, CANVAS_ZOOM);
  const below = new Map(ids.map((id) => [id, drawnFill(state, id).color]));
  await showAt(state, CARD_ZOOM);
  await animationFrames(6);
  expectTrue(state.kitCardsDrawn(), "the kit's cards to be drawn at 36%");
  for (const id of ids) {
    const canvas = expectDefined(below.get(id), `${id} at 34%`);
    const card = cardBackground(id);
    expectTrue(
      sameColor(canvas, card),
      `${id} to be one color: ${canvas} at 34%, ${card} at 36%`,
    );
  }
}
