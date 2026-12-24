/// <reference lib="dom" />
/**
 * @module
 * The one-time scroll wheel banner against the More tools panel (#3968), on the rail story with
 * the banner on its lane: in a window of 600 by 450 or 800 by 600 the panel (450 wide, beside the
 * rail) and the banner (centered over the board) share the same part of the window, so the banner
 * sat over the panel's search field. The banner waits while the panel is open and comes back when
 * it closes, with nothing kept that the wheel was asked about. The two boxes never share any area.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { railReady } from "./railPlays.ts";
import { BANNER_DEVICE } from "./wheelBannerStory.tsx";
import { wheelAsked } from "../../packages/app/src/wheelChoiceBanner.tsx";

/**
 * The banner's card, or null while it waits.
 */
function banner(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-wheel-banner] [data-slot='banner']");
}

/**
 * The open More tools panel, or null.
 */
function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-tools-panel]");
}

/**
 * Whether two boxes share any area.
 */
function share(one: DOMRect, other: DOMRect): boolean {
  return one.left < other.right && other.left < one.right &&
    one.top < other.bottom && other.top < one.bottom;
}

/**
 * The rail's + button.
 */
function moreButton(): HTMLElement {
  const more = document.querySelector<HTMLElement>("[data-slot='tool-rail'] [data-more]");
  if (more === null) throw new StoryCheckError("no + on the rail");
  return more;
}

/**
 * Expects the banner not to share any area with the panel, now and for a few frames after, since
 * a banner coming back enters from the top over a short time.
 */
async function expectApart(words: string): Promise<void> {
  for (let frame = 0; frame < 30; frame += 1) {
    const card = banner();
    const open = panel();
    if (card !== null && open !== null) {
      expectTrue(
        !share(card.getBoundingClientRect(), open.getBoundingClientRect()),
        `${words}: the banner and the panel share some of the window`,
      );
    }
    await animationFrames(1);
  }
}

/**
 * Opens the panel from the rail's + with the banner showing, and waits for the banner to step
 * aside.
 */
async function openMoreToolsOverTheBanner(): Promise<HTMLElement> {
  await railReady();
  await waitUntil(() => banner() !== null, "the scroll wheel banner");
  moreButton().click();
  await waitUntil(() => panel() !== null, "the More tools panel");
  await waitUntil(() => banner() === null, "the banner to wait");
  const open = panel();
  if (open === null) throw new StoryCheckError("the panel closed again");
  return open;
}

/**
 * The banner shows first, the + opens the panel and the banner waits, the panel's search field is
 * the topmost thing at its middle (nothing covers it), the banner and the panel never share any
 * area, and nothing is kept as an answer. The panel is left open, as a person sees it.
 */
export async function hintWaitsForMoreTools(): Promise<void> {
  const open = await openMoreToolsOverTheBanner();
  await expectApart("while More tools is open");
  const field = open.querySelector<HTMLElement>("input[type='search']");
  if (field === null) throw new StoryCheckError("the panel has no search field");
  const at = field.getBoundingClientRect();
  const top = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
  expectTrue(
    top !== null && field.contains(top),
    "the search field is the topmost thing at its middle, nothing covers it",
  );
  expectEqual(banner(), null, "no banner over the panel");
  expectTrue(!wheelAsked(BANNER_DEVICE), "waiting does not count as an answer");
}

/**
 * With the panel open and the banner waiting, closing the panel brings the banner back, still to
 * be answered, and the two never share any area on the way.
 */
export async function hintReturnsWhenMoreToolsCloses(): Promise<void> {
  await openMoreToolsOverTheBanner();
  moreButton().click();
  await waitUntil(() => panel() === null, "the More tools panel to leave");
  await waitUntil(() => banner() !== null, "the banner to come back");
  await expectApart("as the banner returns");
  expectTrue(!wheelAsked(BANNER_DEVICE), "the banner is still to be answered");
}
