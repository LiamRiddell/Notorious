/// <reference lib="dom" />
/**
 * @module
 * The body of a block either side of the 35% swap, measured (#1838): the title the board draws at
 * 34% and the title the kit's card draws at 36%, with the same board point under the camera, sit at
 * the same place and size within one board unit (a board unit is 0.35 of a pixel at the swap, so this
 * is stricter than one pixel). The reading is `bodyAnatomy.ts`'s; this file only reads the page.
 */
import {
  anatomyDifferences,
  cardAnatomy,
  computedShadowLayers,
  drawingAnatomy,
  fittedAnatomy,
  shadowDifferences,
  shadowOpacityAt,
  type TitleAlign,
  type TitleAnatomy,
} from "./bodyAnatomy.ts";
import { expectDefined, expectRectInside, expectTrue } from "./assertions.ts";
import { type PaperLift, pixiFontBox } from "@notorious/canvas/plugin";
import { startAligned } from "@notorious/canvas";
import { settledHarness } from "./boardPlays.ts";
import { animationFrames } from "./gestures.ts";
import { waitUntil } from "./editSteps.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * What a kind's title is in the card: the selector of the element holding its words, and the way the
 * drawing aligns it.
 */
export interface TitleSpot {
  readonly selector: string;
  readonly align: TitleAlign;
}

/**
 * The anatomy the board's drawing gives the block `id` at the camera's zoom, or null when its
 * drawing places no title.
 */
async function drawnAnatomy(id: string, align: TitleAlign): Promise<TitleAnatomy | null> {
  const state = await settledHarness();
  const look = state.middleLook(id);
  const title = look?.title ?? null;
  const block = state.block(id);
  if (title === null || block === undefined) return null;
  // The texture's top lies `above` over the font box's top, which is what the card's words give.
  const above = pixiFontBox(title.fontFamily, title.fontSize)?.above ?? 0;
  return drawingAnatomy(title, align, block.w, above);
}

/**
 * The anatomy of the title the kit's card of `id` draws at `zoom`: the first line of its words and
 * the card's box on the screen, and the type size its style gives it.
 */
function cardTitleAnatomy(id: string, spot: TitleSpot, zoom: number): TitleAnatomy {
  const card = expectDefined(
    document.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`) ?? undefined,
    `the kit's card of ${id}`,
  );
  const element = expectDefined(
    card.querySelector<HTMLElement>(spot.selector) ?? undefined,
    `${spot.selector} in the card of ${id}`,
  );
  const range = document.createRange();
  range.selectNodeContents(element);
  const line = expectDefined(range.getClientRects()[0], `a line of words in ${spot.selector}`);
  const box = card.getBoundingClientRect();
  return cardAnatomy(box, line, zoom, parseFloat(getComputedStyle(element).fontSize), spot.align);
}

/**
 * The pairs of zooms the title is held across: the swap's own, 34% under and 36% over, and a wider
 * one, 25% under and 80% over, which shows the card and the drawing agree in board units across the
 * whole span each draws in, not only at the seam (a drawing is the same in board units at every zoom).
 */
const ZOOM_PAIRS: readonly (readonly [number, number])[] = Object.freeze([[0.34, 0.36], [
  0.25,
  0.8,
]]);

/**
 * The title of the block `id`, drawn by the board under the swap and by the kit's card over it
 * (`ZOOM_PAIRS`), with the same board point under the camera's middle, is at the same place (from
 * its side and from the top) and the same size within `tolerance` board units, and the two are told
 * apart by number: the failure names each figure. A block whose drawing places no title fails, as
 * its card shows one.
 */
export async function titleHoldsAcrossTheSwap(
  id: string,
  spot: TitleSpot,
  tolerance = 1,
): Promise<void> {
  const state = await settledHarness();
  const camera = state.camera();
  for (const [below, above] of ZOOM_PAIRS) {
    state.setCamera({ ...camera, zoom: below });
    await animationFrames(6);
    const under = await drawnAnatomy(id, spot.align);
    expectTrue(under !== null, `${id}: the board's drawing places a title at ${below * 100}%`);
    state.setCamera({ ...camera, zoom: above });
    await animationFrames(6);
    const over = cardTitleAnatomy(id, spot, above);
    if (under === null) return;
    const differences = anatomyDifferences(under, over, tolerance);
    expectTrue(
      differences.length === 0,
      `${id}'s title at ${below * 100}% and ${above * 100}%: ${differences.join("; ")}`,
    );
  }
  await endOnTheOpeningView(state, id, camera);
}

