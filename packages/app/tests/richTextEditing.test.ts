/**
 * @module
 * Marks in the inline editors (#170, ADR-0121): the editor's mark field (marks drawn, moved with
 * typing as the board moves them, set for the text typed next, undone with the text), the format
 * calls an edit sends for marks set on text already there, a field kept in step with the board's
 * marks, and the link turning a mark on and off where the person is.
 */
import { assert, assertEquals } from "@std/assert";
import { EditorSelection, EditorState } from "@codemirror/state";
import { history, isolateHistory, undo } from "@codemirror/commands";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type InlineMark,
  marksAfterDelete,
  marksAfterFormat,
  marksAfterInsert,
  type MarkValue,
  type TextMark,
} from "@notorious/model/blocks";
import {
  changeMark,
  markExtensions,
  markOn,
  marksOf,
  pendMark,
  replaceMarks,
} from "../src/editing/markField.ts";
import { markCalls, marksAfterEdits, marksWithin } from "../src/editing/markSync.ts";
import { bodyEdits, FieldSync, textOf } from "../src/editing/fieldSync.ts";
import { SessionLink } from "../src/editing/sessionLink.ts";
import { SessionSender } from "../src/editing/sessionSender.ts";
import type { CommandCall } from "../src/edits.ts";
import type { FieldView } from "../src/blocks/shared/contract.ts";
import { bodyField } from "../src/blocks/shared/fieldBehaviors.ts";
import { fakeEditSession } from "./fakeEditing.ts";
import { ChangeSet } from "@codemirror/state";
import { check, ownField } from "@notorious/validation";
import { TEXT_MARKS } from "@notorious/protocol";
import { TEXT_FORMAT_INPUT } from "@notorious/commands";

/**
 * An editor state holding `text` with `marks`, an undo history and the mark field.
 */
function stateOf(text: string, marks: readonly TextMark[] = []): EditorState {
  return EditorState.create({ doc: text, extensions: [history(), markExtensions(marks)] });
}

/**
 * `state` after typing `insert` at `at`, as a keystroke does.
 */
function typeAt(state: EditorState, at: number, insert: string): EditorState {
  return state.update({
    changes: { from: at, insert },
    selection: { anchor: at + insert.length },
    userEvent: "input.type",
  }).state;
}

/**
 * A text and its marks after the board applies `calls`, as the model moves marks.
 */
function applied(
  text: string,
  marks: readonly TextMark[],
  calls: readonly CommandCall[],
): { text: string; marks: TextMark[] } {
  let now = text;
  let held: TextMark[] = [...marks];
  // Each call as the board applies it: the text changed and its marks moved, or a mark set.
  for (const call of calls) {
    const number = (name: string) => {
      const value = ownField(call.input, name);
      return typeof value === "number" ? value : 0;
    };
    if (call.command === "board.text.insert") {
      const inserted = String(ownField(call.input, "text"));
      const exact = check(TEXT_MARKS, ownField(call.input, "marks"));
      held = marksAfterInsert(
        held,
        number("at"),
        inserted.length,
        exact.ok ? exact.value : undefined,
      );
      now = now.slice(0, number("at")) + inserted + now.slice(number("at"));
    } else if (call.command === "board.text.delete") {
      held = marksAfterDelete(held, number("at"), number("length"));
      now = now.slice(0, number("at")) + now.slice(number("at") + number("length"));
    } else if (call.command === "board.text.format") {
      const mark = ownField(call.input, "mark");
      const value = ownField(call.input, "value");
      if (!isMarkName(mark)) throw new Error("a format names a mark");
      held = marksAfterFormat(held, number("from"), number("to"), mark, markValue(value));
    }
  }
  return { text: now, marks: held };
}

/**
 * Whether a value is one of the marks these tests set.
 */
function isMarkName(value: unknown): value is InlineMark {
  return ["bold", "italic", "underline", "strike", "link", "color", "highlight"].some((mark) =>
    mark === value
  );
}

/**
 * A format call's value as the board stores it.
 */
function markValue(value: unknown): MarkValue | null {
  return value === true || typeof value === "string" ? value : null;
}

Deno.test("mark field: a field opens on its marks and reads them back as runs", () => {
  const marks: TextMark[] = [
    { from: 0, to: 5, mark: "bold" },
    { from: 6, to: 11, mark: "link", value: "https://x.y" },
  ];
  assertEquals(marksOf(stateOf("hello world", marks)), marks);
  // A run past the text is cut at its end; one wholly past it goes.
  assertEquals(
    marksOf(stateOf("hi", [{ from: 1, to: 9, mark: "bold" }, { from: 5, to: 9, mark: "italic" }])),
    [
      { from: 1, to: 2, mark: "bold" },
    ],
  );
  assertEquals(marksOf(EditorState.create({ doc: "plain" })), [], "a field holding no marks");
});

