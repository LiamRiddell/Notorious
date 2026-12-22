/// <reference lib="dom" />
/**
 * @module
 * Play steps for the board link card's parts on the stand-in canvas of `BoardLinkPartsStory`
 * (board-link.md section 5): the preview being painted is a skeleton in its final size with no
 * spinner, a card the page has told nothing says "A link to another board" and offers nothing, a
 * new sub board's name is typed over the card's top, and a preview that arrives fades in over the
 * skeleton without moving anything, at once under reduced motion.
 */
import { toneColor } from "@notorious/canvas";
import { DURATION } from "@notorious/ui/motion";
import { channelDistance, rgbOf } from "./bodyAnatomy.ts";
import { shownTheme } from "./paintedPreviewStory.tsx";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { tokenValue } from "./pressedChecks.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The card of the case `name`, once it is drawn.
 */
async function caseCard(name: string): Promise<HTMLElement> {
  const find = () => document.querySelector<HTMLElement>(`[data-case="${name}"] [data-link-state]`);
  await waitUntil(() => find() !== null, `the ${name} card`);
  return expectDefined(find() ?? undefined, `the ${name} card`);
}

/**
 * The preview's picture in `card`.
 */
function picture(card: HTMLElement): SVGElement {
  return expectDefined(
    card.querySelector<SVGElement>("svg[data-link-preview]") ?? undefined,
    "the preview's picture",
  );
}

/**
 * While the board's preview is painted its place is a skeleton in the kit's `skeleton` color, the
 * size the picture takes, with no spinner and nothing animating.
 */
export async function skeletonHoldsThePlace(): Promise<void> {
  // The painting card first: its skeleton, its clear picture and no spinner.
  const painting = await caseCard("painting");
  const skeleton = expectDefined(
    painting.querySelector<HTMLElement>("[data-link-skeleton]") ?? undefined,
    "the skeleton",
  );
  expectEqual(
    getComputedStyle(skeleton).backgroundColor,
    tokenValue("background-color", "skeleton"),
    "the skeleton color",
  );
  expectEqual(getComputedStyle(skeleton).opacity, "1", "the skeleton is shown");
  expectEqual(getComputedStyle(picture(painting)).opacity, "0", "no picture yet");
  expectEqual(
    painting.querySelectorAll('[role="progressbar"], [class*="spin"]').length,
    0,
    "no spinner",
  );
  expectEqual(painting.getAnimations({ subtree: true }).length, 0, "nothing animates");
  const ready = await caseCard("ready");
  const place = skeleton.getBoundingClientRect();
  const drawn = picture(ready).getBoundingClientRect();
  expectEqual(place.width, drawn.width, "the skeleton is the picture's width");
  expectEqual(place.height, drawn.height, "the skeleton is the picture's height");
  expectEqual(ready.querySelectorAll("[data-link-skeleton]").length, 0, "no skeleton once read");
}

/**
 * A card the page has told nothing about is named "A link to another board" for the reader and
 * reads as a board that was not found: its panel offers Change board and Delete, and no way to
 * open a board it does not know.
 */