/**
 * Puts the camera back where the story opened it and checks the block `id` is drawn whole on the
 * board there, since the picture of the story is taken in that state: the pairs zoom about the
 * camera's corner, so left where the last pair put it the block would be off screen and the
 * picture an empty board (#3408).
 */
async function endOnTheOpeningView(
  state: HarnessState,
  id: string,
  camera: ReturnType<HarnessState["camera"]>,
): Promise<void> {
  state.setCamera(camera);
  await animationFrames(6);
  const bounds = expectDefined(state.blockBounds(id), `${id} on the board at the opening view`);
  expectRectInside(
    bounds,
    { width: state.canvas.clientWidth, height: state.canvas.clientHeight },
    `${id}, drawn at the opening view,`,
  );
}

/**
 * The most characters read one at a time to find the extent of a card's first line; a line is never
 * longer, as the words break at the box's width (a word wider than the box is broken at the smallest
 * size).
 */
const MAX_LINE_CHARACTERS = 2_000;

/**
 * The first line of the words under `element` as the page lays it out: the box that spans the
 * characters of the first text node holding anything but space that sit on its first line (its font
 * box, which is where the board's drawing is held to), with the type size of the element that holds
 * it. Spaces are left out of the span, since a space at the end of a line hangs outside it and a
 * line is centered without it; a line that mixes directions is read as one box. Null for a card that
 * shows no words.
 */
function firstLineOf(element: Element): { readonly box: DOMRect; readonly size: number } | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const holder = node.parentElement;
    const text = node.textContent ?? "";
    if (holder === null || text.trim() === "") continue;
    const box = firstLineSpan(node, text);
    if (box !== null) return { box, size: parseFloat(getComputedStyle(holder).fontSize) };
  }
  return null;
}

/**
 * The box spanning the non-space characters of `text`, the content of `node`, that lie on its first
 * line: read a character at a time from the first that is not a space, until one lies on a line
 * below it.
 */
function firstLineSpan(node: Node, text: string): DOMRect | null {
  const range = document.createRange();
  let span: { left: number; right: number; top: number; height: number } | null = null;
  let read = 0;
  for (let at = 0; at < text.length && read < MAX_LINE_CHARACTERS; read++) {
    const character = String.fromCodePoint(text.codePointAt(at) ?? 0);
    range.setStart(node, at);
    range.setEnd(node, at + character.length);
    at += character.length;
    const box = range.getClientRects()[0];
    if (character.trim() === "" || box === undefined) continue;
    if (span === null) {
      span = { left: box.left, right: box.right, top: box.top, height: box.height };
    } else if (Math.abs(box.top - span.top) > span.height / 2) {
      break;
    } else {
      span.left = Math.min(span.left, box.left);
      span.right = Math.max(span.right, box.right);
    }
  }
  return span === null
    ? null
    : new DOMRect(span.left, span.top, span.right - span.left, span.height);
}

/**
 * The kit's card of `id`, and, for a check the card's box is the block's, the width the block's
 * model gives it at `zoom` (a card laid out in board units and drawn through the camera's scale).
 */
function cardOf(id: string, zoom: number, width: number): HTMLElement {
  const card = expectDefined(
    document.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`) ?? undefined,
    `the kit's card of ${id}`,
  );
  const shown = card.getBoundingClientRect().width;
  expectTrue(
    Math.abs(shown - width * zoom) <= 1,
    `the card of ${id} is ${shown} px wide at ${zoom * 100}%, its block ${width * zoom}`,
  );
  return card;
}

/**
 * The anatomy of the first line that holds words of the body of block `id` as the board draws it at
 * the camera's zoom (`lineLayout`, the placement the drawing itself reads) and how it is aligned, or
 * null when it draws no words. A blank line first moves the line down by its height, as it does on
 * the card.
 */
