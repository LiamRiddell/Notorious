/**
 * @module
 * The chrome geometry checks the `Kit/Parts` plays run on the drawn page, in both themes (design
 * philosophy, "Chrome geometry"): every floating island at `radius-island`, the controls in it at
 * `radius-island-item` and `island-control`, a horizontal island `island-size` tall, and a tool
 * flyout's padding and rows at `flyout-padding` and `flyout-row`. Each reads the token's value
 * from the page rather than a number, so a change of the base spacing step moves the check with
 * the chrome. Not a story file of its own.
 */
import { expectTrue } from "../../../storybook/harness/assertions.ts";

/**
 * The pixels a token's length comes to on this page, read through a probe element so a `calc()`
 * of the base step resolves.
 */
export function tokenPixels(page: Document, token: string): number {
  const probe = page.createElement("div");
  probe.style.position = "absolute";
  probe.style.width = `var(--${token})`;
  page.body.append(probe);
  const pixels = probe.getBoundingClientRect().width;
  probe.remove();
  return pixels;
}

/**
 * The element matching `selector`, in the story's root first and then in the whole page, with a
 * failed check when there is none.
 */
function partOf(root: HTMLElement, selector: string): HTMLElement | null {
  const part = root.querySelector<HTMLElement>(selector) ??
    root.ownerDocument.querySelector<HTMLElement>(selector);
  expectTrue(part !== null, `there is a ${selector} to measure`);
  return part;
}

/**
 * Waits until the part's enter has ended, so a menu or flyout is measured at its resting scale and
 * not at the 0.96 it enters at. Only animations that end are waited for, and for at most two seconds.
 */
export async function afterEnter(part: HTMLElement): Promise<void> {
  const ending = part.getAnimations({ subtree: true })
    .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime ?? 0))
    .map((animation) => animation.finished.catch(() => undefined));
  const cap = new Promise<void>((resolve) => setTimeout(resolve, 2000));
  await Promise.race([Promise.all(ending), cap]);
}

/**
 * Checks that the part's corner radius is the token's, to the pixel.
 */
function expectRadius(part: HTMLElement, token: string, what: string): void {
  const radius = Number.parseFloat(getComputedStyle(part).borderTopLeftRadius);
  const wanted = tokenPixels(part.ownerDocument, token);
  expectTrue(Math.abs(radius - wanted) < 0.5, `${what} is at ${token} (${wanted}), not ${radius}`);
}

/**
 * Checks that one side of the part is the token's length, to the pixel.
 */
function expectLength(
  part: HTMLElement,
  side: "width" | "height",
  token: string,
  what: string,
): void {
  const length = part.getBoundingClientRect()[side];
  const wanted = tokenPixels(part.ownerDocument, token);
  expectTrue(Math.abs(length - wanted) < 0.5, `${what} is ${token} (${wanted}), not ${length}`);
}

/**
 * Checks an island and its first control (`controlSelector`, any button by default): the island
 * at `radius-island` and `island-size` on its short side, the control `island-control` tall at
 * `radius-island-item`.
 */
export function islandGeometry(
  selector: string,
  short: "width" | "height",
  controlSelector = "button",
): (root: HTMLElement) => void {
  return (root) => {
    const island = partOf(root, selector);
    if (island === null) return;
    expectRadius(island, "radius-island", `the island ${selector}`);
    expectLength(island, short, "island-size", `the island ${selector}`);
    const control = island.querySelector<HTMLElement>(controlSelector);
    expectTrue(control !== null, `${selector} holds a control`);
    if (control === null) return;
    expectRadius(control, "radius-island-item", `a control in ${selector}`);
    expectLength(control, "height", "island-control", `a control in ${selector}`);
  };
}

/**
 * Checks a tool flyout: `radius-island`, `flyout-padding` inside, and its first list row
 * `flyout-row` tall at `radius-island-item` (ADR-0425).
 */
export async function flyoutGeometry(root: HTMLElement): Promise<void> {
  const flyout = partOf(root, ".nui-tool-flyout");
  if (flyout === null) return;
  await afterEnter(flyout);
  expectRadius(flyout, "radius-island", "the flyout");
  const padding = Number.parseFloat(getComputedStyle(flyout).paddingTop);
  const wanted = tokenPixels(flyout.ownerDocument, "flyout-padding");
  expectTrue(
    Math.abs(padding - wanted) < 0.5,
    `the flyout's padding is flyout-padding (${wanted}), not ${padding}`,
  );
  const row = flyout.querySelector<HTMLElement>(".nui-tool-flyout__row");
  expectTrue(row !== null, "the flyout has a list row");
  if (row === null) return;
  expectLength(row, "height", "flyout-row", "a flyout row");
  expectRadius(row, "radius-island-item", "a flyout row");
  const words = row.querySelector<HTMLElement>(".nui-tool-flyout__row-label");
  expectTrue(words !== null, "a flyout row has its words");
  if (words !== null) expectFontSize(words, "text-small-size", "a flyout row's words");
  stickySwatchGeometry(flyout);
}

/**
 * Checks that the text's size is the type token's, to the pixel.
 */
function expectFontSize(text: HTMLElement, token: string, what: string): void {
  const size = Number.parseFloat(getComputedStyle(text).fontSize);
  const wanted = tokenPixels(text.ownerDocument, token);
  expectTrue(Math.abs(size - wanted) < 0.5, `${what} are ${token} (${wanted}), not ${size}`);
}

/**
 * Checks the Sticky note tool's colors when the flyout has them: `swatch-sticky` squares, each
 * swatch filling its cell with square corners, as the paper is (ADR-0425, ADR-0461).
 */
function stickySwatchGeometry(flyout: HTMLElement): void {
  const swatch = flyout.querySelector<HTMLElement>(".nui-tool-flyout__swatch");
  if (swatch === null) return;
  expectLength(swatch, "width", "swatch-sticky", "a sticky swatch");
  expectLength(swatch, "height", "swatch-sticky", "a sticky swatch");
  const corner = getComputedStyle(swatch).borderTopLeftRadius;
  expectTrue(corner === "0px", `a sticky swatch is square, not ${corner}`);
}

/**
 * Checks a menu (ADR-0429): the shell at `radius-menu` padded `menu-padding`, and its first row
 * `menu-row` tall at `radius-menu-row` with `text-small` words.
 */
export async function menuGeometry(root: HTMLElement): Promise<void> {
  const menu = partOf(root, ".nui-menu");
  if (menu === null) return;
  await afterEnter(menu);
  expectRadius(menu, "radius-menu", "the menu");
  const padding = Number.parseFloat(getComputedStyle(menu).paddingTop);
  const wanted = tokenPixels(menu.ownerDocument, "menu-padding");
  expectTrue(
    Math.abs(padding - wanted) < 0.5,
    `the menu's padding is menu-padding (${wanted}), not ${padding}`,
  );
  // Then its first row and the row's words.
  const row = menu.querySelector<HTMLElement>(".nui-menu__item");
  expectTrue(row !== null, "the menu has a row");
  if (row === null) return;
  expectLength(row, "height", "menu-row", "a menu row");
  expectRadius(row, "radius-menu-row", "a menu row");
  const words = row.querySelector<HTMLElement>(".nui-menu__text");
  expectTrue(words !== null, "a menu row has its words");
  if (words !== null) {
    const size = Number.parseFloat(getComputedStyle(words).fontSize);
    const wantedSize = tokenPixels(menu.ownerDocument, "text-small-size");
    expectTrue(
      Math.abs(size - wantedSize) < 0.5,
      `a menu row's words are ${wantedSize}, not ${size}`,
    );
  }
}
