/**
 * @module
 * Parts drawn where a person cannot see or reach them (taxonomy classes OVL and WIN, pitfalls P5
 * to P10):
 *
 * - `covered`: another element is drawn over a control or a text, found by asking the page what is
 *   drawn at points inside it (a transient menu or tooltip a story opens on purpose is allowed);
 * - `text-overlaps`: two texts are laid out over each other;
 * - `content-clipped`: a control, picture or icon is partly cut by a parent that hides overflow;
 * - `outside-window`: a control or text is partly outside the window where the page cannot
 *   scroll to it;
 * - `page-scrolls-sideways`: the page is wider than the window.
 */
import {
  areaOf,
  type BoxRect,
  contains,
  describeBox,
  intersection,
  largestOverreach,
  overreach,
} from "../geometry.ts";
import {
  ancestorsOf,
  type ElementRecord,
  isWithin,
  type PageSnapshot,
  styleOf,
} from "../snapshot.ts";
import { type Finding, type FindingPlace, labelOf } from "../findings.ts";
import { clippingBox } from "./textFit.ts";
import { checkedElements, isVisible, reportFor, rounded, type SnapshotRule } from "./rule.ts";

/**
 * Whether an element is something a person reads or operates: a control, a text, a picture.
 */
function isContent(element: ElementRecord): boolean {
  return element.interactive || element.ownText !== "" || ["img", "svg", "video", "canvas"]
    .includes(element.tag);
}

/**
 * Controls and texts that another element covers over at least two of the five points.
 */
function checkCovered(
  snapshot: PageSnapshot,
  place: FindingPlace,
): Finding[] {
  return checkedElements(snapshot)
    .filter((element) => isVisible(element) && element.coveredShare >= 0.4)
    // A surface over a quarter of the window (a board, a page) lies under chrome by design.
    .filter((element) => areaOf(element.rect) <= snapshot.viewport.w * snapshot.viewport.h * 0.25)
    .map((element) =>
      reportFor(COVERED, element, place, {
        message: `${labelOf(element)} is ${Math.round(element.coveredShare * 100)}% covered by ` +
          `${element.coveredBy}`,
        hint: "give each layer its own room (reserve space, or place it from the shared layout) " +
          "instead of drawing it over another part",
      })
    );
}

/**
 * The part of an element's text a person can see: its laid out text box cut to every box that
 * hides or scrolls overflow, or null when none of it shows. A truncated name lays out its
 * whole text past its ellipsis; only the part before the cut can meet another text.
 */
export function shownTextOf(snapshot: PageSnapshot, element: ElementRecord): BoxRect | null {
  return element.textRect === null ? null : cutToClips(snapshot, element, element.textRect);
}

/**
 * Whether an element hides or scrolls the overflow of what it holds. An inline box takes no
 * overflow of its own (a `bdi` or a `span` set to `overflow: hidden` clips nothing), so it is no
 * clip, and the box that does clip is further out.
 */
function clipsOverflow(holder: ElementRecord): boolean {
  if (styleOf(holder, "display") === "inline") return false;
  return ["overflowX", "overflowY"].some((property) =>
    ["hidden", "clip", "auto", "scroll"].includes(styleOf(holder, property))
  );
}

/**
 * `box` cut to the element's own box and every box further out that hides or scrolls overflow, or
 * null when nothing of it shows. A row of a scrolled list that sticks out past the list shows only
 * the part inside it, and a name laid out past its ellipsis only the part before the cut (#3602).
 */
export function cutToClips(
  snapshot: PageSnapshot,
  element: ElementRecord,
  box: BoxRect,
): BoxRect | null {
  let shown: BoxRect | null = box;
  for (const holder of [element, ...ancestorsOf(snapshot, element)]) {
    if (shown === null) break;
    if (clipsOverflow(holder)) shown = intersection(holder.rect, shown);
  }
  return shown;
}

/**
 * Pairs of texts whose shown boxes share more than a fifth of the smaller one.
 */
function checkTextOverlaps(
  snapshot: PageSnapshot,
  place: FindingPlace,
): Finding[] {
  const texts = checkedElements(snapshot)
    .filter((element) => isVisible(element))
    .flatMap((element) => {
      const shown = shownTextOf(snapshot, element);
      return shown === null ? [] : [{ element, shown }];
    })
    .sort((left, right) => left.shown.x - right.shown.x);
  const findings: Finding[] = [];
  for (let i = 0; i < texts.length; i++) {
    const first = texts[i];
    if (first === undefined) continue;
    for (let j = i + 1; j < texts.length; j++) {
      const second = texts[j];
      if (second === undefined) continue;
      // Sorted by left edge: once a text starts right of this one's end, none later can meet it.
      if (second.shown.x >= first.shown.x + first.shown.w) break;
      // A transient layer (a menu a story opens on purpose) is allowed over the page, but its
      // own texts are still held apart.
      if (first.element.transient !== second.element.transient) continue;
      const found = overlapOf(snapshot, first, second, place);
      if (found !== null) findings.push(found);
    }
  }
  return findings;
}

/**
 * The finding for two shown texts that share more than a fifth of the smaller one, or null.
 */
