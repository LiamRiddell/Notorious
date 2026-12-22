/// <reference lib="dom" />
/**
 * @module
 * The context toolbar and its style popover against the reference whiteboard's (ADR-0076), on the
 * real board with the app's toolbar: the bar 48 high, its groups in the settled order split by gray
 * rules that run its full height, a sticky's color as a filled circle, a note's border as a colored
 * ring and its fill as a filled circle, each its own button; the style popover in the reference
 * whiteboard's shape (line styles, Thickness, Opacity at 100%, Brand colors with + Add colors, All
 * colors four to a row with a check on the color now, no hex field); and every cell bound to its
 * registered command: a style popover's session is one `board.block.style` when it closes (#1708),
 * a stepper one, a menu row one, from the pointer and the keyboard.
 * Escape closes a popup and gives the keyboard back to its cell; a press outside closes it.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  kindControls,
  runsSince,
  selectAndSeeToolbar,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarElement,
} from "./toolbarPlays.ts";

/**
 * The reference whiteboard's bar height, and the kit ContextToolbar's.
 */
export const REFERENCE_BAR_HEIGHT = 48;

/**
 * The bar's own row (the kit's `role="toolbar"` part).
 */
function barRow(): HTMLElement {
  const row = toolbarElement().querySelector('[role="toolbar"]');
  expectTrue(row instanceof HTMLElement, "the bar's row");
  return row;
}

/**
 * The cells and rules of the bar in order: each control's id, and `|` for a rule.
 */
function cellsAndRules(): string[] {
  const parts = barRow().querySelectorAll(
    "[data-control], .nui-context-toolbar__rule",
  );
  return [...parts].map((part) => part.getAttribute("data-control") ?? "|");
}

/**
 * Checks the bar is the reference whiteboard's height and each rule runs its full height, edge to
 * edge, in gray.
 */
function expectReferenceBar(): void {
  // The bar's own height first, within a pixel of the reference whiteboard's.
  const bar = barRow().getBoundingClientRect();
  expectTrue(
    Math.abs(bar.height - REFERENCE_BAR_HEIGHT) <= 1,
    `the bar 48 high, not ${bar.height}`,
  );
  const rules = [...barRow().querySelectorAll(".nui-context-toolbar__rule")];
  expectTrue(rules.length > 0, "rules between the groups");
  for (const rule of rules) {
    // Each rule must span the bar from edge to edge and be a thin, painted line.
    const box = rule.getBoundingClientRect();
    expectTrue(
      Math.abs(box.top - bar.top) <= 1,
      "a rule from the bar's top edge",
    );
    expectTrue(
      Math.abs(box.bottom - bar.bottom) <= 1,
      "a rule to the bar's bottom edge",
    );
    expectTrue(
      box.width >= 0.5 && box.width <= 1.5,
      `a hairline rule, not ${box.width} wide`,
    );
    const color = getComputedStyle(rule).backgroundColor;
    expectTrue(
      color !== "rgba(0, 0, 0, 0)" && color !== "",
      `a gray rule, not ${color}`,
    );
  }
}

/**
 * The computed color of a token in the theme shown now.
 */
