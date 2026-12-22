/**
 * @module
 * Tests for what the text being edited holds where the person is (#203): each mark's state over
 * a selection, partly marked runs reading as mixed, a caret reading what the next typed text
 * takes, the list lines a selection touches, a note's Markdown, and the edit's link reading its
 * field once per change and keeping the same object while nothing changed, so the toolbar is
 * composed only when what it shows changed. The link writes a note's Markdown and gives the
 * keyboard back to its field after a toolbar popup; a sticky's field writes no Markdown.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { EditorSelection, EditorState } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import { history } from "@codemirror/commands";
import type { LineFormat, TextMark } from "@notorious/model/blocks";
import { changeMark, markCoverage, markExtensions, pendMark } from "../src/editing/markField.ts";
import { listsIn } from "../src/editing/lineField.ts";
import { listExtensions } from "../src/editing/listEditing.ts";
import { editedTextOf, markState, sameEditedText } from "../src/editing/textFormats.ts";
import { SessionLink } from "../src/editing/sessionLink.ts";
import { SessionSender } from "../src/editing/sessionSender.ts";
import { bodyField, titleField } from "../src/blocks/shared/fieldBehaviors.ts";
import type { EditField, FieldBehavior, FieldView } from "../src/blocks/shared/contract.ts";
import { fakeEditSession } from "./fakeEditing.ts";
import { assertFasterThan } from "#test-kit";

/**
 * A field's state holding `text` with `marks` and list `lines`, the selection `from` up to `to`.
 */
function fieldState(
  text: string,
  marks: readonly TextMark[],
  from: number,
  to = from,
  lines: readonly LineFormat[] = [],
): EditorState {
  return EditorState.create({
    "doc": text,
    selection: EditorSelection.single(from, to),
    extensions: [history(), markExtensions(marks), listExtensions(lines)],
  });
}

/**
 * A sticky's text field, which takes the four toggled marks and a link.
 */
const STICKY_TEXT = bodyField("note.textLabel", "", {
  marks: ["bold", "italic", "underline", "strike", "link"],
});

Deno.test("text formats: a mark is on, off or mixed over the selection", () => {
  const marks: TextMark[] = [{ from: 0, to: 5, mark: "bold" }];
  const text = "hello world";
  assertEquals(markCoverage(fieldState(text, marks, 0), "bold", 0, 5), true);
  assertEquals(markCoverage(fieldState(text, marks, 0), "bold", 6, 11), false);
  assertEquals(markCoverage(fieldState(text, marks, 0), "bold", 3, 8), "mixed");
  // A run with a gap in it is mixed, not on.
  const gappy: TextMark[] = [{ from: 0, to: 2, mark: "italic" }, {
    from: 3,
    to: 5,
    mark: "italic",
  }];
  assertEquals(markCoverage(fieldState(text, gappy, 0), "italic", 0, 5), "mixed");
  assertEquals(markState(fieldState(text, marks, 0, 5), "bold"), true);
  assertEquals(markState(fieldState(text, marks, 2, 8), "bold"), "mixed");
  assertEquals(markState(fieldState(text, marks, 6, 11), "bold"), false);
});

Deno.test("text formats: a caret reads what the next typed text takes", () => {
  const marks: TextMark[] = [{ from: 0, to: 5, mark: "bold" }, { from: 6, to: 11, mark: "strike" }];
  const state = fieldState("hello world", marks, 5);
  // Bold grows at its end; strikethrough does not.
  assertEquals(markState(state, "bold"), true);
  assertEquals(markState(fieldState("hello world", marks, 11), "strike"), false);
  // Ctrl+I at a caret sets italic for the text typed next, which the toolbar shows on.
  const pending = state.update({ effects: pendMark.of({ mark: "italic", value: true }) }).state;
  assertEquals(markState(pending, "italic"), true);
  // Two carets that disagree are mixed.
  const two = EditorState.create({
    "doc": "hello world",
    selection: EditorSelection.create([EditorSelection.cursor(3), EditorSelection.cursor(8)]),
    extensions: [EditorState.allowMultipleSelections.of(true), markExtensions(marks)],
  });
  assertEquals(markState(two, "bold"), "mixed");
});

