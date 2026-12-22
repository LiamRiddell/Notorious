/// <reference lib="dom" />
/**
 * @module
 * The sweep of chrome that takes presses only on its visible material (#1789, design philosophy,
 * chrome geometry): a grid of points over the board, each asked what a press at it would land on.
 * A point inside a floating island's region (the rail, who else is here, the zoom card and its
 * minimap) must land on something the island paints: a card, a button, the map. Kept apart from
 * the chrome story's plays so any board story can sweep without loading that story.
 */
import { StoryCheckError } from "./assertions.ts";

/**
 * The floating islands' regions, each a wrapper that only places its cards.
 */
export const ISLAND_REGIONS = "[data-region='view'], [data-region='people'], [data-region='tools']";

/**
 * How far apart the swept points are, in CSS pixels.
 */
const SWEEP_STEP = 12;

/**
 * True when `element` paints something a person can see and so may take a press: a fill, an
 * edge, a shadow, or a drawn picture.
 */
function painted(element: Element): boolean {
  if (element instanceof HTMLCanvasElement || element instanceof SVGElement) return true;
  if (element instanceof HTMLImageElement) return true;
  const style = getComputedStyle(element);
  const fill = style.backgroundColor;
  const clear = fill === "transparent" || /rgba\([^)]*,\s*0\)$/.test(fill);
  return !clear || style.boxShadow !== "none" || style.borderTopWidth !== "0px" ||
    style.backgroundImage !== "none";
}

/**
 * True when the press target `top`, or a part between it and its island's region, is painted.
 */
function onIslandMaterial(top: Element, region: Element): boolean {
  for (let at: Element | null = top; at !== null && at !== region; at = at.parentElement) {
    if (painted(at)) return true;
  }
  return false;
}

/**
 * Every point of the sweep that lands on an island's region but on nothing it paints, named for
 * the failure.
 */
function unpaintedPresses(board: DOMRect): string[] {
  const faults: string[] = [];
  // Only the part of the board in the window: a point outside it answers nothing.
  const [rowStart, rowEnd] = [Math.max(board.top, 0), Math.min(board.bottom, innerHeight)];
  const [columnStart, columnEnd] = [Math.max(board.left, 0), Math.min(board.right, innerWidth)];
  for (let y = rowStart + SWEEP_STEP / 2; y < rowEnd; y += SWEEP_STEP) {
    for (let x = columnStart + SWEEP_STEP / 2; x < columnEnd; x += SWEEP_STEP) {
      const top = document.elementFromPoint(x, y);
      const region = top?.closest(ISLAND_REGIONS);
      if (top === null || region === null || region === undefined) continue;
      if (onIslandMaterial(top, region)) continue;
      faults.push(`${Math.round(x)},${Math.round(y)} on ${top.className || top.tagName}`);
    }
  }
  return faults;
}

/**
 * The board's own region, or a failed check.
 */
function boardRegion(): HTMLElement {
  const found = document.querySelector<HTMLElement>("[data-harness-ready]");
  if (found === null) throw new StoryCheckError("no board on the page");
  return found;
}

/**
 * Sweeps the whole board: every press on an island's region must land on what it paints.
 */
export function expectNoPressOnEmptyChrome(): void {
  const faults = unpaintedPresses(boardRegion().getBoundingClientRect());
  if (faults.length > 0) {
    throw new StoryCheckError(
      `${faults.length} presses land on chrome nobody can see, first ${
        faults.slice(0, 4).join("; ")
      }`,
    );
  }
}