Deno.test("mark field: typing at a run's end grows bold, never strikethrough or a link", () => {
  const marks: TextMark[] = [
    { from: 0, to: 2, mark: "bold" },
    { from: 2, to: 4, mark: "strike" },
    { from: 4, to: 6, mark: "link", value: "https://x.y" },
  ];
  assertEquals(marksOf(typeAt(stateOf("abcdef", marks), 2, "X")), [
    { from: 0, to: 3, mark: "bold" },
    { from: 3, to: 5, mark: "strike" },
    { from: 5, to: 7, mark: "link", value: "https://x.y" },
  ]);
  assertEquals(marksOf(typeAt(stateOf("abcdef", marks), 6, "X")).at(-1), {
    from: 4,
    to: 6,
    mark: "link",
    value: "https://x.y",
  });
  // At a run's start the typed text stays outside it, as on the board.
  assertEquals(marksOf(typeAt(stateOf("abcdef", marks), 0, "X"))[0], {
    from: 1,
    to: 3,
    mark: "bold",
  });
});

Deno.test("mark field: a mark set over a run and taken away off part of it", () => {
  let state = stateOf("hello world");
  state =
    state.update({ effects: changeMark.of({ from: 0, to: 11, mark: "bold", value: true }) }).state;
  state =
    state.update({ effects: changeMark.of({ from: 3, to: 8, mark: "bold", value: null }) }).state;
  assertEquals(marksOf(state), [{ from: 0, to: 3, mark: "bold" }, {
    from: 8,
    to: 11,
    mark: "bold",
  }]);
  assertEquals([markOn(state, "bold", 0, 3), markOn(state, "bold", 0, 4)], [true, false]);
  state = state.update({ effects: replaceMarks.of([{ from: 1, to: 2, mark: "italic" }]) }).state;
  assertEquals(marksOf(state), [{ from: 1, to: 2, mark: "italic" }]);
});

Deno.test("mark field: a mark key at the caret sets the text typed next while typing goes on", () => {
  let state = stateOf("ab");
  state = state.update({ selection: { anchor: 2 } }).state;
  assertEquals(markOn(state, "strike", 2, 2), false);
  state = state.update({ effects: pendMark.of({ mark: "strike", value: true }) }).state;
  assertEquals(markOn(state, "strike", 2, 2), true);
  state = typeAt(state, 2, "c");
  state = typeAt(state, 3, "d");
  assertEquals(marksOf(state), [{ from: 2, to: 4, mark: "strike" }], "strike over both letters");
  // Moving the caret drops it.
  state = state.update({ selection: { anchor: 0 } }).state;
  state = typeAt(state, 0, "z");
  assertEquals(marksOf(state), [{ from: 3, to: 5, mark: "strike" }]);
});

Deno.test("mark field: turning bold off at the end of a bold run types plain text", () => {
  let state = stateOf("ab", [{ from: 0, to: 2, mark: "bold" }]);
  state = state.update({ selection: { anchor: 2 } }).state;
  assertEquals(markOn(state, "bold", 2, 2), true, "typing there would be bold");
  state = state.update({ effects: pendMark.of({ mark: "bold", value: null }) }).state;
  state = typeAt(state, 2, "cd");
  assertEquals(marksOf(state), [{ from: 0, to: 2, mark: "bold" }]);
});

Deno.test("mark field: undo takes back only the bold, and puts deleted text back with its marks", () => {
  let state = stateOf("hello world", [{ from: 0, to: 5, mark: "italic" }]);
  state = typeAt(state, 11, "!");
  // A format is a step of its own, as the link makes it.
  state = state.update({
    effects: changeMark.of({ from: 6, to: 11, mark: "bold", value: true }),
    annotations: isolateHistory.of("full"),
    userEvent: "format",
  }).state;
  const undone = undoOnce(state);
  assertEquals(undone.doc.toString(), "hello world!", "the typing stays");
  assertEquals(marksOf(undone), [{ from: 0, to: 5, mark: "italic" }]);
  // A deleted italic word comes back italic, and plain text deleted after bold comes back plain.
  let deleted = stateOf("ab cd", [{ from: 0, to: 2, mark: "bold" }, {
    from: 3,
    to: 5,
    mark: "italic",
  }]);
  deleted = deleted.update({ changes: { from: 2, to: 5 }, userEvent: "delete" }).state;
  assertEquals(marksOf(deleted), [{ from: 0, to: 2, mark: "bold" }]);
  assertEquals(marksOf(undoOnce(deleted)), [
    { from: 0, to: 2, mark: "bold" },
    { from: 3, to: 5, mark: "italic" },
  ]);
});

