/// <reference lib="dom" />
/**
 * @module
 * Play steps for the video link card with its preview (#182, ADR-0268): the thumbnail is an image
 * from a `data:` address and never a remote one, the provider's title shows as text and a
 * script-shaped one stays text, the card's own title wins, and a card with nothing fetched is the
 * plain link card.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * The cards are drawn as the previews say.
 */
export async function previewsShowAsText(): Promise<void> {
  await waitUntil(
    () => document.querySelectorAll("[data-link-card]").length === 7,
    "seven cards",
  );
  const cards = [...document.querySelectorAll<HTMLElement>("[data-link-card]")];
  const [thumb, script, titleOnly, own, off] = cards;
  const labelOf = (each: HTMLElement | undefined) =>
    expectDefined(each, "a card").getAttribute("aria-label");
  expectEqual(
    labelOf(thumb),
    "A talk about boards",
    "the provider's title names the card",
  );
  expectEqual(
    labelOf(script),
    "<img src=x onerror=alert(1)>",
    "script-shaped text is a name",
  );
  expectEqual(
    labelOf(titleOnly),
    "A talk without a thumbnail",
    "a title alone",
  );
  expectEqual(labelOf(own), "Our kickoff", "the card's own title wins");
  expectEqual(
    labelOf(off),
    "www.youtube.com",
    "nothing fetched: the plain card",
  );
  // Thumbnails are images from data addresses, never remote ones, and never an element made from
  // the title's text.
  for (const each of [thumb, script, own]) {
    const image = expectDefined(
      expectDefined(each, "a card").querySelector("img") ?? undefined,
      "a thumbnail",
    );
    expectTrue(image.src.startsWith("data:image/"), "a data address");
  }
  expectEqual(
    expectDefined(titleOnly, "a card").querySelectorAll("img").length,
    0,
    "no image",
  );
  expectEqual(
    expectDefined(off, "a card").querySelectorAll("img").length,
    0,
    "no image",
  );
  expectEqual(
    expectDefined(script, "a card").querySelectorAll("img[onerror]").length,
    0,
    "text",
  );
  expectEqual(
    document.querySelectorAll("[data-story-canvas] script").length,
    0,
    "no script in the story",
  );
}
