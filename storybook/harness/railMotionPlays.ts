/// <reference lib="dom" />
/**
 * @module
 * The tool rail's look and motion as the reference whiteboard measures them (fiveStars 02), on the
 * rail story (railStory.tsx): a flyout enters from the rail and, closed by Escape, stays to leave
 * toward it for `duration-swap` taking no press, then goes; the tooltip is the dark `tooltip`
 * bubble with its arrow, 14 px at weight 400, `chrome-gap` from the rail; the Sticky note flyout's
 * colors are 50 px squares of the sticky's own color three to a row (ADR-0425), growing under the
 * pointer; the sticky chip is a 6 px circle inside the button's bottom end corner; the rail glides
 * to its new place when a tool is unpinned; and the armed tool is one indicator that slides between
 * slots.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import {
  flyoutHasEntered,
  keyOnFocus,
  openFlyout,
  railButton,
  railButtons,
  railReady,
} from "./railPlays.ts";

/**
 * The flyout's own box, the kit's ToolFlyout, or null.
 */
function flyoutBox(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-tool-rail] .nui-tool-flyout");
}

/**
 * The rail's wrapper, which says when a flyout is leaving.
 */
function railWrapper(): HTMLElement {
  const wrapper = document.querySelector<HTMLElement>("[data-tool-rail]");
  if (wrapper === null) throw new StoryCheckError("no tool rail on the page");
  return wrapper;
}

/**
 * Frame's flyout opened by a press enters from the rail; Escape closes it, and it stays marked
 * as leaving, taking no press, until its exit has run, then goes.
 */
export async function flyoutEntersAndLeaves(): Promise<void> {
  await railReady();
  railButton("frame").click();
  await waitUntil(() => flyoutBox() !== null, "the flyout");
  const entering = getComputedStyle(flyoutBox() ?? railWrapper()).animationName;
  expectEqual(entering, "nui-flyout-enter", "the flyout enters from the rail");
  railButton("frame").focus();
  await keyOnFocus("Escape");
  expectTrue(
    railWrapper().hasAttribute("data-flyout-closing"),
    "the rail holds it while it leaves",
  );
  const leaving = flyoutBox();
  expectTrue(leaving !== null, "the flyout stays to leave");
  expectEqual(getComputedStyle(leaving ?? railWrapper()).animationName, "nui-flyout-exit");
  expectEqual(
    getComputedStyle(leaving ?? railWrapper()).pointerEvents,
    "none",
    "it takes no press",
  );
  await waitUntil(() => flyoutBox() === null, "the flyout gone after its exit");
  expectTrue(!railWrapper().hasAttribute("data-flyout-closing"), "nothing is left leaving");
  expectEqual(document.activeElement, railButton("frame"), "the keyboard stays on the slot");
}

/**
 * A second flyout opened while the first leaves replaces it at once.
 */
export async function aNewFlyoutReplacesALeavingOne(): Promise<void> {
  await railReady();
  railButton("frame").click();
  await waitUntil(() => openFlyout() !== null, "Frame's flyout");
  railButton("frame").click();
  railButton("sticky").click();
  await animationFrames(1);
  expectTrue(!railWrapper().hasAttribute("data-flyout-closing"), "the new one is not leaving");
  expectEqual(railButton("sticky").getAttribute("aria-expanded"), "true", "the sticky's is open");
}

/**
 * The tooltip, its bubble and arrow, beside the rail.
 */
function tooltipParts(): { bubble: HTMLElement; arrow: HTMLElement } | null {
  const bubble = document.querySelector<HTMLElement>("[data-rail-tooltip] .nui-tooltip__bubble");
  const arrow = bubble?.querySelector<HTMLElement>(".nui-tooltip__arrow") ?? null;
  return bubble === null || arrow === null ? null : { bubble, arrow };
}

/**
 * The value of a token on the page's root.
 */
