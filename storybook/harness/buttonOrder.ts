/// <reference lib="dom" />
/**
 * @module
 * The button order rule (#1281, density.md section 3): in a row of buttons the primary (a kit
 * Button drawn `default` or `destructive`) is the last, on the right, and a right-to-left page
 * mirrors the row, so there it is the last on the left. Storybook's preview checks every story's
 * rendered rows with it after the play, in both themes and in every language a story is drawn in,
 * the mirrored one included, and fails the story on a row whose primary has another button after
 * it. The reading of the page and the rule are apart, so the rule is tested on measured rows alone.
 */
import { StoryCheckError } from "./assertions.ts";

/**
 * The kit Button variants that mark the primary action of a row.
 */
export const PRIMARY_VARIANTS: readonly string[] = Object.freeze(["default", "destructive"]);

/**
 * One button of a row as it is drawn: its words, its variant and its box in page pixels.
 */
export interface PlacedButton {
  readonly label: string;
  readonly variant: string;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * The buttons that share one container, with the direction the container lays them out in.
 */
export interface ButtonRow {
  /**
   * The container's CSS `direction`: `rtl` mirrors the row, anything else reads left to right.
   */
  readonly direction: string;
  readonly buttons: readonly PlacedButton[];
}

/**
 * Whether a variant marks the primary action.
 */
export function isPrimaryVariant(variant: string): boolean {
  return PRIMARY_VARIANTS.includes(variant);
}

/**
 * Whether every edge of a box is a finite number and the box has some size, so it can be placed.
 */
function isPlaced(button: PlacedButton): boolean {
  const edges = [button.left, button.right, button.top, button.bottom];
  return edges.every(Number.isFinite) && button.right > button.left &&
    button.bottom > button.top;
}

/**
 * Whether two buttons stand on one line: their boxes overlap from top to bottom. A row that wraps
 * puts a button on the next line, where it is not after the primary.
 */
function onOneLine(first: PlacedButton, second: PlacedButton): boolean {
  return first.top < second.bottom && second.top < first.bottom;
}

/**
 * Whether `other` comes after `primary` in the row's reading order: further right in a row read
 * left to right, further left in a mirrored one.
 */
function comesAfter(other: PlacedButton, primary: PlacedButton, mirrored: boolean): boolean {
  const otherCenter = (other.left + other.right) / 2;
  const primaryCenter = (primary.left + primary.right) / 2;
  return mirrored ? otherCenter < primaryCenter : otherCenter > primaryCenter;
}

/**
 * Every break of the rule in one row, as a sentence each: a button that is not a primary and
 * stands on the primary's line after it. An empty list when the row keeps the rule, has one
 * button, or has no primary.
 */
export function rowOrderProblems(row: ButtonRow): string[] {
  const placed = row.buttons.filter(isPlaced);
  const mirrored = row.direction === "rtl";
  const reading = mirrored ? "right to left" : "left to right";
  const problems: string[] = [];
  for (const primary of placed.filter((button) => isPrimaryVariant(button.variant))) {
    const after = placed.filter((other) =>
      !isPrimaryVariant(other.variant) && onOneLine(other, primary) &&
      comesAfter(other, primary, mirrored)
    );
    for (const other of after) {
      problems.push(
        `"${primary.label}" (${primary.variant}) comes before "${other.label}" ` +
          `(${other.variant}) in a row read ${reading}; the primary goes last`,
      );
    }
  }
  return problems;
}

/**
 * The selector of a kit Button.
 */
const BUTTON_SELECTOR = 'button[data-slot="button"]';

/**
 * Whether a kit Button counts in a row: it has a label (an icon-only button is a tool, not an
 * action) and it is drawn.
 */
function countsInRow(button: Element): boolean {
  if ((button.getAttribute("data-size") ?? "").startsWith("icon")) return false;
  const box = button.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return false;
  return getComputedStyle(button).visibility !== "hidden";
}

/**
 * The row a button belongs to: the nearest element above it that holds another counted button.
 * A wrapper round one button (a tooltip's trigger, a canvas host) is passed through. Null for a
 * button alone on the page.
 */
function rowOf(button: Element, counted: readonly Element[]): Element | null {
  let container = button.parentElement;
  while (container !== null) {
    const holder = container;
    if (counted.some((other) => other !== button && holder.contains(other))) return holder;
    container = container.parentElement;
  }
  return null;
}

/**
 * A drawn button as the rule reads it.
 */
function placedButton(button: Element): PlacedButton {
  const box = button.getBoundingClientRect();
  const label = (button.textContent ?? "").trim() || (button.getAttribute("aria-label") ?? "");
  return {
    label: label.slice(0, 80),
    variant: button.getAttribute("data-variant") ?? "",
    left: box.left,
    right: box.right,
    top: box.top,
    bottom: box.bottom,
  };
}

/**
 * Every row of kit Buttons drawn under `root`, each the buttons that share their nearest common
 * container, with the direction that container lays them out in.
 */
export function buttonRows(root: ParentNode = document): ButtonRow[] {
  const counted = [...root.querySelectorAll(BUTTON_SELECTOR)].filter(countsInRow);
  const rows = new Map<Element, Element[]>();
  for (const button of counted) {
    const row = rowOf(button, counted);
    if (row === null) continue;
    rows.set(row, [...(rows.get(row) ?? []), button]);
  }
  return [...rows].map(([container, buttons]) => ({
    direction: getComputedStyle(container).direction,
    buttons: buttons.map(placedButton),
  }));
}

/**
 * Checks every row of kit Buttons drawn under `root` and throws a StoryCheckError naming each
 * row whose primary has another button after it.
 */
export function checkButtonOrder(root: ParentNode = document): void {
  const problems = buttonRows(root).flatMap(rowOrderProblems);
  if (problems.length === 0) return;
  throw new StoryCheckError(
    `the primary button to be the last of its row (#1281): ${problems.join("; ")}`,
  );
}
