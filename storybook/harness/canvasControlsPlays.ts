/// <reference lib="dom" />
/**
 * @module
 * The canvas controls' plays (#133), on the canvas controls story (canvasControlsStory.tsx): the
 * one toolbar named Canvas controls; Zoom out disabled at 1% and Zoom in at 400%, each still
 * telling its name and key; Tab moving through the controls left to right, as they are drawn;
 * the minimap's toggle pressed while the map shows; and Help opening a menu whose first row is
 * Keyboard shortcuts, which runs its command.
 */
import {
  expectDefined,
  expectEqual,
  expectSameList,
  expectTrue,
  StoryCheckError,
} from "./assertions.ts";
import { CANVAS_CONTROL_CALLS } from "./canvasControlsStory.tsx";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The controls' toolbar.
 */
function controls(): HTMLElement {
  const bar = document.querySelector<HTMLElement>(
    "[role='toolbar'][aria-label='Canvas controls']",
  );
  if (bar === null) throw new StoryCheckError("no Canvas controls toolbar");
  return bar;
}

/**
 * The control named `label`.
 */
function control(label: string): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(
    `[data-board-zoom] button[aria-label='${label}']`,
  );
  if (button === null) throw new StoryCheckError(`no ${label} control`);
  return button;
}

/**
 * Whether a control is disabled, by its attribute or its ARIA state.
 */
function disabled(button: HTMLButtonElement): boolean {
  return button.disabled || button.getAttribute("aria-disabled") === "true";
}

/**
 * Waits for the controls to be drawn.
 */
async function controlsReady(): Promise<void> {
  await waitUntil(
    () =>
      document.querySelector(
        "[role='toolbar'][aria-label='Canvas controls']",
      ) !== null,
    "the canvas controls",
  );
  await animationFrames(2);
  // The board the minimap shows is drawn too, so the picture does not pair a blank board with a
  // minimap of blocks (#1115).
  expectTrue(
    document.querySelectorAll("[data-board-tile]").length >= 3,
    "the blocks the minimap shows, drawn on the board",
  );
}

/**
 * Every control a press can reach, in the order Tab reaches them.
 */
function tabStops(): HTMLButtonElement[] {
  const all = document.querySelectorAll<HTMLButtonElement>(
    "[data-board-zoom] button",
  );
  return [...all].filter((button) => !button.disabled && button.tabIndex >= 0);
}

/**
 * At 100%: both zoom steps enabled, the level reads 100%, and the controls run their commands.
 */
export async function controlsAtHundred(): Promise<void> {
  await controlsReady();
  controls();
  expectTrue(!disabled(control("Zoom in")), "Zoom in enabled at 100%");
  expectTrue(!disabled(control("Zoom out")), "Zoom out enabled at 100%");
  const level = expectDefined(
    document.getElementById("board-zoom-level") ?? undefined,
    "level",
  );
  expectEqual((level.textContent ?? "").trim(), "100%", "the level");
  control("Zoom in").click();
  control("Zoom out").click();
  control("Fit to screen").click();
  expectSameList(
    CANVAS_CONTROL_CALLS.map((call) => call.command),
    ["app.view.zoom_in", "app.view.zoom_out", "app.view.fit"],
    "each control runs its view command",
  );
}

/**
 * At 1%: Zoom out disabled and still named with its key, Zoom in enabled.
 */
export async function controlsAtMinimum(): Promise<void> {
  await controlsReady();
  const out = control("Zoom out");
  expectTrue(disabled(out), "Zoom out disabled at 1%");
  expectTrue(!disabled(control("Zoom in")), "Zoom in enabled at 1%");
  expectTrue(
    (out.getAttribute("aria-label") ?? "") !== "",
    "the disabled control keeps its name",
  );
}

/**
 * At 400%: Zoom in disabled, so a press runs nothing; Zoom out enabled.
 */
export async function controlsAtMaximum(): Promise<void> {
  await controlsReady();
  const zoomIn = control("Zoom in");
  expectTrue(disabled(zoomIn), "Zoom in disabled at 400%");
  zoomIn.click();
  await animationFrames(1);
  expectEqual(
    CANVAS_CONTROL_CALLS.length,
    0,
    "a disabled Zoom in runs nothing",
  );
  expectTrue(!disabled(control("Zoom out")), "Zoom out enabled at 400%");
}

/**
 * Tab moves through the controls left to right, as they are drawn: the order a person reads.
 */
export async function controlsTabInOrder(): Promise<void> {
  await controlsReady();
  const stops = tabStops();
  expectTrue(stops.length >= 5, "the controls are reachable with Tab");
  const lefts = stops.map((stop) => stop.getBoundingClientRect().left);
  const sorted = [...lefts].sort((one, other) => one - other);
  expectSameList(lefts, sorted, "Tab order follows the drawn order");
}

/**
 * The minimap has no button in the card (the reference whiteboard's card holds five tools in 238 by
 * 48, ADR-0462): the zoom menu's Show minimap row is checked while the map shows, and a press asks
 * to hide it.
 */
