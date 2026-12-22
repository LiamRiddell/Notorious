/**
 * @module
 * Text that does not fit (taxonomy class FIT, pitfall P2). The collector reads the box each
 * element's own text is laid out in, which the browser lays out at full length even when the box
 * cuts it, so a rule compares that box with the box that clips it:
 *
 * - `text-clipped`: the text reaches past a box that hides overflow, with no ellipsis, so words
 *   are cut mid letter or a line is missing;
 * - `text-truncated`: the text ends in an ellipsis but nothing shows it whole (no tooltip), or it
 *   is a control's own label, which the design never shortens;
 * - `text-spills`: the text runs out of its own block box over whatever is beside it.
 *
 * A field (`input`, `textarea`, `select`) scrolls its own text and is not judged, nor is a box
 * that scrolls.
 */
import { type BoxRect, describeBox, largestOverreach, overreach } from "../geometry.ts";
import {
  ancestorsOf,
  type ElementRecord,
  isWithin,
  type PageSnapshot,
  styleOf,
} from "../snapshot.ts";
import type { Finding, FindingPlace } from "../findings.ts";
import { labelOf } from "../findings.ts";
import { checkedElements, isVisible, reportFor, rounded, type SnapshotRule } from "./rule.ts";

const FIELDS = new Set(["input", "textarea", "select"]);
const HIDES = new Set(["hidden", "clip"]);
const SCROLLS = new Set(["auto", "scroll"]);

/**
 * The nearest box that hides the element's overflow: itself or an ancestor, with whether it
 * scrolls. Null when nothing clips it.
 */
export function clippingBox(
  snapshot: PageSnapshot,
  element: ElementRecord,
): { box: BoxRect; scrolls: boolean; holder: ElementRecord } | null {
  for (const holder of [element, ...ancestorsOf(snapshot, element)]) {
    const across = styleOf(holder, "overflowX"), down = styleOf(holder, "overflowY");
    const scrolls = SCROLLS.has(across) || SCROLLS.has(down);
    if (HIDES.has(across) || HIDES.has(down) || scrolls) {
      return { box: holder.rect, scrolls, holder };
    }
  }
  return null;
}

/**
 * Whether the element's text is a control's label: the element is a control, or sits close inside
 * one, and is the control's only text. A control that holds several texts is a row (a list item, a
 * card), whose name and details may truncate like any other text.
 */
export function isControlLabel(snapshot: PageSnapshot, element: ElementRecord): boolean {
  const control = element.interactive
    ? element
    : ancestorsOf(snapshot, element).slice(0, 3).find((parent) => parent.interactive);
  if (control === undefined) return false;
  const texts = snapshot.elements.filter((other) =>
    other.ownText !== "" && (other === control || isWithin(snapshot, other, control))
  );
  return texts.length <= 1;
}

/**
 * Whether the element's lines are clamped, by itself or by one of its two nearest ancestors (a
 * clamp is set on the block that holds the text).
 */
export function isClamped(snapshot: PageSnapshot, element: ElementRecord): boolean {
  return [element, ...ancestorsOf(snapshot, element).slice(0, 2)].some((holder) =>
    ["lineClamp", "webkitLineClamp"].some((property) =>
      !["none", ""].includes(styleOf(holder, property))
    )
  );
}

/**
 * The least share of a truncated text that must show for a tooltip to stand in for the rest.
 */
export const LEAST_SHOWN_SHARE = 0.5;

/**
 * The share of a text's laid out area that shows inside the element's own box: a long name cut
 * to its first word shows a small share, a clamp that hides a last few words a large one.
 */
export function shownShare(element: ElementRecord): number {
  const text = element.textRect;
  if (text === null || text.w <= 0 || text.h <= 0) return 1;
  const shownWidth = Math.min(element.rect.w, text.w),
    shownHeight = Math.min(element.rect.h, text.h);
  return Math.max(0, (shownWidth * shownHeight) / (text.w * text.h));
}

/**
 * Judges one element whose text reaches past the box that clips it.
 */
