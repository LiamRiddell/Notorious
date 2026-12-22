/// <reference lib="dom" />
/**
 * @module
 * The board rows of the visual pass (#1872, #3453, #3492) read back at 25%, 100% and 400%, in the
 * theme the story runs in (the runner runs every story in both): the grid's dots (V2), a sticky's
 * color, corner and shadow (V9 to V11), a frame's body and hairline (V8) and a note card's body,
 * border and flat edge (V13, V16). A row is read from the pixels the canvas draws, or, where the
 * kit's cards draw (from 100%), from the kit card's computed style, and compared with the token
 * the row names. Where the reference whiteboard's measurement is the later word than the row's
 * first wording (the sticky's square corner and `shadow-sticky`, the note's flat edge), the row is
 * held to the measured token and the reason is in docs/architecture/ui-check.md.
 */
import { cssColorToNumber, type Point, type Rect } from "@notorious/canvas";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness, showUnderTheCards } from "./boardPlays.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The zooms every row is read at.
 */
export const VISUAL_ROW_ZOOMS: readonly number[] = Object.freeze([0.25, 1, 4]);

/**
 * A design token's color in the theme shown now, as 0xRRGGBB.
 */
export function tokenColor(name: string): number {
  const text = getComputedStyle(document.documentElement).getPropertyValue(
    name,
  );
  return expectDefined(cssColorToNumber(text), `${name} as a color`);
}

/**
 * The color the canvas draws at a point, as 0xRRGGBB.
 */
export function drawnRgb(state: HarnessState, point: Point): number {
  const [red, green, blue] = state.drawnColorAt(point);
  return (red << 16) | (green << 8) | blue;
}

/**
 * The ids of the blocks read, and where each sits on the board.
 */
const BLOCKS = Object.freeze({
  "kind-note": 0,
  "kind-sticky": 420,
  "kind-frame": 740,
  "kind-frame-new": 1260,
});

/**
 * The zoom from which the kit draws the cards, and the scene does not.
 */
const KIT_FROM = 0.5;

/**
 * The reference whiteboard's default sticky, Light Yellow.
 */
const LIGHT_YELLOW = 0xfff79e;

/**
 * The largest step on a channel at which two colors are the same row's value: delta E 2 in the
 * sRGB these colors sit in is about three steps.
 */
const COLOR_SLACK = 3;

/**
 * A computed `rgb(...)` as 0xRRGGBB.
 */
export function parseRgb(text: string): number {
  const parts = /^rgba?\((\d+), (\d+), (\d+)/.exec(text);
  const [red, green, blue] = (parts ?? []).slice(1).map(Number);
  return ((red ?? 0) << 16) | ((green ?? 0) << 8) | (blue ?? 0);
}

/**
 * Checks two colors are within COLOR_SLACK steps on every channel.
 */
export function expectColor(actual: number, expected: number, what: string): void {
  for (const shift of [16, 8, 0]) {
    expectNear(
      (actual >> shift) & 255,
      (expected >> shift) & 255,
      COLOR_SLACK,
      `${what}`,
    );
  }
}

/**
 * Checks a computed `box-shadow` is the one the token `name` gives in the theme shown now (the
 * browser writes both in its own normal form, so the two compare as text).
 */
export function expectShadowToken(
  actual: string,
  name: string,
  what: string,
): void {
  const probe = document.createElement("div");
  probe.style.boxShadow = `var(${name})`;
  document.documentElement.append(probe);
  const expected = getComputedStyle(probe).boxShadow;
  probe.remove();
  expectTrue(
    expected !== "none" && expected !== "",
    `${name} is a shadow in this theme`,
  );
  expectShadowIs(actual, expected, what);
}

/**
 * Checks two computed `box-shadow` values are the same text: a shadow that drifted in a blur, an
 * offset or an alpha is another text, so the row fails on it.
 */
export function expectShadowIs(actual: string, expected: string, what: string): void {
  expectEqual(actual, expected, what);
}

/**
 * Checks a corner radius, in pixels, is `expected` within a pixel.
 */
export function expectRadiusIs(actual: number, expected: number, what: string): void {
  expectNear(actual, expected, 1, what);
}

/**
 * Checks a corner radius, in pixels, is the token's within a pixel.
 */
export function expectRadiusToken(
  actualPixels: number,
  name: string,
  what: string,
): void {
  expectRadiusIs(actualPixels, tokenLength(name), what);
}

/**
 * A length token in pixels, from the theme shown now.
 */
export function tokenLength(name: string): number {
  return parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(name),
  );
}

/**
 * The first part the kit draws for `id` that has a border or, for a sticky, a shadow.
 */
