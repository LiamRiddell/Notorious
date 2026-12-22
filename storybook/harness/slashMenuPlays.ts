/// <reference lib="dom" />
/**
 * @module
 * Play steps for the slash menu (#489, ADR-0262), on the board of a sticky, a text block, a note
 * and a frame (fixtures.ts, `convertibleBoard`): `/` alone on a line of an open sticky opens the
 * kinds it can become; letters narrow them; Enter turns the block in one `board.block.convert`
 * with the slash gone from its text, and one undo takes the conversion back; Escape closes the menu and leaves
 * the slash; a slash after anything, in a note's sum, opens nothing.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import { NOTE } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import {
  editorOf,
  editorOpen,
  letTypingSend,
  pressOn,
  typeText,
  waitForList,
  waitUntil,
} from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { runsSince } from "./toolbarPlays.ts";
import { expectInView } from "./placementChecks.ts";

/**
 * Opens an edit on block `id` with a double click, as a person does, and answers its text's
 * editor with the caret at the end of the text.
 */
async function openEditor(state: HarnessState, id: string) {
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), id),
  );
  const view = await editorOf(id);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  return view;
}

/**
 * The names of the rows the slash menu shows now, in order.
 */
function rows(): string[] {
  return [...document.querySelectorAll('[data-slash-menu] [role^="menuitem"]')]
    .map((row) => (row.textContent ?? "").trim());
}

/**
 * The Markdown rows a note's slash menu shows after the kinds, in the reference whiteboard's doc
 * order.
 */
const NOTE_MARKDOWN_ROWS = [
  "Heading 1",
  "Heading 2",
  "Heading 3",
  "Checklist",
  "Divider",
  "Quote",
] as const;

/**
 * Waits for the slash menu to show exactly `names`.
 */
async function menuShows(names: readonly string[]): Promise<void> {
  await waitForList(rows, names, "the slash menu's rows");
}

/**
 * Types a slash alone on a new line at the end of the open sticky.
 */
async function slashOnNewLine(
  view: Awaited<ReturnType<typeof openEditor>>,
): Promise<void> {
  typeText(view, "\n");
  typeText(view, "/");
  await animationFrames(3);
}

/**
 * How many times a slash is typed when the window loses the keyboard while its menu opens.
 */
const SLASH_TRIES = 3;

/**
 * Opens an edit on block `id`, types a slash alone on a new line, waits for its menu to show exactly
 * `names` and answers the editor. The menu closes and the edit ends when their window loses the
 * keyboard, as they should, and a browser that has just started takes the keyboard away once while
 * it settles. So when the window lost it, and only then, the text is put back and the slash typed
 * again, as a person would.
 */
async function openSlashMenu(state: HarnessState, id: string, names: readonly string[]) {
  let lost = 0;
  const onBlur = (event: FocusEvent) => {
    if (event.target === globalThis.window) lost += 1;
  };
  globalThis.window.addEventListener("blur", onBlur);
  try {
    let view = await openEditor(state, id);
    const before = view.state.doc.toString();
    for (let attempt = 1;; attempt += 1) {
      const lostBefore = attempt === 1 ? 0 : lost;
      await slashOnNewLine(view);
      // A try ends with the menu shown, or with the window having lost the keyboard.
      await waitUntil(
        () => sameRows(names) || lost > lostBefore && attempt < SLASH_TRIES,
        () =>
          `the slash menu showing ${names.join(", ")}; it shows ${JSON.stringify(rows())}, the ` +
          `text is ${JSON.stringify(view.state.doc.toString())}, the editor is ${
            editorOpen(id) ? "open" : "closed"
          } and the window lost the keyboard ${lost} times`,
      );
      // Two frames on, a menu that was already leaving with its window has shown it.
      await animationFrames(2);
      if (sameRows(names) && lost === lostBefore && editorOpen(id)) return view;
      // The menu closed with the window, and the edit may have ended too, a moment later.
      await letTypingSend();
      if (!editorOpen(id)) view = await openEditor(state, id);
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: before },
        selection: { anchor: before.length },
      });
      await waitUntil(() => rows().length === 0, "the closed menu gone");
    }
  } finally {
    globalThis.window.removeEventListener("blur", onBlur);
  }
}

