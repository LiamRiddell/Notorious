/// <reference lib="dom" />
/**
 * @module
 * The context toolbar's text controls (#203, ADR-0121), on the real board with the app's toolbar:
 * an open sticky, text block or note swaps its bar for its kind's text sections, and Escape gives
 * the block sections back; a word selected and Bold pressed on the bar with the pointer bolds the
 * word while the edit stays open with the keyboard, the same selection and the toggle on; a size
 * chosen from the bar's menu sets the size and gives the keyboard back to the text; a note's Bold
 * writes `**` around its word; and with two stickies selected, Bold on the bar bolds both whole
 * texts as one change, which one Ctrl+Z takes back.
 */
import type { EditorView } from "@codemirror/view";
import type { TextMark } from "@notorious/model/blocks";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { LISTED_NOTE, LISTED_TEXT, PLAIN_STICKY, PLAIN_STICKY_TWO } from "./richTextFixtures.ts";
import { toolbarControl, toolbarControls, toolbarShown } from "./toolbarPlays.ts";
import { menuOpen } from "./menuPlays.ts";
import { menuRow } from "./chromePlays.ts";
import { viewOf } from "../../packages/app/src/blocks/registry.ts";
import { editBarOrder } from "../../packages/app/src/blocks/editBarOrder.ts";

/**
 * The text controls one kind's bar shows while one of its blocks is edited, left to right: its
 * text sections in the one text bar's order (K4, `editBarOrder`). The bar draws other sections
 * around them (the block sections no edit section stands in for, the reaction and comment
 * buttons), so a play reads these as the run it finds in the bar, never the whole bar.
 */
export function editControls(kind: string): string[] {
  const text = (viewOf(kind)?.toolbar ?? []).filter((section) => section.mode === "text");
  return editBarOrder(text, true).flatMap((section) =>
    section.controls.map((control) => `${section.id}.${control.id}`)
  );
}

/**
 * Whether the bar is a `kind` block's bar again: none of the edit's controls, a control of the
 * kind's own, and More at its end. A crowded bar folds the lowest priority controls into More
 * (design 4.4, ADR-0500), so the play reads what the bar is, not every control it could hold.
 */
function keepsBlockBar(kind: string): boolean {
  const all = toolbarControls();
  return all.at(-1) === "more" && !all.some((id) => id.startsWith("edit.")) &&
    all.some((id) => id.startsWith(`${kind}.`));
}

/**
 * Whether the bar now holds the edit's text run: the text controls it keeps are some of
 * `editControls` in that order, Bold among them, and More ends the bar. A bar folds its lowest
 * priority controls into More when it is crowded (design 4.4, ADR-0500), so Size or Align may be
 * there, not on the bar.
 */
function holdsTheTextRun(kind: string): boolean {
  const wanted = editControls(kind);
  const all = toolbarControls();
  const kept = all.filter((id) => wanted.includes(id));
  const inOrder = kept.every((id, at) =>
    at === 0 || wanted.indexOf(kept[at - 1] ?? "") < wanted.indexOf(id)
  );
  return all.at(-1) === "more" && kept.length > 0 && inOrder &&
    kept.some((id) => id.endsWith("bold"));
}

/**
 * The bold toggle of a sticky's or a text block's bar while it is edited.
 */
const EDIT_BOLD = "edit.marks.bold.italic.underline.strike.bold";

/**
 * Opens the edit of block `id` with a double click on it, and waits for its text sections on
 * the bar.
 */
export async function openEdit(
  state: HarnessState,
  id: string,
  kind: string,
): Promise<EditorView> {
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), id),
  );
  const view = await editorOf(id);
  // The caret goes under the double click once the field is measured, a frame or two later.
  await waitUntil(() => view.hasFocus, `the keyboard in the ${kind}`);
  await animationFrames(3);
  await waitUntil(toolbarShown, `the toolbar over the open ${kind}`);
  await waitUntil(
    () => holdsTheTextRun(kind),
    `the ${kind}'s text sections on the bar (the run, some kept: ${editControls(kind).join(", ")})`,
  );
  return view;
}

/**
 * Presses a control of the bar as a mouse does: the press, which the bar stops so the keyboard
 * stays where it is, and the click. Answers whether the press was stopped.
 */
export function pointerPress(control: HTMLElement): boolean {
  const box = control.getBoundingClientRect();
  const at = {
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  };
  const pressing = {
    ...at,
    bubbles: true,
    cancelable: true,
    composed: true,
    button: 0,
    buttons: 1,
  };
  control.dispatchEvent(
    new PointerEvent("pointerdown", { ...pressing, pointerType: "mouse" }),
  );
  const press = new MouseEvent("mousedown", pressing);
  control.dispatchEvent(press);
  control.dispatchEvent(
    new PointerEvent("pointerup", {
      ...pressing,
      buttons: 0,
      pointerType: "mouse",
    }),
  );
  control.dispatchEvent(new MouseEvent("mouseup", { ...pressing, buttons: 0 }));
  // A click from a mouse counts one press; Enter's click counts none.
  control.dispatchEvent(
    new MouseEvent("click", { ...pressing, buttons: 0, detail: 1 }),
  );
  return press.defaultPrevented;
}