function kitCard(id: string): CSSStyleDeclaration {
  const root = expectDefined(
    document.querySelector(`[data-block="${CSS.escape(id)}"]`) ?? undefined,
    `the kit's card for ${id}`,
  );
  const found = [root, ...root.querySelectorAll("*")].find((element) => {
    const style = getComputedStyle(element);
    return style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
      (style.borderTopWidth !== "0px" || style.boxShadow !== "none");
  });
  return getComputedStyle(
    expectDefined(found, `${id}'s card drawn by the kit`),
  );
}

/**
 * What one zoom read of the sticky and the frame, to compare across zooms.
 */
interface BodyReadings {
  readonly stickyDrawn?: number;
  readonly stickyKit?: number;
  readonly frameDrawn?: number;
  readonly frameKit?: number;
  readonly newFrameDrawn?: number;
  readonly newFrameKit?: number;
}

/**
 * Brings block `id` into view at `zoom`, its kit card drawn from 100% and the scene's below.
 */
async function showBlock(
  state: HarnessState,
  id: keyof typeof BLOCKS,
  zoom: number,
) {
  await showUnderTheCards(state, { x: BLOCKS[id] - 20, y: -20, zoom });
  await animationFrames(6);
  return expectDefined(state.blockBounds(id), `${id} on screen`);
}

/**
 * The note at `zoom`: the `card` token inside a 1 pixel `border` token at `card-radius-board`.
 */
function noteHolds(state: HarnessState, bounds: Rect, zoom: number): void {
  if (zoom < KIT_FROM) {
    const body = drawnRgb(state, {
      x: bounds.x + bounds.w - 12,
      y: bounds.y + bounds.h - 12,
    });
    expectColor(body, tokenColor("--card"), `the note's body at ${zoom}`);
    return;
  }
  const style = kitCard("kind-note");
  expectColor(
    parseRgb(style.backgroundColor),
    tokenColor("--card"),
    `the note card at ${zoom}`,
  );
  expectColor(
    parseRgb(style.borderTopColor),
    tokenColor("--border"),
    `the note's border at ${zoom}`,
  );
  expectEqual(
    style.borderTopWidth,
    "1px",
    `the note's border width at ${zoom}`,
  );
  expectRadiusToken(
    parseFloat(style.borderTopLeftRadius),
    "--card-radius-board",
    `the note's radius at ${zoom}`,
  );
  // A card sits flat on the board, the reference whiteboard's measured value (V13, V16): no shadow
  // at rest.
  expectEqual(style.boxShadow, "none", `the note card's flat edge at ${zoom}`);
}

/**
 * The two frames: one made before a new frame stored its white fill, which keeps the region
 * color, and one added as the product adds it now.
 */
type FrameId = "kind-frame" | "kind-frame-new";

/**
 * The frame at `zoom`: a 1 pixel `border` hairline and `radius-md` corners from the kit; its fill,
 * which is returned, is read from whichever draws it.
 */
function frameHolds(
  state: HarnessState,
  bounds: Rect,
  zoom: number,
  id: FrameId,
): number {
  if (zoom < KIT_FROM) {
    return drawnRgb(state, {
      x: bounds.x + bounds.w / 2,
      y: bounds.y + bounds.h * 0.6,
    });
  }
  const style = kitCard(id);
  expectColor(
    parseRgb(style.borderTopColor),
    tokenColor("--border"),
    `the frame's hairline at ${zoom}`,
  );
  expectEqual(
    style.borderTopWidth,
    "1px",
    `the frame's hairline width at ${zoom}`,
  );
  expectRadiusToken(
    parseFloat(style.borderTopLeftRadius),
    "--radius-md",
    `the frame's radius at ${zoom}`,
  );
  return parseRgb(style.backgroundColor);
}

/**
 * What the scene draws of the sticky at 25%: the corner pixel is the paper (square corners), a
 * pixel just under the bottom edge holds the drop and one well above the top edge holds none.
 */
function stickyDrawnHolds(
  state: HarnessState,
  bounds: Rect,
  paper: number,
  zoom: number,
): void {
  const middle = bounds.x + bounds.w / 2;
  expectColor(
    drawnRgb(state, { x: bounds.x + 1.5, y: bounds.y + 1.5 }),
    paper,
    `the sticky's corner pixel at ${zoom}`,
  );
  const under = state.drawnColorAt({ x: middle, y: bounds.y + bounds.h + 1 });
  expectTrue(
    (under[3] ?? 0) > 0,
    `the sticky's drop under its bottom edge at ${zoom}`,
  );
  const above = state.drawnColorAt({ x: middle, y: bounds.y - 8 });
  expectEqual(above[3], 0, `no shadow above the sticky at ${zoom}`);
}

/**
 * The sticky at `zoom`: its color, from whichever draws it, and a shadow where the kit draws it.
 */
