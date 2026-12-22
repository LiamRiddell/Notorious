/**
 * @module
 * Paste and copy in an open edit (#204, ADR-0121): the clipboard's HTML read into the marks and
 * lists a field takes, Ctrl+Shift+V and a note taking plain text, a one line field joining and
 * cutting, the limit refusing a paste whole with the issue's message while the rest of the edit is
 * kept, one undo step and one board insertion with marks; and the hostile side: a fifty megabyte
 * clipboard refused at once, a lone surrogate refused by the field's guard, `javascript:` links,
 * direction and zero-width characters, a picture alone, prototype words, and a copy that writes
 * escaped HTML with only web and mail links.
 */
import { STICKY_TEXT } from "#sticky-page";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { EditorSelection, EditorState, StateEffect, type Transaction } from "@codemirror/state";
import { undo } from "@codemirror/commands";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { type LineFormat, TEXT_RICH, type TextMark } from "@notorious/model/blocks";
import { MAX_TITLE } from "@notorious/protocol";
import type { FieldBehavior } from "../src/blocks/shared/editingContract.ts";
import { fieldExtensions } from "../src/blocks/shared/editorBase.ts";
import { bodyField, titleField } from "../src/blocks/shared/fieldBehaviors.ts";
import { marksOf } from "../src/editing/markField.ts";
import { linesOf } from "../src/editing/lineField.ts";
import { FieldSync } from "../src/editing/fieldSync.ts";
import {
  armPlainPaste,
  copiedContent,
  cutAt,
  type HtmlParser,
  pasteCut,
  pasteOutcome,
  type PasteStyle,
  pasteTooLong,
  plainPasteArmed,
  readClipboardText,
  roomOf,
} from "../src/editing/pasteEditing.ts";
import type { PastedNode } from "../src/editing/pastedLook.ts";
import { fakeEditLink } from "./fakeEditing.ts";
import { body, element } from "./pastedNodes.ts";

/**
 * A sticky's text, a text block's, a shape's, a note's, and a sticky's title.
 */
const STICKY = bodyField("note.textLabel", "", { tab: "next", marks: STICKY_TEXT.marks });
const TEXT = bodyField("text.label", "", { marks: TEXT_RICH.marks, lists: TEXT_RICH.lists });
/**
 * A shape's text limit and marks, as the shapes plugin's definition sets them (`MAX_SHAPE_TEXT`,
 * `SHAPE_RICH`), checked in that package's tests.
 */
const MAX_SHAPE_TEXT = 6_000;
const SHAPE_MARKS = ["bold", "italic", "underline", "strike", "color", "highlight"] as const;

const SHAPE = bodyField("text.label", "", {
  maxLength: MAX_SHAPE_TEXT,
  marks: SHAPE_MARKS,
});
const NOTE = bodyField("note.textLabel", "");
const TITLE = titleField("note.titleLabel", "note.untitled");

/**
 * One field's editor state and the notes its edit showed.
 */
interface Field {
  state: EditorState;
  readonly notes: string[];
}

/**
 * A field of `behavior` holding `text` with `marks` and `lines`, the caret or selection at
 * `anchor` up to `head`, with every extension a field has in the app.
 */
function fieldOf(
  behavior: FieldBehavior,
  text = "",
  anchor = text.length,
  head = anchor,
  marks: readonly TextMark[] = [],
  lines: readonly LineFormat[] = [],
): Field {
  const notes: string[] = [];
  const link = fakeEditLink({
    refuse: (message) => void notes.push(message),
    initialMarks: () => marks,
    initialLines: () => lines,
  });
  const extensions = fieldExtensions(link, "text", behavior);
  const selection = { anchor, head };
  return { state: EditorState.create({ doc: text, selection, extensions }), notes };
}

/**
 * A parser that hands back `root` whatever the HTML, as the page's DOMParser would hand back its
 * parse; null for no HTML.
 */
function parsing(root: PastedNode | null): HtmlParser {
  return () => root;
}

/**
 * Pastes into `field` as its handler does, with `plain` and `html` on the clipboard and `root`
 * the HTML's parse, and answers the transaction made, if any.
 */
function paste(
  field: Field,
  behavior: FieldBehavior,
  clipboard: { readonly plain?: string; readonly html?: string },
  root: PastedNode | null = null,
  style: PasteStyle = "rich",
): Transaction | null {
  const data = { plain: () => clipboard.plain ?? "", html: () => clipboard.html ?? "" };
  const outcome = pasteOutcome(field.state, data, behavior, style, parsing(root));
  if (outcome.message !== null) field.notes.push(outcome.message);
  if (outcome.change === null) return null;
  const transaction = field.state.update(outcome.change);
  field.state = transaction.state;
  return transaction;
}