/**
 * Whether a block holds exactly `marks`.
 */
function holds(
  state: HarnessState,
  id: string,
  marks: readonly TextMark[],
): boolean {
  return JSON.stringify(state.block(id)?.marks ?? []) === JSON.stringify(marks);
}

/**
 * The sticky's bar while editing: its text sections in place of its block sections. With "world"
 * selected, Bold pressed on the bar bolds it on the board while the edit stays open, the editor
 * keeps the keyboard and the selection, and the toggle shows on; Escape gives the block
 * sections back.
 */
export async function boldFromTheToolbarWhileEditing(): Promise<void> {
  const state = await settledHarness();
  const view = await openEdit(state, PLAIN_STICKY, "sticky");
  view.dispatch({ selection: { anchor: 6, head: 11 } });
  await waitUntil(
    () => toolbarControl(EDIT_BOLD).getAttribute("aria-pressed") === "false",
    "Bold off over world",
  );
  expectTrue(
    toolbarControl(EDIT_BOLD).getAttribute("aria-keyshortcuts")?.includes("Ctrl+B") === true &&
      toolbarControl(EDIT_BOLD).getAttribute("title") === null,
    "the shortcut in the one tooltip, never a native title",
  );
  expectTrue(
    pointerPress(toolbarControl(EDIT_BOLD)),
    "the press kept the keyboard",
  );
  await letTypingSend();
  await waitUntil(
    () => holds(state, PLAIN_STICKY, [{ from: 6, to: 11, mark: "bold" }]),
    "world bold on the board",
  );
  expectTrue(state.edit().phase === "editing", "the edit still open");
  expectTrue(view.hasFocus, "the editor still has the keyboard");
  const selection = view.state.selection.main;
  expectSameList([selection.from, selection.to], [6, 11], "the same selection");
  await waitUntil(
    () => toolbarControl(EDIT_BOLD).getAttribute("aria-pressed") === "true",
    "Bold on over world",
  );
  // Over "o w", partly bold, the toggle is mixed.
  view.dispatch({ selection: { anchor: 4, head: 7 } });
  await waitUntil(
    () => toolbarControl(EDIT_BOLD).getAttribute("aria-pressed") === "mixed",
    "Bold mixed over o w",
  );
  await pressOn(view, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit ended");
  await waitUntil(
    () => keepsBlockBar("sticky"),
    "the sticky's block sections back",
  );
}

/**
 * The text block's bar while editing, with its lists: the caret in a bulleted line shows
 * Bulleted list on, and Numbered list pressed on the bar numbers the line, the edit staying open.
 */
export async function listsFromTheToolbarWhileEditing(): Promise<void> {
  const state = await settledHarness();
  const view = await openEdit(state, LISTED_TEXT, "textBlock");
  // "Passport", the second line, is a bulleted item.
  const passport = view.state.doc.line(2).from + 2;
  view.dispatch({ selection: { anchor: passport } });
  await waitUntil(
    () =>
      toolbarControl("edit.lists.bullet").getAttribute("aria-pressed") ===
        "true",
    "Bulleted list on in a bulleted line",
  );
  expectTrue(
    pointerPress(toolbarControl("edit.lists.ordered")),
    "the press kept the keyboard",
  );
  await waitUntil(
    () =>
      toolbarControl("edit.lists.ordered").getAttribute("aria-pressed") ===
        "true",
    "Numbered list on in the editor",
  );
  await letTypingSend();
  const numbered = () =>
    state.block(LISTED_TEXT)?.lines?.some((line) => line.line === 1 && line.list === "ordered");
  await waitUntil(() => numbered() === true, "Passport numbered on the board");
  expectTrue(state.edit().phase === "editing", "the edit still open");
  expectTrue(view.hasFocus, "the editor still has the keyboard");
  await pressOn(view, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit ended");
}

/**
 * Opens the size menu without taking the keyboard from the text: from its cell on the bar, or,
 * when a crowded bar folded the cell into More, from More's Font size row (design 4.4).
 */
async function openSizeMenu(): Promise<void> {
  const size = "edit.style.size.auto.fontSize.style";
  if (toolbarControls().includes(size)) {
    pointerPress(toolbarControl(size));
    return;
  }
  pointerPress(toolbarControl("more"));
  await waitUntil(menuOpen, "More's menu");
  menuRow("Font size").click();
}

/**
 * A size chosen from the bar's menu while editing sets the sticky's size, keeps the edit open
 * and gives the keyboard back to the text with its caret.
 */
export async function sizeFromTheToolbarWhileEditing(): Promise<void> {
  const state = await settledHarness();
  const view = await openEdit(state, PLAIN_STICKY_TWO, "sticky");
  view.dispatch({ selection: { anchor: 3 } });
  await openSizeMenu();
  const row = () =>
    [...document.querySelectorAll<HTMLElement>("[role^='menuitem']")]
      .find((item) => (item.textContent ?? "").trim() === "36");
  await waitUntil(() => row() !== undefined, "the size menu");
  // A press on a row of the menu takes the keyboard into it, as a mouse's press does.
  const choice = expectDefined(row(), "the 36 row");
  choice.focus();
  expectTrue(!view.hasFocus, "the keyboard in the menu");
  choice.click();
  await waitUntil(
    () => state.block(PLAIN_STICKY_TWO)?.style["fontSize"] === 36,
    "size 36",
  );
  expectTrue(state.edit().phase === "editing", "the edit still open");
  await waitUntil(() => view.hasFocus, "the keyboard back in the text");
  expectTrue(view.state.selection.main.head === 3, "the caret where it was");
  await pressOn(view, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit ended");
}

/**
 * The note's bar while editing is its Markdown row: Bold over "bread" writes `**bread**` into
 * its text, the edit staying open, and Bold then shows on.
 */
export async function markdownFromTheToolbarWhileEditing(): Promise<void> {
  const state = await settledHarness();
  const view = await openEdit(state, LISTED_NOTE, "note");
  const text = view.state.doc.toString();
  const from = text.indexOf("bread");
  // Select "bread" and press Bold on the bar without taking the keyboard from the editor.
  view.dispatch({ selection: { anchor: from, head: from + 5 } });
  expectTrue(
    pointerPress(toolbarControl("edit.markdown.marks.bold")),
    "the press kept the keyboard",
  );
  await letTypingSend();
  await waitUntil(
    () => (state.block(LISTED_NOTE)?.text ?? "").endsWith("2. **bread**"),
    "bread in bold Markdown on the board",
  );
  // The edit stays open and the Bold control shows on while the caret is in the bold text.
  expectTrue(state.edit().phase === "editing", "the edit still open");
  await waitUntil(
    () =>
      toolbarControl("edit.markdown.marks.bold").getAttribute(
        "aria-pressed",
      ) === "true",
    "Bold on over bread",
  );
  await pressOn(view, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit ended");
}

/**
 * Presses Bold on a block bar: on the bar when it fits there, else in More's menu, where the bar
 * folds its lowest priority controls when two blocks' controls crowd it (design 4.4).
 */
async function pressBold(): Promise<void> {
  if (toolbarControls().includes("text.marks.bold")) {
    const bold = toolbarControl("text.marks.bold");
    expectTrue(bold.getAttribute("aria-pressed") === "false", "Bold off");
    bold.click();
    return;
  }
  toolbarControl("more").click();
  await waitUntil(menuOpen, "More's menu");
  menuRow("Bold").click();
}

/**
 * Two stickies selected: Bold on the bar bolds both whole texts as one change, the toggle on;
 * one Ctrl+Z takes both back. A sticky and a note show no Bold, which a note's text cannot take.
 */
export async function boldTwoStickiesFromTheToolbar(): Promise<void> {
  const state = await settledHarness();
  // Both stickies selected, Bold pressed on the bar, then one Ctrl+Z.
  state.select([PLAIN_STICKY, PLAIN_STICKY_TWO]);
  await waitUntil(toolbarShown, "the toolbar over the two stickies");
  await pressBold();
  const whole = (
    id: string,
  ) => [{
    from: 0,
    to: state.block(id)?.text.length ?? 0,
    mark: "bold" as const,
  }];
  await waitUntil(
    () =>
      holds(state, PLAIN_STICKY, whole(PLAIN_STICKY)) &&
      holds(state, PLAIN_STICKY_TWO, whole(PLAIN_STICKY_TWO)),
    "both stickies bold",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => holds(state, PLAIN_STICKY, []) && holds(state, PLAIN_STICKY_TWO, []),
    "one undo taking both back",
  );
  // A sticky and a note: the note's text takes no marks, so the bar offers no Bold.
  state.select([PLAIN_STICKY, LISTED_NOTE]);
  await animationFrames(3);
  await waitUntil(toolbarShown, "the toolbar over a sticky and a note");
  expectTrue(
    !toolbarControls().some((id) => id.startsWith("text.marks")),
    "no Bold over a note",
  );
}