function tokenColor(token: string): string {
  const probe = document.createElement("span");
  probe.style.color = `var(${token})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

/**
 * The sticky's bar cells in the reference whiteboard's order, a `|` where a rule separates the
 * groups, as the bar draws them at its width cap (#1794): Switch type, bold, align and Link to,
 * Size and Fill, Show author with Add tag and React, Comment, Lock, More. Edit and Shape are not
 * cells of the bar (`docs/product/blocks/sticky.md` section 6), and Font style, Auto size, Italic,
 * Underline and Strikethrough wait in More beside the cap of 672 (`docs/product/blocks/README.md`,
 * #1794). The order is the one every kind shares (ADR-0461, `barOrder.test.ts`).
 */
const STICKY_CELLS = [
  "switch-type.switch-type",
  "|",
  "text.marks.bold",
  "style.align.textAlign.verticalAlign.style",
  "link-to.link-to",
  "|",
  "sticky.size.size",
  "style.fill.sticky.custom.style",
  "|",
  "sticky.author.author",
  "sticky.tags.tags",
  "react.react",
  "|",
  "comment.comment",
  "|",
  "lock.lock",
  "|",
  "more",
];

/**
 * A sticky's bar, as the reference whiteboard's: the font and its size, the alignment, the color as
 * a filled circle, then Lock and More, each group between full-height rules.
 */
export async function stickyBarAsReference(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  expectSameList(
    toolbarControls(),
    kindControls("sticky"),
    "the sticky's controls",
  );
  // The cells in order, a rule where the group changes.
  expectSameList(
    cellsAndRules(),
    STICKY_CELLS,
    "The reference whiteboard's groups: Switch type, bold and align with Link to, Size and Fill, Show author with Tags and React, Comment, Lock, More",
  );
  expectReferenceBar();
  const circle = toolbarControl("style.fill.sticky.custom.style").querySelector(
    ".nui-context-toolbar__swatch",
  );
  expectTrue(
    circle instanceof HTMLElement,
    "the sticky's color as a filled circle",
  );
  const fill = getComputedStyle(circle).backgroundColor;
  // A sticky's color is its paper (ADR-0461, `stickyPaper.test.ts`): the sticky palette's light
  // yellow, not the board palette's, in each theme.
  expectEqual(
    fill,
    tokenColor("--board-sticky-light-yellow"),
    "the circle in the sticky's color",
  );
  // Auto size is one of the cells the sticky's 672 cap folds into More (#1794).
  await expectFoldedIntoMore("style.size.auto.fontSize.style", "Font size");
  await toolbarAtRest();
}

/**
 * Checks the bar folded the cell `control` off at its width cap (#1794) and that More still lists
 * it as the row named `row`, so no control is lost; More is closed again.
 */
async function expectFoldedIntoMore(control: string, row: string): Promise<void> {
  expectTrue(!toolbarControls().includes(control), `${control} folded off the bar at the cap`);
  toolbarControl("more").click();
  await waitUntil(() => document.querySelector('[role="menu"]') !== null, "More's menu");
  const names = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].map((each) =>
    (each.querySelector(".nui-menu__text")?.textContent ?? "").trim()
  );
  expectTrue(names.includes(row), `${row} in More (it has ${names.join(", ")})`);
  await pressKey("Escape");
  await waitUntil(() => document.querySelector('[role="menu"]') === null, "More's menu closed");
}

/**
 * Opens a cell's popup with a click and waits for it.
 */
export async function openPopup(control: string): Promise<HTMLElement> {
  toolbarControl(control).click();
  await waitUntil(
    () => toolbarElement().querySelector("[data-toolbar-popup]") !== null,
    `the popup of ${control}`,
  );
  await animationFrames(3);
  return expectDefined(
    toolbarElement().querySelector<HTMLElement>("[data-toolbar-popup]") ??
      undefined,
    "the popup",
  );
}

/**
 * Opens a cell's popup as Enter or Space does, a click with no pointer behind it, and waits for
 * it.
 */
async function openPopupByKeyboard(control: string): Promise<HTMLElement> {
  const cell = toolbarControl(control);
  cell.focus();
  cell.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }),
  );
  await waitUntil(
    () => toolbarElement().querySelector("[data-toolbar-popup]") !== null,
    `the popup of ${control}`,
  );
  await animationFrames(3);
  return expectDefined(
    toolbarElement().querySelector<HTMLElement>("[data-toolbar-popup]") ??
      undefined,
    "the popup",
  );
}

/**
 * Chooses a swatch in the open style popover, which sends nothing until the popover closes and
 * sets its session as one change (#1708); answers where the log stood before the choice.
 */
async function chooseSwatch(
  state: HarnessState,
  color: string,
  what: string,
): Promise<number> {
  const popup = expectDefined(
    toolbarElement().querySelector<HTMLElement>("[data-toolbar-popup]") ??
      undefined,
    "the open popover",
  );
  const swatch = popup.querySelector(`[data-swatch="${CSS.escape(color)}"]`);
  expectTrue(swatch instanceof HTMLElement, `the ${color} swatch`);
  const from = state.log().length;
  swatch.click();
  await animationFrames(2);
  expectSameList(runsSince(state, from), [], `${what}: nothing sent while it is open`);
  return from;
}

/**
 * The Fill item a note, a shape and a frame share (#215).
 */
const FILL = "style.fill.board.none.custom.fillOpacity.style";

/**
 * The note's controls with the given prefix.
 */
const NOTE_BORDER = "style.border.board.none.custom.borderOpacity.borderStyle.borderWidth.style";
const NOTE_FILL = FILL;
const NOTE_TEXT_COLOR = "style.textColor.board.custom.textOpacity.style";

/**
 * Gives the note the reference whiteboard's look from its own bar: a light yellow fill and an
 * orange border, each one
 * `board.block.style` as its popover closes, the fill's when the border's replaces it and the
 * border's on Escape, the keyboard back on its cell.
 */
async function styleNoteLikeReference(
  state: HarnessState,
  id: string,
): Promise<void> {
  // The fill first: open its popover and choose light yellow.
  await openPopup(NOTE_FILL);
  const fill = await chooseSwatch(state, "light_yellow", "the fill");
  // Then the border: its popover replaces the fill's, which sets the fill as one change.
  toolbarControl(NOTE_BORDER).click();
  await waitUntil(
    () => toolbarControl(NOTE_BORDER).getAttribute("aria-expanded") === "true",
    "the border's popover open in place of the fill's",
  );
  await waitUntil(
    () => state.block(id)?.style.fill === "light_yellow",
    "the note light yellow",
  );
  expectSameList(runsSince(state, fill), ["board.block.style"], "the fill: one change");
  await animationFrames(3);
  const border = await chooseSwatch(state, "orange", "the border");
  // Escape closes the popover, sets the border as one change and hands the keyboard back.
  const focused = document.activeElement;
  if (focused instanceof HTMLElement) focused.dispatchEvent(escape());
  await waitUntil(
    () => toolbarElement().querySelector("[data-toolbar-popup]") === null,
    "Escape closes it",
  );
  await waitUntil(
    () => state.block(id)?.style.border === "orange",
    "the note's border orange",
  );
  expectSameList(runsSince(state, border), ["board.block.style"], "the border: one change");
  expectTrue(
    document.activeElement === toolbarControl(NOTE_BORDER),
    "the keyboard on its cell",
  );
}

/**
 * An Escape key press.
 */
function escape(): KeyboardEvent {
  return new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  });
}

/**
 * A note's cells and the rules between them, as the reference whiteboard groups them, with the
 * border and the fill side by side, then React, Comment and Lock in the one order of ADR-0461.
 */
const NOTE_CELLS = [
  "edit.edit",
  "switch-type.switch-type",
  "|",
  "style.font.fontFamily.style",
  "style.size.fontSize.style",
  "|",
  "style.align.textAlign.verticalAlign.style",
  "|",
  NOTE_TEXT_COLOR,
  NOTE_BORDER,
  NOTE_FILL,
  "|",
  "collapse.collapse",
  "|",
  "react.react",
  "|",
  "comment.comment",
  "|",
  "lock.lock",
  "|",
  "more",
];

/**
 * A note's bar as a shape's on the reference whiteboard: font and size, alignment, then text color,
 * the border as a colored donut ring and the fill as a filled circle, each its own button in one
 * group, folding it, then More; the ring and the circle in the colors chosen from them.
 */
export async function noteBarAsReference(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  // The groups first, with no rule between the text color, the border and the fill.
  expectSameList(cellsAndRules(), NOTE_CELLS, "The reference whiteboard's groups for a note");
  expectReferenceBar();
  await styleNoteLikeReference(state, id);
  // Then the ring and the circle drawn in the colors chosen from them.
  const ring = toolbarControl(NOTE_BORDER).querySelector(
    ".nui-context-toolbar__ring",
  );
  const circle = toolbarControl(NOTE_FILL).querySelector(
    ".nui-context-toolbar__swatch",
  );
  expectTrue(
    ring instanceof HTMLElement && circle instanceof HTMLElement,
    "a ring and a circle",
  );
  expectEqual(
    getComputedStyle(ring).borderTopColor,
    tokenColor("--board-color-orange"),
    "ring",
  );
  expectEqual(
    getComputedStyle(ring).backgroundColor,
    "rgba(0, 0, 0, 0)",
    "a hollow ring",
  );
  expectEqual(
    getComputedStyle(circle).backgroundColor,
    tokenColor("--board-color-light-yellow"),
    "the circle in the fill",
  );
  await toolbarAtRest();
}

/**
 * The border's popover open over a note styled like the reference whiteboard's diamond: line
 * styles, Thickness, Opacity at 100%, Brand colors with + Add colors, All colors four to a row with
 * the orange checked, and no hex field; the keyboard on the color now. Left open for the picture.
 */
export async function borderPopoverAsReference(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  await styleNoteLikeReference(state, id);
  // Opened from the keyboard, so the keyboard goes into it (#70).
  const popup = await openPopupByKeyboard(NOTE_BORDER);
  const text = popup.textContent ?? "";
  for (
    const words of [
      "Thickness",
      "Opacity",
      "100%",
      "Brand colors",
      "Add colors",
      "All colors",
    ]
  ) {
    expectTrue(text.includes(words), `the popover says ${words}`);
  }
  expectEqual(
    popup.querySelectorAll("[data-line]").length,
    3,
    "solid, dashed and dotted",
  );
  expectTrue(
    popup.querySelector('[aria-label="Custom color"]') === null,
    "no hex field",
  );
  const checked = popup.querySelector('[aria-checked="true"]');
  expectEqual(
    checked?.getAttribute("data-swatch"),
    "orange",
    "the border's color checked",
  );
  expectTrue(
    checked?.querySelector(".nui-style-popover__check") !== null,
    "with a check",
  );
  await waitUntil(
    () => document.activeElement === checked,
    "the keyboard on the color now",
  );
  const tops = [...popup.querySelectorAll("[data-swatch]")].slice(0, 4).map((
    swatch,
  ) => Math.round(swatch.getBoundingClientRect().top));
  expectEqual(new Set(tops).size, 1, "four swatches to a row");
  const size = popup.querySelector("[data-swatch]")?.getBoundingClientRect().width ?? 0;
  expectTrue(size >= 27, `large swatches, not ${size} wide`);
  await toolbarAtRest();
}

/**
 * The note's fill popover: Opacity at 100% over Brand colors and All colors, no line parts. A
 * swatch under the pointer previews on the board alone; Escape takes it back and sends nothing.
 */
export async function fillPreviewAndEscape(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  // The popover's parts: opacity, and none of the line styles a border has.
  const popup = await openPopup(NOTE_FILL);
  expectTrue(
    popup.querySelector("[data-line]") === null,
    "a fill has no line styles",
  );
  expectTrue((popup.textContent ?? "").includes("Opacity"), "a fill's opacity");
  // Hovering a swatch previews the color without sending a command.
  const from = state.log().length;
  const pink = popup.querySelector('[data-swatch="pink"]');
  expectTrue(pink instanceof HTMLElement, "the Pink swatch");
  pink.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  await animationFrames(3);
  expectSameList(runsSince(state, from), [], "a preview sends nothing");
  // Escape closes the popover and the preview goes with it, the note unchanged.
  const focused = document.activeElement;
  if (focused instanceof HTMLElement) focused.dispatchEvent(escape());
  await waitUntil(
    () => toolbarElement().querySelector("[data-toolbar-popup]") === null,
    "Escape closes it",
  );
  expectSameList(runsSince(state, from), [], "nothing sent at all");
  expectTrue(
    state.block(id)?.style.fill === undefined,
    "the note's fill as it was",
  );
}

/**
 * The type size's steppers run one `board.block.style` each, from 14 to 18 and back; a press
 * outside the bar closes an open menu.
 */
export async function sizeSteppersAndOutside(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  // The up stepper raises the size one step, as one command.
  const size = toolbarControl("style.size.fontSize.style");
  expectEqual(size.textContent, "14", "the note's size");
  const up = size.parentElement?.querySelector(
    '[aria-label="Increase font size"]',
  );
  expectTrue(up instanceof HTMLButtonElement, "the up stepper");
  const from = state.log().length;
  up.click();
  await waitUntil(
    () => state.block(id)?.style.fontSize === 18,
    "the size one step up",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
  await waitUntil(
    () => toolbarControl("style.size.fontSize.style").textContent === "18",
    "18",
  );
  // The down stepper takes it back to where it began.
  const down = toolbarControl("style.size.fontSize.style").parentElement
    ?.querySelector(
      '[aria-label="Decrease font size"]',
    );
  expectTrue(down instanceof HTMLButtonElement, "the down stepper");
  down.click();
  await waitUntil(
    () => state.block(id)?.style.fontSize === 14,
    "and back down",
  );
  // A press on the canvas, outside the bar, closes the open menu of sizes.
  await openPopup("style.size.fontSize.style");
  expectTrue(
    document.querySelector('[role="menu"]') !== null,
    "the menu of sizes",
  );
  const corner = { x: 12, y: 12 };
  await clickOnCanvas(state.canvas, corner);
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "closed by a press",
  );
}

/**
 * Presses Enter on the Serif row of the open font menu and checks it ran one
 * `board.block.style` that put the note in Serif.
 */
async function chooseSerifByEnter(
  state: HarnessState,
  id: string,
): Promise<void> {
  const from = state.log().length;
  const serif = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
  ].find((row) => (row.textContent ?? "").includes("Noto Serif"));
  expectTrue(serif !== undefined, "the Serif row");
  serif.focus();
  serif.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
  await waitUntil(
    () => state.block(id)?.style.fontFamily === "serif",
    "the note in Serif",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
}

/**
 * The typeface from the keyboard alone: Tab to the bar, Enter on the font opens its menu with the
 * keyboard in it, Down and Enter choose Serif, one `board.block.style`, and the keyboard comes
 * back to the font cell.
 */
export async function fontByKeyboard(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const font = toolbarControl("style.font.fontFamily.style");
  expectEqual(
    toolbarControl("edit.edit").tabIndex,
    0,
    "Edit, the first cell, the bar's Tab stop",
  );
  font.focus();
  // A keyboard's Enter on a button is a click with no pointer behind it.
  font.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 0 }),
  );
  // The Font dropdown opens on its search box (#125); the Down arrow moves into the list.
  await waitUntil(
    () => document.activeElement?.getAttribute("aria-label") === "Search fonts",
    "the keyboard in the search box",
  );
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "ArrowDown",
      bubbles: true,
      cancelable: true,
    }),
  );
  await waitUntil(
    () => document.activeElement?.closest('[role="menu"]') !== null,
    "the keyboard in the menu",
  );
  await chooseSerifByEnter(state, id);
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "the menu closed",
  );
  await waitUntil(
    () => document.activeElement === toolbarControl("style.font.fontFamily.style"),
    "the keyboard back on the font",
  );
  await waitUntil(
    () =>
      toolbarControl("style.font.fontFamily.style").textContent ===
        "Noto Serif",
    "Noto Serif shown on the font",
  );
  await toolbarAtRest();
}

/**
 * A frame's bar at its 440 cap (`docs/product/blocks/frame.md` section 6): Rename and its format
 * (the shape group), its border and fill as a filled circle, then React, Lock and More. Hide
 * contents, Clip content, Fit to contents, Select contents and Comment wait in More.
 */
export async function frameBarAsReference(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  expectSameList(cellsAndRules(), [
    "name.rename",
    "frame.format.format",
    "|",
    NOTE_BORDER,
    FILL,
    "|",
    "react.react",
    "|",
    "lock.lock",
    "|",
    "more",
  ], "the frame's groups at its 440 cap");
  expectReferenceBar();
  await toolbarAtRest();
}
