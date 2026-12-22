/// <reference lib="dom" />
/**
 * @module
 * Play steps for the checklist (#1740, ADR-0453): a text block's boxes at rest and a note's, a
 * press on a box running `board.text.check`, the boxes in each editor (a text block's drawn before
 * its line, a note's over its `- [ ]`), a press on one there, and the Checklist control on the
 * text bar. Each play reads the board back, so the command, not the card, is what is checked.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas } from "./gestures.ts";
import { CHECK_NOTE, CHECK_TEXT } from "./richTextFixtures.ts";
import { toolbarControl } from "./toolbarPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * A block's card once it is on screen.
 */
async function cardOf(id: string): Promise<HTMLElement> {
  const selector = `[data-block="${CSS.escape(id)}"]`;
  await waitUntil(
    () => document.querySelector(selector) instanceof HTMLElement,
    `the card of ${id}`,
  );
  return expectDefined(
    document.querySelector<HTMLElement>(selector) ?? undefined,
    `the card of ${id}`,
  );
}

/**
 * The boxes of a card, in order.
 */
function boxesOf(card: HTMLElement): HTMLElement[] {
  return [...card.querySelectorAll<HTMLElement>('[role="checkbox"]')];
}

/**
 * The states of a card's boxes, as `aria-checked` says them.
 */
function statesOf(card: HTMLElement): (string | null)[] {
  return boxesOf(card).map((box) => box.getAttribute("aria-checked"));
}

/**
 * Presses a card's box as a pointer does.
 */
async function pressBox(box: HTMLElement): Promise<void> {
  box.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, buttons: 1 }),
  );
  await animationFrames(3);
}

/**
 * A text block's checklist at rest: a box for each line, open, done and nested, the done line's
 * text struck through and quieter, and the lines' own text unchanged.
 */
export async function textBlockChecklistAtRest(): Promise<void> {
  const state = await settledHarness();
  const card = await cardOf(CHECK_TEXT);
  expectSameList(statesOf(card), ["false", "true", "false"], "the three boxes");
  expectEqual(
    state.block(CHECK_TEXT)?.text,
    "Trip\nBook seats\nPay the deposit\nPack",
    "the text is untouched",
  );
  const done = expectDefined(
    card.querySelector<HTMLElement>('[data-list="checked"] .nui-text-check-label') ?? undefined,
    "the done line's label",
  );
  expectTrue(
    getComputedStyle(done).textDecorationLine.includes("line-through"),
    "done struck through",
  );
}

/**
 * A press on a text block's box flips its line with `board.text.check`, and a second press puts
 * it back; the box's state is read from the board, one change each.
 */
export async function pressOnATextBlockBox(): Promise<void> {
  const state = await settledHarness();
  const card = await cardOf(CHECK_TEXT);
  const listOf = (line: number) =>
    state.block(CHECK_TEXT)?.lines?.find((entry) => entry.line === line)?.list;
  expectEqual(listOf(1), "check", "open to begin with");
  await pressBox(expectDefined(boxesOf(card)[0], "the first box"));
  await waitUntil(() => listOf(1) === "checked", "the first line done on the board");
  await waitUntil(() => statesOf(card)[0] === "true", "the first box drawn checked");
  await pressBox(expectDefined(boxesOf(card)[0], "the first box"));
  await waitUntil(() => listOf(1) === "check", "the first line open again");
  // The nested line keeps its indent through a flip.
  await pressBox(expectDefined(boxesOf(card)[2], "the third box"));
  await waitUntil(() => listOf(3) === "checked", "the nested line done");
  expectEqual(
    state.block(CHECK_TEXT)?.lines?.find((entry) => entry.line === 3)?.indent,
    1,
    "indent kept",
  );
}

/**
 * A press on a note's box flips its task line's character and nothing else.
 */
