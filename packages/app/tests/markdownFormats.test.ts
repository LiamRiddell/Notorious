/**
 * @module
 * Tests for a note's Markdown row (#203, editing/markdownFormats.ts): bold, italic, strikethrough
 * and code wrap the selection or a caret and take their delimiters away again, a link is written
 * as `[text](url)`, headings and lists set the lines' prefixes, and what the toolbar shows is read
 * back from the characters. Hostile and real paths: a list's star never reads as italic, a
 * look-alike star or tilde is text, script-shaped text stays characters, a name that is no format
 * changes nothing, and a 100,000 character note is wrapped within the keystroke budget.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { EditorSelection, EditorState } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { MARKDOWN_FORMATS, type MarkdownFormat, TEXT_MARKDOWN_INPUT } from "@notorious/commands";
import { check } from "@notorious/validation";
import { delimits, markdownChange, markdownFormatsOf } from "../src/editing/markdownFormats.ts";

/**
 * A note's field holding `text` with the selection `from` up to `to` (a caret when left out).
 */
function noteState(text: string, from = text.length, to = from): EditorState {
  return EditorState.create({
    "doc": text,
    selection: EditorSelection.single(from, to),
    extensions: [history()],
  });
}

/**
 * `state` after `format`, with its text and selection.
 */
function written(
  state: EditorState,
  format: MarkdownFormat,
): { readonly state: EditorState; readonly text: string; readonly selected: string } {
  const change = markdownChange(state, format);
  if (change === null) throw new Error(`${format} changed nothing`);
  const next = state.update(change).state;
  const { from, to } = next.selection.main;
  return { state: next, text: next.doc.toString(), selected: next.sliceDoc(from, to) };
}

Deno.test("markdown: bold, italic, strike and code wrap the selection, which stays selected", () => {
  const cases: readonly [MarkdownFormat, string][] = [
    ["bold", "say **hello** now"],
    ["italic", "say *hello* now"],
    ["strike", "say ~~hello~~ now"],
    ["code", "say `hello` now"],
  ];
  for (const [format, expected] of cases) {
    const after = written(noteState("say hello now", 4, 9), format);
    assertEquals(after.text, expected, format);
    assertEquals(after.selected, "hello", format);
  }
});

Deno.test("markdown: a wrapped run is unwrapped from outside or inside, as one undo step", () => {
  // The word selected inside its stars, then the whole run with its stars selected.
  const outside = written(noteState("say **hello** now", 6, 11), "bold");
  assertEquals(outside.text, "say hello now");
  assertEquals(outside.selected, "hello");
  const inside = written(noteState("say **hello** now", 4, 13), "bold");
  assertEquals(inside.text, "say hello now");
  assertEquals(inside.selected, "hello");
  // One Ctrl+Z puts the stars back.
  const wrapped = written(noteState("say hello now", 4, 9), "bold");
  let state = wrapped.state;
  undo({ state, dispatch: (transaction) => void (state = transaction.state) });
  assertEquals(state.doc.toString(), "say hello now");
});

Deno.test("markdown: italic and bold read their own stars, and *** is both", () => {
  // Italic over a bold word adds a third star; bold over an italic word adds two.
  assertEquals(written(noteState("**a**", 2, 3), "italic").text, "***a***");
  assertEquals(written(noteState("*a*", 1, 2), "bold").text, "***a***");
  // From ***a***, each comes off alone.
  assertEquals(written(noteState("***a***", 3, 4), "italic").text, "**a**");
  assertEquals(written(noteState("***a***", 3, 4), "bold").text, "*a*");
  assert(delimits("bold", 2) && delimits("bold", 3) && !delimits("bold", 1));
  assert(delimits("italic", 1) && delimits("italic", 3) && !delimits("italic", 2));
  assert(delimits("code", 1) && !delimits("strike", 1));
});

Deno.test("markdown: at a caret, a pair to type into, and an empty pair taken away", () => {
  const pair = written(noteState("say ", 4), "bold");
  assertEquals(pair.text, "say ****");
  assertEquals(pair.state.selection.main.head, 6);
  const gone = written(pair.state, "bold");
  assertEquals(gone.text, "say ");
  assertEquals(gone.state.selection.main.head, 4);
});

Deno.test("markdown: a link around the selection with its address selected, or at a caret", () => {
  const around = written(noteState("see the docs", 8, 12), "link");
  assertEquals(around.text, "see the [docs](url)");
  assertEquals(around.selected, "url");
  const caret = written(noteState("see ", 4), "link");
  assertEquals(caret.text, "see [text](url)");
  assertEquals(caret.selected, "text");
});