export async function controlsMinimapToggle(): Promise<void> {
  await controlsReady();
  expectTrue(
    document.getElementById("board-zoom-minimap") === null,
    "no minimap button in the card",
  );
  await openZoomMenu();
  const row = zoomRow("Show minimap");
  expectEqual(row.getAttribute("aria-checked"), "true", "checked while the map shows");
  row.click();
  await waitUntil(
    () => CANVAS_CONTROL_CALLS.some((call) => call.command === "app.view.minimap"),
    "the row asks for the map hidden",
  );
  expectSameList(
    CANVAS_CONTROL_CALLS.filter((call) => call.command === "app.view.minimap").map((call) =>
      JSON.stringify(call.input)
    ),
    [JSON.stringify({ visible: false })],
    "the row runs app.view.minimap with visible false",
  );
}

/**
 * Help opens its menu above the controls, Keyboard shortcuts first with F1, and runs it.
 */
export async function controlsHelpMenu(): Promise<void> {
  await controlsReady();
  control("Help").click();
  await waitUntil(
    () => document.querySelector("[role='menu'][aria-label='Help']") !== null,
    "the Help menu",
  );
  const menu = expectDefined(
    document.querySelector<HTMLElement>("[role='menu'][aria-label='Help']") ??
      undefined,
    "the Help menu",
  );
  expectTrue(
    menu.getBoundingClientRect().bottom <=
      controls().getBoundingClientRect().top + 1,
    "the menu opens above the controls",
  );
  const first = expectDefined(
    menu.querySelector<HTMLElement>("[role^='menuitem']") ?? undefined,
    "the first row",
  );
  expectTrue(
    (first.textContent ?? "").includes("Keyboard shortcuts"),
    "Keyboard shortcuts first",
  );
  expectTrue((first.textContent ?? "").includes("F1"), "with its key");
  first.click();
  await waitUntil(
    () => CANVAS_CONTROL_CALLS.some((call) => call.command === "app.help.shortcuts"),
    "Keyboard shortcuts run",
  );
  // Opened again, as a person sees it.
  await waitUntil(
    () => document.querySelector("[role='menu'][aria-label='Help']") === null,
    "the menu closed by the choice",
  );
  control("Help").click();
  await waitUntil(
    () => document.querySelector("[role='menu'][aria-label='Help']") !== null,
    "the Help menu again",
  );
}

/**
 * Types `text` into a field as a person does, so React hears it.
 */