/**
 * `field` after one Ctrl+Z.
 */
function undone(field: Field): void {
  undo({
    state: field.state,
    dispatch: (transaction: Transaction) => void (field.state = transaction.state),
  });
}

/**
 * The issue's paragraph, as HTML and as its parse.
 */
const ISSUE_HTML = '<p>Hi <b>there</b> <a href="https://x.y">link</a></p>';
const ISSUE_TREE = body(
  element(
    "p",
    {},
    "Hi ",
    element("b", {}, "there"),
    " ",
    element("a", { href: "https://x.y" }, "link"),
  ),
);

Deno.test("paste: the issue's HTML into a text block keeps bold and the link", () => {
  const field = fieldOf(TEXT);
  paste(field, TEXT, { plain: "Hi there link", html: ISSUE_HTML }, ISSUE_TREE);
  assertEquals(field.state.doc.toString(), "Hi there link");
  assertEquals(marksOf(field.state), [
    { from: 3, to: 8, mark: "bold" },
    { from: 9, to: 13, mark: "link", value: "https://x.y" },
  ]);
  assertEquals(field.notes, []);
});

Deno.test("paste: Ctrl+Shift+V and a note take the same HTML as plain text", () => {
  const plain = fieldOf(TEXT);
  paste(plain, TEXT, { plain: "Hi there link", html: ISSUE_HTML }, ISSUE_TREE, "plain");
  assertEquals([plain.state.doc.toString(), marksOf(plain.state)], ["Hi there link", []]);
  // A note's text takes no marks: its paste is the plain text, tabs and line breaks kept.
  const note = fieldOf(NOTE);
  paste(note, NOTE, { plain: "a\tb\r\nc", html: ISSUE_HTML }, ISSUE_TREE);
  assertEquals(note.state.doc.toString(), "a\tb\nc");
  // With no HTML on the clipboard, Ctrl+V pastes the plain text too.
  const sticky = fieldOf(STICKY);
  paste(sticky, STICKY, { plain: "just text" });
  assertEquals(sticky.state.doc.toString(), "just text");
});

Deno.test("paste: javascript links and Google Docs' wrapper paste plain", () => {
  const field = fieldOf(STICKY);
  const hostile = body(element("a", { href: "javascript:alert(1)" }, "x"));
  paste(field, STICKY, { plain: "x", html: '<a href="javascript:alert(1)">x</a>' }, hostile);
  assertEquals([field.state.doc.toString(), marksOf(field.state)], ["x", []]);
  const wrapped = fieldOf(STICKY);
  const wrapper = body(element("b", { style: "font-weight:normal" }, "abc"));
  paste(wrapped, STICKY, { plain: "abc", html: '<b style="font-weight:normal">abc</b>' }, wrapper);
  assertEquals([wrapped.state.doc.toString(), marksOf(wrapped.state)], ["abc", []]);
});

Deno.test("paste: HTML sets its own marks exactly; plain text takes the marks around it", () => {
  const bold: TextMark[] = [{ from: 0, to: 4, mark: "bold" }];
  // Pasted at the end of bold text, HTML text is as the clipboard has it.
  const rich = fieldOf(STICKY, "Bold", 4, 4, bold);
  paste(rich, STICKY, { plain: "x", html: "<i>x</i>" }, body(element("i", {}, "x")));
  assertEquals(marksOf(rich.state), [
    { from: 0, to: 4, mark: "bold" },
    { from: 4, to: 5, mark: "italic" },
  ]);
  // Plain text, from Ctrl+Shift+V or a clipboard with no HTML, matches the text around it.
  const plain = fieldOf(STICKY, "Bold", 4, 4, bold);
  paste(plain, STICKY, { plain: "y" }, null, "plain");
  assertEquals(marksOf(plain.state), [{ from: 0, to: 5, mark: "bold" }]);
});