function token(name: string): string {
  const probe = document.createElement("span");
  probe.style.color = `var(--${name})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

/**
 * Hovering Select shows the reference whiteboard's bubble, left open for its picture: the `tooltip`
 * fill with its arrow toward the button, 32 tall, 14 px at weight 400, `chrome-gap` 8 from the
 * rail.
 */
export async function tooltipIsReferenceBubble(): Promise<void> {
  await railReady();
  const select = railButton("select");
  select.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
  await waitUntil(() => tooltipParts() !== null, "the tooltip");
  const parts = tooltipParts();
  if (parts === null) throw new StoryCheckError("the tooltip went before it was measured");
  const bubble = getComputedStyle(parts.bubble);
  expectEqual(bubble.backgroundColor, token("tooltip"), "the tooltip fill, dark in both themes");
  expectEqual(getComputedStyle(parts.arrow).backgroundColor, token("tooltip"), "an arrow");
  expectEqual(bubble.fontSize, "14px", "text-small");
  expectEqual(bubble.fontWeight, "400", "at weight 400");
  expectNear(parts.bubble.getBoundingClientRect().height, 32, 1, "32 tall");
  const rail = select.closest(".nui-tool-rail__tools")?.getBoundingClientRect();
  const gap = parts.bubble.getBoundingClientRect().left - (rail?.right ?? 0);
  expectNear(gap, 8, 1.5, "chrome-gap from the rail");
}

/**
 * The Sticky note flyout's colors: 50 px squares of the sticky's own color, three to a row, each
 * growing under the pointer by a transform over `duration-fast`.
 */
export async function stickySwatchesAreSquares(): Promise<void> {
  await railReady();
  await waitUntil(
    () => document.querySelector(".nui-tool-flyout__swatch") !== null,
    "the sticky's colors",
  );
  const swatches = [...document.querySelectorAll<HTMLElement>(".nui-tool-flyout__swatch")];
  const [first] = swatches;
  if (first === undefined) throw new StoryCheckError("no swatch");
  // The flyout enters at a scale of 0.96, so the swatch is measured once the enter has ended.
  const flyout = first.closest<HTMLElement>(".nui-tool-flyout");
  if (flyout !== null) await flyoutHasEntered(flyout);
  const box = first.getBoundingClientRect();
  expectNear(box.width, 50, 0.5, "50 wide");
  expectNear(box.height, 50, 0.5, "50 tall");
  expectEqual(
    getComputedStyle(first).borderTopLeftRadius,
    "0px",
    "square, as the paper is (ADR-0461)",
  );
  const tops = new Set(swatches.slice(0, 4).map((swatch) => swatch.getBoundingClientRect().top));
  expectEqual(tops.size, 2, "two to a row");
  const motion = getComputedStyle(first);
  expectTrue(motion.transitionProperty.includes("transform"), "it grows under the pointer");
  flyoutRowsShowWholeLabels();
}

/**
 * Every row of the open flyout shows its whole label: none is cut with an ellipsis, so a row laid
 * out for a narrow flyout never reads "Bulk ..." (#2315). The row's full name is read from its
 * text, which stays whole in the page whatever is drawn.
 */
export function flyoutRowsShowWholeLabels(): void {
  const labels = [...document.querySelectorAll<HTMLElement>(".nui-tool-flyout__row-label")];
  expectTrue(labels.length > 0, "the flyout has rows");
  for (const label of labels) {
    expectTrue(
      label.scrollWidth <= label.clientWidth + 1,
      `${
        label.textContent ?? "a row"
      } is whole, not cut off (${label.scrollWidth} in ${label.clientWidth})`,
    );
  }
}

/**
 * Each swatch of the open Sticky note flyout carries its color's name in a bubble above it, hidden
 * at rest, with no native title and the flyout not clipping it; the bubble reads the color's name
 * as the swatch is named.
 */
export async function swatchNamesItsColor(): Promise<void> {
  await railReady();
  await waitUntil(
    () => document.querySelector(".nui-tool-flyout__swatch-cell") !== null,
    "the sticky's colors",
  );
  const cells = [...document.querySelectorAll<HTMLElement>(".nui-tool-flyout__swatch-cell")];
  expectTrue(cells.length > 0, "swatches");
  for (const cell of cells) {
    const tip = cell.querySelector<HTMLElement>(".nui-tool-flyout__swatch-tip");
    if (tip === null) throw new StoryCheckError("a bubble in every swatch");
    expectEqual(tip.textContent, cell.getAttribute("aria-label"), "the bubble names the color");
    expectEqual(getComputedStyle(tip).visibility, "hidden", "hidden at rest");
    // A flyout that fits is not cut to the window, so its bubbles are drawn (#3204).
    expectTrue(
      getComputedStyle(tip).display !== "none",
      "the bubble is drawn when the flyout fits",
    );
    expectEqual(cell.hasAttribute("title"), false, "no native title");
  }
  const flyout = cells[0]?.closest<HTMLElement>(".nui-tool-flyout");
  expectEqual(flyout?.style.maxHeight ?? "", "", "a flyout that fits is not cut to the window");
  expectEqual(
    flyout === null || flyout === undefined ? "" : getComputedStyle(flyout).overflowX,
    "visible",
    "not clipped",
  );
}

/**
 * The sticky slot draws no chip in its corner, whatever color is chosen: the reference whiteboard's
 * button has no color dot (parity/rail/sticky.md), so the colors live in the flyout.
 */
export async function stickyChipSitsInTheCorner(): Promise<void> {
  await railReady();
  useBoardStore.getState().chooseVariant("sticky", "pink-l");
  await animationFrames(3);
  const chip = getComputedStyle(railButton("sticky"), "::after");
  expectEqual(chip.content, "none", "no chip on the sticky slot");
}

/**
 * Unpinning the second tool shortens the rail, which stays centered and glides to its new place
 * over `duration-base` rather than jumping.
 */
export async function railGlidesWhenUnpinned(): Promise<void> {
  await railReady();
  const column = document.querySelector<HTMLElement>("[data-tool-rail]")
    ?.closest<HTMLElement>("[data-rail-column] > div") ?? null;
  if (column === null) throw new StoryCheckError("no rail column");
  const before = column.getBoundingClientRect().top;
  const ids = railButtons().map((button) => button.dataset["tool"] ?? "");
  const [, second] = ids;
  if (second === undefined) throw new StoryCheckError("a rail of one tool");
  useBoardStore.getState().setRailPinned(ids.filter((id) => id !== second && id !== ""));
  await waitUntil(
    () => !railButtons().some((button) => button.dataset["tool"] === second),
    "the second tool unpinned",
  );
  const glide = column.getAnimations().find((animation) =>
    animation.effect?.getTiming().duration === 200
  );
  expectTrue(glide !== undefined, "the column glides over duration-base");
  await waitUntil(() => column.getAnimations().length === 0, "the glide to end");
  expectTrue(
    column.getBoundingClientRect().top > before,
    "a shorter rail sits lower, still centered",
  );
}

/**
 * The tools island's one armed indicator, its `::before`.
 */
function armedIndicator(): CSSStyleDeclaration {
  const island = document.querySelector<HTMLElement>("[data-tool-rail] .nui-tool-rail__tools");
  if (island === null) throw new StoryCheckError("no tools island");
  return getComputedStyle(island, "::before");
}

/**
 * The armed tool is one indicator under the glyph (fiveStars 02): it sits on the armed button,
 * whose own fill is gone, and moves to the next armed tool over `duration-base` rather than two
 * fills cross fading; here from Select to the third slot.
 */
export async function armedToolSlides(): Promise<void> {
  await railReady();
  const island = document.querySelector<HTMLElement>("[data-tool-rail] .nui-tool-rail__tools");
  if (island === null) throw new StoryCheckError("no tools island");
  const placeOf = (slot: string) =>
    railButton(slot).getBoundingClientRect().top - island.getBoundingClientRect().top;
  await waitUntil(
    () => Math.abs(Number.parseFloat(armedIndicator().top) - placeOf("select")) < 1,
    "the indicator on Select",
  );
  expectEqual(armedIndicator().transitionDuration.split(",")[0]?.trim(), "0.2s", "it glides");
  expectEqual(
    getComputedStyle(railButton("select")).backgroundColor,
    "rgba(0, 0, 0, 0)",
    "the armed button draws no fill of its own",
  );
  // The third slot, two below Select, so the indicator travels.
  const next = railButtons()[2]?.dataset["tool"];
  if (next === undefined) throw new StoryCheckError("a rail of two tools");
  railButton(next).click();
  await waitUntil(
    () => Math.abs(Number.parseFloat(armedIndicator().top) - placeOf(next)) < 1,
    "the indicator slid to the third slot",
  );
  expectEqual(railButton(next).getAttribute("aria-pressed"), "true", "the third slot is armed");
}
