/// <reference lib="dom" />
/**
 * @module
 * Play steps for the pen's presets (#1100, ADR-0295, ADR-0469): the Pen flyout's strip ends with
 * three dots for the tool in use; a press on a dot chooses it and the next line is drawn with its
 * color and thickness; a second press on it, or Right, opens the editor, where each color or
 * thickness chosen changes the preset at once, the Pressure row says On and Off, and Done goes
 * back; the highlighter keeps three presets of its own.
 */
import { STROKE } from "@notorious/plugin-drawings/model";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectDefined, expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, pressKey } from "./gestures.ts";
import { openFlyout, railButton, railReady } from "./railPlays.ts";

/**
 * The rows of the open flyout, by their ids.
 */
function rows(): Map<string, HTMLElement> {
  const items = openFlyout()?.querySelectorAll<HTMLElement>("[data-flyout-item]") ?? [];
  return new Map([...items].map((item) => [item.dataset["id"] ?? "", item]));
}

/**
 * The row with id `id` in the open flyout.
 */
function row(id: string): HTMLElement {
  return expectDefined(rows().get(id), `the ${id} row`);
}

/**
 * Picks the pen (or, with Shift, the highlighter) by its key and opens its flyout.
 */
async function openPenFlyout(highlighter = false): Promise<void> {
  await railReady();
  await pressKey(highlighter ? "P" : "p", { shiftKey: highlighter });
  await waitUntil(() => useBoardStore.getState().tool === STROKE.kind, "the pen");
  await animationFrames(4);
  if (openFlyout() === null) railButton(STROKE.kind).click();
  await waitUntil(() => rows().has("preset:0"), "the presets");
}

/**
 * Draws a line from a point on the empty board and answers the drawing's style.
 */
async function drawnStyle(): Promise<Record<string, unknown>> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  const from = expectDefined(state.emptyPoint(), "a point on the empty board");
  await dragOnCanvas(state.canvas, from, { x: from.x + 160, y: from.y + 50 }, { steps: 12 });
  await waitUntil(() => state.blocks().length === before.size + 1, "the drawing added");
  const added = expectDefined(state.blocks().find((block) => !before.has(block.id)), "it");
  return { ...added.style };
}

/**
 * The open Pen flyout shows three preset dots; the second pen preset is chosen to begin with, and
 * a press on the third chooses it, so the next line is drawn in red, 8 units wide. Left open for
 * the picture before the line is drawn.
 */
export async function presetsAreChosenAndDraw(): Promise<void> {
  await settledHarness();
  await openPenFlyout();
  for (const id of ["preset:0", "preset:1", "preset:2"]) row(id);
  expectTrue((row("preset:1").getAttribute("aria-label") ?? "").includes("4 wide"), "preset 2");
  row("preset:2").click();
  await waitUntil(
    () => (row("preset:2").getAttribute("aria-pressed") ?? "") === "true",
    "preset 3 chosen",
  );
  expectTrue(openFlyout() !== null, "the flyout stays open");
  const style = await drawnStyle();
  expectEqual(style["border"], "red", "in red");
  expectEqual(style["borderWidth"], 8, "8 units wide");
  expectEqual(style["pen"], "pen", "with the pen");
}

/**
 * A second press on a preset opens its editor; a color and a thickness chosen there change the
 * preset, Done goes back to the swatches, and the next line takes the new ink. The editor is left
 * open for the picture before it is finished.
 */
export async function doublePressEditsAPreset(): Promise<void> {
  await settledHarness();
  await openPenFlyout();
  row("preset:0").click();
  row("preset:0").click();
  await waitUntil(() => rows().has("edit:done"), "the editor");
  row("color:blue").click();
  await waitUntil(() => row("color:blue").getAttribute("aria-checked") === "true", "blue chosen");
  row("width:12").click();
  await waitUntil(
    () => (row("width:12").textContent ?? "").includes("Chosen"),
    "12 units chosen",
  );
  row("edit:done").click();
  await waitUntil(() => rows().has("preset:0"), "the swatches again");
  expectTrue((row("preset:0").getAttribute("aria-label") ?? "").includes("Blue, 12 wide"), "kept");
  const style = await drawnStyle();
  expectEqual(style["border"], "blue", "in blue");
  expectEqual(style["borderWidth"], 12, "12 units wide");
}

/**
 * Right on a preset opens its editor without a double press.
 */
export async function rightOpensTheEditor(): Promise<void> {
  await settledHarness();
  await openPenFlyout();
  const dot = row("preset:1");
  dot.focus();
  // The key goes to the focused dot, as a keyboard's does; the strip hears it there.
  dot.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
  );
  await animationFrames(2);
  await waitUntil(() => rows().has("edit:done"), "the editor");
  expectTrue(rows().has("width:24") && rows().has("color:auto"), "the choices");
}

/**
 * The highlighter keeps three presets of its own: its flyout shows them, and the first is yellow,
 * 16 units wide.
 */