Deno.test("paste: lists into a text block, plain paragraphs into a sticky", () => {
  const html = "<ul><li>one</li><li>two<ol><li>inner</li></ol></li></ul>";
  const tree = body(
    element(
      "ul",
      {},
      element("li", {}, "one"),
      element("li", {}, "two", element("ol", {}, element("li", {}, "inner"))),
    ),
  );
  const text = fieldOf(TEXT);
  paste(text, TEXT, { plain: "one\ntwo\ninner", html }, tree);
  assertEquals(text.state.doc.toString(), "one\ntwo\ninner");
  assertEquals(linesOf(text.state), [
    { line: 0, list: "bullet" },
    { line: 1, list: "bullet" },
    { line: 2, list: "ordered", indent: 1 },
  ]);
  const sticky = fieldOf(STICKY);
  paste(sticky, STICKY, { plain: "one\ntwo\ninner", html }, tree);
  assertEquals([sticky.state.doc.toString(), linesOf(sticky.state)], ["one\ntwo\ninner", []]);
  // In the middle of a line, the first pasted line joins it and keeps its format.
  const middle = fieldOf(TEXT, "ab", 1);
  paste(middle, TEXT, { plain: "one\ntwo\ninner", html }, tree);
  assertEquals(middle.state.doc.toString(), "aone\ntwo\ninnerb");
  assertEquals(linesOf(middle.state), [
    { line: 1, list: "bullet" },
    { line: 2, list: "ordered", indent: 1 },
  ]);
});

Deno.test("paste: a shape takes no link and its own limit", () => {
  const field = fieldOf(SHAPE);
  const tree = body(element("a", { href: "https://example.com" }, element("b", {}, "go")));
  paste(field, SHAPE, { plain: "go", html: "<a><b>go</b></a>" }, tree);
  assertEquals(marksOf(field.state), [{ from: 0, to: 2, mark: "bold" }]);
  const long = fieldOf(SHAPE);
  assertEquals(paste(long, SHAPE, { plain: "x".repeat(MAX_SHAPE_TEXT + 1) }), null);
  assertEquals(long.notes, [pasteTooLong(MAX_SHAPE_TEXT)]);
  assertEquals(long.notes[0], "That paste is too long for one item (limit 6,000 characters)");
});

Deno.test("paste: past the limit is refused whole and the rest of the edit is kept", () => {
  const typed = "Typed before the paste";
  const field = fieldOf(STICKY, typed);
  const big = "y".repeat(1_000_000 - typed.length + 1);
  assertEquals(paste(field, STICKY, { plain: big }), null);
  assertEquals(field.state.doc.toString(), typed);
  assertEquals(field.notes, ["That paste is too long for one item (limit 1,000,000 characters)"]);
  // HTML whose text passes the limit is refused the same way.
  const html = fieldOf(STICKY, typed);
  const tree = body(element("p", {}, big));
  assertEquals(paste(html, STICKY, { plain: "short", html: "<p>...</p>" }, tree), null);
  assertEquals(html.notes, [pasteTooLong(1_000_000)]);
  // Exactly to the limit fits; replacing selected text makes room.
  const exact = fieldOf(STICKY, typed);
  paste(exact, STICKY, { plain: big.slice(1) });
  assertEquals(exact.state.doc.length, 1_000_000);
  const replaced = fieldOf(STICKY, typed, 0, typed.length);
  paste(replaced, STICKY, { plain: "y".repeat(1_000_000) });
  assertEquals(replaced.state.doc.length, 1_000_000);
});

Deno.test("paste: a fifty megabyte clipboard is refused in under 100 ms", () => {
  const huge = "x".repeat(50 * 1024 * 1024);
  let htmlRead = false;
  const field = fieldOf(TEXT, "kept");
  const started = performance.now();
  const outcome = pasteOutcome(
    field.state,
    {
      plain: () => huge,
      html: () => {
        htmlRead = true;
        return "";
      },
    },
    TEXT,
    "rich",
    parsing(null),
  );
  const took = performance.now() - started;
  assertEquals(outcome, { change: null, message: pasteTooLong(1_000_000) });
  assertEquals(htmlRead, false, "the HTML is never read");
  assertFasterThan(took, 100, `took ${took.toFixed(1)} ms`);
  // HTML alone past what a paste reads is refused too, without parsing it.
  const htmlOnly = pasteOutcome(
    field.state,
    { plain: () => "", html: () => huge },
    TEXT,
    "rich",
    () => {
      throw new Error("parsed");
    },
  );
  assertEquals(htmlOnly.message, pasteTooLong(1_000_000));
});

Deno.test("paste: a title joins lines with spaces and is cut at 500 with a note", () => {
  const field = fieldOf(TITLE);
  paste(field, TITLE, { plain: "one\r\ntwo\nthree" });
  assertEquals([field.state.doc.toString(), field.notes], ["one two three", []]);
  const long = fieldOf(TITLE, "ab");
  paste(long, TITLE, { plain: `${"x".repeat(300)}\n${"y".repeat(300)}` });
  assertEquals(long.state.doc.length, MAX_TITLE);
  assertEquals(long.state.doc.toString(), `ab${"x".repeat(300)} ${"y".repeat(197)}`);
  assertEquals(long.notes, [pasteCut(TITLE)]);
  assertEquals(
    long.notes[0],
    "Title holds at most 500 characters, so the paste was cut to fit",
  );
  // A cut never leaves half of a character, and a full title takes nothing.
  assertEquals(cutAt("ab\u{1F600}", 3), "ab");
  const full = fieldOf(TITLE, "z".repeat(MAX_TITLE));
  assertEquals(paste(full, TITLE, { plain: "more" }), null);
  assertEquals(full.notes, [pasteCut(TITLE)]);
  // Megabytes into a title are read only as far as it holds.
  const huge = fieldOf(TITLE);
  paste(huge, TITLE, { plain: "w".repeat(10_000_000) });
  assertEquals(huge.state.doc.length, MAX_TITLE);
});