/**
 * `state` after one undo of its history.
 */
function undoOnce(state: EditorState): EditorState {
  let next = state;
  undo({ state, dispatch: (transaction) => void (next = transaction.state) });
  return next;
}

Deno.test("mark sync: the marks a run of text carries, cut at its ends", () => {
  const marks: TextMark[] = [{ from: 1, to: 6, mark: "bold" }, { from: 7, to: 9, mark: "italic" }];
  assertEquals(marksWithin(marks, 4, 8), [
    { from: 0, to: 2, mark: "bold" },
    { from: 3, to: 4, mark: "italic" },
  ]);
  assertEquals(marksWithin(marks, 6, 7), []);
});

Deno.test("mark sync: only the marks that differ are sent, side by side runs as one", () => {
  const before: TextMark[] = [{ from: 0, to: 4, mark: "bold" }];
  const after: TextMark[] = [
    { from: 0, to: 2, mark: "bold" },
    { from: 6, to: 8, mark: "bold" },
    { from: 1, to: 3, mark: "link", value: "https://x.y" },
  ];
  assertEquals(markCalls("s1", before, after).map((call) => call.input), [
    { id: "s1", from: 2, to: 4, mark: "bold", value: null },
    { id: "s1", from: 6, to: 8, mark: "bold", value: true },
    { id: "s1", from: 1, to: 3, mark: "link", value: "https://x.y" },
  ]);
  assertEquals(markCalls("s1", after, after), []);
  // A link that changes its address is set again over its run.
  assertEquals(
    markCalls("s1", [{ from: 0, to: 2, mark: "link", value: "https://a.b" }], [
      { from: 0, to: 2, mark: "link", value: "https://c.d" },
    ]).length,
    1,
  );
});

Deno.test("mark sync: what the board will hold once typing that names its marks lands", () => {
  const base: TextMark[] = [{ from: 0, to: 2, mark: "bold" }];
  const edits = bodyEdits(textOf("ab"), ChangeSet.of([{ from: 2, insert: "cd" }], 2), []);
  assertEquals(marksAfterEdits(base, edits), base, "typed with no marks, it stays plain");
});

Deno.test("field sync: typing carries the editor's marks, and a format follows only for a mark set", () => {
  const sync = new FieldSync("text", "ab", "ab", [{ from: 0, to: 2, mark: "bold" }]);
  let shown: TextMark[] = [{ from: 0, to: 4, mark: "bold" }];
  sync.local(ChangeSet.of([{ from: 2, insert: "cd" }], 2), () => shown);
  const typing = sync.send("s1");
  assertEquals(typing, [{
    command: "board.text.insert",
    input: { id: "s1", at: 2, text: "cd", marks: [{ from: 0, to: 2, mark: "bold" }] },
  }]);
  sync.sent(true);
  // Bold taken off "bc": a format alone, no text.
  shown = [{ from: 0, to: 1, mark: "bold" }, { from: 3, to: 4, mark: "bold" }];
  sync.marked(() => shown);
  assert(sync.dirty);
  const format = sync.send("s1");
  assertEquals(format.map((call) => [call.command, call.input]), [
    ["board.text.format", { id: "s1", from: 1, to: 3, mark: "bold", value: null }],
  ]);
  // Refused, it waits and goes again.
  sync.sent(false);
  assert(sync.dirty);
  assertEquals(sync.send("s1"), format);
  sync.sent(true);
  assertEquals(applied("abcd", [{ from: 0, to: 4, mark: "bold" }], format).marks, shown);
});

Deno.test("field sync: someone else's marks are laid in while none of the person's wait", () => {
  const sync = new FieldSync("text", "hello", "hello", []);
  let shown: TextMark[] = [];
  sync.local(ChangeSet.empty(5), () => shown);
  assertEquals(sync.remoteMarks([{ from: 0, to: 5, mark: "italic" }], false), [
    { from: 0, to: 5, mark: "italic" },
  ]);
  shown = [{ from: 0, to: 5, mark: "italic" }];
  assertEquals(
    sync.remoteMarks([{ from: 0, to: 5, mark: "italic" }], false),
    null,
    "shown already",
  );
  // The person's own bold waits: theirs is not laid over it.
  shown = [...shown, { from: 0, to: 2, mark: "bold" }];
  sync.marked(() => shown);
  assertEquals(sync.remoteMarks([], false), null);
  // A title holds no marks.
  assertEquals(
    new FieldSync("title", "Title").remoteMarks([{ from: 0, to: 1, mark: "bold" }], false),
    null,
  );
  assertEquals(new FieldSync("title", "Title").currentMarks(), null);
});

/**
 * The marks the random rounds set.
 */
const ROUND_MARKS: readonly InlineMark[] = ["bold", "italic", "strike", "link"];

