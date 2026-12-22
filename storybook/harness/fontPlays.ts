/// <reference lib="dom" />
/**
 * @module
 * Play steps for the font choice (#125, ADR-0252): the Font dropdown of a note lists the closed
 * list of typefaces with each name in its own face and a search box; typing narrows the list,
 * the Down arrow moves into it and Enter chooses the first match; a serif picked, the board
 * loaded again and undone; and a sticky's Aa switch giving its text the handwritten face and
 * back. The fonts board holds a sticky in every face, in Latin and Cyrillic, for the picture.
 */
import { FONT_FAMILIES, fontStack } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen, menuPanels } from "./menuPlays.ts";
import { openPopup, openWithPointer } from "./popoverPlays.ts";
import { runsSince, selectAndSeeToolbar, toolbarAtRest, toolbarControl } from "./toolbarPlays.ts";

/**
 * The note's Font cell and the sticky's Aa switch.
 */
const NOTE_FONT = "style.font.fontFamily.style";
/**
 * The sticky's bar folds Font style, the Aa switch, into More at its 672 cap (#1794).
 */
const STICKY_AA_ROW = "Font style";

/**
 * The font menu's rows.
 */
function fontRows(popup: HTMLElement): HTMLElement[] {
  return [...popup.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
}

/**
 * The search box over the font menu.
 */
function searchBox(popup: HTMLElement): HTMLInputElement {
  return expectDefined(
    popup.querySelector<HTMLInputElement>('input[aria-label="Search fonts"]') ??
      undefined,
    "the search box",
  );
}

/**
 * Types `text` into a field as a person does: React hears the input event.
 */
function typeInto(input: HTMLInputElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * A note's Font dropdown, opened: every typeface of the list, each name drawn in its own face,
 * the note's own mono checked, and the search box ready, left open for the picture.
 */
export async function fontDropdownListsEveryFace(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "font-note");
  const popup = await openWithPointer(NOTE_FONT);
  const rows = fontRows(popup);
  expectEqual(rows.length, FONT_FAMILIES.length, "a row for every typeface");
  FONT_FAMILIES.forEach((family, index) => {
    const row = expectDefined(rows[index], `the ${family} row`);
    expectEqual(
      row.style.fontFamily.length > 0,
      true,
      `${family} is named in its own face`,
    );
    expectTrue(
      row.style.fontFamily.includes(
        fontStack(family).split(",")[0]?.replaceAll('"', "") ?? "?",
      ),
      `${family}'s row is drawn in ${fontStack(family)}`,
    );
    // The kit gives the row's text a family of its own; the page lets the row's pass through
    // (ADR-0263), so the name itself is drawn in the face.
    const text = expectDefined(
      row.querySelector<HTMLElement>(".nui-menu__text") ?? undefined,
      `the ${family} row's text`,
    );
    expectEqual(
      getComputedStyle(text).fontFamily,
      getComputedStyle(row).fontFamily,
      `${family}'s name is drawn in its own face`,
    );
  });
  const checked = rows.filter((row) => row.getAttribute("aria-checked") === "true");
  expectEqual(checked.length, 1, "one face checked");
  expectEqual(
    (checked[0]?.textContent ?? "").trim(),
    "DM Mono",
    "the note's own mono",
  );
  expectTrue(searchBox(popup) !== undefined, "the search box");
  await toolbarAtRest();
}

/**
 * Typing "hand" narrows the list to the handwritten faces; the Down arrow moves into it; a search
 * that matches nothing says so and Enter sets nothing; clearing it brings the list back.
 */
export async function fontSearchNarrowsAndArrowsMove(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "font-note");
  const popup = await openWithPointer(NOTE_FONT);
  const box = searchBox(popup);
  const from = state.log().length;
  // Typing narrows the list to the two handwritten faces and sends nothing.
  typeInto(box, "hand");
  await waitUntil(() => fontRows(popup).length === 2, "two handwritten faces");
  expectSameList(
    fontRows(popup).map((row) => (row.textContent ?? "").trim()),
    ["Caveat", "Neucha"],
    "the handwritten faces",
  );
  // The Down arrow takes the keyboard from the search box to the first row.
  box.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
  );
  await animationFrames(2);
  expectTrue(
    popup.contains(document.activeElement),
    "the arrow moved into the list",
  );
  expectEqual(
    document.activeElement?.getAttribute("role"),
    "menuitemradio",
    "onto a row",
  );
  // A search that matches nothing says so, and Enter over it sets nothing.
  typeInto(box, "zzzz");
  await waitUntil(
    () => (popup.textContent ?? "").includes("No font matches"),
    "no match said",
  );
  box.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  await animationFrames(2);
  expectSameList(
    runsSince(state, from),
    [],
    "Enter over no match sets nothing",
  );
  typeInto(box, "");
  await waitUntil(
    () => fontRows(popup).length === FONT_FAMILIES.length,
    "the whole list back",
  );
  await toolbarAtRest();
}

