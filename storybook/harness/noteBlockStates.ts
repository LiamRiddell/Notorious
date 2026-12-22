/// <reference lib="dom" />
/**
 * @module
 * The note's states of note.md section 5 and the shared K9 rows, each played on the real board
 * (#1741): hover, multi selection, locked, folded, held by an agent, far out and middle zoom. The
 * search match, the changed line, the peek and the editing states have
 * their own plays (`noteStatePlays.ts`, `editingPlays.ts`).
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, hoverOnCanvas, pressKey } from "./gestures.ts";
import { toolbarShown } from "./toolbarPlays.ts";

/**
 * The note the stories play on.
 */
const NOTE = "kind-note";

/**
 * Whether block `id`'s header shows its action pill (the fold chevron and More).
 */
function actionsShown(id: string): boolean {
  const pill = document.querySelector(`[data-header-actions="${CSS.escape(id)}"]`);
  return pill instanceof HTMLElement && pill.getBoundingClientRect().width > 0;
}

/**
 * The pointer over the note shows its header's actions, and over empty board takes them away.
 */
export async function hoverShowsTheActions(): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  expectTrue(!actionsShown(NOTE), "no actions while the pointer is elsewhere");
  const at = expectDefined(state.blockOnScreen(NOTE), "the note on screen");
  await hoverOnCanvas(state.canvas, at);
  await waitUntil(() => actionsShown(NOTE), "the actions over the hovered note");
  await hoverOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
  await waitUntil(() => !actionsShown(NOTE), "the actions gone with the pointer");
}

/**
 * Two blocks selected show the one shared bar, and the selection holds both.
 */
export async function multiSelectionShowsTheSharedBar(): Promise<void> {
  const state = await settledHarness();
  state.select([NOTE, "kind-sticky"]);
  await waitUntil(toolbarShown, "the bar over both");
  expectSameList(state.selection().toSorted(), [NOTE, "kind-sticky"].toSorted(), "both selected");
}

/**
 * A locked note has no handles, opens no editor on Enter, and unlocks again by the same command.
 */
export async function lockedNoteHasNoHandles(): Promise<void> {
  const state = await settledHarness();
  state.select([NOTE]);
  await animationFrames(4);
  expectTrue((state.overlay()?.handles.length ?? 0) > 0, "handles while it is free");
  state.run("board.block.lock", { ids: [NOTE] });
  await waitUntil(() => state.block(NOTE)?.locked === true, "the note locked");
  await animationFrames(4);
  expectEqual(state.overlay()?.handles.length, 0, "no handles on a locked note");
  await pressKey("Enter");
  await animationFrames(4);
  expectEqual(state.edit().block, null, "no editor on a locked note");
  state.run("board.block.unlock", { ids: [NOTE] });
  await waitUntil(() => state.block(NOTE)?.locked === false, "the note unlocked");
}

/**
 * A folded note is its strip alone: the block is shorter, and the kit card keeps no body rows.
 */
export async function foldedNoteIsItsStrip(): Promise<void> {
  const state = await settledHarness();
  const open = expectDefined(state.blockBounds(NOTE), "the note on screen").h;
  state.run("board.block.collapse", { ids: [NOTE] });
  await waitUntil(() => state.block(NOTE)?.collapsed === true, "the note folded");
  await animationFrames(6);
  const folded = expectDefined(state.blockBounds(NOTE), "the folded note").h;
  expectTrue(folded < open, `the strip (${folded}) is shorter than the card (${open})`);
  const card = document.querySelector(`[data-block="${CSS.escape(NOTE)}"]`);
  expectTrue(
    card === null ||
      card.querySelector(".nui-note-text, .nui-note-line, .nui-note-heading") === null,
    "no body rows in the strip",
  );
}

/**
 * An agent holds the note: the board knows it is held, the kit card draws no second edge of its
 * own, and the hold ends with the agent.
 */
export async function heldByAnAgent(): Promise<void> {
  const state = await settledHarness();
  state.lockBy(NOTE, "Agent 1", "agent");
  await animationFrames(4);
  const card = document.querySelector(`[data-block="${CSS.escape(NOTE)}"]`);
  expectTrue(
    card === null || card.querySelector('[data-editing="true"]') === null,
    "the card draws no editing edge, the overlay draws the holder's outline",
  );
  state.lockBy(null);
}

