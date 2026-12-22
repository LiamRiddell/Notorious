/**
 * @module
 * Lists on the cards and in a note (#170, ADR-0121): a text block's card draws its list lines with
 * their bullets and numbers and its plain text as before; a note's Markdown list items are drawn
 * with their bullets while its text stays Markdown, Enter starts the next item or ends the list,
 * and Tab takes an item four levels deep at most.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorState } from "@codemirror/state";
import {
  type LineFormat,
  markdownItem,
  NO_STYLE,
  parseMarkdownLine,
} from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { ListedText } from "../src/blocks/shared/listedText.tsx";
import { TextCard } from "../src/blocks/text/card.tsx";
import { listedLine, noteRows } from "../src/blocks/note/noteRows.ts";
import { indentLines } from "../src/blocks/shared/indentLines.ts";
import {
  bulletDecoration,
  checkDecoration,
  continueMarkdownList,
} from "../src/blocks/note/markdownListEditing.ts";
import { assertFasterThan } from "#test-kit";

/**
 * A text block holding `text` with `lines`.
 */
function textBlock(text: string, lines?: readonly LineFormat[]): SceneBlock {
  return {
    id: "t1",
    kind: "textBlock",
    x: 0,
    y: 0,
    w: 240,
    h: 80,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(lines === undefined ? {} : { lines }),
  };
}

Deno.test("text card: list lines are drawn with their bullets and numbers", () => {
  const markup = renderToStaticMarkup(
    <TextCard
      block={textBlock("milk\neggs\nfirst\nsecond", [
        { line: 0, list: "bullet" },
        { line: 1, list: "bullet", indent: 1 },
        { line: 2, list: "ordered" },
        { line: 3, list: "ordered" },
      ])}
      results={[]}
    />,
  );
  assertStringIncludes(markup, 'data-list="bullet"');
  assertStringIncludes(markup, "\u2022");
  assertStringIncludes(markup, "\u25E6");
  assertStringIncludes(markup, "1.");
  assertStringIncludes(markup, "2.");
  assertStringIncludes(markup, "padding-inline-start:3em");
});

Deno.test("text card: a text with no list lines draws exactly as before", () => {
  const twoLines = "a\nb";
  const plain = renderToStaticMarkup(<ListedText text={twoLines} />);
  assertEquals(plain, "a\nb");
  assertEquals(renderToStaticMarkup(<ListedText text="a" lines={[]} />), "a");
});

/**
 * A list line shaped like markup, then an empty line.
 */
const SCRIPT_LINE = "<img src=x onerror=alert(1)>\n";

Deno.test("text card: hostile: script-shaped list text stays characters", () => {
  const markup = renderToStaticMarkup(
    <ListedText text={SCRIPT_LINE} lines={[{ line: 0, list: "bullet" }]} />,
  );
  assert(!markup.includes("<img"));
  assertStringIncludes(markup, "&lt;img");
  // An empty line keeps its row.
  assertStringIncludes(markup, "\u200B");
});

/**
 * A note editor's state with `text`, the caret at `at`.
 */
function noteState(text: string, at = text.length): EditorState {
  return EditorState.create({ doc: text, selection: { anchor: at } });
}

/**
 * The text after a change, or null when there is none.
 */
function changed(state: EditorState): string | null {
  const change = continueMarkdownList(state);
  return change === null ? null : state.update(change).state.doc.toString();
}

Deno.test("note lists: Enter starts the next item at its level, numbers counting on", () => {
  assertEquals(changed(noteState("- milk")), "- milk\n- ");
  assertEquals(changed(noteState("  * eggs")), "  * eggs\n  * ");
  assertEquals(changed(noteState("3. step")), "3. step\n4. ");
  assertEquals(changed(noteState("9) nine")), "9) nine\n10) ");
  // Mid-item, the line breaks into the next item.
  assertEquals(changed(noteState("- milk and eggs", 6)), "- milk\n-  and eggs");
});

Deno.test("note lists: Enter on an empty item ends the list; elsewhere it is the field's", () => {
  assertEquals(changed(noteState("- milk\n- ")), "- milk\n");
  assertEquals(changed(noteState("    1. ")), "");
  assertEquals(changed(noteState("- milk", 1)), null);
  assertEquals(changed(noteState("plain")), null);
  assertEquals(
    changed(EditorState.create({ doc: "- a", selection: { anchor: 0, head: 3 } })),
    null,
  );
});

Deno.test("note lists: Tab takes an item four levels deep at most; plain lines indent freely", () => {
  const deepest = "        - deep";
  const state = noteState(deepest, 10);
  assertEquals(indentLines(state, 1), null);
  const plain = noteState("        words", 10);
  assert(indentLines(plain, 1) !== null);
  const item = noteState("- one", 3);
  const indented = indentLines(item, 1);
  assert(indented !== null);
  assertEquals(item.update(indented).state.doc.toString(), "  - one");
});