/**
 * Whether the slash menu shows exactly `names` now.
 */
function sameRows(names: readonly string[]): boolean {
  return JSON.stringify(rows()) === JSON.stringify(names);
}

/**
 * `/` alone on a new line of an open sticky shows Text and Note, not Sticky; the slash stays in
 * the text until a kind is chosen.
 */
export async function slashOpensTheMenu(): Promise<void> {
  const state = await settledHarness();
  expectInView(state, "convert-sticky", "the sticky the story is about");
  const view = await openSlashMenu(state, "convert-sticky", ["Text", "Note"]);
  expectEqual(
    view.state.doc.toString(),
    "Hello\n/",
    "the slash is in the text",
  );
}

/**
 * "/no" narrows to Note; Enter turns the sticky into a note in one change, the slash and what
 * followed it gone from the text, the edit ended with the block selected; one Ctrl+Z puts the
 * sticky back with its text.
 */
export async function slashEnterTurnsTheBlock(): Promise<void> {
  const state = await settledHarness();
  expectInView(state, "convert-sticky", "the sticky the story is about");
  const view = await openEditor(state, "convert-sticky");
  await slashOnNewLine(view);
  typeText(view, "no");
  await menuShows(["Note"]);
  const from = state.log().length;
  await pressOn(view, "Enter");
  await waitUntil(
    () => state.block("convert-sticky")?.kind === NOTE.kind,
    "a note",
  );
  await letTypingSend();
  const calls = runsSince(state, from);
  expectTrue(
    calls.at(-1) === "board.block.convert",
    "the conversion is the last change",
  );
  expectTrue(
    !(state.block("convert-sticky")?.text ?? "").includes("/"),
    "no slash left in the text",
  );
  expectTrue(state.edit().phase === "idle", "the edit ended");
  // The menu leaves toward its anchor (#1936), so its row is drawn until the exit ends.
  await waitUntil(() => rows().length === 0, "the menu gone");
  expectSameList(rows(), [], "the menu gone");
  // One undo takes the conversion back; the text is what it was without the slash.
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("convert-sticky")?.kind === STICKY.kind,
    "the sticky back",
  );
  expectTrue(
    (state.block("convert-sticky")?.text ?? "").startsWith("Hello"),
    "its text back, without the slash",
  );
}

/**
 * Down moves the choice, Escape closes the menu and nothing else: the slash stays as text, the
 * edit stays open and the block stays what it was.
 */
export async function slashEscapeKeepsTheText(): Promise<void> {
  const state = await settledHarness();
  expectInView(state, "convert-sticky", "the sticky the story is about");
  const view = await openSlashMenu(state, "convert-sticky", ["Text", "Note"]);
  await pressOn(view, "ArrowDown");
  await pressOn(view, "Escape");
  await waitUntil(() => rows().length === 0, "the menu closed");
  expectEqual(view.state.doc.toString(), "Hello\n/", "the slash stays");
  expectTrue(state.edit().phase === "editing", "the edit is still open");
  expectEqual(
    state.block("convert-sticky")?.kind,
    STICKY.kind,
    "still a sticky",
  );
}

/**
 * In a note, a slash after a sum is a division: no menu opens. A slash alone on a line of the
 * note does, with the kinds and its Markdown rows, and a space after it closes the menu and leaves
 * the text for Solve.
 */
export async function slashIsDivisionInANote(): Promise<void> {
  const state = await settledHarness();
  const view = await openEditor(state, "convert-note");
  typeText(view, " / 2");
  await animationFrames(3);
  expectSameList(rows(), [], "no menu for a division");
  typeText(view, "\n");
  typeText(view, "/");
  await animationFrames(3);
  // A note's menu offers the other kinds, then its Markdown rows (#1839, ADR-0467).
  await menuShows(["Sticky", "Text", ...NOTE_MARKDOWN_ROWS]);
  typeText(view, " ");
  await waitUntil(() => rows().length === 0, "a space closes the menu");
  expectTrue(
    view.state.doc.toString().endsWith("\n/ "),
    "the text is left as typed",
  );
}
