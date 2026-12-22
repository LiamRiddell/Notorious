/**
 * @module
 * The context toolbar's Add comment button (#208): one block selected shows it after the reaction
 * button, pinning the comment to that block; several or none show none; a locked or held block and
 * an open edit keep it. Hostile: prototype words and look-alike characters as block ids.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  COMMENT_SECTION_ID,
  commentSection,
  firstInPaintOrder,
} from "../src/blocks/commentSection.ts";
import { translate } from "../src/language.ts";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import { COLLAPSE_SECTION, SECTION_ORDER } from "../src/blocks/shared/sections.ts";

/**
 * A note with its defaults filled in.
 */
function note(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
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

/**
 * The bar's section ids for `blocks`, while an edit is open or not.
 */
function ids(blocks: readonly SceneBlock[], editing = false): string[] {
  const offers: ToolbarOffer[] = [{ kind: "note", sections: [COLLAPSE_SECTION], blocks }];
  return composeToolbar(offers, { editing, covers: true, lockedBy: () => "Ana", agents: true })
    .map((section) => section.id);
}

Deno.test("add comment button: one block shows it after the reaction button, before Ask", () => {
  assertEquals(ids([note("n1")]), ["collapse", "react", COMMENT_SECTION_ID, "ask"]);
  const section = commentSection([note("n1")]);
  assertEquals(section?.order, SECTION_ORDER.comment);
  const [entry] = section?.controls ?? [];
  assertEquals(entry?.control.label, translate("ctx.addComment"));
  assertEquals(entry?.control.icon, "message-square");
  assertEquals(entry?.does, { command: "app.comment.add", input: { block: "n1" } });
  assertEquals(entry?.enabled, true);
});

Deno.test("add comment button: none for none, kept on locked and in edits (#208)", () => {
  assertEquals(commentSection([]), null);
  // A comment changes nothing about the block, so a locked or held one keeps the button.
  assertEquals(commentSection([note("n1", { locked: true })])?.controls[0]?.enabled, true);
  assertEquals(
    ids([note("n1", { lockedBy: { kind: "agent", name: "Scout" } })]).includes(COMMENT_SECTION_ID),
    true,
  );
  // Typing leaves the bar as it was (ADR-0184).
  assertEquals(ids([note("n1")], true).includes(COMMENT_SECTION_ID), true);
});

Deno.test("add comment button: several blocks pin to the first in paint order, a line alone to the line (#1834)", () => {
  const several = [note("b", { z: "m" }), note("a", { z: "n" }), note("c", { z: "d" })];
  assertEquals(commentSection(several)?.controls[0]?.does, {
    command: "app.comment.add",
    input: { block: "c" },
  });
  assertEquals(ids(several).includes(COMMENT_SECTION_ID), true);
  // The same stack key goes by id, whatever order the selection came in.
  for (
    const order of [[note("x", { z: "k" }), note("w", { z: "k" })], [
      note("w", { z: "k" }),
      note("x", { z: "k" }),
    ]]
  ) {
    assertEquals(commentSection(order)?.controls[0]?.does, {
      command: "app.comment.add",
      input: { block: "w" },
    });
  }
  // A line with blocks does not change the pin; two lines alone pin nowhere.
  assertEquals(commentSection([note("a")], [{ id: "l1" }])?.controls[0]?.does, {
    command: "app.comment.add",
    input: {
      block: "a",
    },
  });
  assertEquals(commentSection([], [{ id: "l1" }])?.controls[0]?.does, {
    command: "app.comment.add",
    input: { connector: "l1" },
  });
  assertEquals(commentSection([], [{ id: "l1" }, { id: "l2" }]), null);
  assertEquals(firstInPaintOrder([]), undefined);
});

Deno.test("add comment button: hostile ids are only passed on as the block", () => {
  for (const id of [...PROTOTYPE_WORDS, "n\u0430", "<script>"]) {
    assertEquals(commentSection([note(id)])?.controls[0]?.does, {
      command: "app.comment.add",
      input: { block: id },
    });
  }
  assertEquals(Object.hasOwn(Object.prototype, "block"), false);
});