async function drawnBodyAnatomy(
  id: string,
): Promise<{ readonly anatomy: TitleAnatomy; readonly align: TitleAlign } | null> {
  const state = await settledHarness();
  const layout = state.middleLayout(id);
  const block = state.block(id);
  if (layout === null || block === undefined) return null;
  let first = 0;
  while (first < layout.lines.count && (layout.lines.line(first)?.text ?? "").trim() === "") {
    first++;
  }
  if (first >= layout.lines.count) return null;
  const body = layout.body;
  const box = pixiFontBox(body.fontFamily, body.fontSize);
  const place = {
    top: layout.top + first * layout.lineHeight,
    lineHeight: layout.lineHeight,
    left: layout.left,
    width: layout.width,
    inset: layout.inset,
  };
  // A line of a right to left paragraph is aligned right by the board, as the card starts it.
  const align =
    startAligned(body, expectDefined(layout.lines.line(first), `${id}'s first line`), layout.rich)
      .align;
  const anatomy = fittedAnatomy(place, align, block.w, { size: body.fontSize, box });
  return { anatomy, align };
}

/**
 * The first line of the body of the fitted block `id` at one pair of zooms, the board's drawing under
 * and the kit's card over: the same place and size within `tolerance` board units, or, for a body
 * that draws no words, none on the card either.
 */
async function bodyHoldsAtPair(
  id: string,
  selector: string,
  zooms: { readonly below: number; readonly above: number },
  tolerance: number,
): Promise<void> {
  const state = await settledHarness();
  const camera = state.camera();
  const { below, above } = zooms;
  // The board's drawing first, at the zoom under the swap, then the card at the one over it.
  state.setCamera({ ...camera, zoom: below });
  await animationFrames(6);
  const drawn = await drawnBodyAnatomy(id);
  state.setCamera({ ...camera, zoom: above });
  await animationFrames(6);
  const width = expectDefined(state.block(id), `${id} on the board`).w;
  const card = cardOf(id, above, width);
  const holder = expectDefined(
    card.querySelector(selector) ?? undefined,
    `${selector} in the card of ${id}`,
  );
  const line = firstLineOf(holder);
  // A body with no words is drawn no line and shows none; one with words has both.
  if (drawn === null || line === null) {
    expectTrue(
      drawn === null && line === null,
      `${id}: the board's drawing places ${drawn === null ? "no" : "a"} line at ${
        below * 100
      }% and the card ${line === null ? "none" : "one"} at ${above * 100}%`,
    );
    return;
  }
  const over = cardAnatomy(card.getBoundingClientRect(), line.box, above, line.size, drawn.align);
  const differences = anatomyDifferences(drawn.anatomy, over, tolerance);
  expectTrue(
    differences.length === 0,
    `${id}'s first line at ${below * 100}% and ${above * 100}%: ${differences.join("; ")}`,
  );
}

/**
 * The body of the fitted block `id` (a sticky's text, a shape's), drawn by the board under the swap
 * and by the kit's card over it (`ZOOM_PAIRS`), has its first line at the same place (from its side,
 * from the top) and the same size within `tolerance` board units; a body the board draws no line
 * for is one the card shows no words for. `selector` finds the card's element that holds the words.
 */
export async function fittedBodyHoldsAcrossTheSwap(
  id: string,
  selector: string,
  tolerance = 1,
): Promise<void> {
  const state = await settledHarness();
  const camera = state.camera();
  for (const [below, above] of ZOOM_PAIRS) {
    await bodyHoldsAtPair(id, selector, { below, above }, tolerance);
  }
  state.setCamera(camera);
}

/**
 * How many pixels below (and beside) the paper's edge the drawn shadow is read at.
 */
const SHADOW_ROWS = 3;

/**
 * How far the drawn shadow's opacity may be from the shadow's Gaussian: a quarter of it, but never
 * under 0.02, since a pixel's opacity is a step of 1 in 255 and the picture is scaled by the zoom.
 */
function shadowTolerance(expected: number): number {
  return Math.max(0.02, expected / 4);
}

/**
 * The shadow the paper of block `id` casts is the same at 34% and 36%. At 36% the kit's card casts
 * `selector`'s computed `box-shadow`, which is held to the layers the board's drawing gives the block
 * (offset, blur, spread, color and opacity); at 34% the board's picture of the lift is read by the
 * pixel just below and beside the paper's edge and held to the opacity the layers give there, which
 * is how a lift drawn from a picture that was a twentieth of the token's opacity is found, since its
 * numbers were right. Both are in the same board units.
 */
