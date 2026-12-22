/// <reference lib="dom" />
/**
 * @module
 * The clipped text check (#3132, pitfall P2): no text is cut by its own box. An element that holds
 * text and hides its overflow (`overflow` hidden or clip, or `text-overflow: ellipsis`) fails when
 * its content is wider or taller than its box, unless it names the full text in a tooltip (`title`
 * or `data-tip`) or is a deliberate cut. An element that shows its overflow fails when its text
 * spills past its box. A deliberate cut is the block header's title, which stops at
 * `block-header-title-max` (`data-header-title`, set on the canvas header's title in
 * `packages/canvas/src/nameLabels.ts` and on the app's header field in `boardHeader.tsx`), or any element with `data-clip-reason` saying
 * why. Text drawn for a screen reader alone, in a clipped box of 1 by 1 pixels, is not text a
 * person reads and is skipped, and so is text inside such a box. A box trimmed to the glyphs
 * (`text-box-trim`) is judged on its width alone. The rule reads measured elements,
 * so it is tested on data.
 */

/**
 * One element that holds text, as the rule reads it.
 */
export interface MeasuredText {
  readonly path: string;
  /**
   * Whether the element hides what does not fit: `overflow` hidden or clip, or an ellipsis.
   */
  readonly hidesOverflow: boolean;
  /**
   * Whether the element scrolls its own overflow (`overflow` auto or scroll): its text is reached
   * by scrolling, so it is neither cut nor spilling.
   */
  readonly scrollsItself: boolean;
  /**
   * Whether the box is trimmed to the glyphs (`text-box-trim` is not `none`): the box is the cap
   * height on purpose, so the line the text sits in is taller than the box and its height says
   * nothing about a cut. The width still counts.
   */
  readonly trimsLines?: boolean;
  readonly scrollWidth: number;
  readonly clientWidth: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  /**
   * Whether the element carries the full text in a tooltip.
   */
  readonly hasTooltip: boolean;
  /**
   * Why the cut is deliberate, from `data-clip-reason`, or null; a header title is `"header title"`.
   */
  readonly reason: string | null;
}

/**
 * The rounding allowed before content counts as wider than its box, in pixels.
 */
export const CLIP_TOLERANCE = 1;

/**
 * The sentences that name each element whose text is cut or spills.
 */
export function textClippedProblems(texts: readonly MeasuredText[]): string[] {
  const problems: string[] = [];
  for (const text of texts) {
    if (text.scrollsItself) continue;
    if (text.reason !== null && text.reason.trim() !== "") continue;
    // The screen-reader-only pattern draws text in a 1 by 1 clipped box on purpose: it is not
    // text a person is meant to see, so there is nothing to cut.
    if (text.hidesOverflow && text.clientWidth <= 1 && text.clientHeight <= 1) continue;
    const wide = text.scrollWidth > text.clientWidth + CLIP_TOLERANCE;
    const tall = text.trimsLines !== true &&
      text.scrollHeight > text.clientHeight + CLIP_TOLERANCE;
    if (!wide && !tall) continue;
    const size =
      `${text.scrollWidth} by ${text.scrollHeight} in ${text.clientWidth} by ${text.clientHeight}`;
    if (!text.hidesOverflow) {
      problems.push(
        `${text.path} lets its text spill past its box (${size}); give it room or let it wrap`,
      );
    } else if (!text.hasTooltip) {
      problems.push(
        `${text.path} cuts its text (${size}) and has no title or data-tip with the full text; ` +
          "let it wrap, or name the full text, or add data-clip-reason saying why",
      );
    }
  }
  return problems;
}

/**
 * Where an element is, as short text.
 */
function pathOf(element: Element): string {
  const own = nameOf(element);
  // An element with no name of its own is found by the nearest ancestor that has one.
  if (own.includes(" ") || element.parentElement === null) return own;
  for (let up: Element | null = element.parentElement; up !== null; up = up.parentElement) {
    const named = nameOf(up);
    if (named.includes(" ")) return `${own} in ${named}`;
  }
  return own;
}

/**
 * An element's tag with the attributes that name it.
 */
function nameOf(element: Element): string {
  const names = ["id", "role", "aria-label", "data-slot", "data-control", "class"];
  const named = names.flatMap((name) => {
    const value = element.getAttribute(name);
    return value === null || value === "" ? [] : [`${name}="${value.slice(0, 40)}"`];
  });
  return `<${element.localName}${named.length === 0 ? "" : " "}${named.join(" ")}>`;
}

/**
 * Whether an element holds words of its own: a child text node with a letter in it.
 */
function holdsText(element: Element): boolean {
  return [...element.childNodes].some((child) =>
    child.nodeType === 3 && /\S/.test(child.textContent ?? "")
  );
}

/**
 * The reason an element's cut is deliberate: its `data-clip-reason`, or the block header title.
 */
function reasonOf(element: Element): string | null {
  if (element.hasAttribute("data-header-title")) return "header title";
  return element.getAttribute("data-clip-reason");
}

/**
 * Whether a style trims the line boxes of its text to the glyphs (`text-box-trim` names a trim),
 * read from the property by name, since the browser may not type it.
 */
function trimsLines(style: CSSStyleDeclaration): boolean {
  const trim = style.getPropertyValue("text-box-trim").trim();
  return trim !== "" && trim !== "none";
}

/**
 * Whether an element sits inside a box drawn for a screen reader alone: a clipped ancestor of 1 by
 * 1 pixels, the pattern the `sr-only` class draws. What it holds is read aloud, never seen.
 */
function insideScreenReaderOnly(element: Element): boolean {
  for (let ancestor = element.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
    if (ancestor.clientWidth > 1 || ancestor.clientHeight > 1) continue;
    const style = getComputedStyle(ancestor);
    if (["hidden", "clip"].includes(style.overflowX) && style.position === "absolute") return true;
  }
  return false;
}

/**
 * Every element under `root` that holds text in a box of its own and is drawn, measured.
 */
export function measureTexts(root: ParentNode = document): MeasuredText[] {
  // Read each element that has words of its own and a box, then how it treats what does not fit.
  const measured: MeasuredText[] = [];
  for (const element of root.querySelectorAll("*")) {
    if (!holdsText(element)) continue;
    const style = getComputedStyle(element);
    if (style.display === "inline" || style.display === "none" || style.visibility === "hidden") {
      continue;
    }
    if (element.clientWidth === 0 && element.clientHeight === 0) continue;
    if (insideScreenReaderOnly(element)) continue;
    const hides = ["hidden", "clip"].includes(style.overflowX) ||
      ["hidden", "clip"].includes(style.overflowY) || style.textOverflow === "ellipsis";
    measured.push({
      path: pathOf(element),
      hidesOverflow: hides,
      scrollsItself: [style.overflowX, style.overflowY].some((value) =>
        value === "auto" || value === "scroll"
      ),
      trimsLines: trimsLines(style),
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      scrollHeight: element.scrollHeight,
      clientHeight: element.clientHeight,
      hasTooltip: element.hasAttribute("title") || element.hasAttribute("data-tip") ||
        element.closest("[data-tip]") !== null,
      reason: reasonOf(element),
    });
  }
  return measured;
}
