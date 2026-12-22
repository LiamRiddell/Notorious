/// <reference lib="dom" />
/**
 * @module
 * The image stories' plays (#176, ADR-0117): close up, each image whose picture the vault holds
 * shows it through an `<img>` from a `blob:` address, its alt text the image's text alternative and
 * its caption under it; a picture not in the vault yet says it is on its way, and a file that is no
 * picture says it cannot be shown. At the middle level of detail the scene draws the picture itself,
 * and far out a tile in its color. A click selects an image with its four corner handles only, so a
 * drag keeps its proportions.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import { IMAGE } from "@notorious/plugin-images/model";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { IMAGE_IDS } from "./imageFixtures.ts";

/**
 * The card of an image, by its block id, or null while it is not drawn as a card.
 */
function imageCard(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-block="${id}"] [data-image-card]`,
  );
}

/**
 * The middle of a block on the screen now.
 */
function middleOf(state: HarnessState, id: string): Point {
  const block = expectDefined(state.block(id), id);
  return boardToScreen(state.camera(), {
    x: block.x + block.w / 2,
    y: block.y + block.h / 2,
  });
}

/**
 * Waits until an image's card is in `cardState`, and answers the card.
 */
async function cardIn(id: string, cardState: string): Promise<HTMLElement> {
  await waitUntil(
    () => imageCard(id)?.dataset["state"] === cardState,
    `${id} ${cardState}`,
  );
  return expectDefined(imageCard(id) ?? undefined, id);
}

/**
 * A placeholder card is its block's own box, never wider: the sliver at the least width an image
 * may have, 16, then ten times that, and the broken one at its ordinary size (#1826).
 */
async function placeholderCardsKeepTheirBlocks(state: HarnessState): Promise<void> {
  const zoom = state.camera().zoom;
  const widthOf = (id: string) =>
    expectDefined(imageCard(id) ?? undefined, id).getBoundingClientRect().width;
  expectNear(widthOf("image-sliver"), 16 * zoom, 0.6, "the sliver's card is its block's width");
  expectNear(widthOf("image-broken"), 240 * zoom, 0.6, "an ordinary card is its block's width");
  state.remote([{ command: "board.block.resize", input: { id: "image-sliver", w: 160, h: 320 } }]);
  await waitUntil(() => state.block("image-sliver")?.w === 160, "the sliver ten times as wide");
  await animationFrames(3);
  expectTrue(
    imageCard("image-sliver")?.textContent?.includes("Waiting for the picture") === true,
    "on its way, said once the card is wide enough to hold the words",
  );
  expectNear(
    widthOf("image-sliver"),
    160 * zoom,
    0.6,
    "ten times the least width, still its block's",
  );
  // Back to its own size, so the story's picture is the board's.
  state.remote([{ command: "board.block.resize", input: { id: "image-sliver", w: 16, h: 320 } }]);
  await waitUntil(() => state.block("image-sliver")?.w === 16, "the sliver as it was");
}

/**
 * Close up, each picture the vault holds shows from a `blob:` address with its alt text; the
 * others say why not.
 */
export async function everyImageShown(): Promise<void> {
  const state = await settledHarness();
  for (const id of IMAGE_IDS) {
    expectEqual(state.block(id)?.kind, IMAGE.kind, `${id} is an image`);
  }
  const alt = await cardIn("image-alt", "ready");
  const picture = expectDefined(
    alt.querySelector("img") ?? undefined,
    "the picture",
  );
  expectTrue(
    picture.src.startsWith("blob:"),
    `shown from a blob address: ${picture.src}`,
  );
  expectEqual(picture.alt, "A temple gate at dusk", "its alt text");
  await waitUntil(
    () => picture.complete && picture.naturalWidth > 0,
    "the picture decoded",
  );
  // The other cards: a caption, an empty alternative, a picture still to arrive, and one broken.
  const captioned = await cardIn("image-captioned", "ready");
  // The caption band stays hidden until 0.49.0 (imageCard.tsx): the stored caption is not drawn.
  expectEqual(
    captioned.querySelector("[data-image-caption]"),
    null,
    "no caption band while it is hidden",
  );
  const bare = await cardIn("image-bare", "ready");
  // A ready image with no alt text gets its name, never empty, so it is announced (image.md 12).
  expectEqual(
    bare.querySelector("img")?.alt,
    "Image",
    "no alt text, announced by its name",
  );
  const waiting = await cardIn("image-sliver", "missing");
  // At 16 wide the card draws no word, which would show as a clipped letter (#1826).
  expectEqual(waiting.textContent, "", "a sliver draws no word to clip");
  expectEqual(waiting.dataset["state"], "missing", "on its way");
  const broken = await cardIn("image-broken", "failed");
  expectTrue(
    broken.textContent?.includes("can't be shown") === true,
    "no picture",
  );
  await placeholderCardsKeepTheirBlocks(state);
  expectEqual(
    document.querySelector("svg script, img[src^='data:text']"),
    null,
    "nothing runs",
  );
}

/**
 * At 25% the scene draws each picture itself; a picture's middle differs from the board beside it.
 */
export async function picturesInTheScene(): Promise<void> {
  const state = await settledHarness();
  expectEqual(imageCard("image-alt"), null, "drawn by the scene, not a card");
  // Once read and decoded, the picture's middle differs plainly from the board beside it.
  const middle = middleOf(state, "image-alt");
  const differs = () => {
    const drawn = state.drawnColorAt(middle);
    const beside = state.drawnColorAt({ x: middle.x, y: middle.y - 120 });
    return drawn.some((channel, at) => Math.abs(channel - (beside[at] ?? 0)) > 30);
  };
  await waitUntil(differs, "the picture drawn");
}

/**
 * Far out the scene draws each image as a tile of its size.
 */
export async function imagesFarOut(): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  for (const id of IMAGE_IDS) {
    expectEqual(imageCard(id), null, `${id} is drawn by the scene, not a card`);
  }
  const middle = middleOf(state, "image-alt");
  const tile = state.drawnColorAt(middle);
  const beside = state.drawnColorAt({ x: middle.x, y: middle.y - 200 });
  expectTrue(
    tile.some((channel, at) => Math.abs(channel - (beside[at] ?? 0)) > 2),
    `the tile is drawn: ${tile.join(",")} against ${beside.join(",")}`,
  );
}

/**
 * A click selects an image with its four corners only, which keep its proportions.
 */
export async function imageCornersOnly(): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, middleOf(state, "image-alt"));
  await waitUntil(
    () => state.selection().includes("image-alt"),
    "the image selected",
  );
  expectSameList(
    state.selection(),
    ["image-alt"],
    "the click selects the image alone",
  );
  await animationFrames(2);
  const handles = (state.overlay()?.handles ?? []).map((point) => point.handle)
    .toSorted();
  expectSameList(handles, ["ne", "nw", "se", "sw"], "four corner handles");
}

/**
 * Ctrl+Shift+K adds the two pictures the Open dialog chose, side by side in the middle of the
 * view, in one change, selected and shown at once; Ctrl+Z takes both away.
 */
export async function shortcutAddsPictures(): Promise<void> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  await pressKey("K", { ctrlKey: true, shiftKey: true });
  await waitUntil(
    () => state.blocks().filter((block) => !before.has(block.id)).length === 2,
    "two images added",
  );
  const added = state.blocks().filter((block) => !before.has(block.id));
  expectTrue(
    added.every((block) => block.kind === IMAGE.kind),
    "both are images",
  );
  expectSameList(
    state.selection(),
    added.map((block) => block.id),
    "both selected",
  );
  // Side by side, one row of two, the wide one first, their middles level.
  const [wide, tall] = added;
  expectTrue(wide !== undefined && tall !== undefined, "two images");
  if (wide === undefined || tall === undefined) return;
  expectTrue(wide.x < tall.x, "in the order chosen");
  // Each is placed on a whole unit, so their middles may be half a unit apart.
  expectTrue(
    Math.abs((wide.y + wide.h / 2) - (tall.y + tall.h / 2)) <= 1,
    "one row",
  );
  expectEqual(
    Math.round((wide.w / wide.h) * 100),
    Math.round((16 / 9) * 100),
    "its proportions",
  );
  await cardIn(wide.id, "ready");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block(wide.id) === undefined, "undone");
  expectEqual(state.block(tall.id), undefined, "one undo takes both");
}

/**
 * An image whose picture is not in the vault yet says it is on its way and keeps its block's box,
 * with nothing to press and no picture drawn (#3454).
 */
export async function imageNotLoadedSaysSo(): Promise<void> {
  const state = await settledHarness();
  const card = await cardIn("image-not-loaded", "missing");
  expectTrue(
    card.textContent?.includes("Waiting for the picture") === true,
    "it says the picture is on its way",
  );
  expectEqual(card.querySelector("img"), null, "no picture is drawn");
  expectEqual(card.querySelector("button"), null, "nothing to press");
  expectNear(
    card.getBoundingClientRect().width,
    320 * state.camera().zoom,
    0.6,
    "its block's width",
  );
}

/**
 * An image whose file is no picture says it cannot be shown, keeps its block's box and draws no
 * broken picture icon (#3454).
 */
export async function imageNotDecodedSaysSo(): Promise<void> {
  const state = await settledHarness();
  const card = await cardIn("image-not-decoded", "failed");
  expectTrue(
    card.textContent?.includes("can't be shown") === true,
    "it says the picture cannot be shown",
  );
  expectEqual(card.querySelector("img"), null, "no broken picture is drawn");
  expectEqual(card.querySelector("button"), null, "nothing to press");
  expectNear(
    card.getBoundingClientRect().width,
    320 * state.camera().zoom,
    0.6,
    "its block's width",
  );
}