export async function liftHoldsAcrossTheSwap(id: string, selector: string): Promise<void> {
  const state = await settledHarness();
  const camera = state.camera();
  const lift = expectDefined(
    state.middleLift(id) ?? undefined,
    `the lift the board draws under ${id}`,
  );
  const width = expectDefined(state.block(id), `${id} on the board`).w;
  // The board draws the block anew when the zoom comes down to it from the card's level.
  state.setCamera({ ...camera, zoom: 0.25 });
  await animationFrames(6);
  state.setCamera({ ...camera, zoom: 0.34 });
  await animationFrames(10);
  await drawnShadowHolds(id, lift);
  state.setCamera({ ...camera, zoom: 0.36 });
  await animationFrames(6);
  const holder = expectDefined(
    cardOf(id, 0.36, width).querySelector(selector) ?? undefined,
    `${selector} in the card of ${id}`,
  );
  const cast = computedShadowLayers(getComputedStyle(holder).boxShadow);
  const differences = shadowDifferences(lift.layers, cast);
  expectTrue(differences.length === 0, `${id}'s shadow at 34% and 36%: ${differences.join("; ")}`);
}

/**
 * The shadow the board has drawn under block `id` at the camera's zoom (34%) is the opacity `lift`'s
 * layers give, read by the pixels below and beside the paper's edge.
 */
async function drawnShadowHolds(id: string, lift: PaperLift): Promise<void> {
  const state = await settledHarness();
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  const zoom = state.camera().zoom;
  // The paper itself is drawn before its shadow is read, so a board still drawing reads as a miss.
  const middle = { x: Math.round(bounds.x + bounds.w / 2), y: Math.round(bounds.y + bounds.h / 2) };
  await waitUntil(() => state.drawnColorAt(middle)[3] > 0, `${id} drawn by the board at 34%`);
  const bottom = bounds.y + bounds.h;
  const right = bounds.x + bounds.w;
  for (let row = 0; row < SHADOW_ROWS; row++) {
    // The pixel's middle, in board units out from the edge, straight below and straight beside it.
    const below = Math.ceil(bottom) + row;
    const beside = Math.ceil(right) + row;
    const reads = [
      {
        name: "below",
        drawn: state.drawnColorAt({ x: middle.x, y: below })[3] / 255,
        distance: (below + 0.5 - bottom) / zoom,
        offsets: lift.layers.map((layer) => layer.y),
      },
      {
        name: "beside",
        drawn: state.drawnColorAt({ x: beside, y: middle.y })[3] / 255,
        distance: (beside + 0.5 - right) / zoom,
        offsets: lift.layers.map((layer) => layer.x),
      },
    ];
    for (const read of reads) {
      const expected = shadowOpacityAt(lift.layers, read.offsets, read.distance);
      expectTrue(
        Math.abs(read.drawn - expected) <= shadowTolerance(expected),
        `${id}'s shadow ${read.name} the paper, ${
          read.distance.toFixed(1)
        } units out, is drawn at ${read.drawn.toFixed(3)} opacity at 34% and is ${
          expected.toFixed(3)
        } on the card at 36%`,
      );
    }
  }
}

/**
 * A block that casts no shadow casts none at either level: the board draws it no lift at 34%, and
 * neither the card of `id` nor anything in it has a `box-shadow` at 36%, so crossing the swap adds
 * no shadow a shape never had.
 */
export async function castsNoShadowAcrossTheSwap(id: string): Promise<void> {
  const state = await settledHarness();
  const camera = state.camera();
  const width = expectDefined(state.block(id), `${id} on the board`).w;
  state.setCamera({ ...camera, zoom: 0.34 });
  await animationFrames(6);
  expectTrue(state.middleLift(id) === null, `the board draws no lift under ${id} at 34%`);
  state.setCamera({ ...camera, zoom: 0.36 });
  await animationFrames(6);
  const card = cardOf(id, 0.36, width);
  for (const element of [card, ...Array.from(card.querySelectorAll<HTMLElement>("*"))]) {
    expectTrue(
      getComputedStyle(element).boxShadow === "none",
      `the card of ${id} casts a shadow at 36%: ${getComputedStyle(element).boxShadow}`,
    );
  }
}