Deno.test("paste: line endings become line feeds without doubled blank lines", () => {
  const field = fieldOf(NOTE);
  paste(field, NOTE, { plain: "one\r\n\r\ntwo\rthree\n" });
  assertEquals(field.state.doc.toString(), "one\n\ntwo\nthree\n");
});

Deno.test("paste: one undo step and one board insertion with its marks", () => {
  const field = fieldOf(TEXT, "Start ");
  const transaction = paste(field, TEXT, { plain: "Hi there link", html: ISSUE_HTML }, ISSUE_TREE);
  assert(transaction !== null);
  // The field's sync sends the paste as one insertion carrying exactly its marks.
  const sync = new FieldSync("text", "Start ", "Start ", [], []);
  sync.local(transaction.changes, () => marksOf(field.state), () => linesOf(field.state));
  sync.marked(() => marksOf(field.state));
  assertEquals(sync.send("b1"), [{
    command: "board.text.insert",
    input: {
      id: "b1",
      at: 6,
      text: "Hi there link",
      marks: [{ from: 3, to: 8, mark: "bold" }, {
        from: 9,
        to: 13,
        mark: "link",
        value: "https://x.y",
      }],
    },
  }]);
  // Typing straight after is a step of its own; one undo then takes the whole paste.
  field.state = field.state.update({
    changes: { from: field.state.doc.length, insert: "!" },
    userEvent: "input.type",
  }).state;
  undone(field);
  assertEquals(field.state.doc.toString(), "Start Hi there link");
  undone(field);
  assertEquals([field.state.doc.toString(), marksOf(field.state)], ["Start ", []]);
});

Deno.test("paste: every caret takes the paste, and selected text is replaced", () => {
  // The fields keep one selection; a state that allows several shows a paste goes to each.
  const field = fieldOf(STICKY, "a b");
  field.state = field.state.update({
    effects: StateEffect.appendConfig.of(EditorState.allowMultipleSelections.of(true)),
  }).state;
  field.state = field.state.update({
    selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(3)]),
  }).state;
  paste(field, STICKY, { plain: "!", html: "<b>!</b>" }, body(element("b", {}, "!")));
  assertEquals(field.state.doc.toString(), "a! b!");
  assertEquals(marksOf(field.state), [
    { from: 1, to: 2, mark: "bold" },
    { from: 4, to: 5, mark: "bold" },
  ]);
  assertEquals(roomOf(field.state, 100), Math.floor((100 - 5) / 2));
  const replaced = fieldOf(STICKY, "old text", 0, 3);
  paste(replaced, STICKY, { plain: "new" });
  assertEquals(replaced.state.doc.toString(), "new text");
});

Deno.test("paste: a web address over selected text links it, and pasted addresses link", () => {
  const field = fieldOf(STICKY, "read this", 5, 9);
  paste(field, STICKY, { plain: "https://example.com" });
  assertEquals(field.state.doc.toString(), "read this");
  assertEquals(marksOf(field.state), [
    { from: 5, to: 9, mark: "link", value: "https://example.com" },
  ]);
  const typed = fieldOf(STICKY);
  paste(typed, STICKY, { plain: "see https://example.com now" });
  assertEquals(marksOf(typed.state), [
    { from: 4, to: 23, mark: "link", value: "https://example.com" },
  ]);
});

Deno.test("paste: a picture alone pastes nothing and says nothing", () => {
  const field = fieldOf(STICKY, "kept");
  const picture = body(element("img", { src: "x", onerror: "alert(1)" }));
  assertEquals(paste(field, STICKY, { plain: "", html: '<img src="x">' }, picture), null);
  assertEquals(paste(field, STICKY, {}), null);
  assertEquals([field.state.doc.toString(), field.notes], ["kept", []]);
});