function judgeClipped(
  snapshot: PageSnapshot,
  element: ElementRecord,
  place: FindingPlace,
  reach: number,
): Finding | null {
  const ellipsis = styleOf(element, "textOverflow") === "ellipsis";
  // A clamp on a text that may not wrap shows one line cut mid-word, with no ellipsis.
  const clamped = isClamped(snapshot, element) && styleOf(element, "whiteSpace") !== "nowrap";
  const label = labelOf(element);
  if ((ellipsis || clamped) && isControlLabel(snapshot, element)) {
    return reportFor(TEXT_TRUNCATED, element, place, {
      message: `the control's label ${label} is cut short by ${rounded(reach)}px`,
      hint: "a control's label is never shortened: give the control room (no fixed width, " +
        "a minimum width that holds the longest translation) or move the action into More",
    });
  }
  if (ellipsis || clamped) {
    const shown = shownShare(element);
    if (shown < LEAST_SHOWN_SHARE) {
      return reportFor(TEXT_TRUNCATED, element, place, {
        message:
          `${label} is cut to ${Math.round(shown * 100)} percent of its words, so a tooltip ` +
          "cannot stand in for reading it",
        hint: "let the text wrap (two lines for a name), or give it the room; truncate only a " +
          "secondary text that keeps most of its words",
      });
    }
    if (element.hasTooltip) return null;
    return reportFor(TEXT_TRUNCATED, element, place, {
      message: `${label} ends in an ellipsis, ${rounded(reach)}px cut, with no tooltip`,
      hint: "show the whole text in a tooltip (the design system's tooltip attribute) or let it " +
        "wrap",
    });
  }
  // Neither an ellipsis nor a clamp: the text is cut by its box.
  return reportFor(TEXT_CLIPPED, element, place, {
    message: `${label} is cut by its box: ${rounded(reach)}px of text hidden ` +
      `(text ${describeBox(element.textRect ?? element.rect)} in ${describeBox(element.rect)})`,
    hint: "let the text wrap, remove the fixed width or height, or truncate on purpose with an " +
      "ellipsis and a tooltip",
  });
}

/**
 * The findings of the three text rules on one element.
 */
function fitOf(
  snapshot: PageSnapshot,
  element: ElementRecord,
  place: FindingPlace,
): Finding | null {
  const text = element.textRect;
  if (text === null || FIELDS.has(element.tag) || !isVisible(element)) return null;
  const clip = clippingBox(snapshot, element);
  if (clip !== null && !clip.scrolls) {
    const reach = overreach(clip.box, text);
    // Glyphs reach a pixel or two past a tight line box; only more than that is a cut.
    const cut = Math.max(reach.start, reach.end, reach.top - 2, reach.bottom - 2);
    if (cut > 1) return judgeClipped(snapshot, element, place, cut);
  }
  const display = styleOf(element, "display");
  if (display.startsWith("inline") && display !== "inline-block") return null;
  const spill = largestOverreach(overreach(element.rect, text));
  if (spill <= 2 || clip?.scrolls === true) return null;
  return reportFor(TEXT_SPILLS, element, place, {
    message: `${labelOf(element)} runs ${rounded(spill)}px out of its box`,
    hint: "let the text wrap inside its box (min-width: 0 on a flex child, overflow-wrap: " +
      "anywhere for long words) or give the box room",
  });
}

/**
 * Runs the text rules over a snapshot.
 */
function checkText(
  snapshot: PageSnapshot,
  place: FindingPlace,
): Finding[] {
  const findings: Finding[] = [];
  for (const element of checkedElements(snapshot)) {
    const found = fitOf(snapshot, element, place);
    if (found !== null) findings.push(found);
  }
  return findings;
}

/**
 * Text cut by a box that hides its overflow, with no ellipsis.
 */
export const TEXT_CLIPPED: SnapshotRule = {
  id: "text-clipped",
  category: "fit",
  severity: "error",
  description: "Text is cut by a box that hides overflow, with no ellipsis.",
  check: checkText,
};

/**
 * Text that ends in an ellipsis with no tooltip, or a control label shortened at all.
 */
export const TEXT_TRUNCATED: SnapshotRule = {
  id: "text-truncated",
  category: "fit",
  severity: "error",
  description: "Text ends in an ellipsis with no tooltip, or a control's label is shortened.",
  check: () => [],
};

/**
 * Text that runs out of its own block box.
 */
export const TEXT_SPILLS: SnapshotRule = {
  id: "text-spills",
  category: "fit",
  severity: "error",
  description: "Text runs out of its own box over what is beside it.",
  check: () => [],
};
