/**
 * @module
 * Tests for where an unanswerable line's message sits while its note is edited (#3975,
 * ../src/kitNoteEditorError.ts): on a row of its own, wrapped and limited by nothing it must
 * measure, an answer is left as the kit draws it, and the rule ships with the amendments. The
 * editor holding its note's width is measured in a browser by the "Editing a failing line" story.
 */
import { assert, assertStringIncludes } from "@std/assert";
import { KIT_AMENDMENTS_CSS, NOTE_EDITOR_ERROR_CSS } from "../module.ts";

/**
 * The kit's own sheet, which the rule amends.
 */
const KIT_CSS = await Deno.readTextFile(new URL("../src/kit/bundle.css", import.meta.url));

Deno.test("note editor error: a message is a full width box that wraps, with no half-line limit to miscount", () => {
  for (
    const part of [
      "float: none",
      "display: inline-block",
      "width: 100%",
      "max-width: none",
      "white-space: normal",
      "overflow-wrap: anywhere",
    ]
  ) {
    assertStringIncludes(NOTE_EDITOR_ERROR_CSS, part);
  }
});

Deno.test("note editor error: only a message is named, never an answer", () => {
  assertStringIncludes(NOTE_EDITOR_ERROR_CSS, ".nui-note__result[data-error]");
  const selector = NOTE_EDITOR_ERROR_CSS.slice(0, NOTE_EDITOR_ERROR_CSS.indexOf("{"));
  assert(
    selector.trim().endsWith("[data-error]"),
    "an answer, which has no data-error, is left as the kit draws it",
  );
});

Deno.test("note editor error: it is more specific than the kit's rule, which still exists, and ships with the amendments", () => {
  assert(NOTE_EDITOR_ERROR_CSS.startsWith(":root .nui-note .nui-note__editor "), "ADR-0410");
  // The kit's rule it amends: when a sync drops it, this rule is looked at again.
  assertStringIncludes(KIT_CSS, ".nui-note__result[data-error] {");
  assertStringIncludes(KIT_AMENDMENTS_CSS, NOTE_EDITOR_ERROR_CSS);
});