Deno.test("note lists: the card draws bullets and numbers; the text stays Markdown", () => {
  assertEquals(listedLine("- milk"), "\u2022\u00A0milk");
  assertEquals(listedLine("  * eggs"), "\u00A0\u00A0\u25E6\u00A0eggs");
  assertEquals(listedLine("12. step"), "12.\u00A0step");
  assertEquals(listedLine("plain - text"), "plain - text");
  const rows = noteRows("# Shop\n- milk\n- 2 + 3", [{ line: 2, text: "5", error: false }]);
  assertEquals(rows.rows, [
    { kind: "heading", text: "Shop", line: 0, parsed: parseMarkdownLine("# Shop") },
    { kind: "text", text: "\u2022\u00A0milk", line: 1, parsed: parseMarkdownLine("- milk") },
    { kind: "line", line: 2, text: "\u2022\u00A02 + 3", result: "5", error: undefined },
  ]);
});

Deno.test("note lists: a numbered item's number is drawn as typed, a bullet over its dash", () => {
  const numbered = markdownItem("1. one");
  const bulleted = markdownItem("- one");
  assert(numbered !== null && bulleted !== null);
  assertEquals(bulletDecoration(numbered), null);
  assert(bulletDecoration(bulleted) !== null);
});

Deno.test("note lists: a thousand items and mixed bullets read in one pass", () => {
  const text = Array.from(
    { length: 1_000 },
    (_, line) => `${["-", "*", "1."][line % 3]} an item`,
  )
    .join("\n");
  const started = performance.now();
  const rows = noteRows(text, []);
  assertFasterThan(performance.now() - started, 50, "the time limit");
  assertEquals(rows.rows.length, 400);
  assertEquals(rows.rows[1]?.text, "\u2022\u00A0an item");
  // A star that marks an item is no multiplication.
  assertEquals(noteRows("* eggs", []).rows.map((row) => row.text), ["\u2022\u00A0eggs"]);
});

Deno.test("text card: a checklist line draws a box that is on when done and takes a press", () => {
  const presses: number[] = [];
  // A JSX attribute reads no escapes, so the three lines are a constant.
  const trip = "Trip\nbook\npay";
  const markup = renderToStaticMarkup(
    <ListedText
      text={trip}
      lines={[{ line: 1, list: "check" }, { line: 2, list: "checked", indent: 1 }]}
      onCheck={(line) => presses.push(line)}
    />,
  );
  assertStringIncludes(markup, 'data-list="check"');
  assertStringIncludes(markup, 'data-list="checked"');
  assertEquals(markup.match(/role="checkbox"/g)?.length, 2);
  assertStringIncludes(markup, 'aria-checked="true"');
  assertStringIncludes(markup, 'aria-checked="false"');
  // The box is not hidden from a screen reader, and a card with a press handler is not read only.
  assert(!markup.includes('data-readonly="true"'));
  assertEquals(presses, []);
});

Deno.test("text card: a checklist box with no press handler is drawn read only", () => {
  const markup = renderToStaticMarkup(
    <ListedText text="pay" lines={[{ line: 0, list: "check" }]} />,
  );
  assertStringIncludes(markup, 'data-readonly="true"');
});

Deno.test("text card: hostile: a checklist line of script-shaped text stays characters", () => {
  const markup = renderToStaticMarkup(
    <ListedText text={SCRIPT_LINE} lines={[{ line: 0, list: "checked" }]} onCheck={() => {}} />,
  );
  assert(!markup.includes("<img"));
  assertStringIncludes(markup, "&lt;img");
});

Deno.test("note lists: Enter on a task item starts an open task item; an empty one ends it", () => {
  assertEquals(changed(noteState("- [x] milk")), "- [x] milk\n- [ ] ");
  assertEquals(changed(noteState("  * [ ] eggs")), "  * [ ] eggs\n  * [ ] ");
  assertEquals(changed(noteState("- [ ] milk\n- [ ] ")), "- [ ] milk\n");
  // In front of the box the line breaks as the field does.
  assertEquals(changed(noteState("- [ ] milk", 3)), null);
});

Deno.test("note lists: a task item's box is drawn over its dash and brackets", () => {
  const open = checkDecoration("- [ ] milk");
  assert(open !== null);
  assertEquals([open.from, open.to, open.text], [0, 5, 6]);
  const nested = checkDecoration("  - [x] eggs");
  assert(nested !== null);
  assertEquals([nested.from, nested.to, nested.text], [2, 7, 8]);
  // Look-alikes and plain bullets get no box.
  for (const line of ["- milk", "-[ ] a", "- [] a", "[ ] a", "- \uFF3B \uFF3D a", ""]) {
    assertEquals(checkDecoration(line), null, line);
  }
});