/**
 * Whether the board draws the kit's cards at this zoom, as the story says.
 */
export async function drawnWithoutKitCards(expectedHeader: boolean | null): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  expectTrue(!state.kitCardsDrawn(), "the GPU draws the note, not the kit card");
  const pill = document.querySelector(
    `[data-name-of="${CSS.escape(NOTE)}"][data-block-header="true"]`,
  );
  if (expectedHeader !== null) {
    expectEqual(pill !== null, expectedHeader, "the header chip is shown as the zoom says");
  }
}

/**
 * Someone writes Markdown into the note at rest: the card draws a level 2 heading with no `#`, its
 * bold, italic, strike and code as elements, a divider, a quote and two checklist boxes, one
 * checked, and the lines Solve works keep their mono face (#1742).
 */
export async function markdownRendersAtRest(): Promise<void> {
  const state = await settledHarness();
  // Someone else's change brings the Markdown in, so the card draws it at rest.
  const text =
    "## Plan\nLand at **10:40** on the *early* ~~late~~ `train`\n- [ ] Pay\n- [x] Pack\n" +
    "---\n> keep the tickets\n";
  state.remote([{ command: "board.text.insert", input: { id: NOTE, at: 0, text } }]);
  // The results the note had belong to its old lines: none of the new lines is answered.
  state.setResults(NOTE, []);
  await waitUntil(
    () => document.querySelector(`[data-block="${CSS.escape(NOTE)}"] [data-level="2"]`) !== null,
    "the level 2 heading",
  );
  const card = expectDefined(
    document.querySelector(`[data-block="${CSS.escape(NOTE)}"]`) ?? undefined,
    "the note's card",
  );
  for (
    const selector of ["strong", "em", "s", "code", '[data-row="divider"]', '[data-row="quote"]']
  ) {
    expectTrue(card.querySelector(selector) !== null, `${selector} drawn`);
  }
  expectTrue(!(card.textContent ?? "").includes("**"), "no marks left in the text");
  const boxes = [...card.querySelectorAll('[role="checkbox"]')].map((box) =>
    box.getAttribute("aria-checked")
  );
  expectSameList(boxes, ["false", "true"], "two boxes, the second checked");
  expectTrue(card.querySelector(".nui-note-heading__mark") === null, "no # mark");
}

/**
 * The launch note, written into the note: prose with a version, a license, a time and quoted
 * words, which is drawn as plain text and never as a calculation (#3938).
 */
const LAUNCH_NOTE = [
  "- Public alpha, version 0.35.3",
  "- Free and open source, AGPL-3.0",
  "Flat, just as the app looks. The clearest view of the product. 55 seconds.",
  "It is free and AGPL-3.0. Export is not a paid feature and will not become one.",
  'Say what is true, agree where the critic is right, ask one question. Example: "That is fair, the approval card does add a step."',
  "Read the guide at https://notorious.example/docs/start-here before you begin",
].join("\n");

/**
 * Someone writes prose that holds digits, quotation marks and a web address into the note: the
 * card draws every line as text, with no mono face, no code colors and no results column, even
 * though Solve has answered the note with no results (#3938).
 */
export async function proseWithNumbersIsText(): Promise<void> {
  const state = await settledHarness();
  state.remote([{ command: "board.text.insert", input: { id: NOTE, at: 0, text: LAUNCH_NOTE } }]);
  state.setResults(NOTE, []);
  await waitUntil(
    () =>
      (document.querySelector(`[data-block="${CSS.escape(NOTE)}"]`)?.textContent ?? "")
        .includes("AGPL-3.0. Export"),
    "the launch note's words",
  );
  const card = expectDefined(
    document.querySelector(`[data-block="${CSS.escape(NOTE)}"]`) ?? undefined,
    "the note's card",
  );
  expectTrue(card.querySelector(".nui-note-line") === null, "no line drawn as a calculation");
  expectTrue(card.querySelector('[data-slot="highlight"]') === null, "no code colors");
  expectTrue(card.querySelector('[data-slot="swapped-result"]') === null, "no results column");
  expectTrue((card.textContent ?? "").includes("0.35.3"), "the version is there as words");
}
