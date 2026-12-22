/**
 * @module
 * Lists in a text block's editor (#170, ADR-0121): its list lines kept as the board keeps them
 * through typing and deletion, the list keys (Ctrl+Shift+8 and 7, Tab, Shift+Tab, Enter and
 * Backspace), "- " and "1. " starting a list with Ctrl+Z putting the characters back, every step
 * undone exactly, and what an edit sends leaving the board's lines as the editor shows them.
 */
import { assert, assertEquals } from "@std/assert";
import { EditorState, type Transaction } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import { TEXT_LINES } from "@notorious/protocol";
import {
  isListStyle,
  type LineFormat,
  linesAfterDelete,
  linesAfterInsert,
  linesAfterList,
  type ListStyle,
} from "@notorious/model/blocks";
import { changeLines, lineExtensions, linesOf, replaceLines } from "../src/editing/lineField.ts";
import {
  autoformat,
  backspaceInList,
  enterInList,
  indentItems,
  pressOnBox,
  toggleList,
} from "../src/editing/listEditing.ts";
import { FieldSync } from "../src/editing/fieldSync.ts";
import type { CommandCall } from "../src/edits.ts";

/**
 * An editor state holding `text` with `lines`, a history and the line field, `anchor` up to
 * `head` selected.
 */
function stateOf(text: string, lines: readonly LineFormat[] = [], anchor = 0, head = anchor) {
  const extensions = [history(), lineExtensions(lines)];
  return EditorState.create({ doc: text, selection: { anchor, head }, extensions });
}

/**
 * `state` after `change`, or `state` itself when there is none.
 */
function after(state: EditorState, change: TransactionSpec | null): EditorState {
  return change === null ? state : state.update(change).state;
}

/**
 * `state` after typing `insert` at its caret, as a keystroke does.
 */
function typed(state: EditorState, insert: string): EditorState {
  const at = state.selection.main.head;
  return after(state, {
    changes: { from: at, to: state.selection.main.to, insert },
    selection: { anchor: at + insert.length },
    userEvent: "input.type",
  });
}

/**
 * `state` after one Ctrl+Z.
 */
function undone(state: EditorState): EditorState {
  let next = state;
  undo({ state, dispatch: (transaction: Transaction) => void (next = transaction.state) });
  return next;
}

const ITEMS = "one\ntwo\nthree";
const BULLETS: readonly LineFormat[] = [
  { line: 0, list: "bullet" },
  { line: 1, list: "bullet", indent: 1 },
  { line: 2, list: "bullet" },
];

Deno.test("line field: opens on the board's lines and names them back", () => {
  assertEquals(linesOf(stateOf(ITEMS, BULLETS)), [...BULLETS]);
  assertEquals(linesOf(stateOf(ITEMS)), []);
  // Lines past the text are not held.
  assertEquals(linesOf(stateOf("one", [{ line: 4, list: "ordered" }])), []);
});

Deno.test("line field: a line break typed starts a plain line; one deleted takes its line's list", () => {
  // A line break typed into "two" with no list key: the line it starts is plain, as on the board.
  const split = typed(stateOf(ITEMS, BULLETS, 6), "\n");
  assertEquals(linesOf(split), linesAfterInsert(BULLETS, ITEMS, 6, "\n"));
  // Deleting the break before "three" joins it to "two", which keeps its own list.
  const joined = after(stateOf(ITEMS, BULLETS), { changes: { from: 7, to: 8 } });
  assertEquals(linesOf(joined), linesAfterDelete(BULLETS, ITEMS, 7, 1));
  // The first line's list stays with the first line, whatever text it holds.
  const emptied = after(stateOf(ITEMS, BULLETS), { changes: { from: 0, to: 4 } });
  assertEquals(linesOf(emptied), linesAfterDelete(BULLETS, ITEMS, 0, 4));
});

Deno.test("list keys: Ctrl+Shift+8 makes the touched lines bullets, again makes them plain", () => {
  const listed = after(stateOf(ITEMS, [], 1, 6), toggleList(stateOf(ITEMS, [], 1, 6), "bullet"));
  assertEquals(linesOf(listed), [{ line: 0, list: "bullet" }, { line: 1, list: "bullet" }]);
  const plain = after(listed, toggleList(listed, "bullet"));
  assertEquals(linesOf(plain), []);
  // Numbered over bullets keeps each line's indent.
  const numbered = stateOf(ITEMS, BULLETS, 0, ITEMS.length);
  assertEquals(linesOf(after(numbered, toggleList(numbered, "ordered"))), [
    { line: 0, list: "ordered" },
    { line: 1, list: "ordered", indent: 1 },
    { line: 2, list: "ordered" },
  ]);
  // One Ctrl+Z takes it back.
  assertEquals(linesOf(undone(listed)), []);
});

