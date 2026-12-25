/// <reference lib="dom" />
/**
 * @module
 * Where the surface that dims the window is drawn (#4176, ADR-0690): its box is the window below
 * the title bar, whichever screen opened it, and the whole window when no bar is drawn. The bar's
 * end is read from the bar itself, never from a length written here, so these checks hold whatever
 * height the bar has.
 */
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { animationFrames } from "./gestures.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * The surfaces that dim the window: the overlay of a dialog or a sheet, and the palette's backdrop.
 */
const COVERING = ".nui-overlay:has(> .nui-dialog, > .nui-sheet), .nui-overlay-backdrop";

/**
 * How far an edge may be from where it belongs, in pixels: a fraction a display scale leaves.
 */
const EDGE_TOLERANCE = 0.5;

/**
 * The surface that dims the window now, or undefined with none open.
 */
export function coveringSurface(): HTMLElement | undefined {
  return document.querySelector<HTMLElement>(COVERING) ?? undefined;
}

/**
 * Waits for a surface that dims the window and answers it.
 */
export async function openedSurface(what: string): Promise<HTMLElement> {
  await waitUntil(() => coveringSurface() !== undefined, what);
  return expectDefined(coveringSurface(), what);
}

/**
 * Where the title bar is drawn to end, or 0 when none is drawn.
 */
export function drawnBarEnd(): number {
  return document.querySelector("[data-titlebar]")?.getBoundingClientRect().bottom ?? 0;
}

/**
 * Checks that the box of the surface on screen is the window below the title bar, on all four
 * edges. `what` names the surface in the failure.
 */
export function expectCoversWindow(what: string): void {
  const box = expectDefined(coveringSurface(), what).getBoundingClientRect();
  expectNear(box.left, 0, EDGE_TOLERANCE, `${what}: the left edge on the window's`);
  expectNear(box.top, drawnBarEnd(), EDGE_TOLERANCE, `${what}: the top edge on the bar's end`);
  expectNear(box.right, innerWidth, EDGE_TOLERANCE, `${what}: the right edge on the window's`);
  expectNear(box.bottom, innerHeight, EDGE_TOLERANCE, `${what}: the bottom edge on the window's`);
}

/**
 * Presses the page at the middle of `under` with the mouse, on whatever is drawn on top there, and
 * checks that this is the surface that dims the window and not `under`, so the press reaches
 * nothing behind it.
 */
export async function pressBehind(under: Element, what: string): Promise<void> {
  const box = under.getBoundingClientRect();
  const at = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  const hit = document.elementFromPoint(at.clientX, at.clientY);
  expectEqual(hit, coveringSurface() ?? null, `what a press at ${what} lands on`);
  expectTrue(hit !== null, `something drawn at ${what}`);
  const fields = { bubbles: true, cancelable: true, button: 0, detail: 1, ...at };
  hit.dispatchEvent(new PointerEvent("pointerdown", { ...fields, pointerType: "mouse" }));
  hit.dispatchEvent(new MouseEvent("mousedown", fields));
  hit.dispatchEvent(new PointerEvent("pointerup", { ...fields, pointerType: "mouse" }));
  hit.dispatchEvent(new MouseEvent("mouseup", fields));
  hit.dispatchEvent(new MouseEvent("click", fields));
  await animationFrames(2);
}