export function typeInto(field: HTMLInputElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Presses a key on an element, as the keyboard does.
 */
function keyOn(element: Element, key: string): void {
  element.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

/**
 * The zoom menu's level field.
 */
function levelField(): HTMLInputElement {
  const field = document.querySelector<HTMLInputElement>(
    "[data-zoom-menu] input",
  );
  if (field === null) throw new StoryCheckError("no zoom level field");
  return field;
}

/**
 * The open zoom menu's row with these words.
 */
function zoomRow(words: string): HTMLElement {
  const rows = document.querySelectorAll<HTMLElement>(
    "[data-zoom-menu] [role^='menuitem']",
  );
  const row = [...rows].find((candidate) => (candidate.textContent ?? "").includes(words));
  if (row === undefined) throw new StoryCheckError(`no "${words}" row`);
  return row;
}

/**
 * Opens the zoom menu from the level and waits for its field.
 */
async function openZoomMenu(): Promise<HTMLInputElement> {
  await controlsReady();
  document.getElementById("board-zoom-level")?.click();
  await waitUntil(
    () => document.querySelector("[data-zoom-menu] input") !== null,
    "the menu",
  );
  await animationFrames(2);
  return levelField();
}

/**
 * The zoom menu at 100% with a selection: the field focused with its level selected, Down to
 * the rows and Up back, 100% checked, Zoom to selection enabled, and a typed 250 glides there.
 */
export async function zoomMenuTyped(): Promise<void> {
  const field = await openZoomMenu();
  expectEqual(document.activeElement, field, "the field has the keyboard");
  expectEqual(field.value, "100%", "the field holds the level");
  expectEqual(field.selectionStart, 0, "the level selected from the start");
  expectEqual(field.selectionEnd, field.value.length, "to the end");
  expectEqual(
    zoomRow("Zoom to 100%").getAttribute("aria-checked"),
    "true",
    "100% checked",
  );
  expectEqual(
    zoomRow("Zoom to 50%").getAttribute("aria-checked"),
    "false",
    "50% not",
  );
  expectTrue(
    zoomRow("Zoom to selection").getAttribute("aria-disabled") !== "true",
    "selection",
  );
  keyOn(field, "ArrowDown");
  await animationFrames(1);
  expectEqual(
    document.activeElement,
    zoomRow("Zoom in"),
    "Down goes to the first row",
  );
  keyOn(zoomRow("Zoom in"), "ArrowUp");
  await animationFrames(1);
  expectEqual(
    document.activeElement,
    levelField(),
    "Up comes back to the field",
  );
  typeInto(levelField(), "250");
  levelField().form?.requestSubmit();
  await waitUntil(
    () => document.querySelector("[data-zoom-menu]") === null,
    "the menu closed",
  );
  expectSameList(
    CANVAS_CONTROL_CALLS.map((call) => JSON.stringify(call)),
    [JSON.stringify({ command: "app.view.zoom_to", input: { zoom: 2.5 } })],
    "250 glides to 250%",
  );
  // Opened again, as a person sees it.
  await openZoomMenu();
}

/**
 * The level field's wrapper, which the kit draws with the danger border while it is invalid.
 */
function levelFieldEdge(): HTMLElement {
  const edge = levelField().closest(".nui-input");
  expectTrue(edge instanceof HTMLElement, "the field's edge");
  return edge;
}

/**
 * The line under the level field, which the field names as what describes it.
 */
function levelHint(): HTMLElement {
  const hint = document.querySelector("[data-zoom-menu] [data-level-hint]");
  expectTrue(hint instanceof HTMLElement, "the hint under the field");
  expectEqual(
    levelField().getAttribute("aria-describedby"),
    hint.id,
    "the field described by the hint",
  );
  return hint;
}

/**
 * The zoom menu refusing what is not a level: abc leaves the view and marks the field with the
 * hint; 1000 is brought to 400% with the hint as a plain status, the field no longer marked since
 * the level was taken (#1321), and the menu stays open on the hint.
 */
export async function zoomMenuRefuses(): Promise<void> {
  const field = await openZoomMenu();
  // Text that is not a level is refused with the hint and moves nothing.
  typeInto(field, "abc");
  field.form?.requestSubmit();
  await waitUntil(
    () =>
      (document.querySelector("[data-zoom-menu]")?.textContent ?? "").includes(
        "1% to 400%",
      ),
    "the hint",
  );
  expectEqual(CANVAS_CONTROL_CALLS.length, 0, "abc moves nothing");
  expectEqual(
    levelField().getAttribute("aria-invalid"),
    "true",
    "the field marked",
  );
  expectTrue(levelFieldEdge().hasAttribute("data-invalid"), "the danger edge");
  expectEqual(levelHint().dataset["levelHint"], "invalid", "the hint an error");
  // A level past the top is brought down to 400%, which was taken, so nothing is marked.
  typeInto(levelField(), "1000");
  levelField().form?.requestSubmit();
  await waitUntil(() => levelField().value === "400%", "brought to 400%");
  expectSameList(
    CANVAS_CONTROL_CALLS.map((call) => JSON.stringify(call)),
    [JSON.stringify({ command: "app.view.zoom_to", input: { zoom: 4 } })],
    "1000 zooms to 400%",
  );
  expectTrue(
    document.querySelector("[data-zoom-menu]") !== null,
    "the menu stays on the hint",
  );
  expectEqual(
    levelField().getAttribute("aria-invalid"),
    null,
    "a level taken is not invalid",
  );
  expectTrue(!levelFieldEdge().hasAttribute("data-invalid"), "no danger edge");
  const hint = levelHint();
  expectEqual(hint.dataset["levelHint"], "status", "the hint a status");
  expectTrue((hint.textContent ?? "").includes("1% to 400%"), "the hint says the range");
}

/**
 * The zoom menu with nothing selected: Zoom to selection dimmed; Escape closes it and gives the
 * keyboard back to the level.
 */
export async function zoomMenuNoSelection(): Promise<void> {
  const field = await openZoomMenu();
  expectEqual(
    zoomRow("Zoom to selection").getAttribute("aria-disabled"),
    "true",
    "dimmed",
  );
  keyOn(field, "Escape");
  await waitUntil(
    () => document.querySelector("[data-zoom-menu]") === null,
    "Escape closes",
  );
  expectEqual(
    document.activeElement,
    document.getElementById("board-zoom-level"),
    "level",
  );
  await openZoomMenu();
}

/**
 * The zoom menu's Scroll wheel row opens a submenu of two radio rows, Pans the board checked and
 * Zooms the board beside it, and a press on Zooms the board closes the menu (#2664).
 */
export async function zoomMenuScrollWheel(): Promise<void> {
  // The submenu opens from its row, and its two rows are the radios the page now shows.
  await openZoomMenu();
  const row = zoomRow("Scroll wheel");
  row.click();
  await waitUntil(
    () => document.querySelector("[role='menuitemradio']") !== null,
    "the Scroll wheel submenu",
  );
  const radios = [...document.querySelectorAll<HTMLElement>("[role='menuitemradio']")]
    .filter((one) => /the board/.test(one.textContent ?? ""));
  expectSameList(
    radios.map((one) => (one.textContent ?? "").trim()),
    ["Pans the board", "Zooms the board"],
    "the two choices",
  );
  expectSameList(
    radios.map((one) => one.getAttribute("aria-checked")),
    ["true", "false"],
    "Pans the board is the choice kept",
  );
  // Choosing Zooms the board runs the command and closes the menu.
  const zooms = expectDefined(radios[1], "Zooms the board");
  zooms.click();
  await waitUntil(
    () => document.querySelector("[data-zoom-menu]") === null,
    "the menu closing on a choice",
  );
}