function stickyHolds(state: HarnessState, bounds: Rect, zoom: number): number {
  if (zoom < KIT_FROM) {
    const paper = drawnRgb(state, {
      x: bounds.x + bounds.w / 2,
      y: bounds.y + bounds.h * 0.1,
    });
    stickyDrawnHolds(state, bounds, paper, zoom);
    return paper;
  }
  const style = kitCard("kind-sticky");
  // The reference whiteboard's measured paper (ADR-0442): square corners and one soft drop, the
  // `shadow-sticky` token.
  expectRadiusToken(
    parseFloat(style.borderTopLeftRadius),
    "--radius-sticky",
    `the sticky's corner at ${zoom}`,
  );
  expectShadowToken(
    style.boxShadow,
    "--shadow-sticky",
    `the sticky's shadow at ${zoom}`,
  );
  return parseRgb(style.backgroundColor);
}

/**
 * Reads the three blocks at `zoom`, holding the note, and answers the fills the others read.
 */
async function readZoom(
  state: HarnessState,
  zoom: number,
): Promise<BodyReadings> {
  noteHolds(state, await showBlock(state, "kind-note", zoom), zoom);
  const frame = frameHolds(
    state,
    await showBlock(state, "kind-frame", zoom),
    zoom,
    "kind-frame",
  );
  const fresh = frameHolds(
    state,
    await showBlock(state, "kind-frame-new", zoom),
    zoom,
    "kind-frame-new",
  );
  const sticky = stickyHolds(
    state,
    await showBlock(state, "kind-sticky", zoom),
    zoom,
  );
  return zoom < KIT_FROM
    ? { stickyDrawn: sticky, frameDrawn: frame, newFrameDrawn: fresh }
    : { stickyKit: sticky, frameKit: frame, newFrameKit: fresh };
}

/**
 * The note, the sticky and the frame at 25%, 100% and 400% in the theme shown, each read from the
 * canvas's pixels (25%, where the scene draws them) or the kit card's computed style (100% and
 * 400%) and held to the token its row names within a delta E of 2 and a pixel:
 * a note card (V13, V16) is the `card` token inside a 1 pixel `border` token at `card-radius-board`;
 * a frame (V8) has a 1 pixel `border` hairline, its corners at `radius-md` and one fill whichever
 * draws it; a sticky (V9 to V11) is one color whichever draws it, the reference whiteboard's Light
 * Yellow #FFF79E in light, with a shadow. Published as `notoriousVisualRows` for the probe's
 * readers.
 */
export async function visualRowsMeasured(): Promise<void> {
  const state = await settledHarness();
  // Each zoom holds the note and the hairline and radius of the frame as it reads them.
  const readings = new Map<number, BodyReadings>();
  for (const zoom of VISUAL_ROW_ZOOMS) {
    readings.set(zoom, await readZoom(state, zoom));
  }
  const far = expectDefined(readings.get(0.25), "the readings at 25%");
  const near = expectDefined(readings.get(1), "the readings at 100%");
  const nearest = expectDefined(readings.get(4), "the readings at 400%");
  // One color whichever draws it: the scene at 25% and the kit at 100% and 400% agree.
  const sticky = expectDefined(near.stickyKit, "the kit sticky");
  expectColor(
    expectDefined(far.stickyDrawn, "the drawn sticky"),
    sticky,
    "the sticky at 25% and 100%",
  );
  expectColor(
    expectDefined(nearest.stickyKit, "the kit sticky at 400%"),
    sticky,
    "the sticky at 100% and 400%",
  );
  expectColor(
    expectDefined(far.frameDrawn, "the drawn frame"),
    expectDefined(near.frameKit, "the kit frame"),
    "the frame's fill at 25% and 100%",
  );
  // A frame made before keeps the region color it was made with; a new one is `card` (V8).
  const region = tokenColor("--canvas-frame");
  const card = tokenColor("--card");
  for (
    const [reading, what] of [[far, "25%"], [near, "100%"], [
      nearest,
      "400%",
    ]] as const
  ) {
    const old = reading.frameDrawn ?? reading.frameKit;
    const fresh = reading.newFrameDrawn ?? reading.newFrameKit;
    expectColor(
      expectDefined(old, `the old frame at ${what}`),
      region,
      `a frame made before, ${what}`,
    );
    expectColor(
      expectDefined(fresh, `the new frame at ${what}`),
      card,
      `a new frame, ${what}`,
    );
  }
  if (document.documentElement.getAttribute("data-theme") !== "dark") {
    expectColor(
      sticky,
      LIGHT_YELLOW,
      "the light sticky is the reference whiteboard's Light Yellow",
    );
  }
  Reflect.set(globalThis, "notoriousVisualRows", Object.fromEntries(readings));
}
