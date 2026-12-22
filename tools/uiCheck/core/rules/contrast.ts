/**
 * @module
 * Text a person cannot read against what is behind it (taxonomy class CON, pitfall P28),
 * `low-contrast`: the text's color is laid over the backgrounds of its element and ancestors,
 * from the nearest opaque one up, and the WCAG 2 ratio is compared with the configuration's
 * least for its size. A background picture or gradient makes the ground unknown, and such text is
 * not judged; nor is the text of a disabled control, which WCAG exempts.
 */
import { composite, contrastRatio, parseColor, type RgbaColor } from "../color.ts";
import {
  ancestorsOf,
  type ElementRecord,
  type PageSnapshot,
  pixelsOf,
  styleOf,
} from "../snapshot.ts";
import { type Finding, type FindingPlace, labelOf } from "../findings.ts";
import type { CheckConfiguration } from "../config.ts";
import { checkedElements, isVisible, reportFor, rounded, type SnapshotRule } from "./rule.ts";

/**
 * The opaque color behind an element's text, or null when a picture or gradient makes it unknown
 * or nothing opaque is found.
 */
export function groundOf(snapshot: PageSnapshot, element: ElementRecord): RgbaColor | null {
  const layers: RgbaColor[] = [];
  for (const holder of [element, ...ancestorsOf(snapshot, element)]) {
    if (
      styleOf(holder, "backgroundImage") !== "none" && styleOf(holder, "backgroundImage") !== ""
    ) {
      return null;
    }
    const color = parseColor(styleOf(holder, "backgroundColor"));
    if (color === null) return null;
    if (color.alpha > 0) layers.push(color);
    if (color.alpha >= 1) break;
  }
  const bottom = layers.pop();
  if (bottom === undefined || bottom.alpha < 1) return null;
  return layers.reduceRight((under, over) => composite(over, under), bottom);
}

/**
 * Whether text of this size and weight counts as large in WCAG (24px, or 18.66px bold).
 */
function isLargeText(element: ElementRecord): boolean {
  const size = pixelsOf(styleOf(element, "fontSize")) ?? 16;
  const weight = Number(styleOf(element, "fontWeight")) || 400;
  return size >= 24 || (size >= 18.66 && weight >= 700);
}

/**
 * Whether the element or one of its three nearest ancestors is a disabled control.
 */
function isDisabledText(snapshot: PageSnapshot, element: ElementRecord): boolean {
  return [element, ...ancestorsOf(snapshot, element).slice(0, 3)]
    .some((holder) => holder.disabled !== "none");
}

/**
 * Texts under the least contrast for their size.
 */
function checkContrast(
  snapshot: PageSnapshot,
  place: FindingPlace,
  configuration: CheckConfiguration,
): Finding[] {
  const findings: Finding[] = [];
  for (const element of checkedElements(snapshot)) {
    if (element.ownText === "" || !isVisible(element) || isDisabledText(snapshot, element)) {
      continue;
    }
    const color = parseColor(styleOf(element, "color"));
    const ground = groundOf(snapshot, element);
    if (color === null || ground === null) continue;
    const ratio = contrastRatio(color, ground);
    const least = isLargeText(element) ? configuration.contrastLarge : configuration.contrastText;
    if (ratio >= least) continue;
    findings.push(reportFor(LOW_CONTRAST, element, place, {
      message: `${labelOf(element)} has contrast ${rounded(ratio)} to 1, under ${least}`,
      hint: "use the design system's foreground token for this ground (muted text tokens are " +
        "made to pass on their own grounds only)",
    }));
  }
  return findings;
}

/**
 * Text under the least contrast for its size.
 */
export const LOW_CONTRAST: SnapshotRule = {
  id: "low-contrast",
  category: "contrast",
  severity: "error",
  description: "Text is under the least WCAG contrast for its size.",
  check: checkContrast,
};