export async function pressOnANoteBox(): Promise<void> {
  const state = await settledHarness();
  const card = await cardOf(CHECK_NOTE);
  expectSameList(statesOf(card), ["false", "true", "false"], "the three boxes");
  await pressBox(expectDefined(boxesOf(card)[0], "the first box"));
  await waitUntil(
    () => state.block(CHECK_NOTE)?.text.startsWith("- [x] Book seats") === true,
    "the first task done in the note's text",
  );
  expectEqual(
    state.block(CHECK_NOTE)?.text,
    "- [x] Book seats\n- [x] Pay the deposit\n  - [ ] Pack",
    "only the one character changed",
  );
}

/**
 * In a text block's editor each checklist line shows its box before the text, and a press on a
 * box flips the line, one change on the board.
 */
export async function pressOnATextBlockEditorBox(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(CHECK_TEXT), CHECK_TEXT),
  );
  const view = await editorOf(CHECK_TEXT);
  const lines = [...view.contentDOM.querySelectorAll<HTMLElement>(".cm-list-item[data-list]")];
  expectSameList(
    lines.map((line) => line.getAttribute("data-marker")),
    ["\u2610", "\u2611", "\u2610"],
    "an open, a done and an open box",
  );
  const first = expectDefined(lines[0], "the first checklist line");
  const rect = first.getBoundingClientRect();
  const em = Number.parseFloat(getComputedStyle(first).fontSize);
  // Inside the first level's width, before the text.
  first.dispatchEvent(
    new MouseEvent("mousedown", {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: rect.left + em * 0.75,
      clientY: rect.top + rect.height / 2,
    }),
  );
  await letTypingSend();
  await waitUntil(
    () => state.block(CHECK_TEXT)?.lines?.find((entry) => entry.line === 1)?.list === "checked",
    "the first line done on the board",
  );
}

/**
 * In a note's editor each task line shows a box over its `- [ ]`, the text stays Markdown, and a
 * press on a box writes the `x`.
 */
export async function pressOnANoteEditorBox(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(CHECK_NOTE), CHECK_NOTE),
  );
  const view = await editorOf(CHECK_NOTE);
  // The boxes the editor draws over each task line's dash and brackets.
  const boxes = [...view.contentDOM.querySelectorAll<HTMLElement>(".nui-text-check")];
  expectSameList(
    boxes.map((box) => box.getAttribute("aria-checked")),
    ["false", "true", "false"],
    "three boxes drawn over the task lines",
  );
  expectTrue(
    view.state.doc.toString().startsWith("- [ ] Book seats"),
    "the text is still Markdown",
  );
  expectDefined(boxes[0], "the first box").dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
  );
  await letTypingSend();
  await waitUntil(
    () => state.block(CHECK_NOTE)?.text.startsWith("- [x] Book seats") === true,
    "the first task done on the board",
  );
}

/**
 * In a text block's editor the text bar's Checklist control turns the caret's line into an open
 * checklist item, shows itself on there, and a second press ends the list.
 */
export async function checklistControlOnTheBar(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(CHECK_TEXT), CHECK_TEXT),
  );
  const view = await editorOf(CHECK_TEXT);
  // The caret in the title line, which is plain.
  view.dispatch({ selection: { anchor: 2 } });
  view.focus();
  await animationFrames(3);
  toolbarControl("edit.lists.check").click();
  await letTypingSend();
  await waitUntil(
    () => state.block(CHECK_TEXT)?.lines?.find((entry) => entry.line === 0)?.list === "check",
    "the first line a checklist item",
  );
  await waitUntil(
    () => toolbarControl("edit.lists.check").getAttribute("aria-pressed") === "true",
    "the control shown on",
  );
  toolbarControl("edit.lists.check").click();
  await letTypingSend();
  await waitUntil(
    () => state.block(CHECK_TEXT)?.lines?.find((entry) => entry.line === 0) === undefined,
    "the first line plain again",
  );
}

/**
 * Presses Ctrl+Alt with a number row key on an editor, as a US keyboard sends it.
 */
async function ctrlAlt(view: { readonly contentDOM: HTMLElement }, digit: number): Promise<void> {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: String(digit),
      code: `Digit${digit}`,
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  await animationFrames(3);
}

/**
 * In a note's editor Ctrl+Alt+1, 4, 6 and 7 write a heading, a bullet, a task box and a quote on
 * the caret's line, each one undo step, and the text stays Markdown (#1839, ADR-0467).
 */
