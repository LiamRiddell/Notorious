/**
 * @module
 * Renaming a link card in place (link-card.md criterion 2): F2 and a double press on its header's
 * name open its title, though a double click on the card and Enter zoom to it; a board link, which
 * has no title to edit, is still refused; the name field takes plain text of at most 500
 * characters and refuses more with a note, never cutting it.
 */
import { assertEquals } from "@std/assert";
import { EditorState } from "@codemirror/state";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { activationOf, renameRefused, renameRequest } from "../src/editing/entryRequests.ts";
import { fieldExtensions } from "../src/blocks/shared/editorBase.ts";
import { titleField } from "../src/blocks/shared/fieldBehaviors.ts";
import { fakeEditLink } from "./fakeEditing.ts";

/**
 * A block of `kind` with its defaults.
 */
function block(kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 322,
    h: 258,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("link card rename: F2 opens its title with the whole name selected, and a card still zooms", () => {
  const card = block("linkCard", { href: "https://example.com/plan" });
  assertEquals(renameRequest(card), { field: "title", entry: "select-all" });
  assertEquals(renameRefused(card), false);
  // Enter and a double click on the card still zoom to it, as the reference whiteboard's do.
  assertEquals(activationOf(card)?.command, "app.view.fit_selection");
  // A video's card, shown as an embed, plays on activation and is renamed all the same.
  const video = block("linkCard", {
    href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    style: { linkView: "embed" },
  });
  assertEquals(activationOf(video)?.command, "app.embed.activate");
  assertEquals(renameRefused(video), false);
});

Deno.test("link card rename: a board link, which opens a board and has no title to edit, is refused", () => {
  const link = block("boardLink", { target: "01JB8Q00000000000000000BGT" });
  assertEquals(renameRequest(link), null);
  assertEquals(renameRefused(link), true);
});

Deno.test("hostile: a missing block, or a kind named like an inherited property, renames nothing", async () => {
  assertEquals(renameRequest(undefined), null);
  assertEquals(renameRefused(undefined), false);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(renameRequest(block(word)), null, word);
      assertEquals(renameRefused(block(word)), false, word);
    }
  });
});

Deno.test("link card rename: the name field keeps plain text, refuses more than 500 characters and never cuts it", () => {
  const refused: string[] = [];
  const link = fakeEditLink({ refuse: (message) => void refused.push(message) });
  const field = EditorState.create({
    extensions: fieldExtensions(link, "title", titleField("link.nameLabel", "link.untitled")),
  }).update({ changes: { from: 0, insert: "Plan" } }).state;
  const typed = (text: string) =>
    field.update({ changes: { from: 4, insert: text } }).state.doc.toString();
  // Script-shaped and look-alike text is text, kept as typed.
  assertEquals(typed("<img src=x onerror=alert(1)>"), "Plan<img src=x onerror=alert(1)>");
  assertEquals(typed("‮evil"), "Plan‮evil");
  // 10,000 characters are refused in the field's error line, never cut.
  assertEquals(typed("x".repeat(10_000)), "Plan");
  assertEquals(refused, ["Name holds at most 500 characters"]);
  // A lone surrogate is no text: it is dropped or refused, never stored.
  assertEquals(typed("\uD800").includes("\uD800"), false);
  const plain = TEXT_EDGES.filter((each) => each.length <= 400 && !/[\r\n\0\uD800]/.test(each));
  for (const text of plain) {
    assertEquals(typed(text), `Plan${text}`, JSON.stringify(text));
  }
});
