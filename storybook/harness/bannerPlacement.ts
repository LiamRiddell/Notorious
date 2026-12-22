/// <reference lib="dom" />
/**
 * @module
 * The check that a banner over the canvas sits beside an open panel (#1185): the banner shown while
 * an earlier version is looked at keeps clear of the panel and inside both window edges, in every
 * language and direction. The banner follows the panel's registered rectangle, which is measured
 * after the story draws and again when the page's direction flips, so the check waits up to two
 * seconds for the layout to settle before it fails.
 */
import { expectTrue } from "./assertions.ts";
import { animationFrames } from "./gestures.ts";

/**
 * Whether two rectangles share any area.
 */
function overlaps(one: DOMRect, other: DOMRect): boolean {
  return one.left < other.right && other.left < one.right &&
    one.top < other.bottom && other.top < one.bottom;
}

/**
 * What is wrong with the banner's place beside the panel, or null when nothing is.
 */
function misplacement(panelSelector: string): string | null {
  const banner = document.querySelector("[data-past-banner] [data-slot='banner']");
  const panel = document.querySelector(panelSelector);
  if (banner === null) return "the banner is drawn";
  if (panel === null) return "the panel is drawn";
  const box = banner.getBoundingClientRect();
  const side = panel.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return "the banner has a size";
  if (overlaps(box, side)) return "the banner keeps clear of the panel";
  const width = document.documentElement.clientWidth;
  if (box.left < 0 || box.right > width) return "the banner stays inside both window edges";
  return null;
}

/**
 * Expects the banner and the panel matching `panelSelector` side by side, the banner inside the
 * window, once the layout settles.
 */
export async function expectBannerBesidePanel(panelSelector: string): Promise<void> {
  let problem = misplacement(panelSelector);
  for (let tries = 0; tries < 120 && problem !== null; tries += 1) {
    await animationFrames(1);
    problem = misplacement(panelSelector);
  }
  expectTrue(problem === null, problem ?? "the banner sits beside the panel");
}