export async function highlighterHasItsOwnPresets(): Promise<void> {
  await settledHarness();
  await openPenFlyout(true);
  expectTrue(
    (row("preset:0").getAttribute("aria-label") ?? "").includes("Yellow, 16 wide"),
    "yellow",
  );
  row("preset:1").click();
  const style = await drawnStyle();
  expectEqual(style["pen"], "highlighter", "the highlighter");
  expectEqual(style["border"], "light_green", "in light green");
}

/**
 * The editor's Pressure row says On, and Off once chosen; the editor stays open.
 */
export async function pressureSwitchFlips(): Promise<void> {
  await settledHarness();
  await openPenFlyout();
  row("preset:0").click();
  row("preset:0").click();
  await waitUntil(() => rows().has("pen:pressure"), "the editor");
  expectTrue((row("pen:pressure").textContent ?? "").includes("On"), "on to begin with");
  row("pen:pressure").click();
  await waitUntil(() => (row("pen:pressure").textContent ?? "").includes("Off"), "Off");
  expectTrue(openFlyout() !== null, "the flyout stays open");
  row("pen:pressure").click();
  await waitUntil(() => (row("pen:pressure").textContent ?? "").includes("On"), "On again");
}

/**
 * With the pen's Pressure row held back (ADR-0421): the editor opens with the colors, the
 * thicknesses and Done, and no Pressure row; it stays open for the picture. The open case is
 * `pressureSwitchFlips`, which reads the row on the same editor.
 */
export async function pressureHeld(): Promise<void> {
  await settledHarness();
  await openPenFlyout();
  row("preset:0").click();
  row("preset:0").click();
  await waitUntil(() => rows().has("edit:done"), "the editor");
  expectTrue(rows().has("width:24") && rows().has("color:auto"), "the choices");
  expectTrue(!rows().has("pen:pressure"), "no Pressure row");
  // For the picture: no focus ring or tooltip on the first swatch, and the flyout scrolled to its
  // end, so the thicknesses and Done are in view where the Pressure row was. The ring on the first
  // swatch is its chosen state, not focus.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  await animationFrames(4);
  // The flyout is taller than the picture's 800 pixels and scrolls (#3204), so it is scrolled to
  // its end to bring Done into the picture.
  row("edit:done").scrollIntoView({ block: "end" });
  await animationFrames(4);
}

/**
 * The ring a focused control draws outside it: the gap of the surface color and the ring's width,
 * both kit tokens, in pixels.
 */
function ringOutset(): number {
  const style = getComputedStyle(document.documentElement);
  return ["--focus-ring-gap", "--focus-ring-width"].reduce(
    (sum, name) => sum + (Number.parseFloat(style.getPropertyValue(name)) || 0),
    0,
  );
}

/**
 * The editor never reaches past the window (#3204). In the story's window, 1280 by 800, the colors,
 * nine thicknesses and Done are taller than the window, so the flyout ends inside it and scrolls;
 * Done is reached by scrolling and ends inside the flyout. The flyout says which edge has more
 * (`data-more`, drawn as a shadow), draws no color bubbles while it scrolls, and every swatch keeps
 * its accessible name. The last swatch, reached with the arrow keys, lands whole in the visible
 * box with its focus ring clear of the edge.
 */
export async function editorFitsTheWindow(): Promise<void> {
  await settledHarness();
  await openPenFlyout();
  row("preset:0").click();
  row("preset:0").click();
  await waitUntil(() => rows().has("edit:done"), "the editor");
  await animationFrames(4);
  // The editor is open: the flyout and the window it must stay inside.
  const flyout = openFlyout();
  const view = flyout?.ownerDocument.defaultView;
  if (flyout === null || view === null || view === undefined) {
    throw new StoryCheckError("the open editor in a window");
  }
  const windowHeight = view.innerHeight;
  expectTrue(flyout.getBoundingClientRect().bottom <= windowHeight, "the flyout ends inside it");
  expectTrue(flyout.getBoundingClientRect().top >= 0, "the flyout starts inside the window");
  expectEqual(getComputedStyle(flyout).overflowY, "auto", "the flyout scrolls");
  expectTrue(flyout.scrollHeight > flyout.clientHeight, "the editor is taller than its room");
  // The swatches while it scrolls, then the keyboard's way to the last one.
  checkScrollingSwatches(flyout);
  await checkLastSwatchClear(flyout);
  await checkSwatchNamed(flyout);
  // At the very end only the top has more; Done is then in reach, inside the flyout and the window.
  flyout.scrollTop = flyout.scrollHeight;
  await animationFrames(4);
  expectEqual(flyout.dataset["more"] ?? "", "above", "more above only, at the very end");
  const done = row("edit:done");
  done.scrollIntoView({ block: "end" });
  await animationFrames(4);
  const doneBox = done.getBoundingClientRect();
  const flyoutBox = flyout.getBoundingClientRect();
  expectTrue(doneBox.bottom <= flyoutBox.bottom + 1, "Done is inside the flyout once scrolled to");
  expectTrue(doneBox.bottom <= windowHeight, "Done is inside the window once scrolled to");
}

