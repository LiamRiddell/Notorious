/// <reference lib="dom" />
/**
 * @module
 * Find on the board's plays (#210), on the small board: Ctrl+F opens the bar with the keyboard in
 * its field; typing lists the matches and counts them; Enter steps to the next, bringing the
 * block into view, and wraps after the last; Escape closes the bar and leaves the current match
 * selected; a query nothing matches says "No results" and outlines nothing; text that looks like a
 * pattern is read as text. Keys are dispatched on what has focus, as the browser sends them.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { setSavedIndexOff } from "./findHarness.ts";
import { keyOnFocus } from "./railPlays.ts";
import { expectTypeStyle } from "./typeStyleChecks.ts";

/**
 * The bar's field.
 */
function field(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    "[data-find-bar] input",
  );
  if (input === null) throw new StoryCheckError("no find bar");
  return input;
}

/**
 * What the bar's count says.
 */
function count(): string {
  return document.querySelector("[data-find-count]")?.textContent?.trim() ?? "";
}

/**
 * How many matches the canvas outlines now.
 */
function outlined(state: HarnessState): number {
  return state.overlay()?.found?.length ?? 0;
}

/**
 * Opens the bar with Ctrl+F and waits for the keyboard to be in its field.
 */
export async function openBar(): Promise<HTMLInputElement> {
  await keyOnFocus("f", { ctrlKey: true });
  await waitUntil(
    () => document.querySelector("[data-find-bar]") !== null,
    "the find bar",
  );
  await waitUntil(
    () => document.activeElement === field(),
    "the keyboard in the field",
  );
  return field();
}

/**
 * Types `query` into the bar and waits for its answer.
 */
export async function typeQuery(query: string): Promise<void> {
  typeInto(field(), query);
  await waitUntil(() => count() !== "" && count() !== "Searching", "the count");
}

/**
 * Where a block's middle is on screen, in the canvas.
 */
function middleOf(state: HarnessState, id: string): { x: number; y: number } {
  const bounds = state.blockBounds(id);
  if (bounds === undefined) throw new StoryCheckError(`no block ${id}`);
  const zoom = state.camera().zoom;
  const camera = state.camera();
  return {
    x: (bounds.x + bounds.w / 2 - camera.x) * zoom,
    y: (bounds.y + bounds.h / 2 - camera.y) * zoom,
  };
}

/**
 * Ctrl+F, a word, Enter twice and a third time: the matches are counted, outlined, stepped through
 * in reading order and brought into view, and the third wraps to the first.
 */
export async function findAndStep(): Promise<void> {
  // Open, type, then step through both matches and around again.
  const state = await settledHarness();
  await openBar();
  await typeQuery("to");
  expectEqual(count(), "2 results", "two blocks start a word with 'to'");
  expectEqual(outlined(state), 2, "both matches outlined");
  // The count is metadata, so it is text-caption, a step under the field's text (#1183).
  expectTypeStyle(document.querySelector("[data-find-count]"), "caption");
  await keyOnFocus("Enter");
  expectEqual(count(), "1 of 2", "the first match");
  await waitForSteadyCamera(() => state.camera());
  const first = middleOf(state, "note-budget");
  expectTrue(
    first.x > 0 && first.y > 0 && first.x < state.canvas.clientWidth &&
      first.y < state.canvas.clientHeight,
    `the budget note is in view (${first.x}, ${first.y})`,
  );
  await keyOnFocus("Enter");
  expectEqual(count(), "2 of 2", "the second match, the plan note");
  await waitForSteadyCamera(() => state.camera());
  const second = middleOf(state, "note-plan");
  expectTrue(
    second.x > 0 && second.y > 0 && second.x < state.canvas.clientWidth,
    `the plan note is in view (${second.x}, ${second.y})`,
  );
  await keyOnFocus("Enter");
  expectEqual(count(), "1 of 2", "the third Enter wraps to the first");
  await keyOnFocus("Enter", { shiftKey: true });
  expectEqual(count(), "2 of 2", "Shift+Enter goes back");
}

/**
 * Escape closes the bar, takes the outlines away and leaves the current match selected.
 */
export async function findCloseSelects(): Promise<void> {
  const state = await settledHarness();
  await openBar();
  await typeQuery("to");
  await keyOnFocus("Enter");
  await keyOnFocus("Escape");
  // The bar leaves upward over one beat before it is gone (design 4.3.5).
  await waitUntil(() => document.querySelector("[data-find-bar]") === null, "the bar is gone");
  expectTrue(
    document.querySelector("[data-find-bar]") === null,
    "the bar is gone",
  );
  expectEqual(outlined(state), 0, "no outlines are left");
  expectEqual(
    state.selection().join(","),
    "note-budget",
    "the current match is selected",
  );
}

/**
 * A query nothing matches says so, outlines nothing and leaves the buttons off; text shaped like
 * a pattern is only text.
 */
