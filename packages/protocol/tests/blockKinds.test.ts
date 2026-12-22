import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  BLOCK_KINDS,
  joinChoices,
  readBoardOperation,
  REFUSAL_CODES,
  withArticle,
} from "../module.ts";

/**
 * An add edit carrying `kind`.
 */
function add(kind: unknown): unknown {
  return { action: "add", block: { id: "a", kind, x: 0, y: 0, w: 1, h: 1 } };
}

Deno.test("block kinds: the protocol lists today's thirteen kinds, frozen", () => {
  assertEquals([...BLOCK_KINDS], [
    "note",
    "sticky",
    "frame",
    "boardLink",
    "shape",
    "textBlock",
    "stroke",
    "image",
    "group",
    "linkCard",
    "stamp",
    "table",
    "mermaid",
  ]);
  assertEquals(Object.isFrozen(BLOCK_KINDS), true);
});

Deno.test("block kinds: an edit carries a listed kind, and the refusal names the list", () => {
  for (const kind of BLOCK_KINDS) {
    assertEquals(readBoardOperation(add(kind)), add(kind));
  }
  const strangers = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    ...VALUE_EDGES,
    "nоte",
    "Note",
    "text",
    "TextBlock",
  ];
  for (const kind of strangers) {
    assertThrows(
      () => readBoardOperation(add(kind)),
      Error,
      "a block is a note, a sticky, a frame, a boardLink, a shape, a textBlock, a stroke, an image, " +
        "a group, a linkCard, a stamp, a table or a mermaid",
      typeof kind === "string" ? JSON.stringify(kind) : typeof kind,
    );
  }
});

Deno.test("block kinds: a list of choices reads as a sentence", () => {
  assertEquals(joinChoices([]), "");
  assertEquals(joinChoices(["a note"]), "a note");
  assertEquals(joinChoices(["a note", "a sticky"]), "a note or a sticky");
  assertEquals(joinChoices(["a", "b", "c", "d"]), "a, b, c or d");
  assertEquals(withArticle("note"), "a note");
  assertEquals(withArticle("image"), "an image");
  assertEquals(withArticle("Upload"), "an Upload");
  assertEquals(withArticle(""), "a ");
});

Deno.test("block kinds: a board link's target is a vault id on add and as its own edit", async () => {
  const target = "01JB8Q00000000000000000BGT";
  const link = {
    action: "add",
    block: { id: "l1", kind: "boardLink", x: 0, y: 0, w: 1, h: 1, target },
  };
  assertEquals<unknown>(readBoardOperation(link), link);
  assertEquals(readBoardOperation({ action: "target", id: "l1", target }), {
    action: "target",
    id: "l1",
    target,
  });
  assertEquals(readBoardOperation({ action: "target", id: "l1", target: null }).action, "target");
  // The protocol checks the shape; which kinds take a target is each kind's definition's.
  const strangers = [
    ...PROTOTYPE_WORDS,
    "",
    target.toLowerCase(),
    `${target}0`,
    "01JB8Q00000000000000000BGТ",
  ];
  await expectPrototypeUntouched(() => {
    for (const bad of strangers) {
      assertThrows(() => readBoardOperation({ action: "target", id: "l1", target: bad }), Error);
      assertThrows(
        () => readBoardOperation({ ...link, block: { ...link.block, target: bad } }),
        Error,
        "target",
      );
    }
  });
  for (const code of ["bad_block", "self_link"]) {
    assert(REFUSAL_CODES.some((known) => known === code));
  }
});
