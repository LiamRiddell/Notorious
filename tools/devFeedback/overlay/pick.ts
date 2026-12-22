/// <reference lib="dom" />
/**
 * @module
 * What the overlay does at a pick: takes the comment's capture of what is under the pointer (a page
 * element, or the item the board draws there) with the picture of it started (ADR-0620, ADR-0621).
 * The overlay's panel keeps this call here so it stays one purpose.
 */
import type { FeedbackCapture } from "../schema.ts";
import { captureAt } from "./canvasItems.ts";
import { startPicture } from "./pictures.ts";

/**
 * The elements a person points at but does not mean: the label inside a button, an icon, a run of
 * bold words. A pick that lands on one of these means the control or the component around it.
 */
const PARTS: ReadonlySet<string> = new Set([
  "span",
  "svg",
  "path",
  "use",
  "g",
  "circle",
  "rect",
  "line",
  "polyline",
  "polygon",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "small",
  "sub",
  "sup",
  "mark",
  "abbr",
  "kbd",
  "img",
]);

/**
 * What a person can press, type in or choose, by tag or by role.
 */
const CONTROLS =
  'button, a[href], summary, input, select, textarea, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="switch"], [role="checkbox"], [role="radio"], [role="slider"], [role="combobox"]';

/**
 * The element a pick means when the pointer is over `target`: a part of a control (its label, its
 * icon) means the control, a part of a kit component means the component's root, and anything else
 * means itself. A heading inside a link stays the heading, since only a part of a control is taken
 * for the control. It never crosses out of a shadow tree, so the overlay's own parts are not
 * reached from the page's.
 */
export function pickableOf<Found extends PickTarget<Found>>(target: Found): Found {
  if (!PARTS.has(target.tagName.toLowerCase())) return target;
  return target.closest(CONTROLS) ?? target.closest("[data-slot]") ?? target;
}

/**
 * The part of an element that picking reads: its tag and its nearest ancestor for a selector.
 */
export interface PickTarget<Found> {
  readonly tagName: string;
  closest(selector: string): Found | null;
}

/**
 * The capture of a click on `target`, with its picture started so a comment sent later carries it.
 */
export function pickAt(
  page: Document,
  target: Element,
  click: { readonly clientX: number; readonly clientY: number },
): FeedbackCapture {
  const capture = captureAt(page, target, click, "");
  startPicture(page, target, capture);
  return capture;
}