export async function findNothing(): Promise<void> {
  const state = await settledHarness();
  await openBar();
  await typeQuery("zzzz");
  expectEqual(count(), "No results", "nothing matches");
  expectEqual(outlined(state), 0, "nothing outlined");
  const next = document.querySelector<HTMLButtonElement>(
    "[aria-label='Next match']",
  );
  expectTrue(next?.disabled === true, "Next match is off");
  await typeQuery(".*");
  expectEqual(
    count(),
    "No results",
    "a pattern is read as text and matches nothing",
  );
  await typeQuery("<script>alert(1)</script>");
  expectEqual(count(), "No results", "markup is read as text");
  expectTrue(
    document.querySelector("[data-find-bar] script") === null,
    "no script element",
  );
}

/**
 * An encrypted vault whose key could not be used keeps no saved search index (#1485): the bar still
 * finds and counts, and says once, calmly, that the files are safe and the index is built again
 * at each start. The note is gone when the index is saved again.
 */
export async function findSavedIndexOff(): Promise<void> {
  // The stand-in index says the saved index is off while the bar is used, and is put right after.
  const state = await settledHarness();
  setSavedIndexOff(true);
  try {
    await openBar();
    await typeQuery("to");
    expectEqual(count(), "2 results", "search still finds the matches");
    expectEqual(outlined(state), 2, "and outlines them");
    const note = document.querySelector("[data-find-note]");
    expectEqual(
      note?.textContent?.trim(),
      "Your files are safe. Search is not saving its index for this vault, so it builds it again at each start",
      "the bar says the saved index is off",
    );
    expectTypeStyle(note, "caption");
    setSavedIndexOff(false);
    await typeQuery("tot");
    await typeQuery("to");
    expectEqual(
      document.querySelector("[data-find-note]")?.textContent?.trim(),
      "",
      "nothing is said when the index is saved",
    );
  } finally {
    setSavedIndexOff(false);
  }
}

/**
 * A match on a collapsed note: stepping to it brings the camera there and, once the camera has
 * landed, opens the note's peek without expanding the note for anyone (#771); Escape closes the bar
 * and the note stays collapsed.
 */
export async function findPeeksCollapsedNote(): Promise<void> {
  const state = await settledHarness();
  // Collapse the budget note and wait until no peek is open.
  expectTrue(
    state.remote([{
      command: "board.block.collapse",
      input: { ids: ["note-budget"] },
    }]),
    "the budget note collapsed",
  );
  await waitUntil(
    () => state.block("note-budget")?.collapsed === true,
    "the note collapsed",
  );
  await animationFrames(20);
  expectTrue(
    document.querySelector("[data-peek]") === null,
    "no peek before the search",
  );
  // Search for text inside the collapsed note and step to the match.
  await openBar();
  await typeQuery("Hotel");
  expectEqual(count(), "1 result", "the collapsed note's text is found");
  await keyOnFocus("Enter");
  await waitUntil(
    () => document.querySelector("[data-peek]") !== null,
    "the peek of the match",
  );
  expectEqual(
    document.querySelector("[data-peek]")?.getAttribute("data-peek"),
    "note-budget",
    "the peek is the note's",
  );
  expectTrue(
    state.block("note-budget")?.collapsed === true,
    "the note is still collapsed",
  );
}

/**
 * Whether block `id` is drawn faint: its card's opacity under 1, as the kit draws cards at this
 * zoom.
 */
function faint(id: string): boolean {
  const card = document.querySelector<HTMLElement>(`[data-block="${id}"]`);
  return card !== null && Number(getComputedStyle(card).opacity) < 1;
}

/**
 * Typing a query, with nothing else moving, dims the cards that do not match and keeps the matches
 * whole; clearing the query brings every card back. Nothing else redraws the board meanwhile, so
 * the dimming is the find's own.
 */
export async function findDimsTheRest(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(() => state.kitCardsDrawn(), "the blocks drawn as cards");
  await openBar();
  await typeQuery("to");
  await waitUntil(
    () => faint("note-days") && faint("sticky-pack"),
    "the cards that do not match faint",
  );
  expectTrue(
    !faint("note-budget") && !faint("note-plan"),
    "the matches drawn whole",
  );
  typeInto(field(), "");
  await waitUntil(
    () => !faint("note-days") && !faint("sticky-pack"),
    "every card whole again",
  );
}

/**
 * The replace row's field.
 */
function replaceField(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    "[data-find-replace-row] input",
  );
  if (input === null) throw new StoryCheckError("no replace row");
  return input;
}

/**
 * A button of the replace row, by its name.
 */
function replaceButton(name: string): HTMLButtonElement {
  // The kit names a button by its text, so the row's buttons are told apart by what they say.
  const buttons = document.querySelectorAll<HTMLButtonElement>(
    "[data-find-replace-row] button",
  );
  const button = [...buttons].find((each) => each.textContent?.trim() === name);
  if (button === undefined) throw new StoryCheckError(`no ${name} button`);
  return button;
}

/**
 * What the bar says about the last replace.
 */
function outcome(): string {
  return document.querySelector("[data-find-outcome]")?.textContent?.trim() ?? "";
}

/**
 * Opens find and replace with Ctrl+H and waits for the row and the keyboard in the find field.
 */