export async function unknownSaysSo(): Promise<void> {
  const unknown = await caseCard("unknown");
  expectEqual(unknown.getAttribute("data-link-state"), "unknown", "the unknown state");
  expectEqual(unknown.getAttribute("aria-label"), "A link to another board", "its name");
  expectSameList(
    [...unknown.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
    ["Change board", "Delete"],
    "what an unresolved card offers",
  );
}

/**
 * A new sub board's name is a field over the card's top, holding the board's name.
 */
export async function namingIsAFieldOverTheTop(): Promise<void> {
  const naming = await caseCard("naming");
  await waitUntil(() => naming.querySelector("input, textarea") !== null, "the name's field");
  const field = naming.querySelector("input, textarea");
  expectTrue(
    field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement,
    "a text field",
  );
  expectEqual(field.value, "Budget", "the board's name in the field");
  const top = naming.getBoundingClientRect().top;
  expectTrue(
    field.getBoundingClientRect().top - top < 48,
    "the field is over the card's top",
  );
}

/**
 * The arriving card's preview lands in the place its skeleton held: the card and the picture keep
 * their boxes, only opacity changes, over `duration-swap`, and the skeleton leaves once the
 * picture is whole.
 */
export async function previewArrivesWithoutShift(): Promise<void> {
  // Measure both boxes while the skeleton holds the place, then again once the picture is whole.
  const card = await caseCard("arriving");
  const before = {
    card: card.getBoundingClientRect(),
    picture: picture(card).getBoundingClientRect(),
  };
  expectEqual(card.querySelectorAll("[data-link-skeleton]").length, 1, "the skeleton first");
  await waitUntil(() => card.querySelector('svg[data-link-preview="tiles"]') !== null, "the tiles");
  const style = getComputedStyle(picture(card));
  expectEqual(style.transitionProperty, "opacity", "only opacity changes");
  expectEqual(
    style.transitionDuration,
    `${DURATION["duration-swap"] / 1000}s`,
    "over duration-swap",
  );
  await waitUntil(() => getComputedStyle(picture(card)).opacity === "1", "the picture whole");
  await waitUntil(
    () => card.querySelectorAll("[data-link-skeleton]").length === 0,
    "the skeleton gone",
  );
  const after = {
    card: card.getBoundingClientRect(),
    picture: picture(card).getBoundingClientRect(),
  };
  for (const key of ["x", "y", "width", "height"] as const) {
    expectEqual(after.card[key], before.card[key], `the card's ${key} did not change`);
    expectEqual(after.picture[key], before.picture[key], `the picture's ${key} did not change`);
  }
}

/**
 * With motion reduced the preview takes its place in one frame: no transition runs on it.
 */
export async function previewArrivesAtOnceWhenReduced(): Promise<void> {
  await withReducedMotion(async () => {
    const card = await caseCard("arriving");
    await waitUntil(
      () => card.querySelector('svg[data-link-preview="tiles"]') !== null,
      "the tiles",
    );
    expectEqual(getComputedStyle(picture(card)).transitionProperty, "none", "no transition");
    await waitUntil(() => getComputedStyle(picture(card)).opacity === "1", "the picture whole");
    expectEqual(picture(card).getAnimations().length, 0, "nothing animates");
  });
}

/**
 * The three numbers of a canvas color as red, green and blue.
 */
function channelsOf(color: number): readonly [number, number, number] {
  return [(color >> 16) & 255, (color >> 8) & 255, color & 255];
}

/**
 * The tiles of the card's preview are the colors the board draws them in below the swap (#1838): the
 * fill and the edge of a tile of each tone, as the page computes them, are within one channel of
 * `toneColor` in the theme on screen, so crossing 35% changes no tile's color. The harness's canvas
 * has no way to be given a preview, so the card's tiles are read here and the board's colors from the
 * same function the board paints with.
 */
export async function tileColorsMatchTheBoard(): Promise<void> {
  const card = await caseCard("arriving");
  await waitUntil(() => card.querySelector('svg[data-link-preview="tiles"]') !== null, "the tiles");
  await waitUntil(() => getComputedStyle(picture(card)).opacity === "1", "the picture whole");
  // The theme on screen is the one the board paints with; the story's preview has a tile each of
  // neutral, amber and blue (blue twice), after the card's background rect.
  const theme = shownTheme();
  const tones = new Set<string>();
  const tiles = [...picture(card).querySelectorAll("rect")].slice(1);
  const expected = ["neutral", "amber", "blue", "blue"];
  expectEqual(tiles.length, expected.length, "a rect for each tile of the story's preview");
  tiles.forEach((tile, at) => {
    const tone = expectDefined(expected[at], "a tone");
    tones.add(tone);
    const style = getComputedStyle(tile);
    const drawn = toneColor(tone, theme);
    for (
      const [what, shown, board] of [["fill", style.fill, drawn.fill], [
        "edge",
        style.stroke,
        drawn.edge,
      ]] as const
    ) {
      const gap = channelDistance(rgbOf(shown), channelsOf(board));
      expectTrue(
        gap <= 1,
        `the ${tone} tile's ${what} is ${shown} on the card, ${board} on the board`,
      );
    }
  });
  expectEqual(tones.size, 3, "every tone is read");
}
