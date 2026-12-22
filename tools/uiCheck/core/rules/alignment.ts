/**
 * @module
 * Parts that should line up and nearly do (taxonomy class ALN, pitfall P1's "1 to 4 px apart"). A
 * person sees a difference of one to three pixels as a mistake, while a deliberate indent is
 * larger, so both rules look only for near misses inside the configuration's `alignment` band:
 *
 * - `misaligned`: a text or control starts one to three pixels from an edge that at least two
 *   nearby parts share (within 160 pixels up or down);
 * - `uneven-gaps`: the gaps between the parts of a stack differ by one to three pixels.
 *
 * Icons and pictures are left out, since an icon's optical nudge moves it a pixel on purpose.
 */
import type { ElementRecord, PageSnapshot } from "../snapshot.ts";
import { styleOf } from "../snapshot.ts";
import { parseColor } from "../color.ts";
import { type Finding, type FindingPlace, labelOf } from "../findings.ts";
import type { CheckConfiguration } from "../config.ts";
import { checkedElements, isVisible, reportFor, rounded, type SnapshotRule } from "./rule.ts";

/**
 * The start edge of a part: where its text starts, or its box, from the side the page reads from.
 */
function startEdge(element: ElementRecord, mirrored: boolean): number {
  const box = element.textRect ?? element.rect;
  return mirrored ? -(box.x + box.w) : box.x;
}

/**
 * Whether a part draws a surface a person sees at rest: a fill, a border or a shadow. A control
 * with none (a row button, a link) is seen only through its text, whose own edge is compared.
 */
export function hasSurface(element: ElementRecord): boolean {
  const fill = parseColor(styleOf(element, "backgroundColor"));
  const border = ["borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth"]
    .some((property) => parseFloat(styleOf(element, property)) > 0);
  const shadow = !["", "none"].includes(styleOf(element, "boxShadow"));
  return (fill !== null && fill.alpha > 0) || border || shadow;
}

/**
 * The parts the alignment rules compare: visible texts, and controls that draw a surface, in the
 * normal flow.
 */
function alignedParts(snapshot: PageSnapshot): ElementRecord[] {
  return checkedElements(snapshot).filter((element) =>
    isVisible(element) && !element.transient &&
    (element.ownText !== "" || (element.interactive && hasSurface(element))) &&
    !["absolute", "fixed"].includes(styleOf(element, "position"))
  );
}

/**
 * Parts that start a near miss from an edge two or more nearby parts share.
 */
function checkMisaligned(
  snapshot: PageSnapshot,
  place: FindingPlace,
  configuration: CheckConfiguration,
): Finding[] {
  const { low, high } = configuration.alignment;
  const mirrored = snapshot.direction === "rtl";
  const parts = alignedParts(snapshot);
  const findings: Finding[] = [];
  // The design system's own parts are lined up in the kit; they count as neighbors only.
  for (const part of parts.filter((candidate) => !candidate.trusted)) {
    const edge = startEdge(part, mirrored);
    const near = parts.filter((other) =>
      other.index !== part.index && Math.abs(other.rect.y - part.rect.y) <= 160
    );
    const same = near.filter((other) => Math.abs(startEdge(other, mirrored) - edge) <= low).length;
    const missed = near.filter((other) => {
      const gap = Math.abs(startEdge(other, mirrored) - edge);
      return gap > low && gap <= high;
    });
    if (missed.length < 2 || missed.length <= same) continue;
    const gap = Math.abs(startEdge(missed[0] ?? part, mirrored) - edge);
    findings.push(reportFor(MISALIGNED, part, place, {
      message: `${labelOf(part)} starts ${rounded(gap)}px from the edge ${missed.length} nearby ` +
        "parts share",
      hint: "line it up with its neighbors: the same padding token on both, and no extra margin " +
        "or border on one",
    }));
  }
  return findings;
}

/**
 * Stacks whose gaps between parts differ by a near miss.
 */
function checkUnevenGaps(
  snapshot: PageSnapshot,
  place: FindingPlace,
  configuration: CheckConfiguration,
): Finding[] {
  const { low, high } = configuration.alignment;
  const findings: Finding[] = [];
  const children = new Map<number, ElementRecord[]>();
  for (const element of checkedElements(snapshot)) {
    if (!isVisible(element) || ["absolute", "fixed"].includes(styleOf(element, "position"))) {
      continue;
    }
    children.set(element.parent, [...(children.get(element.parent) ?? []), element]);
  }
  for (const [parentIndex, stack] of children) {
    const parent = snapshot.elements[parentIndex];
    if (parent === undefined || stack.length < 3) continue;
    const ordered = [...stack].sort((left, right) => left.rect.y - right.rect.y);
    const gaps: number[] = [];
    for (let i = 1; i < ordered.length; i++) {
      const above = ordered[i - 1], below = ordered[i];
      if (above === undefined || below === undefined) continue;
      // Only a column counts: each part starts below the last one ends.
      if (below.rect.y < above.rect.y + above.rect.h - 0.5) break;
      gaps.push(below.rect.y - (above.rect.y + above.rect.h));
    }
    if (gaps.length < 2 || gaps.length < ordered.length - 1) continue;
    const spread = Math.max(...gaps) - Math.min(...gaps);
    if (spread <= low || spread > high) continue;
    findings.push(reportFor(UNEVEN_GAPS, parent, place, {
      message: `${labelOf(parent)} stacks its parts with gaps of ` +
        `${gaps.map(rounded).join(", ")}px`,
      hint: "space a stack with one gap token on the parent instead of margins on the parts",
    }));
  }
  return findings;
}

/**
 * A text or control a near miss from an edge its neighbors share.
 */
export const MISALIGNED: SnapshotRule = {
  id: "misaligned",
  category: "alignment",
  severity: "error",
  description: "A text or control starts one to three pixels from an edge its neighbors share.",
  check: checkMisaligned,
};

/**
 * A stack whose gaps differ by a near miss.
 */
export const UNEVEN_GAPS: SnapshotRule = {
  id: "uneven-gaps",
  category: "alignment",
  severity: "error",
  description: "The gaps between the parts of a stack differ by one to three pixels.",
  check: checkUnevenGaps,
};