Deno.test("checklist: the toggle makes lines open items, keeps done ones, and a second press ends it", () => {
  const mixed: readonly LineFormat[] = [{ line: 1, list: "checked", indent: 1 }];
  const state = stateOf(ITEMS, mixed, 0, ITEMS.length);
  const listed = after(state, toggleList(state, "check"));
  assertEquals(linesOf(listed), [
    { line: 0, list: "check" },
    { line: 1, list: "checked", indent: 1 },
    { line: 2, list: "check" },
  ]);
  // Every line a checklist item already, open or done: the press makes them plain.
  assertEquals(linesOf(after(listed, toggleList(listed, "check"))), []);
  // One Ctrl+Z takes the whole press back, the done line as it was.
  assertEquals(linesOf(undone(listed)), [...mixed]);
  // A bullet toggle over a checklist makes it bulleted, not plain.
  assertEquals(linesOf(after(listed, toggleList(listed, "bullet"))).map((format) => format.list), [
    "bullet",
    "bullet",
    "bullet",
  ]);
});

Deno.test("checklist: Enter on a done item starts an open one; a press on the box flips the item", () => {
  const done = stateOf("pay", [{ line: 0, list: "checked", indent: 1 }], 3);
  const next = after(done, enterInList(done));
  assertEquals(linesOf(next), [{ line: 0, list: "checked", indent: 1 }, {
    line: 1,
    list: "check",
    indent: 1,
  }]);
  // The box sits in the level's width before the text: indent 1 of a 16 px line is 24 to 48.
  const open = stateOf("pay", [{ line: 0, list: "check", indent: 1 }], 0);
  const line = { position: 0, left: 100, em: 16 };
  assertEquals(pressOnBox(open, line, 100 + 20), null);
  const pressed = after(open, pressOnBox(open, line, 100 + 30));
  assertEquals(linesOf(pressed), [{ line: 0, list: "checked", indent: 1 }]);
  assertEquals(linesOf(undone(pressed)), [{ line: 0, list: "check", indent: 1 }]);
  // A press past the box, on a bullet or a plain line is the field's.
  assertEquals(pressOnBox(open, line, 100 + 49), null);
  const bullet = stateOf("pay", [{ line: 0, list: "bullet" }], 0);
  assertEquals(pressOnBox(bullet, line, 100 + 10), null);
  assertEquals(pressOnBox(stateOf("pay"), line, 100 + 10), null);
  for (const x of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
    assertEquals(pressOnBox(open, line, x), null, String(x));
  }
});

Deno.test("autoformat: '[] ' and '[ ] ' at a plain line's start make it a checklist item", () => {
  for (const marker of ["[] ", "[ ] "]) {
    const state = typed(stateOf("", [], 0), marker);
    const formatted = after(state, autoformat(state));
    assertEquals(formatted.doc.toString(), "", marker);
    assertEquals(linesOf(formatted), [{ line: 0, list: "check" }], marker);
  }
  // Brackets that hold anything else are text.
  assertEquals(autoformat(typed(stateOf("", [], 0), "[x] ")), null);
});

Deno.test("list keys: Tab indents to four levels at most, Shift+Tab outdents to the first", () => {
  let state = stateOf(ITEMS, BULLETS, 5);
  for (let press = 0; press < 6; press++) state = after(state, indentItems(state, 1));
  assertEquals(linesOf(state)[1], { line: 1, list: "bullet", indent: 4 });
  for (let press = 0; press < 6; press++) state = after(state, indentItems(state, -1));
  assertEquals(linesOf(state)[1], { line: 1, list: "bullet" });
  // On a plain line, Tab is the field's.
  assertEquals(indentItems(stateOf(ITEMS, [], 5), 1), null);
});

Deno.test("list keys: Enter continues the list, and ends it on an empty item", () => {
  const state = stateOf(ITEMS, BULLETS, 7);
  const next = after(state, enterInList(state));
  assertEquals(next.doc.toString(), "one\ntwo\n\nthree");
  assertEquals(linesOf(next)[2], { line: 2, list: "bullet", indent: 1 });
  // Enter again on the new empty item makes it a plain line, ending the list there.
  const ended = after(next, enterInList(next));
  assertEquals(ended.doc.toString(), "one\ntwo\n\nthree");
  assertEquals(linesOf(ended).some((format) => format.line === 2), false);
  // With text selected, or outside a list, Enter is the field's.
  assertEquals(enterInList(stateOf(ITEMS, BULLETS, 4, 6)), null);
  assertEquals(enterInList(stateOf(ITEMS, [], 2)), null);
});