Deno.test("markdown: headings set, change and come off the lines the selection touches", () => {
  const text = "Title\n\nBody";
  const heading = written(noteState(text, 0, text.length), "heading1");
  // A blank line between paragraphs is passed over.
  assertEquals(heading.text, "# Title\n\n# Body");
  assertEquals(written(noteState("## Title", 3), "heading3").text, "### Title");
  // The same heading again, or Paragraph, makes the line plain.
  assertEquals(written(noteState("# Title", 3), "heading1").text, "Title");
  assertEquals(written(noteState("# Title", 3), "paragraph").text, "Title");
  // A list item made a heading loses its marker; Paragraph leaves an item as it is.
  assertEquals(written(noteState("- milk", 3), "heading2").text, "## milk");
  assertEquals(written(noteState("- milk", 3), "paragraph").text, "- milk");
});

Deno.test("markdown: lists mark the lines, number them in order, and come off again", () => {
  const text = "eggs\nmilk\n\nbread";
  const bullets = written(noteState(text, 0, text.length), "bullet");
  assertEquals(bullets.text, "- eggs\n- milk\n\n- bread");
  const numbered = written(
    bullets.state.update({
      selection: EditorSelection.single(0, bullets.text.length),
    }).state,
    "ordered",
  );
  assertEquals(numbered.text, "1. eggs\n2. milk\n\n3. bread");
  const plain = written(
    numbered.state.update({
      selection: EditorSelection.single(0, numbered.text.length),
    }).state,
    "ordered",
  );
  assertEquals(plain.text, "eggs\nmilk\n\nbread");
  // An indented line keeps its indent; a heading becomes an item.
  assertEquals(written(noteState("  oat", 3), "bullet").text, "  - oat");
  assertEquals(written(noteState("# Shopping", 3), "bullet").text, "- Shopping");
});

Deno.test("markdown: what the toolbar shows is read from the characters", () => {
  const inBold = markdownFormatsOf(noteState("say **hello** now", 8));
  assertEquals([inBold.bold, inBold.italic, inBold.strike, inBold.code], [
    true,
    false,
    false,
    false,
  ]);
  const selected = markdownFormatsOf(noteState("say ~~gone~~ `x`", 6, 10));
  assertEquals([selected.strike, selected.code], [true, false]);
  // An unclosed run is not on: Markdown would not draw it.
  assertEquals(markdownFormatsOf(noteState("say **hello", 8)).bold, false);
  const lines = markdownFormatsOf(noteState("# A\n## B", 0, 8));
  assertEquals(lines.heading, "mixed");
  assertEquals(markdownFormatsOf(noteState("## B", 3)).heading, 2);
  const items = markdownFormatsOf(noteState("- a\n1. b", 0, 8));
  assertEquals([items.bullet, items.ordered], ["mixed", "mixed"]);
  const empty = markdownFormatsOf(noteState(""));
  assertEquals(empty, {
    bold: false,
    italic: false,
    strike: false,
    code: false,
    heading: 0,
    bullet: false,
    ordered: false,
    check: false,
  });
});

Deno.test("markdown: hostile: a list's star is no italic, and look-alikes are text", () => {
  // "* milk" is a bullet: its star opens no italic run.
  assertEquals(markdownFormatsOf(noteState("* milk *x", 3)).italic, false);
  assertEquals(markdownFormatsOf(noteState("* milk", 3)).bullet, true);
  // A full-width star and a wave dash around a word are characters, not delimiters.
  const lookAlike = "\uFF0Aword\uFF0A \u301Cword\u301C";
  const state = noteState(lookAlike, 1, 5);
  assertEquals(markdownFormatsOf(state).italic, false);
  assertEquals(written(state, "italic").text, "\uFF0A*word*\uFF0A \u301Cword\u301C");
});

Deno.test("markdown: hostile: script-shaped text and prototype names stay characters", () => {
  const script = "<script>alert(1)</script>";
  assertEquals(written(noteState(script, 0, script.length), "bold").text, `**${script}**`);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(written(noteState(word, 0, word.length), "code").text, `\`${word}\``, word);
    // A name that is no format is refused by the command's input, and changes nothing here.
    assertEquals(check(TEXT_MARKDOWN_INPUT, { format: word }).ok, false, word);
    const unknown = Reflect.apply(markdownChange, undefined, [noteState(word), word]);
    assertStrictEquals(unknown, null, word);
  }
  for (const format of MARKDOWN_FORMATS) {
    assert(check(TEXT_MARKDOWN_INPUT, { format }).ok, format);
  }
});

