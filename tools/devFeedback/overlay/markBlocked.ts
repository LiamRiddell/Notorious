/// <reference lib="dom" />
/**
 * @module
 * What the picked element's name tag must keep off: the thread pins drawn near the element and the
 * page's own text. The tag tries above, below and beside the element and takes the first place these
 * do not cover; `tagPlace` makes the choice, this file answers whether a place is busy.
 */
import { FEEDBACK_MARKER } from "../marker.ts";
import type { EdgeBox } from "./designModel.ts";
import type { DesignMark } from "./designState.ts";

/**
 * How many points across and down a candidate place is sampled at to find the page's text under it.
 */
const SAMPLES = { across: 5, down: 3 } as const;

/**
 * Whether two boxes share any area.
 */
function overlaps(one: EdgeBox, other: EdgeBox): boolean {
  return one.left < other.right && other.left < one.right && one.top < other.bottom &&
    other.top < one.bottom;
}

/**
 * Whether the text of `element` itself (its own text nodes, not its children's) is drawn inside `area`.
 */
function ownTextIn(document: Document, element: Element, area: EdgeBox): boolean {
  for (const node of element.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || (node.textContent ?? "").trim() === "") continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (
        overlaps(area, { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Whether any text of the page is drawn inside `area`, found by sampling points of it.
 */
function pageTextIn(document: Document, area: EdgeBox): boolean {
  const seen = new Set<Element>();
  for (let across = 0; across < SAMPLES.across; across++) {
    for (let down = 0; down < SAMPLES.down; down++) {
      const x = area.left + ((area.right - area.left) * (across + 0.5)) / SAMPLES.across;
      const y = area.top + ((area.bottom - area.top) * (down + 0.5)) / SAMPLES.down;
      const element = document.elementFromPoint(x, y);
      if (element === null || element.id === FEEDBACK_MARKER || seen.has(element)) continue;
      seen.add(element);
      if (ownTextIn(document, element, area)) return true;
    }
  }
  return false;
}

/**
 * The mark with the check the name tag uses to keep off a pin and off the page's text; null stays null.
 */
export function blockedMark(
  mark: DesignMark | null,
  overlay: ShadowRoot,
  document: Document,
): DesignMark | null {
  if (mark === null) return null;
  const blocked = (area: EdgeBox): boolean =>
    Array.from(overlay.querySelectorAll(".pin")).some((pin) => {
      const rect = pin.getBoundingClientRect();
      return overlaps(area, {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      });
    }) || pageTextIn(document, area);
  return { ...mark, blocked };
}