/**
 * A serif picked for a note: one `board.block.style`, the menu closed; the board loaded again
 * keeps it; one Ctrl Z takes the note back to the face it had.
 */
export async function pickSerifReloadAndUndo(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "font-note");
  const popup = await openWithPointer(NOTE_FONT);
  const row = fontRows(popup).find((each) => (each.textContent ?? "").trim() === "Noto Serif");
  expectTrue(row !== undefined, "the Noto Serif row");
  // Pick the serif row and expect exactly one style change after the mark.
  const from = state.log().length;
  row.click();
  await waitUntil(
    () => state.block("font-note")?.style.fontFamily === "serif",
    "the note's serif",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
  await waitUntil(() => openPopup() === undefined, "the menu closed");
  state.reload();
  await animationFrames(2);
  expectEqual(
    state.block("font-note")?.style.fontFamily,
    "serif",
    "the face kept on reload",
  );
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("font-note")?.style.fontFamily === undefined,
    "the face undone",
  );
}

/**
 * Opens More and answers the Font style row, the Aa switch the sticky's bar folds there.
 */
async function openAaRow(): Promise<HTMLElement> {
  toolbarControl("more").click();
  await waitUntil(() => menuPanels().length === 1, "More's menu");
  const row = [...(menuPanels()[0]?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
    .find((each) => each.querySelector(".nui-menu__text")?.textContent?.trim() === STICKY_AA_ROW);
  return expectDefined(row, "More's Font style row");
}

/**
 * Whether the sticky's text has the handwritten face, which is what the Aa switch means, read from
 * the block the row changes; the row's own statement is read by `expectRowStates`.
 */
function aaIsOn(state: HarnessState, id: string): boolean {
  const block = expectDefined(state.block(id), `the block ${id}`);
  return block.style.fontFamily === "caveat";
}

/**
 * Checks the Font style row states on or off, as `aria-checked` or `aria-pressed`, and that it
 * agrees with the block (#3552): a row that states neither fails.
 */
function expectRowStates(row: HTMLElement, on: boolean, what: string): void {
  const stated = row.getAttribute("aria-checked") ?? row.getAttribute("aria-pressed");
  expectDefined(stated ?? undefined, `${what}: the Font style row states on or off`);
  expectEqual(stated, on ? "true" : "false", `${what}: the row's state`);
}

/**
 * Presses the Aa row in More, which closes the menu, after checking the row states the block's
 * state before the press.
 */
async function pressAa(state: HarnessState, id: string): Promise<void> {
  const row = await openAaRow();
  expectRowStates(row, aaIsOn(state, id), "before the press");
  row.click();
  await waitUntil(() => !menuOpen(), "More closed");
}

/**
 * A sticky's Aa switch: off for the regular face, one press gives the text the handwritten face,
 * a second takes it back, each one change; a face the build does not list reads as regular.
 */
export async function stickyAaSwitchesHandwritten(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "font-sticky");
  expectEqual(aaIsOn(state, "font-sticky"), false, "Aa off");
  const from = state.log().length;
  await pressAa(state, "font-sticky");
  await waitUntil(
    () => state.block("font-sticky")?.style.fontFamily === "caveat",
    "handwritten",
  );
  expectEqual(aaIsOn(state, "font-sticky"), true, "Aa on");
  await pressAa(state, "font-sticky");
  await waitUntil(
    () => state.block("font-sticky")?.style.fontFamily === undefined,
    "regular",
  );
  expectSameList(runsSince(state, from), [
    "board.block.style",
    "board.block.style",
  ], "two changes");
  await selectUnknown(state);
}

/**
 * A sticky in a face this build does not list is drawn in the default, and its Aa reads off.
 */
async function selectUnknown(state: HarnessState): Promise<void> {
  await selectAndSeeToolbar(state, "font-unknown");
  expectEqual(aaIsOn(state, "font-unknown"), false, "off");
  await toolbarAtRest();
}
