/// <reference lib="dom" />
/**
 * @module
 * The hit target check (#3141, pitfall P3, density.md): every visible interactive element is at
 * least `--hit-target-min` (24 px) on both sides, `--hit-target-touch` (40 px) in a story that says
 * it is the touch one, or says why not. The size is what a pointer can reach, so a small part that
 * extends its hit area with a `::before` (density.md section 4) passes: the reader asks the page
 * which element answers at the two far points of the target size. Allowed without a reason: an
 * inline text link, and a native control a label holds that is drawn 1 px to be read aloud only.
 * Anything else carries `data-hit-target-reason` naming why it is smaller (the drawn resize edge,
 * which hit tests wider than it shows). The rule reads measured targets, so it is tested on data.
 */

/**
 * One interactive element as the rule reads it.
 */
export interface MeasuredTarget {
  readonly path: string;
  /**
   * What a pointer can reach across and down, in CSS pixels.
   */
  readonly width: number;
  readonly height: number;
  /**
   * An anchor drawn inline in a run of text.
   */
  readonly inlineLink: boolean;
  /**
   * Why the element is smaller than the floor, from `data-hit-target-reason`, or null.
   */
  readonly reason: string | null;
}

/**
 * The size, in CSS pixels, of the kit's smallest pointer target (`--hit-target-min`).
 */
export const HIT_TARGET_MIN = 24;

/**
 * The size of the target of the touch story (`--hit-target-touch`).
 */
export const HIT_TARGET_TOUCH = 40;

/**
 * The elements the check measures: buttons, links, menu items, checkboxes, radios, switches and
 * tabs, native or by role.
 */
export const INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  '[role="button"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="tab"]',
  'input[type="checkbox"]',
  'input[type="radio"]',
].join(", ");

/**
 * The sentences that name each target smaller than `minimum` on a side, without a reason. A
 * target whose size is not a number is named too: a box that cannot be measured cannot be shown
 * to be large enough.
 */
export function hitTargetProblems(
  targets: readonly MeasuredTarget[],
  minimum: number = HIT_TARGET_MIN,
): string[] {
  const problems: string[] = [];
  for (const target of targets) {
    if (
      target.inlineLink ||
      (target.reason !== null && target.reason.trim() !== "")
    ) continue;
    const across = Number.isFinite(target.width) ? target.width : 0;
    const down = Number.isFinite(target.height) ? target.height : 0;
    if (across >= minimum - 0.01 && down >= minimum - 0.01) continue;
    problems.push(
      `${target.path} can be hit in ${round(across)} by ${round(down)} px, under the ` +
        `${minimum} px floor; draw it larger, extend its hit area with a ::before, or add ` +
        "data-hit-target-reason saying why not",
    );
  }
  return problems;
}

/**
 * A pixel size to one decimal, as a number.
 */
function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Whether the page answers `element` (or something inside it) at a point.
 */
function answersAt(element: Element, x: number, y: number): boolean {
  const hit = element.ownerDocument.elementFromPoint(x, y);
  return hit !== null && (hit === element || element.contains(hit));
}

/**
 * The size a pointer can hit along one axis: the box, or the target size when the page answers the
 * element at both far points of a target centered on the box (a `::before` extension).
 */
function reach(
  start: number,
  size: number,
  minimum: number,
  answers: (at: number) => boolean,
) {
  if (size >= minimum) return size;
  const center = start + size / 2;
  const far = minimum / 2 - 0.5;
  return answers(center - far) && answers(center + far) ? minimum : size;
}

/**
 * Where an element is, as short text.
 */
function pathOf(element: Element): string {
  const named = ["id", "role", "aria-label", "data-slot", "data-control"]
    .flatMap((name) => {
      const value = element.getAttribute(name);
      return value === null ? [] : [`${name}="${value.slice(0, 40)}"`];
    });
  return `<${element.localName}${named.length === 0 ? "" : " "}${named.join(" ")}>`;
}

/**
 * Whether an element is drawn: it has a box, is not hidden, and is not in a hidden subtree.
 */
function isDrawn(element: Element, box: DOMRect): boolean {
  if (box.width <= 0 || box.height <= 0) return false;
  const style = getComputedStyle(element);
  return style.visibility !== "hidden" && style.display !== "none" &&
    element.closest('[aria-hidden="true"], [inert]') === null;
}

/**
 * Whether an element is a native control drawn to be read aloud only: a box of 1 px or so.
 */
function isReadAloudOnly(box: DOMRect): boolean {
  return box.width <= 2 && box.height <= 2;
}

/**
 * Every interactive element under `root` that is drawn, with what a pointer can hit of it.
 */
export function measureTargets(
  root: ParentNode = document,
  minimum: number = HIT_TARGET_MIN,
): MeasuredTarget[] {
  // Measure each drawn control, then ask the page what a pointer reaches of it.
  const targets: MeasuredTarget[] = [];
  for (const element of root.querySelectorAll(INTERACTIVE_SELECTOR)) {
    const box = element.getBoundingClientRect();
    if (!isDrawn(element, box) || isReadAloudOnly(box)) continue;
    const middleY = box.top + box.height / 2;
    const middleX = box.left + box.width / 2;
    targets.push({
      path: pathOf(element),
      width: reach(
        box.left,
        box.width,
        minimum,
        (x) => answersAt(element, x, middleY),
      ),
      height: reach(
        box.top,
        box.height,
        minimum,
        (y) => answersAt(element, middleX, y),
      ),
      inlineLink: element.localName === "a" &&
        getComputedStyle(element).display === "inline",
      reason: element.getAttribute("data-hit-target-reason"),
    });
  }
  return targets;
}

/**
 * The floor a story is held to: the touch size when the story's parameters say so, else the
 * minimum. Anything else in the parameters is the minimum.
 */
export function floorFor(parameters: unknown): number {
  if (typeof parameters !== "object" || parameters === null) {
    return HIT_TARGET_MIN;
  }
  const touch = Object.hasOwn(parameters, "hitTarget")
    ? Object.getOwnPropertyDescriptor(parameters, "hitTarget")?.value
    : undefined;
  return touch === "touch" ? HIT_TARGET_TOUCH : HIT_TARGET_MIN;
}