Deno.test("text formats: list lines are bulleted, numbered, plain or mixed", () => {
  const text = "one\ntwo\nthree";
  const lines: LineFormat[] = [{ line: 0, list: "bullet" }, { line: 1, list: "bullet" }];
  assertEquals(listsIn(fieldState(text, [], 0, 7, lines), 0, 7), {
    bullet: true,
    ordered: false,
    check: false,
  });
  assertEquals(listsIn(fieldState(text, [], 0, 13, lines), 0, 13), {
    bullet: "mixed",
    ordered: false,
    check: false,
  });
  assertEquals(listsIn(fieldState(text, [], 9, 9, lines), 9, 9), {
    bullet: false,
    ordered: false,
    check: false,
  });
  // A run past the text reads the lines that are there.
  assertEquals(listsIn(fieldState(text, [], 0, 0, lines), -5, 500).bullet, "mixed");
});

Deno.test("text formats: what a field holds follows what it takes", () => {
  const sticky = editedTextOf(fieldState("hi", [], 0, 2), "text", STICKY_TEXT);
  assertEquals(Object.keys(sticky.marks), ["bold", "italic", "underline", "strike", "link"]);
  assertEquals(sticky.lists, undefined);
  assertEquals(sticky.markdown, undefined);
  const textBlock = editedTextOf(
    fieldState("hi", [], 0, 2, [{ line: 0, list: "ordered" }]),
    "text",
    bodyField("text.label", "", { marks: ["bold"], lists: true }),
  );
  assertEquals(textBlock.lists, { bullet: false, ordered: true, check: false });
  const note = editedTextOf(
    fieldState("**hi**", [], 3),
    "text",
    bodyField("note.textLabel", "", { markdown: true }),
  );
  assertEquals(note.marks, {});
  assertEquals(note.markdown?.bold, true);
  const title = editedTextOf(
    fieldState("Title", [], 2),
    "title",
    titleField("note.titleLabel", ""),
  );
  assertEquals(title, { field: "title", marks: {} });
});

Deno.test("text formats: two readings compare by value", () => {
  const one = editedTextOf(fieldState("hello", [], 0, 5), "text", STICKY_TEXT);
  const two = editedTextOf(fieldState("hello there", [], 1, 3), "text", STICKY_TEXT);
  assert(sameEditedText(one, two));
  assert(sameEditedText(null, null));
  assert(!sameEditedText(one, null));
  assert(!sameEditedText(one, { ...one, field: "title" }));
  assert(!sameEditedText(one, { ...one, marks: { ...one.marks, bold: "mixed" } }));
  assert(!sameEditedText(one, { ...one, lists: { bullet: false, ordered: false } }));
});

/**
 * A field's editor holding a real state that tells the link of every change, with the keyboard
 * while `focused` says so.
 */