Deno.test("list keys: Backspace at an item's start outdents it, then ends the list", () => {
  const state = stateOf(ITEMS, BULLETS, 4);
  const out = after(state, backspaceInList(state));
  assertEquals(linesOf(out)[1], { line: 1, list: "bullet" });
  const plain = after(out, backspaceInList(out));
  assertEquals(linesOf(plain).some((format) => format.line === 1), false);
  assertEquals(plain.doc.toString(), ITEMS);
  // Inside the text, Backspace deletes as it does.
  assertEquals(backspaceInList(stateOf(ITEMS, BULLETS, 5)), null);
});

Deno.test("autoformat: '- ', '* ', '1. ' and '1) ' at a plain line's start make it an item", () => {
  const cases: [string, ListStyle][] = [["- ", "bullet"], ["* ", "bullet"], ["1. ", "ordered"], [
    "1) ",
    "ordered",
  ]];
  for (const [marker, list] of cases) {
    const state = typed(stateOf("", [], 0), marker);
    const formatted = after(state, autoformat(state));
    assertEquals(formatted.doc.toString(), "", marker);
    assertEquals(linesOf(formatted), [{ line: 0, list }], marker);
  }
  // Elsewhere in a line, or on an item already, the characters stay.
  assertEquals(autoformat(typed(stateOf("x", [], 1), "- ")), null);
  assertEquals(autoformat(typed(stateOf("", [{ line: 0, list: "bullet" }], 0), "- ")), null);
  assertEquals(autoformat(typed(stateOf("", [], 0), "2. ")), null);
});

Deno.test("autoformat: Ctrl+Z right after puts the characters back as typed", () => {
  const state = typed(stateOf("", [], 0), "- ");
  const formatted = after(state, autoformat(state));
  const back = undone(formatted);
  assertEquals(back.doc.toString(), "- ");
  assertEquals(linesOf(back), []);
});

Deno.test("undo: a deletion of list lines puts their lists back with the text", () => {
  const deleted = after(stateOf(ITEMS, BULLETS), {
    changes: { from: 3, to: 13 },
    userEvent: "delete",
  });
  assertEquals(linesOf(deleted), [{ line: 0, list: "bullet" }]);
  const back = undone(deleted);
  assertEquals(back.doc.toString(), ITEMS);
  assertEquals(linesOf(back), [...BULLETS]);
});

/**
 * A text block's text and lines after the board applies `calls`, as the model moves lines.
 */
function applied(text: string, lines: readonly LineFormat[], calls: readonly CommandCall[]) {
  let now = text;
  let held: LineFormat[] = [...lines];
  // Each call as the board applies it: the text changed and its lines moved, or a list set.
  for (const call of calls) {
    const input = call.input;
    if (call.command === "board.text.insert") {
      const at = Number(input["at"]);
      const inserted = String(input["text"]);
      const read = check(TEXT_LINES, input["lines"] ?? []);
      const named = read.ok ? read.value : [];
      held = linesAfterInsert(held, now, at, inserted, named);
      now = now.slice(0, at) + inserted + now.slice(at);
    } else if (call.command === "board.text.delete") {
      const at = Number(input["at"]);
      const length = Number(input["length"]);
      held = linesAfterDelete(held, now, at, length);
      now = now.slice(0, at) + now.slice(at + length);
    } else if (call.command === "board.text.list") {
      const list = isListStyle(input["list"]) ? input["list"] : null;
      const indent = input["indent"] === undefined ? undefined : Number(input["indent"]);
      held = linesAfterList(held, now, Number(input["from"]), Number(input["to"]), list, indent);
    }
  }
  return { text: now, lines: held };
}

Deno.test("field sync: Enter in an item sends the line break with its line's list", () => {
  const state = stateOf(ITEMS, BULLETS, 7);
  const sync = new FieldSync("text", ITEMS, ITEMS, null, BULLETS);
  const transaction = state.update(enterInList(state) ?? {});
  sync.local(transaction.changes, undefined, () => linesOf(transaction.state));
  const calls = sync.send("t1");
  assertEquals(calls, [{
    command: "board.text.insert",
    input: { id: "t1", at: 7, text: "\n", lines: [{ line: 1, list: "bullet", indent: 1 }] },
  }]);
  assertEquals(applied(ITEMS, BULLETS, calls).lines, linesOf(transaction.state));
});

