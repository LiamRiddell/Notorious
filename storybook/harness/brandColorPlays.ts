/// <reference lib="dom" />
/**
 * @module
 * Brand colors in the fill's popover (#221, ADR-0182), on the board of every outline: "+ Add
 * colors" opens the picker with a name, and Signal `#ff5a36` added there shows first, named in
 * its tooltip; picked, it fills the triangle in one change; renamed Signal red from its menu, the
 * triangle keeps its fill, because a block stores the hex and never the brand color.
 */
import { expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { harnessBrandColors, seedBrandColors } from "./fakeBrand.ts";
import { openPopup } from "./referenceToolbarPlays.ts";
import { closeStylePopover } from "./popoverPlays.ts";
import { FILL, selectShapes } from "./shapeToolbarPlays.ts";
import { runsSince } from "./toolbarPlays.ts";

/**
 * The shape the brand color is picked for.
 */
const SHAPE = "shape-triangle";

/**
 * The swatch of `hex` in the Brand colors grid.
 */
function brandSwatch(popup: Element, hex: string): HTMLElement | null {
  const swatch = popup.querySelector(
    `[aria-label="Brand colors"] [data-swatch="${hex}"]`,
  );
  return swatch instanceof HTMLElement ? swatch : null;
}

/**
 * The field named `label` in `popup`.
 */
function field(popup: Element, label: string): HTMLInputElement {
  const found = popup.querySelector(`input[aria-label="${label}"]`);
  expectTrue(found instanceof HTMLInputElement, label);
  return found;
}

/**
 * Presses Enter on `element`, as the keyboard does.
 */
function enter(element: Element): void {
  element.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
}

/**
 * Adds Signal `#ff5a36` through "+ Add colors": the picker's hex, the name, then Add.
 */
async function addSignal(popup: Element): Promise<void> {
  const link = popup.querySelector("[data-add-colors]");
  expectTrue(link instanceof HTMLElement, "+ Add colors");
  // Open the add form, then fill the hex and the name.
  link.click();
  await waitUntil(
    () => popup.querySelector('[data-part="brand-add"]') !== null,
    "the add form",
  );
  const hex = field(popup, "Custom color");
  typeInto(hex, "ff5a36");
  enter(hex);
  typeInto(field(popup, "Brand color name"), "Signal");
  const add = [...popup.querySelectorAll("button")].find((button) =>
    (button.textContent ?? "").includes("Add to brand colors")
  );
  expectTrue(add !== undefined, "Add to brand colors");
  await waitUntil(
    () => add.getAttribute("aria-disabled") !== "true" && !add.disabled,
    "Add ready",
  );
  add.click();
  await waitUntil(
    () => brandSwatch(popup, "#ff5a36") !== null,
    "Signal among the brand colors",
  );
}

/**
 * Renames the brand color `hex` from its menu to `name`.
 */
async function rename(
  popup: Element,
  hex: string,
  name: string,
): Promise<void> {
  // Open the swatch's context menu and choose Rename.
  brandSwatch(popup, hex)?.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 40,
    }),
  );
  await waitUntil(
    () => document.querySelector('[role="menuitem"]') !== null,
    "the brand menu",
  );
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find((each) => (each.textContent ?? "").includes("Rename"));
  expectTrue(row !== undefined, "Rename");
  row.click();
  await waitUntil(
    () => popup.querySelector('[data-part="brand-rename"]') !== null,
    "the name",
  );
  const named = popup.querySelector('[data-part="brand-rename"] input');
  expectTrue(named instanceof HTMLInputElement, "the name field");
  typeInto(named, name);
  enter(named);
}

/**
 * Adds Signal, picks it for the triangle in one change, renames it, and checks the triangle keeps
 * `#ff5a36`. Left with the popover open, Signal red first, for the picture.
 */
export async function brandSignal(): Promise<void> {
  const state = await settledHarness();
  seedBrandColors();
  await selectShapes(state, [SHAPE]);
  const popup = await openPopup(FILL);
  expectTrue(brandSwatch(popup, "#ff5a36") === null, "no brand colors yet");
  // Add the color, pick it in one change, then rename it without changing the fill.
  await addSignal(popup);
  expectEqual(
    brandSwatch(popup, "#ff5a36")?.dataset["tip"],
    "Signal, #ff5a36",
    "named in its tooltip (the one tooltip, never a native title, #1698)",
  );
  const from = state.log().length;
  brandSwatch(popup, "#ff5a36")?.click();
  await rename(popup, "#ff5a36", "Signal red");
  await waitUntil(
    () => harnessBrandColors()[0]?.name === "Signal red",
    "renamed",
  );
  await waitUntil(
    () => brandSwatch(popup, "#ff5a36")?.dataset["tip"] === "Signal red, #ff5a36",
    "the new name in its tooltip",
  );
  // Closing the popover sets the brand color as one change (#1708); the rename changed no fill.
  await closeStylePopover();
  await waitUntil(
    () => state.block(SHAPE)?.style.fill === "#ff5a36",
    "the triangle in Signal",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
}