Deno.test("paste: hostile text is kept as characters or refused by name", () => {
  // A lone surrogate is refused by the field's guard, and nothing is inserted.
  const broken = fieldOf(STICKY, "kept");
  paste(broken, STICKY, { plain: "a\uD800b" });
  assertEquals(broken.state.doc.toString(), "kept");
  assertEquals(broken.notes, ["That text holds a broken character, so it was not added"]);
  // Direction overrides and zero-width joiners are kept, for the editor to show.
  const hidden = fieldOf(STICKY);
  paste(hidden, STICKY, { plain: "\u202Etxt.exe a\u200Db\u200B" });
  assertEquals(hidden.state.doc.toString(), "\u202Etxt.exe a\u200Db\u200B");
  // Script-shaped text and prototype words are only text; control characters are left out.
  const shaped = fieldOf(NOTE);
  paste(shaped, NOTE, { plain: "<img src=x onerror=alert(1)>\u0000\u0007" });
  assertEquals(shaped.state.doc.toString(), "<img src=x onerror=alert(1)>");
  for (const word of PROTOTYPE_WORDS) {
    const field = fieldOf(STICKY);
    paste(
      field,
      STICKY,
      { plain: word, html: `<${word}>${word}</${word}>` },
      body(element(word, {}, word)),
    );
    assertEquals(field.state.doc.toString(), word);
  }
});

Deno.test("paste: Ctrl+Shift+V arms the next paste event for a second", () => {
  const field = fieldOf(STICKY);
  assertEquals(plainPasteArmed(field.state, 10), false);
  const armed = field.state.update({ effects: armPlainPaste.of(1_000) }).state;
  assertEquals(
    [999, 1_000, 1_500, 2_000, 2_001].map((now) => plainPasteArmed(armed, now)),
    [false, true, true, true, false],
  );
  const disarmed = armed.update({ effects: armPlainPaste.of(null) }).state;
  assertEquals(plainPasteArmed(disarmed, 1_000), false);
});

Deno.test("copy: plain text and HTML with the marks and lists of the selection", () => {
  const marks: TextMark[] = [
    { from: 0, to: 4, mark: "bold" },
    { from: 5, to: 9, mark: "link", value: "https://example.com" },
    { from: 10, to: 15, mark: "color", value: "red" },
  ];
  const lines: LineFormat[] = [{ line: 1, list: "bullet" }, { line: 2, list: "bullet", indent: 1 }];
  const field = fieldOf(TEXT, "Bold link\nitem\ndeep", 0, 19, marks, lines);
  assertEquals(copiedContent(field.state, true), {
    text: "Bold link\nitem\ndeep",
    html: '<p><b>Bold</b> <a href="https://example.com">link</a></p>' +
      "<ul><li>item</li><ul><li>deep</li></ul></ul>",
  });
  // Part of a line, and nothing selected, which CodeMirror copies itself.
  const part = fieldOf(TEXT, "Bold link\nitem\ndeep", 2, 7, marks, lines);
  assertEquals(copiedContent(part.state, true), {
    text: "ld li",
    html: '<p><b>ld</b> <a href="https://example.com">li</a></p>',
  });
  assertEquals(copiedContent(fieldOf(TEXT, "x", 1).state, true), null);
  // Script-shaped text is escaped.
  const shaped = fieldOf(STICKY, "<script>alert('x')</script>&", 0, 28);
  assertEquals(
    copiedContent(shaped.state, false)?.html,
    "<p>&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&amp;</p>",
  );
});

/**
 * Runs `body` with the page's clipboard reading as `readText` does, or with no clipboard for
 * undefined, and puts the page's own back after.
 */
async function withClipboard(
  readText: (() => Promise<string>) | undefined,
  body: () => Promise<void>,
): Promise<void> {
  const own = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    value: readText === undefined ? undefined : { readText },
    configurable: true,
  });
  try {
    await body();
  } finally {
    if (own === undefined) Reflect.deleteProperty(navigator, "clipboard");
    else Object.defineProperty(navigator, "clipboard", own);
  }
}

Deno.test("readClipboardText: the clipboard's text, or null where it is refused or missing", async () => {
  await withClipboard(() => Promise.resolve("https://a.example"), async () => {
    assertEquals(await readClipboardText(), "https://a.example");
  });
  await withClipboard(
    () => Promise.reject(new DOMException("not allowed", "NotAllowedError")),
    async () => assertEquals(await readClipboardText(), null),
  );
  await withClipboard(undefined, async () => assertEquals(await readClipboardText(), null));
});

Deno.test("hostile: readClipboardText throws on a failure that is not the clipboard refusing", async () => {
  await withClipboard(() => Promise.reject(new RangeError("a fault of the page")), async () => {
    await assertRejects(() => readClipboardText(), RangeError, "a fault of the page");
  });
});