Deno.test("field sync: a list key with no typing sends one list call per run of lines", () => {
  const state = stateOf(ITEMS, [], 0, ITEMS.length);
  const next = after(state, toggleList(state, "ordered"));
  const sync = new FieldSync("text", ITEMS, ITEMS, null, []);
  sync.listed(() => linesOf(next));
  assert(sync.dirty);
  const calls = sync.send("t1");
  assertEquals(calls, [{
    command: "board.text.list",
    input: { id: "t1", from: 0, to: 8, list: "ordered", indent: 0 },
  }]);
  assertEquals(applied(ITEMS, [], calls).lines, linesOf(next));
});

/**
 * One random step on a text block's editor and its field sync: typing, a line break, a deletion
 * or a list key. Answers the editor's state after it.
 */
function randomStep(state: EditorState, sync: FieldSync, random: (bound: number) => number) {
  const length = state.doc.length;
  const from = random(length + 1);
  const to = Math.min(length, from + random(3));
  const choice = random(4);
  const moved = state.update({ selection: { anchor: from, head: to } }).state;
  let change: TransactionSpec | null;
  if (choice === 0) {
    change = { changes: { from, to, insert: ["a", "\n", "b\nc"][random(3)] ?? "a" } };
  } else if (choice === 1) change = enterInList(moved);
  else if (choice === 2) change = toggleList(moved, random(2) === 0 ? "bullet" : "ordered");
  else change = indentItems(moved, random(2) === 0 ? 1 : -1);
  if (change === null) return moved;
  const transaction = moved.update(change);
  const now = transaction.state;
  if (transaction.docChanged) sync.local(transaction.changes, undefined, () => linesOf(now));
  else sync.listed(() => linesOf(now));
  return now;
}

Deno.test("field sync: hostile: random typing and list keys leave the board as the editor shows it", () => {
  // A seeded generator, so a failure repeats.
  let seed = 3;
  const random = (bound: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % bound;
  };
  for (let round = 0; round < 200; round++) {
    let state = stateOf(ITEMS, BULLETS);
    const sync = new FieldSync("text", ITEMS, ITEMS, null, BULLETS);
    for (let step = 0; step < 6; step++) state = randomStep(state, sync, random);
    // What one send carries, applied as the board applies it, is what the editor shows.
    const board = applied(ITEMS, BULLETS, sync.send("t1"));
    assertEquals(board.text, state.doc.toString(), `round ${round}`);
    assertEquals(board.lines, linesOf(state), `round ${round}`);
  }
});

Deno.test("field sync: someone else's lines are laid in while the person has none waiting", () => {
  const sync = new FieldSync("text", ITEMS, ITEMS, null, []);
  const state = stateOf(ITEMS);
  sync.local(state.update({}).changes, undefined, () => linesOf(state));
  assertEquals(sync.remoteLines([{ line: 2, list: "ordered" }], false), [{
    line: 2,
    list: "ordered",
  }]);
  const laid = after(state, { effects: replaceLines.of([{ line: 2, list: "ordered" }]) });
  assertEquals(linesOf(laid), [{ line: 2, list: "ordered" }]);
  // With lines of the person's own waiting, theirs go first.
  sync.listed(() => [{ line: 0, list: "bullet" }]);
  assertEquals(sync.remoteLines([], false), null);
});

Deno.test("line field: hostile: odd lines and indents are kept within bounds", () => {
  const state = stateOf(ITEMS);
  const deep = after(state, {
    effects: changeLines.of({ from: 0, to: 0, list: "bullet", indent: 99 }),
  });
  assertEquals(linesOf(deep), [{ line: 0, list: "bullet", indent: 4 }]);
  const negative = after(state, {
    effects: changeLines.of({ from: 0, to: 0, list: "bullet", indent: -3 }),
  });
  assertEquals(linesOf(negative), [{ line: 0, list: "bullet" }]);
  // Script-shaped and prototype-named text is only text in a list line.
  for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>"]) {
    const listed = stateOf(word, [{ line: 0, list: "bullet" }]);
    assertEquals(listed.doc.toString(), word);
    assertEquals(linesOf(listed), [{ line: 0, list: "bullet" }]);
  }
});

Deno.test("line field: a thousand items take typing within a frame", () => {
  const text = Array.from({ length: 1_000 }, (_, line) => `item ${line}`).join("\n");
  const lines = Array.from({ length: 1_000 }, (_, line): LineFormat => ({
    line,
    list: line % 2 === 0 ? "bullet" : "ordered",
    indent: line % 5,
  }));
  let state = stateOf(text, lines, 5_000);
  const started = performance.now();
  for (let key = 0; key < 50; key++) state = typed(state, "x");
  const perKey = (performance.now() - started) / 50;
  assert(perKey < 16, `${perKey.toFixed(2)} ms a key`);
  assertEquals(linesOf(state).length, 1_000);
});