function overlapOf(
  snapshot: PageSnapshot,
  firstText: { element: ElementRecord; shown: BoxRect },
  secondText: { element: ElementRecord; shown: BoxRect },
  place: FindingPlace,
): Finding | null {
  const first = firstText.element, second = secondText.element;
  const shared = intersection(firstText.shown, secondText.shown);
  const smaller = Math.min(areaOf(firstText.shown), areaOf(secondText.shown));
  if (shared === null || areaOf(shared) <= smaller * 0.2) return null;
  if (isWithin(snapshot, first, second) || isWithin(snapshot, second, first)) return null;
  return reportFor(TEXT_OVERLAPS, second, place, {
    message: `${labelOf(second)} is drawn over ${labelOf(first)} (${describeBox(shared)})`,
    hint: "the two texts need their own rows or columns; check fixed heights, negative " +
      "margins and absolute positions",
  });
}

/**
 * Controls, pictures and icons partly cut by a parent that hides overflow and does not scroll.
 */
function checkContentClipped(
  snapshot: PageSnapshot,
  place: FindingPlace,
): Finding[] {
  const findings: Finding[] = [];
  for (const element of checkedElements(snapshot)) {
    if (!isContent(element) || element.textRect !== null && !element.interactive) continue;
    const parent = snapshot.elements[element.parent];
    const clip = parent === undefined ? null : clippingBox(snapshot, parent);
    if (clip === null || clip.scrolls || intersection(clip.box, element.rect) === null) continue;
    const reach = largestOverreach(overreach(clip.box, element.rect));
    if (reach <= 1) continue;
    findings.push(reportFor(CONTENT_CLIPPED, element, place, {
      message: `${labelOf(element)} is cut ${rounded(reach)}px by ${labelOf(clip.holder)}, ` +
        "which hides overflow",
      hint: "give the parent room for the whole part, or let the part lay out inside it; a " +
        "menu or popover belongs in the page's top layer, never inside an overflow: hidden box",
    }));
  }
  return findings;
}

/**
 * Whether a box is partly, not wholly, outside the window across, or down when the page cannot
 * scroll down.
 */
function partlyOutside(snapshot: PageSnapshot, box: BoxRect): number {
  const scrollsDown = snapshot.documentSize.h > snapshot.viewport.h + 1;
  const window = {
    x: 0,
    y: scrollsDown ? -1_000_000 : 0,
    w: snapshot.viewport.w,
    h: scrollsDown ? 2_000_000 : snapshot.viewport.h,
  };
  if (intersection(window, box) === null || contains(window, box, 1)) return 0;
  return largestOverreach(overreach(window, box));
}

/**
 * Controls and texts partly outside the window, and a page wider than the window.
 */
function checkOutsideWindow(
  snapshot: PageSnapshot,
  place: FindingPlace,
): Finding[] {
  const findings: Finding[] = [];
  if (snapshot.documentSize.w > snapshot.viewport.w + 1) {
    findings.push(reportFor(PAGE_SCROLLS_SIDEWAYS, { path: "document" }, place, {
      message: `the page is ${snapshot.documentSize.w}px wide in a ${snapshot.viewport.w}px window`,
      hint: "find the part with a fixed width or a long unbroken word and let it shrink or wrap",
    }));
  }
  for (const element of checkedElements(snapshot)) {
    if (!isContent(element) || element.rect.w <= 1 || element.rect.h <= 1) continue;
    // Only the part a person could see counts: a box that hides or scrolls overflow cuts the rest.
    const shown = cutToClips(snapshot, element, element.textRect ?? element.rect);
    if (shown === null) continue;
    const reach = partlyOutside(snapshot, shown);
    if (reach <= 1) continue;
    findings.push(reportFor(OUTSIDE_WINDOW, element, place, {
      message: `${labelOf(element)} reaches ${rounded(reach)}px past the window's edge`,
      hint: "keep it inside the window at the least window size: let the layout wrap or place " +
        "it through the design system's positioning, which flips and shifts at the edges",
    }));
  }
  return findings;
}

/**
 * A control or text another element is drawn over.
 */
export const COVERED: SnapshotRule = {
  id: "covered",
  category: "overlap",
  severity: "error",
  description: "Another element is drawn over a control or a text.",
  check: checkCovered,
};

/**
 * Two texts laid out over each other.
 */
export const TEXT_OVERLAPS: SnapshotRule = {
  id: "text-overlaps",
  category: "overlap",
  severity: "error",
  description: "Two texts are laid out over each other.",
  check: checkTextOverlaps,
};

/**
 * A control, picture or icon partly cut by a parent that hides overflow.
 */
export const CONTENT_CLIPPED: SnapshotRule = {
  id: "content-clipped",
  category: "window",
  severity: "error",
  description: "A control, picture or icon is partly cut by a parent that hides overflow.",
  check: checkContentClipped,
};

/**
 * A control or text partly outside the window.
 */
export const OUTSIDE_WINDOW: SnapshotRule = {
  id: "outside-window",
  category: "window",
  severity: "error",
  description: "A control or text is partly outside the window where the page cannot scroll.",
  check: checkOutsideWindow,
};

/**
 * A page wider than the window.
 */
export const PAGE_SCROLLS_SIDEWAYS: SnapshotRule = {
  id: "page-scrolls-sideways",
  category: "window",
  severity: "error",
  description: "The page is wider than the window.",
  check: () => [],
};