/**
 * One random step on an editor and its field sync: typing over a run, or a mark set or taken
 * away over it. Answers the editor's state after it.
 */
function randomStep(
  state: EditorState,
  sync: FieldSync,
  random: (bound: number) => number,
): EditorState {
  const length = state.doc.length;
  const from = random(length + 1);
  const to = Math.min(length, from + random(4));
  if (random(2) === 0) {
    const transaction = state.update({
      changes: { from, to, insert: "xy".slice(0, random(3)) },
      userEvent: "input.type",
    });
    sync.local(transaction.changes, () => marksOf(transaction.state));
    return transaction.state;
  }
  if (from >= to) return state;
  const mark = ROUND_MARKS[random(ROUND_MARKS.length)] ?? "bold";
  const value = random(2) === 0 ? null : mark === "link" ? "https://x.y" : true;
  const next = state.update({ effects: changeMark.of({ from, to, mark, value }) }).state;
  sync.marked(() => marksOf(next));
  return next;
}

Deno.test("field sync: hostile: random typing and marks always leave the board as the editor shows it", () => {
  // A seeded generator, so a failure repeats.
  let seed = 11;
  const random = (bound: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % bound;
  };
  for (let round = 0; round < 200; round++) {
    const start: TextMark[] = [{ from: 4, to: 9, mark: "bold" }];
    let state = stateOf("the quick brown fox", start);
    const sync = new FieldSync("text", "the quick brown fox", "the quick brown fox", start);
    for (let step = 0; step < 6; step++) state = randomStep(state, sync, random);
    // What one send carries, applied as the board applies it, is what the editor shows.
    const board = applied("the quick brown fox", start, sync.send("s1"));
    sync.sent(true);
    assertEquals(board.text, state.doc.toString(), `round ${round}`);
    assertEquals(board.marks, marksOf(state), `round ${round}`);
  }
});

/**
 * A field's editor that holds a real editor state and tells the link of every change, as the
 * shared fields' update listener does; it has the keyboard.
 */
function liveField(
  link: SessionLink,
  text: string,
  marks: readonly TextMark[],
): { view: FieldView; state: () => EditorState } {
  let state = stateOf(text, marks);
  const view: FieldView = {
    get state() {
      return state;
    },
    hasFocus: true,
    composing: false,
    dom: {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 20 }),
      isConnected: true,
    },
    focus: () => {},
    dispatch: (...changes) => {
      const transaction = state.update(...changes);
      state = transaction.state;
      link.changed("text", {
        transactions: [transaction],
        state,
        selectionSet: transaction.selection !== undefined,
        "docChanged": transaction.docChanged,
        view,
      });
    },
    "posAtCoords": () => 0,
    requestMeasure: () => {},
  };
  return { view, state: () => state };
}

Deno.test("session link: Ctrl+B over a selection, then at the caret, sends what the editor shows", async () => {
  const runs: (readonly CommandCall[])[] = [];
  const sender = new SessionSender(
    "s1",
    "e-1",
    ["text"],
    { title: "", text: "hello world", marks: [] },
    {},
    {
      run: (calls) => {
        runs.push(calls);
        return Promise.resolve({ ok: true, seq: runs.length });
      },
      later: () => () => {},
      seq: () => 0,
      values: () => undefined,
      remote: () => {},
      refused: () => {},
    },
    true,
  );
  const link = new SessionLink(fakeEditSession(), sender, {
    leave: () => {},
    say: () => {},
    toClient: () => null,
    reveal: () => {},
    placed: () => {},
  });
  const field = liveField(link, "hello world", sender.currentMarks("text") ?? []);
  link.attach("text", field.view, bodyField("text.label", "", { marks: ["bold", "italic"] }));
  field.view.dispatch({ selection: EditorSelection.single(6, 11) });
  assert(link.toggleMark("bold"));
  assertEquals(marksOf(field.state()), [{ from: 6, to: 11, mark: "bold" }]);
  assert(link.toggleMark("bold"), "on all through, so off");
  assertEquals(marksOf(field.state()), []);
  assert(link.toggleMark("bold"));
  assertEquals(link.toggleMark("strike"), false, "a field taking no strikethrough");
  // A name that is no mark never reaches the link: the command's input refuses it.
  for (const word of [...PROTOTYPE_WORDS, "link", "Bold"]) {
    assertEquals(check(TEXT_FORMAT_INPUT, { mark: word }).ok, false, word);
  }
  sender.flush();
  await Promise.resolve();
  assertEquals(runs.flat().map((call) => call.command), ["board.text.format"]);
  assertEquals(runs.flat()[0]?.input, { id: "s1", from: 6, to: 11, mark: "bold", value: true });
});