/**
 * While the flyout scrolls it says there is more below, draws no color bubbles, and every swatch
 * keeps its accessible name.
 */
function checkScrollingSwatches(flyout: HTMLElement): void {
  expectEqual(flyout.dataset["more"] ?? "", "below", "more below at the top");
  const cells = [...flyout.querySelectorAll<HTMLElement>(".nui-tool-flyout__swatch-cell")];
  expectTrue(cells.length > 0, "swatches");
  for (const cell of cells) {
    expectTrue((cell.getAttribute("aria-label") ?? "") !== "", "a swatch keeps its name");
    const tip = cell.querySelector<HTMLElement>(".nui-tool-flyout__swatch-tip");
    expectEqual(
      tip === null ? "" : getComputedStyle(tip).display,
      "none",
      "no bubble while the flyout scrolls",
    );
  }
}

/**
 * The swatch the focus or the pointer is on is named in the heading's caption, a place the scroll
 * area does not clip (#3235): the focused swatch's name shows, the hovered one's takes over and
 * gives back on leaving, and the caption is still inside the visible box once the flyout is
 * scrolled to its end, where the swatches have gone out of sight.
 */
async function checkSwatchNamed(flyout: HTMLElement): Promise<void> {
  const caption = expectDefined(
    flyout.querySelector<HTMLElement>(".nui-tool-flyout__heading-name") ?? undefined,
    "the swatch caption",
  );
  const cells = [...flyout.querySelectorAll<HTMLElement>(".nui-tool-flyout__swatch-cell")];
  const focused = expectDefined(
    cells.find((cell) => cell === document.activeElement),
    "a focused swatch",
  );
  const nameOf = (cell: HTMLElement) => cell.getAttribute("aria-label") ?? "";
  expectEqual(caption.textContent, nameOf(focused), "the focused swatch is named");
  expectTrue(getComputedStyle(caption).display !== "none", "the caption is drawn while it scrolls");
  // The pointer over another swatch names that one, and leaving the grid names the focused one again.
  const other = expectDefined(cells.find((cell) => cell !== focused), "another swatch");
  other.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
  await animationFrames(2);
  expectEqual(caption.textContent, nameOf(other), "the hovered swatch is named");
  expectTrue(nameOf(other) !== nameOf(focused), "the two swatches have different names");
  // React hears a leave as a pointer moving out to an element outside the grid.
  other.dispatchEvent(
    new PointerEvent("pointerout", { bubbles: true, relatedTarget: document.body }),
  );
  await animationFrames(2);
  expectEqual(caption.textContent, nameOf(focused), "the focused swatch is named again");
  // Scrolled to the end, the heading stays at the top of the flyout and the caption is in view.
  flyout.scrollTop = flyout.scrollHeight;
  await animationFrames(4);
  const box = caption.getBoundingClientRect();
  const visible = flyout.getBoundingClientRect();
  expectTrue(box.top >= visible.top && box.bottom <= visible.bottom, "the caption stays in view");
  flyout.scrollTop = 0;
  await animationFrames(2);
}

/**
 * Presses `key` on the focused element, as a keyboard's does; the flyout hears it there.
 */
async function keyOnFocus(key: string): Promise<void> {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
  await animationFrames(1);
}

/**
 * The last swatch, reached by the arrow keys from the first, is inside the visible box of the
 * flyout, at least the ring's outset from its top and foot edges, so its focus ring is not clipped.
 */
async function checkLastSwatchClear(flyout: HTMLElement): Promise<void> {
  const cells = [...flyout.querySelectorAll<HTMLElement>(".nui-tool-flyout__swatch-cell")];
  const first = expectDefined(cells[0], "the first swatch");
  const last = expectDefined(cells.at(-1), "the last swatch");
  first.focus();
  // Down steps a whole row of swatches (the column count) until the focus is in the last row,
  // and Right goes along it to the last swatch.
  const columns = Number(last.dataset["cols"]) || 1;
  const inLastRow = () =>
    cells.findIndex((cell) => cell === document.activeElement) >= cells.length - columns;
  for (let step = 0; step < cells.length && !inLastRow(); step++) {
    await keyOnFocus("ArrowDown");
  }
  for (let step = 0; step < columns && document.activeElement !== last; step++) {
    await keyOnFocus("ArrowRight");
  }
  expectTrue(document.activeElement === last, "the arrow keys reach the last swatch");
  await animationFrames(6);
  const box = last.getBoundingClientRect();
  const visible = flyout.getBoundingClientRect();
  const outset = ringOutset();
  expectTrue(outset > 0, "the ring's outset is read from the kit's tokens");
  expectTrue(box.top - visible.top >= outset, "the focus ring clears the top edge");
  expectTrue(visible.bottom - box.bottom >= outset, "the focus ring clears the foot edge");
}
