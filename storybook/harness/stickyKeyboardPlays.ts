/// <reference lib="dom" />
/**
 * @module
 * The sticky made with the keyboard alone (#1891, sticky.md section 12, rubric R10): N arms the
 * sticky tool, Enter with nothing selected places one at the middle of the view, selected and
 * announced as "Sticky note added", Enter again opens its text, typing fills it and Escape leaves
 * the text and then the selection, with no pointer event anywhere. The key presses go to the window as
 * the board's shortcuts hear them; the announcement is read from what the board said.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, editorOpen, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * What the board said so far, oldest first.
 */
function said(state: HarnessState): string[] {
  return state.log().flatMap((event) => event.kind === "say" ? [event.message] : []);
}

/**
 * N arms the sticky tool and Enter, with nothing selected, places one at the middle of the view,
 * selected, saying "Sticky note added"; answers the sticky made.
 */
async function placedByEnter(state: HarnessState): Promise<string> {
  const before = state.blocks().length;
  const saidBefore = said(state).length;
  // N arms the sticky tool; with nothing selected, Enter places one at the middle of the view.
  await pressKey("n");
  await waitUntil(() => state.tool() === STICKY.kind, "the sticky tool armed by N");
  await pressKey("Enter");
  await waitUntil(() => state.blocks().length === before + 1, "a sticky placed by Enter");
  const made = expectDefined(state.blocks().at(-1), "the new block");
  expectEqual(made.kind, STICKY.kind, "a sticky was made");
  expectEqual(state.selection().join(","), made.id, "the new sticky is selected");
  expectEqual(said(state).slice(saidBefore).join("|"), "Sticky note added", "the sentence");
  return made.id;
}

/**
 * Enter opens the sticky's text, typing fills it and Escape on the field leaves it with the
 * sticky still selected.
 */
async function typedAndLeft(state: HarnessState, id: string): Promise<void> {
  await pressKey("Enter");
  await waitUntil(() => editorOpen(id), "the sticky's text open");
  const editor = await editorOf(id);
  typeText(editor, "Ship it");
  // Escape is pressed on the field that has the keyboard, as the browser sends it.
  await pressOn(editor, "Escape");
  await waitUntil(() => !editorOpen(id), "the text left");
  expectEqual(state.block(id)?.text, "Ship it", "the typed words are kept");
  expectEqual(state.selection().join(","), id, "still selected after the text");
}

/**
 * N, Enter, the words and Escape make a sticky and leave it, announced, by keys alone.
 */
export async function stickyMadeByKeyboardAlone(): Promise<void> {
  const state = await settledHarness();
  state.select([]);
  const before = state.blocks().length;
  await typedAndLeft(state, await placedByEnter(state));
  // Escape steps back one thing at a time: the armed sticky tool first, then the selection.
  await pressKey("Escape");
  await waitUntil(() => state.tool() !== STICKY.kind, "the sticky tool put down by Escape");
  if (state.selection().length > 0) await pressKey("Escape");
  await waitUntil(() => state.selection().length === 0, "the selection left by Escape");
  expectTrue(state.blocks().length === before + 1, "exactly one sticky was made");
}
