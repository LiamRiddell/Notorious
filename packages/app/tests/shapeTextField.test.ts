/**
 * @module
 * The shared text field's limit (#68), shown with a shape's: a field with a shape's limit of 6,000
 * characters (the shapes plugin's `MAX_SHAPE_TEXT`, checked in that package's tests) takes 6,000
 * and refuses the next by name, in the words the catalog gives a shape's text.
 */
import { assertEquals } from "@std/assert";
import { EditorState } from "@codemirror/state";
import { EditorView } from "../src/blocks/shared/codemirrorView.ts";
import { fieldExtensions } from "../src/blocks/shared/editorBase.ts";
import { bodyField } from "../src/blocks/shared/fieldBehaviors.ts";
import { fakeEditLink } from "./fakeEditing.ts";

/**
 * The most characters a shape's text holds, as the shapes plugin's definition sets it.
 */
const MAX_SHAPE_TEXT = 6_000;

Deno.test("shape text field: it takes 6,000 characters and refuses the next by name", () => {
  const refused: string[] = [];
  const link = fakeEditLink({ refuse: (message) => void refused.push(message) });
  const behavior = bodyField("text.label", "", { maxLength: MAX_SHAPE_TEXT });
  const extensions = fieldExtensions(link, "text", behavior);
  const state = EditorState.create({ doc: "x".repeat(5999), extensions });
  assertEquals(state.update({ changes: { from: 0, insert: "y" } }).state.doc.length, 6000);
  assertEquals(state.update({ changes: { from: 0, insert: "yz" } }).state.doc.length, 5999);
  assertEquals(refused, ["Text holds at most 6,000 characters"]);
});

Deno.test("a field's content takes the keyboard, so a scrolling box round it has focusable content (#3267)", () => {
  const link = fakeEditLink({});
  const behavior = bodyField("text.label", "", { maxLength: MAX_SHAPE_TEXT });
  const state = EditorState.create({ extensions: fieldExtensions(link, "text", behavior) });
  // The field's own attributes are plain objects, never a function of the view.
  const attributes = state.facet(EditorView.contentAttributes).filter((one) =>
    typeof one !== "function"
  );
  assertEquals(attributes.some((one) => one?.["tabindex"] === "0"), true);
});