function liveField(
  link: SessionLink,
  field: EditField,
  start: EditorState,
): { view: FieldView; state: () => EditorState; focused: { now: boolean; asked: number } } {
  let state = start;
  const focused = { now: true, asked: 0 };
  const view: FieldView = {
    get state() {
      return state;
    },
    get hasFocus() {
      return focused.now;
    },
    composing: false,
    dom: {
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 20 }),
      isConnected: true,
    },
    focus: () => {
      focused.asked++;
      focused.now = true;
    },
    dispatch: (...changes: TransactionSpec[]) => {
      const transaction = state.update(...changes);
      state = transaction.state;
      link.changed(field, {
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
  return { view, state: () => state, focused };
}

/**
 * An edit's link over a sender that keeps what it is sent, counting how often it says its
 * formats moved.
 */
function linkFor(text: string): { link: SessionLink; moved: () => number } {
  const sender = new SessionSender(
    "n1",
    "e-1",
    ["text"],
    { title: "", text, marks: [] },
    {},
    {
      run: () => Promise.resolve({ ok: true, seq: 1 }),
      later: () => () => {},
      seq: () => 0,
      values: () => undefined,
      remote: () => {},
      refused: () => {},
    },
    true,
  );
  let moved = 0;
  const link = new SessionLink(fakeEditSession(), sender, {
    leave: () => {},
    say: () => {},
    toClient: () => null,
    reveal: () => {},
    placed: () => {},
    formatsChanged: () => void moved++,
  });
  return { link, moved: () => moved };
}

Deno.test("session link: formats are read once per change and kept while the same", () => {
  const { link, moved } = linkFor("hello world");
  assertStrictEquals(link.formats(), null, "no field on screen yet");
  const field = liveField(link, "text", fieldState("hello world", [], 0));
  link.attach("text", field.view, STICKY_TEXT);
  const first = link.formats();
  assertEquals(first?.marks.bold, false);
  assertStrictEquals(link.formats(), first, "read again with nothing changed");
  // A caret moved within plain text changes nothing the toolbar shows: the same object.
  field.view.dispatch({ selection: EditorSelection.single(3) });
  assertStrictEquals(link.formats(), first);
  // Bold over "world", selected: a new reading.
  field.view.dispatch({ effects: changeMark.of({ from: 6, to: 11, mark: "bold", value: true }) });
  field.view.dispatch({ selection: EditorSelection.single(6, 11) });
  assertEquals(link.formats()?.marks.bold, true);
  field.view.dispatch({ selection: EditorSelection.single(3, 9) });
  assertEquals(link.formats()?.marks.bold, "mixed");
  assert(moved() >= 4, "each change said so");
  // The keyboard gone to a toolbar popup: the field it was in is still the one read.
  field.focused.now = false;
  assertEquals(link.formats()?.field, "text");
  link.close();
});

Deno.test("session link: Markdown goes into a note's field, never a sticky's", () => {
  const note = linkFor("say hello");
  const noteField = liveField(note.link, "text", fieldState("say hello", [], 4, 9));
  note.link.attach(
    "text",
    noteField.view,
    bodyField("note.textLabel", "", { markdown: true }),
  );
  // Attached, the caret went where the edit opened; "hello" is chosen again.
  noteField.view.dispatch({ selection: EditorSelection.single(4, 9) });
  assert(note.link.markdown("bold"));
  assertEquals(noteField.state().doc.toString(), "say **hello**");
  assertEquals(note.link.formats()?.markdown?.bold, true);
  // A sticky's field takes marks, not Markdown.
  const sticky = linkFor("hi");
  const stickyField = liveField(sticky.link, "text", fieldState("hi", [], 0, 2));
  sticky.link.attach("text", stickyField.view, STICKY_TEXT);
  assertEquals(sticky.link.markdown("bold"), false);
  assertEquals(stickyField.state().doc.toString(), "hi");
  // With no field holding the keyboard, nothing is written.
  noteField.focused.now = false;
  assertEquals(note.link.markdown("italic"), false);
  // Closed, the link writes nothing and gives the keyboard to nothing.
  note.link.close();
  assertEquals(note.link.refocus(), false);
});

Deno.test("session link: the keyboard goes back to the field it was in, as it was", () => {
  const { link } = linkFor("hello");
  assertEquals(link.refocus(), false, "no field on screen");
  const field = liveField(link, "text", fieldState("hello", [], 1, 4));
  link.attach("text", field.view, STICKY_TEXT);
  field.view.dispatch({ selection: EditorSelection.single(1, 4) });
  // Attaching placed the caret and took the keyboard once; a popup then took it away.
  const asked = field.focused.asked;
  field.focused.now = false;
  assert(link.refocus());
  assertEquals(field.focused.asked, asked + 1);
  assertEquals(field.state().selection.main.from, 1, "the selection as it was");
  // Already holding the keyboard, it is not asked again.
  assert(link.refocus());
  assertEquals(field.focused.asked, asked + 1);
});

/**
 * Behaviors a test field may take, by name, for the tables below.
 */
const BEHAVIORS: Readonly<Record<string, FieldBehavior>> = Object.freeze({
  sticky: STICKY_TEXT,
  note: bodyField("note.textLabel", "", { markdown: true }),
});

Deno.test("text formats: hostile: a 100,000 character field with 10,000 runs reads quickly", () => {
  const text = "ab".repeat(50_000);
  const marks: TextMark[] = Array.from({ length: 10_000 }, (_, index) => ({
    from: index * 10,
    to: index * 10 + 5,
    mark: "bold",
  }));
  for (const [name, behavior] of Object.entries(BEHAVIORS)) {
    const state = fieldState(text, name === "sticky" ? marks : [], 0, text.length);
    const started = performance.now();
    const read = editedTextOf(state, "text", behavior);
    const took = performance.now() - started;
    if (name === "sticky") assertEquals(read.marks.bold, "mixed");
    assertFasterThan(took, 16, `${name} took ${took.toFixed(1)} ms`);
  }
});