async function openReplaceBar(): Promise<void> {
  await keyOnFocus("h", { ctrlKey: true });
  await waitUntil(
    () => document.querySelector("[data-find-replace-row]") !== null,
    "the replace row",
  );
  await waitUntil(
    () => document.activeElement === field(),
    "the keyboard in the find field",
  );
}

/**
 * Ctrl+H shows the replace row; with a word and its replacement, Replace all changes every
 * occurrence on the board as one change, the bar says what changed, and one undo puts it back.
 */
export async function findReplaceAll(): Promise<void> {
  // Open find and replace, fill both fields and press Replace all.
  const state = await settledHarness();
  await openReplaceBar();
  await typeQuery("Flights");
  typeInto(replaceField(), "Fares");
  replaceButton("Replace all").click();
  await waitUntil(
    () => state.block("note-budget")?.text.includes("Fares: 2 * 420") === true,
    "the first occurrence replaced",
  );
  expectEqual(
    state.block("note-budget")?.text,
    "# Travel\nFares: 2 * 420\nHotel: 5 * 135\nTotal: Fares + Hotel",
    "both occurrences replaced and nothing else touched",
  );
  await waitUntil(() => outcome() !== "", "what the bar says");
  expectEqual(outcome(), "Replaced 2 times in 1 item.", "what changed");
  // One undo takes every occurrence back.
  await keyOnFocus("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("note-budget")?.text.includes("Flights: 2 * 420") === true,
    "one undo puts every occurrence back",
  );
  expectEqual(
    state.block("note-budget")?.text,
    "# Travel\nFlights: 2 * 420\nHotel: 5 * 135\nTotal: Flights + Hotel",
    "the note is as it was",
  );
}

/**
 * Match case and Whole word narrow what Replace all changes: a lower-case word with Match case
 * changes nothing in a note that holds it capitalized.
 */
export async function findReplaceMatchCase(): Promise<void> {
  const state = await settledHarness();
  await openReplaceBar();
  await typeQuery("flights");
  typeInto(replaceField(), "Fares");
  const matchCase = document.querySelector<HTMLInputElement>(
    "[data-find-bar] input[type='checkbox'], [data-find-bar] [role='checkbox']",
  );
  expectTrue(matchCase !== null, "the Match case box is there");
  matchCase?.click();
  await waitUntil(
    () => document.querySelector("[aria-checked='true'], input:checked") !== null,
    "Match case on",
  );
  replaceButton("Replace all").click();
  await waitUntil(() => outcome() !== "", "what the bar says");
  expectEqual(outcome(), "Nothing to replace.", "no occurrence is lower case");
  expectTrue(
    state.block("note-budget")?.text.includes("Flights: 2 * 420") === true,
    "the note is as it was",
  );
}

/**
 * A block that is locked is left alone and named: the rest of the board still changes, and the
 * bar says which block was left and who locked it.
 */
export async function findReplaceSkipsLocked(): Promise<void> {
  const state = await settledHarness();
  expectTrue(
    state.remote([{ command: "board.block.lock", input: { ids: ["note-days"] } }]),
    "the days note locked",
  );
  await waitUntil(() => state.block("note-days")?.locked === true, "the note locked");
  await openReplaceBar();
  await typeQuery("Leave");
  typeInto(replaceField(), "Allowance");
  replaceButton("Replace all").click();
  await waitUntil(() => outcome() !== "", "what the bar says");
  expectTrue(
    outcome().startsWith("Nothing to replace. Left alone: a note locked by "),
    `the bar names the locked note (${outcome()})`,
  );
  expectTrue(
    state.block("note-days")?.text.includes("Leave: 12 days") === true,
    "the locked note is as it was",
  );
}

/**
 * Replace changes the first occurrence in the current match, then the camera goes to the next.
 */
export async function findReplaceOne(): Promise<void> {
  const state = await settledHarness();
  await openReplaceBar();
  await typeQuery("Used");
  typeInto(replaceField(), "Taken");
  replaceButton("Replace").click();
  await waitUntil(
    () => state.block("note-days")?.text.includes("Taken: 5 days") === true,
    "the first occurrence replaced",
  );
  expectEqual(
    state.block("note-days")?.text,
    "Leave: 12 days\nTaken: 5 days\nLeft: Leave - Used",
    "only the first occurrence changed",
  );
  await waitUntil(() => outcome() !== "", "what the bar says");
  expectEqual(outcome(), "Replaced once in 1 item.", "what changed");
}

/**
 * With Find and replace held back, the open bar draws no chevron, no replace row and no replace
 * options, and Ctrl+H leaves it as it was.
 */
export async function findReplaceHeld(): Promise<void> {
  await settledHarness();
  await openBar();
  await typeQuery("Flights");
  expectEqual(
    document.querySelector("[data-find-replace-toggle]"),
    null,
    "no chevron to show a replace row",
  );
  await keyOnFocus("h", { ctrlKey: true });
  // The key is given a beat to do something, and it must do nothing.
  await new Promise((resolve) => setTimeout(resolve, 100));
  expectEqual(document.querySelector("[data-find-replace-row]"), null, "Ctrl+H shows no row");
  expectEqual(document.querySelector("[data-find-bar]") !== null, true, "the bar stays open");
}
