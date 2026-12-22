/// <reference lib="dom" />
/**
 * @module
 * A dialog and a sheet enter and leave (design specification §4.9, #1713): each opens with its
 * enter, and Escape leaves a copy of the overlay in place, inert and hidden, whose scrim only fades,
 * that goes after its exit; focus is back on the opener.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { expectFocusKept } from "./focusKept.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * The leaving copy's scrim only fades (#1713): the overlay runs no animation of its own (never a
 * menu's exit) and its scrim runs its fade out, never its enter again.
 */
function expectLeavingScrim(copy: Element | null): void {
  if (copy === null) throw new StoryCheckError("no leaving copy");
  const names = (animations: readonly Animation[]) =>
    animations.flatMap((animation) =>
      animation instanceof CSSAnimation ? [animation.animationName] : []
    );
  expectEqual(names(copy.getAnimations()).length, 0, "the overlay itself does not move");
  const all = names(copy.getAnimations({ subtree: true }));
  expectTrue(all.includes("nui-dialog-scrim-out"), "the scrim fades out");
  expectTrue(
    !all.includes("nui-dialog-scrim-in") && !all.includes("nui-menu-exit"),
    "no enter or menu exit",
  );
}

/**
 * Opens the surface, checks its enter, then closes it with Escape and watches it leave.
 */
async function entersAndLeaves(part: ".nui-dialog" | ".nui-sheet"): Promise<void> {
  const opener = document.querySelector<HTMLElement>("[data-dialog-opener]");
  if (opener === null) throw new StoryCheckError("no opener");
  opener.focus();
  opener.click();
  await waitUntil(() => document.querySelector(part) !== null, "the surface");
  const surface = document.querySelector<HTMLElement>(part);
  expectTrue((surface?.getAnimations().length ?? 0) > 0, "it enters with motion");
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await waitUntil(
    () => document.querySelector(".nui-overlay[data-menu-closing]") !== null,
    "a copy leaves in its place",
  );
  const copy = document.querySelector(".nui-overlay[data-menu-closing]");
  expectEqual(copy?.getAttribute("aria-hidden"), "true", "hidden from screen readers");
  expectTrue(copy?.hasAttribute("inert") === true, "inert");
  expectLeavingScrim(copy);
  await waitUntil(() => document.querySelector(".nui-overlay[data-menu-closing]") === null, "gone");
  expectFocusKept(opener, part === ".nui-dialog" ? "the dialog" : "the sheet");
  expectEqual(document.activeElement, opener, "focus is back on the opener");
}

/**
 * A dialog enters and leaves.
 */
export function dialogEntersAndLeaves(): Promise<void> {
  return entersAndLeaves(".nui-dialog");
}

/**
 * A sheet enters from its edge and leaves to it.
 */
export function sheetEntersAndLeaves(): Promise<void> {
  return entersAndLeaves(".nui-sheet");
}
