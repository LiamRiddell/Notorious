/// <reference lib="dom" />
/**
 * @module
 * Play steps for the board link cards of stickies of different colors (#4118): on the card each
 * sticky's tile has the color the board draws that sticky in, in the theme on screen, so crossing
 * 35% zoom changes no tile; the stickies of one board are not all one color; and a summary that
 * has no colors draws every sticky in the amber tone as it did.
 */
import { tileColor } from "@notorious/canvas";
import { channelDistance, rgbOf } from "./bodyAnatomy.ts";
import { shownTheme } from "./paintedPreviewStory.tsx";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { previewOf, STICKY_CASES } from "./boardLinkStickyStory.tsx";

/**
 * The three numbers of a canvas color as red, green and blue.
 */
function channelsOf(color: number): readonly [number, number, number] {
  return [(color >> 16) & 255, (color >> 8) & 255, color & 255];
}

/**
 * The rects that are the tiles of the case `name`'s preview, once it is whole, the card's
 * background rect left out.
 */
async function tilesOf(name: string): Promise<readonly SVGRectElement[]> {
  const find = () =>
    document.querySelector<SVGElement>(`[data-case="${name}"] svg[data-link-preview="tiles"]`);
  await waitUntil(() => find() !== null, `the ${name} card's tiles`);
  const picture = expectDefined(find() ?? undefined, `the ${name} card's picture`);
  await waitUntil(() => getComputedStyle(picture).opacity === "1", `the ${name} picture whole`);
  return [...picture.querySelectorAll("rect")].slice(1);
}

/**
 * Each tile on each card is painted as the board paints it in the theme on screen, fill and edge
 * to within one channel, and the first board's five stickies show four or more different fills.
 */
export async function stickyTilesKeepTheirColors(): Promise<void> {
  const theme = shownTheme();
  for (const one of STICKY_CASES) {
    const rects = await tilesOf(one.name);
    const preview = previewOf(one.name, one.tiles);
    expectEqual(rects.length, preview.tiles.length, `${one.name} has a rect for each tile`);
    rects.forEach((rect, at) => {
      const tile = expectDefined(preview.tiles[at], "a tile");
      const drawn = tileColor(tile, theme);
      const style = getComputedStyle(rect);
      for (
        const [what, shown, board] of [["fill", style.fill, drawn.fill], [
          "edge",
          style.stroke,
          drawn.edge,
        ]] as const
      ) {
        const gap = channelDistance(rgbOf(shown), channelsOf(board));
        expectTrue(gap <= 1, `${one.name} tile ${at} ${what} is ${shown}, ${board} on the board`);
      }
    });
  }
  const fills = (await tilesOf("search")).map((rect) => getComputedStyle(rect).fill);
  expectTrue(new Set(fills).size >= 4, `the stickies are told apart, fills ${fills.join(" ")}`);
}

/**
 * A summary with no colors (one an older core kept) draws every sticky in the one amber tone.
 */
export async function olderSummariesStayAmber(): Promise<void> {
  const fills = (await tilesOf("older")).map((rect) => getComputedStyle(rect).fill);
  expectEqual(new Set(fills).size, 1, "one tone, as before");
}
