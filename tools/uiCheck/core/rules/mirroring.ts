/**
 * @module
 * A layout that does not mirror in a right to left language (taxonomy class RTL, pitfall P11),
 * found by comparing the same page drawn left to right and right to left. `not-mirrored` reports:
 *
 * - a row whose parts keep their left to right order in the mirrored page (a physical `left` or
 *   `margin-left` placed them, or a flex row reversed by hand);
 * - a part placed absolutely or fixed that stays on the same side of its parent (a `left: 0`
 *   where `inset-inline-start: 0` was meant).
 *
 * Parts whose direction is left to right in the mirrored page on purpose (numbers, code, a
 * canvas) are left out.
 *
 * Off by default: right-to-left is not supported until the Right-to-left languages milestone (not scheduled) (ADR-0577), so a run draws the mirrored
 * variant only when `--variants` names it.
 */
import { type ElementRecord, type PageSnapshot, styleOf } from "../snapshot.ts";
import { type Finding, type FindingPlace, labelOf } from "../findings.ts";
import { checkedElements, isVisible, reportFor, type SnapshotRule } from "./rule.ts";

/**
 * Whether two boxes sit in one row: their vertical spans overlap over half the shorter one.
 */
function sameRow(left: ElementRecord, right: ElementRecord): boolean {
  const top = Math.max(left.rect.y, right.rect.y);
  const bottom = Math.min(left.rect.y + left.rect.h, right.rect.y + right.rect.h);
  return bottom - top > Math.min(left.rect.h, right.rect.h) / 2;
}

/**
 * The children of each parent that lie in the normal flow and are visible, by parent index.
 */
function flowChildren(snapshot: PageSnapshot) {
  const children = new Map<number, ElementRecord[]>();
  for (const element of checkedElements(snapshot)) {
    if (!isVisible(element) || ["absolute", "fixed"].includes(styleOf(element, "position"))) {
      continue;
    }
    children.set(element.parent, [...(children.get(element.parent) ?? []), element]);
  }
  return children;
}

/**
 * The paths of a row's parts from left to right, or null when the parts are not one row.
 */
function rowOrder(parts: readonly ElementRecord[]): string[] | null {
  if (parts.length < 2) return null;
  const first = parts[0];
  if (first === undefined || !parts.every((part) => sameRow(first, part))) return null;
  const ordered = [...parts].sort((left, right) => left.rect.x - right.rect.x);
  for (let i = 1; i < ordered.length; i++) {
    const before = ordered[i - 1], after = ordered[i];
    if (before === undefined || after === undefined) return null;
    if (after.rect.x - before.rect.x < 2) return null;
  }
  return ordered.map((part) => part.path);
}

/**
 * Rows that keep their order in the mirrored page.
 */
function unmirroredRows(
  leftToRight: PageSnapshot,
  rightToLeft: PageSnapshot,
  place: FindingPlace,
): Finding[] {
  const mirroredByPath = new Map(rightToLeft.elements.map((element) => [element.path, element]));
  const mirroredChildren = flowChildren(rightToLeft);
  const findings: Finding[] = [];
  for (const [parentIndex, parts] of flowChildren(leftToRight)) {
    const parent = leftToRight.elements[parentIndex];
    const order = rowOrder(parts);
    if (parent === undefined || order === null) continue;
    const twin = mirroredByPath.get(parent.path);
    if (twin === undefined || styleOf(twin, "direction") === "ltr") continue;
    const mirroredOrder = rowOrder(mirroredChildren.get(twin.index) ?? []);
    if (mirroredOrder === null || mirroredOrder.length !== order.length) continue;
    if (mirroredOrder.join("\n") !== order.join("\n")) continue;
    findings.push(reportFor(NOT_MIRRORED, parent, place, {
      message: `${labelOf(parent)} keeps its left to right order in the mirrored page`,
      hint: "lay the row out with flex or grid in the page's direction and logical edges " +
        "(margin-inline-start, padding-inline-end), never left and right",
    }));
  }
  return findings;
}

/**
 * Where a box's center sits across its parent, from 0 at the left edge to 1 at the right.
 */
function sideIn(element: ElementRecord, parent: ElementRecord): number {
  if (parent.rect.w <= 0) return 0.5;
  return (element.rect.x + element.rect.w / 2 - parent.rect.x) / parent.rect.w;
}

/**
 * Parts placed absolutely or fixed that stay on the same side of their parent.
 */
function unmirroredPlaced(
  leftToRight: PageSnapshot,
  rightToLeft: PageSnapshot,
  place: FindingPlace,
): Finding[] {
  const mirroredByPath = new Map(rightToLeft.elements.map((element) => [element.path, element]));
  const findings: Finding[] = [];
  for (const element of checkedElements(leftToRight)) {
    if (!["absolute", "fixed"].includes(styleOf(element, "position")) || !isVisible(element)) {
      continue;
    }
    const parent = leftToRight.elements[element.parent];
    const twin = mirroredByPath.get(element.path);
    const twinParent = twin === undefined ? undefined : rightToLeft.elements[twin.parent];
    if (parent === undefined || twin === undefined || twinParent === undefined) continue;
    if (styleOf(twin, "direction") === "ltr") continue;
    const side = sideIn(element, parent), mirroredSide = sideIn(twin, twinParent);
    if (Math.abs(side - 0.5) <= 0.15 || Math.abs(mirroredSide - (1 - side)) <= 0.15) continue;
    findings.push(reportFor(NOT_MIRRORED, element, place, {
      message: `${labelOf(element)} stays on the same side of its parent in the mirrored page`,
      hint: "place it with inset-inline-start or inset-inline-end, never left or right",
    }));
  }
  return findings;
}

/**
 * The mirroring findings for one page drawn in both directions.
 */
export function checkMirroring(
  leftToRight: PageSnapshot,
  rightToLeft: PageSnapshot,
  place: FindingPlace,
): Finding[] {
  if (rightToLeft.direction !== "rtl") return [];
  return [
    ...unmirroredRows(leftToRight, rightToLeft, place),
    ...unmirroredPlaced(leftToRight, rightToLeft, place),
  ];
}

/**
 * A layout that keeps its left to right shape in the mirrored page. It compares two snapshots,
 * so the engine calls `checkMirroring` and this entry only names the rule.
 */
export const NOT_MIRRORED: SnapshotRule = {
  id: "not-mirrored",
  category: "mirroring",
  severity: "error",
  description: "A row or a placed part keeps its left to right layout in the mirrored page.",
  check: () => [],
};
