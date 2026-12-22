/// <reference lib="dom" />
/**
 * @module
 * Content landing in a skeleton moves nothing (#3450, design specification 4.11.4): for each
 * skeleton and content pair that exists (a board link card's picture, a link card's picture, a Home
 * card's picture, a panel's rows), the rectangle of the card and of the box the skeleton holds is
 * read while the skeleton shows and again once the content has landed and the skeleton has left, and
 * a rectangle that differs by more than a hundredth of a pixel fails. Run in both themes by the
 * story runner, and again under reduced motion, where the content lands in one frame.
 */
import { DURATION } from "@notorious/ui/motion";
import { expectDefined, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { type Rectangle, rectangleOf, SHIFT_TOLERANCE, shiftBetween } from "./rectangleShift.ts";
import { animationFrames } from "./gestures.ts";
import { LANDED_EVENT } from "./layoutShiftStory.tsx";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * One pair: its name, the boxes that must hold their place (found again after the content has
 * landed, so a box that leaves with the skeleton is named by its parent), and what shows while the
 * skeleton is drawn and once the content is in.
 */
interface PairCheck {
  readonly name: string;
  readonly boxes: readonly string[];
  readonly skeleton: string;
  readonly content: string;
}

/**
 * The pairs of the story. Each box is a selector inside the pair's own element.
 */
const PAIRS: readonly PairCheck[] = [
  {
    name: "board link",
    boxes: ["*", "[data-link-skeleton], svg[data-link-preview]"],
    skeleton: "[data-link-skeleton]",
    content: "svg[data-link-preview='tiles']",
  },
  {
    name: "link card",
    boxes: ["*", "[data-link-picture]"],
    skeleton: "[data-link-picture='loading']",
    content: "[data-link-picture='ready']",
  },
  {
    name: "image",
    boxes: ["*", "[data-image-card]"],
    skeleton: "[data-image-card][data-state='loading']",
    content: "[data-image-card][data-state='ready'] img",
  },
  {
    name: "home card",
    boxes: ["*", ".nui-board-card__preview"],
    skeleton: "[data-card-preview='skeleton']",
    content: "[data-picture-shown]",
  },
  {
    name: "panel rows",
    boxes: ["*", "[data-loading-region]"],
    skeleton: "[data-region-skeleton]",
    content: "[data-region-content]",
  },
];

/**
 * The pair's element in the story.
 */
function pairElement(name: string): HTMLElement {
  return expectDefined(
    document.querySelector<HTMLElement>(`[data-shift-pair='${name}']`) ??
      undefined,
    `the ${name} pair`,
  );
}

/**
 * The rectangles of a pair's boxes, in the order named.
 */
function rectangles(check: PairCheck): Rectangle[] {
  const pair = pairElement(check.name);
  return check.boxes.map((selector) => {
    const found = selector === "*" ? pair.firstElementChild : pair.querySelector(selector);
    return rectangleOf(
      expectDefined(found ?? undefined, `${check.name}: ${selector}`),
    );
  });
}

/**
 * Whether the pair shows `selector` now.
 */
function shows(name: string, selector: string): boolean {
  return pairElement(name).querySelector(selector) !== null;
}

/**
 * Reads every pair with its skeleton showing, lands the content, waits until the skeleton has gone
 * and the content is in, reads again, and fails on any rectangle that moved.
 */
async function landsWithoutMoving(): Promise<void> {
  // The panel's skeleton is drawn only after `duration-fast` of waiting.
  await waitUntil(
    () => PAIRS.every((check) => shows(check.name, check.skeleton)),
    "every skeleton drawn",
  );
  await animationFrames(3);
  const before = PAIRS.map(rectangles);
  globalThis.dispatchEvent(new Event(LANDED_EVENT));
  for (const check of PAIRS) {
    await waitUntil(
      () => shows(check.name, check.content) && !shows(check.name, check.skeleton),
      `the ${check.name} content landed and its skeleton gone`,
    );
  }
  // The cross fade ends and the skeleton leaves, over `duration-swap`.
  await animationFrames(Math.ceil(DURATION["duration-swap"] / 16) + 6);
  PAIRS.forEach((check, index) => {
    const after = rectangles(check);
    check.boxes.forEach((selector, box) => {
      const shift = shiftBetween(
        expectDefined(before[index]?.[box], "a rectangle before"),
        expectDefined(after[box], "a rectangle after"),
      );
      expectTrue(
        shift <= SHIFT_TOLERANCE,
        `${check.name} ${selector} moved by ${shift} px when its content landed`,
      );
    });
  });
}

/**
 * Every pair's rectangles are the same before and after its content lands.
 */
export async function contentLandsWithoutMoving(): Promise<void> {
  await landsWithoutMoving();
}

/**
 * The same, with motion reduced: the content lands in one frame and nothing moves.
 */
export async function contentLandsWithoutMovingReduced(): Promise<void> {
  await withReducedMotion(landsWithoutMoving);
}
