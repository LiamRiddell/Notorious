/// <reference lib="dom" />
/**
 * @module
 * The right-click menu of a locked frame (#1788, rule L3 of the interaction model): the same rows
 * every kind shows, Unlock among them, with what would change the frame dimmed "Locked" and what
 * only reads it still lit. The story leaves the menu open, with the toolbar under it, so its
 * picture is the menu as a person sees it in both themes.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { rightClickOnCanvas } from "./gestures.ts";
import { menuOpen, onLeftBorder, openMenuLabels } from "./menuPlays.ts";
import { toolbarAtRest } from "./toolbarPlays.ts";

/**
 * The locked frame of the Locked board.
 */
const LOCKED_FRAME = "frame-locked";

/**
 * The menu row named `label` among the rows of the open menu, or a failed check.
 */
function rowNamed(label: string): HTMLElement {
  const rows = [...document.querySelectorAll<HTMLElement>("[role^='menuitem']")];
  return expectDefined(
    rows.find((row) => (row.querySelector(".nui-menu__text")?.textContent ?? "").trim() === label),
    `the row ${label}`,
  );
}

/**
 * A right click on the locked frame's border opens its menu: Unlock lit, Copy, Copy link, Copy as
 * image and Duplicate lit (they only read the frame), and Delete, Arrange, Link to and Create
 * frame dimmed, each with its reason.
 */
export async function lockedFrameMenuLeftOpen(): Promise<void> {
  const state = await settledHarness();
  // On the frame's border: a press in its empty body is a press on the board (design S6).
  await rightClickOnCanvas(state.canvas, onLeftBorder(state, LOCKED_FRAME));
  await waitUntil(menuOpen, "the locked frame's menu");
  expectSameList(state.selection(), [LOCKED_FRAME], "the right-clicked frame selected");
  const labels = openMenuLabels();
  for (const label of ["Unlock", "Copy", "Delete", "Arrange", "Link to", "Create frame"]) {
    expectTrue(labels.includes(label), `${label} among ${labels.join(", ")}`);
  }
  for (const label of ["Unlock", "Copy", "Copy link", "Copy as image", "Duplicate"]) {
    expectTrue(rowNamed(label).getAttribute("aria-disabled") !== "true", `${label} lit`);
  }
  for (const label of ["Delete", "Arrange", "Link to", "Create frame"]) {
    const row = rowNamed(label);
    expectTrue(row.getAttribute("aria-disabled") === "true", `${label} dimmed`);
    expectTrue((row.textContent ?? "").includes("Locked"), `${label} says why`);
  }
  await toolbarAtRest();
  expectTrue(menuOpen(), "the menu still open");
}