export async function ctrlAltKeysInANote(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(CHECK_NOTE), CHECK_NOTE),
  );
  const view = await editorOf(CHECK_NOTE);
  view.dispatch({
    changes: { from: view.state.doc.length, insert: "\nplain" },
    selection: { anchor: view.state.doc.length + 6 },
  });
  const lastLine = () => view.state.doc.line(view.state.doc.lines).text;
  // Each key replaces the last line's prefix, so one line shows every format in turn.
  await ctrlAlt(view, 1);
  expectEqual(lastLine(), "# plain", "Heading 1");
  await ctrlAlt(view, 4);
  expectEqual(lastLine(), "- plain", "a bullet in the heading's place");
  await ctrlAlt(view, 6);
  expectEqual(lastLine(), "- [ ] plain", "a task box in the bullet's place");
  await ctrlAlt(view, 6);
  expectEqual(lastLine(), "plain", "a second press makes it plain");
  await ctrlAlt(view, 7);
  expectEqual(lastLine(), "> plain", "a quote");
  // A key that types another character (AltGr+4 on a French keyboard) is typing, not a shortcut.
  view.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "{",
      code: "Digit4",
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
  await animationFrames(3);
  expectEqual(lastLine(), "> plain", "AltGr+4 ran no command");
}

/**
 * In a note's editor `/` offers Heading 1 to 3, Checklist, Divider and Quote after the kinds,
 * narrowed by what is typed, and choosing one writes it on the line and keeps the edit open.
 */
export async function slashRowsInANote(): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(CHECK_NOTE), CHECK_NOTE),
  );
  const view = await editorOf(CHECK_NOTE);
  // A new empty line at the end, where a slash typed alone opens the menu.
  const end = view.state.doc.length;
  view.dispatch({ changes: { from: end, insert: "\n" }, selection: { anchor: end + 1 } });
  typeText(view, "/check");
  await waitUntil(
    () => document.querySelector("[data-slash-menu]") !== null,
    "the slash menu under the slash",
  );
  const rows = [...document.querySelectorAll("[data-slash-menu] [role='menuitem']")].map((row) =>
    row.textContent?.trim()
  );
  expectSameList(rows, ["Checklist"], "narrowed to the checklist row");
  await pressOn(view, "Enter");
  await waitUntil(
    () => view.state.doc.line(view.state.doc.lines).text === "- [ ] ",
    "the task item written on the line",
  );
  await waitUntil(() => document.querySelector("[data-slash-menu]") === null, "the menu closed");
  expectTrue(
    document.querySelector(`[data-block="${CSS.escape(CHECK_NOTE)}"][data-editing="true"]`) !==
      null,
    "the edit stays open",
  );
}

/**
 * The longest transition a card's box has, in milliseconds, or 0 when it has none.
 */
function boxTransitionMs(box: HTMLElement): number {
  const durations = getComputedStyle(box).transitionDuration.split(",").map((one) => one.trim());
  return Math.max(0, ...durations.map((one) => (one.endsWith("ms") ? 1 : 1_000) * parseFloat(one)));
}

/**
 * A checklist box's fill and check move over a transition at rest (`duration-fast`), and none at all
 * with motion reduced (#1740, note.md section 11): the text block's box and the note's.
 */
export async function checkBoxMotion(reduced: boolean): Promise<void> {
  const state = await settledHarness();
  const texts = await cardOf(CHECK_TEXT);
  const notes = await cardOf(CHECK_NOTE);
  const measure = () =>
    [boxesOf(texts)[0], boxesOf(notes)[0]].map((box) =>
      boxTransitionMs(expectDefined(box, "a box"))
    );
  expectTrue(state.block(CHECK_TEXT) !== undefined, "the checklist board");
  if (!reduced) {
    expectTrue(measure().every((ms) => ms > 0), `the boxes move over a transition (${measure()})`);
    return;
  }
  await withReducedMotion(async () => {
    await waitUntil(() => measure().every((ms) => ms === 0), "the boxes still with motion reduced");
  });
}
