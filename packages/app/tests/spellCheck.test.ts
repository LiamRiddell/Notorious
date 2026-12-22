/**
 * @module
 * Tests for spell check in the editors (../src/blocks/shared/spellCheck.ts, #212): the "Check
 * spelling" setting read with its default, the attributes a field's editable element takes for
 * it, the extension a field holds them in, and a note's expression lines left out of it.
 */
import { assertEquals } from "@std/assert";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  checksSpelling,
  EXPRESSION_LINE_ATTRIBUTES,
  spellCheckAttributes,
} from "../src/blocks/shared/spellCheck.ts";
import { spellCheckExtension } from "../src/blocks/shared/spellCheckField.ts";
import { LINE_DECORATIONS, lineLook } from "../src/blocks/note/noteDecorations.ts";

Deno.test("spell check: on unless the setting says off, whatever else is kept", () => {
  assertEquals([checksSpelling("on"), checksSpelling("off"), checksSpelling(undefined)], [
    true,
    false,
    true,
  ]);
  // Only the exact choice turns it off; a stranger value keeps the default.
  for (const kept of [...PROTOTYPE_WORDS, ...TEXT_EDGES, ...VALUE_EDGES, "OFF", " off", null]) {
    assertEquals(checksSpelling(kept), kept !== "off", Deno.inspect(kept));
  }
});

Deno.test("spell check: a field's attributes turn the browser's check on or off, never autocorrect", () => {
  assertEquals(spellCheckAttributes(true), {
    spellcheck: "true",
    autocorrect: "off",
    autocapitalize: "off",
  });
  assertEquals(spellCheckAttributes(false)["spellcheck"], "false");
  assertEquals(Object.isFrozen(spellCheckAttributes(true)), true, "never changed by a caller");
});

Deno.test("spell check: the extension sets the field's attributes ahead of CodeMirror's own", () => {
  for (const on of [true, false]) {
    const state = EditorState.create({ extensions: spellCheckExtension(on) });
    const attributes = state.facet(EditorView.contentAttributes);
    assertEquals(attributes, [spellCheckAttributes(on)]);
  }
});

Deno.test("spell check: a note's expressions are never checked, its prose and headings are", () => {
  assertEquals(EXPRESSION_LINE_ATTRIBUTES, { spellcheck: "false" });
  assertEquals(LINE_DECORATIONS.expression.spec.attributes, { spellcheck: "false" });
  assertEquals(LINE_DECORATIONS.prose.spec.attributes, undefined);
  assertEquals(LINE_DECORATIONS.heading.spec.attributes, undefined);
  // Each line's look picks its decoration: words are prose, a line Solve answered is an
  // expression (#3938), so prose with digits in it is spell checked.
  const looks = [
    ["Packing list", false],
    ["rent = 1200 GBP", true],
    ["# Trip", false],
    ["2 * 640 GBP", true],
    ["Teh quick fox", false],
    ["Teh 3 quick foxes", false],
  ].map(([line, answered]) => lineLook(String(line), answered === true));
  assertEquals(looks, ["prose", "expression", "heading", "expression", "prose", "prose"]);
  assertEquals(LINE_DECORATIONS[lineLook("Lisbon", true)], LINE_DECORATIONS.expression);
});