Deno.test("markdown: a 100,000 character note is wrapped within the keystroke budget", () => {
  const text = "word ".repeat(20_000);
  const state = noteState(text, 0, text.length);
  const started = performance.now();
  const after = written(state, "bold");
  const formats = markdownFormatsOf(after.state);
  const took = performance.now() - started;
  assertEquals(after.text.length, text.length + 4);
  assertEquals(formats.bold, true);
  assertFasterThan(took, 16, `took ${took.toFixed(1)} ms`);
});

Deno.test("markdown: a checklist is the task line, set, read back and taken away", () => {
  const plain = written(noteState("buy milk\nbuy eggs", 0, 17), "check");
  assertEquals(plain.text, "- [ ] buy milk\n- [ ] buy eggs");
  assertEquals(markdownFormatsOf(plain.state).check, true);
  assertEquals(markdownFormatsOf(plain.state).bullet, false);
  // Every line a checklist item already, open or done: the press makes them plain again.
  assertEquals(written(noteState("- [ ] a\n- [x] b", 0, 15), "check").text, "a\nb");
  // A bulleted line takes the box in its marker's place; an indented one keeps its indent.
  assertEquals(written(noteState("- a\n  - b", 0, 9), "check").text, "- [ ] a\n  - [ ] b");
  // A task line turned bulleted drops its box.
  assertEquals(written(noteState("- [x] a", 3), "bullet").text, "- a");
  // Mixed over a plain line and a task line; a heading prefix is replaced by the box.
  assertEquals(markdownFormatsOf(noteState("- [ ] a\nb", 0, 9)).check, "mixed");
  assertEquals(written(noteState("## Title", 3), "check").text, "- [ ] Title");
});

Deno.test("markdown: hostile: look-alike task boxes and bare brackets are no checklist", () => {
  for (const line of ["-[ ] a", "- [] a", "- [y] a", "- ［ ］ a", "[ ] a", "x - [ ] a"]) {
    assertEquals(markdownFormatsOf(noteState(line, 2)).check, false, line);
  }
  // A box with no text after it is still the box; undo puts the line back in one step.
  const state = noteState("- [ ]", 5);
  const after = written(state, "check");
  assertEquals(after.text, "");
  let undone = after.state;
  undo({ state: undone, dispatch: (transaction) => void (undone = transaction.state) });
  assertEquals(undone.doc.toString(), "- [ ]");
});

Deno.test("markdown: a quote is the `> ` prefix, set over a heading or a list marker and taken away", () => {
  assertEquals(
    written(noteState("keep this\nand this", 0, 18), "quote").text,
    "> keep this\n> and this",
  );
  // Every line already a quote: the press makes them plain.
  assertEquals(written(noteState("> a\n>b\n   > c", 0, 13), "quote").text, "a\nb\nc");
  // A heading's prefix and a list's marker are replaced; leading spaces past three are too.
  assertEquals(written(noteState("## Title", 3), "quote").text, "> Title");
  assertEquals(written(noteState("- item", 3), "quote").text, "> item");
  assertEquals(written(noteState("      deep", 8), "quote").text, "> deep");
  // One undo step.
  let state = written(noteState("keep", 2), "quote").state;
  undo({ state, dispatch: (transaction) => void (state = transaction.state) });
  assertEquals(state.doc.toString(), "keep");
});

Deno.test("markdown: a divider goes under the caret's line, a blank line between so it is no underline", () => {
  const under = written(noteState("Plan\nnext", 2), "divider");
  assertEquals(under.text, "Plan\n\n---\n\nnext");
  assertEquals(under.state.selection.main.head, "Plan\n\n---\n".length);
  // On an empty line it takes the line's place, after a blank line or the start of the note.
  assertEquals(written(noteState("Plan\n\n\nnext", 6), "divider").text, "Plan\n\n---\n\nnext");
  // Straight under text the empty line is given a blank line first, so no text is underlined.
  assertEquals(written(noteState("Plan\n\nnext", 5), "divider").text, "Plan\n\n---\n\nnext");
  assertEquals(written(noteState("", 0), "divider").text, "---\n");
  // An empty line straight under text gets its own blank line first.
  assertEquals(written(noteState("Plan\n", 5), "divider").text, "Plan\n\n---\n");
});

Deno.test("markdown: hostile: a quote or divider over script-shaped text keeps it as characters", () => {
  const script = "<script>alert(1)</script>";
  assertEquals(written(noteState(script, 3), "quote").text, `> ${script}`);
  assertEquals(written(noteState(script, 3), "divider").text, `${script}\n\n---\n`);
  // Look-alike angle brackets are no quote.
  assertEquals(written(noteState("\uFF1E a", 2), "quote").text, "> \uFF1E a");
});
