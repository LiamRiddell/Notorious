/// <reference lib="dom" />
/**
 * @module
 * Play steps for the link card shown as an embed (#182, ADR-0270): it is 16:9 at its width with
 * a play glyph at its middle and its name as text at its foot, a thumbnail is an image from a
 * `data:` address, a script-shaped title stays text, nothing in it takes the pointer, and a card
 * stored as an embed whose address is no video, like a card stored with no view, is the plain
 * link card with no glyph.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * The cards on the page, in order.
 */
function cards(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-link-card]")];
}

/**
 * Waits for the story's seven cards.
 */
async function sevenCards(): Promise<void> {
  await waitUntil(() => cards().length === 7, "seven cards");
}

/**
 * The card whose label is `label`, or fails.
 */
function cardLabeled(label: string): HTMLElement {
  const found = cards().find((each) => each.getAttribute("aria-label") === label);
  return expectDefined(found, `the card ${label}`);
}

/**
 * The embed cards are 16:9 with a glyph, the others are plain cards.
 */
export async function embedsAreSixteenByNine(): Promise<void> {
  await sevenCards();
  const embeds = [
    ...document.querySelectorAll<HTMLElement>('[data-link-view="embed"]'),
  ];
  expectEqual(
    embeds.length,
    5,
    "five embeds: a stored embed on a page and a plain card are not",
  );
  for (const each of embeds) {
    const box = each.getBoundingClientRect();
    const ratio = box.width / box.height;
    expectTrue(
      Math.abs(ratio - 16 / 9) < 0.02,
      `16:9, not ${box.width}x${box.height}`,
    );
    expectEqual(
      each.querySelectorAll("[data-play-glyph]").length,
      1,
      "one glyph",
    );
    // A press on the card reaches the board, which selects or moves it or plays it.
    expectTrue(each.hasAttribute("inert"), "inert");
    expectEqual(
      getComputedStyle(each).pointerEvents,
      "none",
      "takes no pointer",
    );
  }
  expectTrue(
    cardLabeled("www.youtube.com").getBoundingClientRect().width > 0,
    "drawn",
  );
}

/**
 * Thumbnails are data-address images and titles are text.
 */
function textAndPictures(): void {
  const thumb = cardLabeled("A talk about boards");
  const image = expectDefined(
    thumb.querySelector("img") ?? undefined,
    "a thumbnail",
  );
  expectTrue(
    image.src.startsWith("data:image/"),
    "a data address, never a remote one",
  );
  expectEqual(
    image.getAttribute("alt"),
    "",
    "decorative: the card is named by its label",
  );
  // A title shaped like script stays text, and a card with no thumbnail yet has no picture.
  const script = cardLabeled("<img src=x onerror=alert(1)>");
  expectEqual(
    script.querySelectorAll("img[onerror]").length,
    0,
    "script-shaped text is text",
  );
  expectTrue(
    script.textContent?.includes("<img src=x") === true,
    "shown as written",
  );
  const bare = cardLabeled("Our kickoff");
  expectEqual(
    bare.querySelectorAll("img").length,
    0,
    "no thumbnail until one arrives",
  );
  expectTrue(
    bare.textContent?.includes("YouTube") === true,
    "the provider's name",
  );
}

/**
 * The glyph is a picture only, and the smallest embed keeps most of its picture.
 */
function glyphIsAPicture(): void {
  const thumb = cardLabeled("A talk about boards");
  const glyph = expectDefined(
    thumb.querySelector("[data-play-glyph]") ?? undefined,
    "the glyph",
  );
  expectEqual(
    glyph.getAttribute("aria-hidden"),
    "true",
    "hidden from a reader",
  );
  expectEqual(
    getComputedStyle(glyph).pointerEvents,
    "none",
    "takes no pointer",
  );
  // The smallest embed, 160 by 90: its disc is half its height at most.
  const small = document.querySelector<HTMLElement>(
    '[data-link-view="embed"][aria-label="www.youtube.com"] [data-play-glyph]',
  );
  expectTrue(
    (small?.getBoundingClientRect().width ?? 99) <= 45.1,
    "a disc no wider than half",
  );
}

/**
 * Thumbnails and titles show as data-address pictures and text, and nothing runs.
 */
export async function embedsShowAsText(): Promise<void> {
  await sevenCards();
  textAndPictures();
  glyphIsAPicture();
  const scripts = document.querySelectorAll("[data-story-canvas] script");
  expectEqual(scripts.length, 0, "no script in the story");
}

/**
 * A stored embed on an address that is no video, and a video stored as a card, are the plain card:
 * no glyph, no fixed ratio.
 */
export async function notVideosArePlainCards(): Promise<void> {
  await sevenCards();
  const page = cardLabeled("example.com");
  expectEqual(page.getAttribute("data-link-view"), "card", "not an embed");
  expectEqual(page.querySelectorAll("[data-play-glyph]").length, 0, "no glyph");
  const plain = cards().filter((each) => each.getAttribute("data-link-view") !== "embed");
  expectEqual(plain.length, 2, "the page and the video stored as a card");
}
