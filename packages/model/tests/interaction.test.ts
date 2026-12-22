import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ArgumentError } from "@notorious/validation/errors";
import {
  BLOCK_DEFINITIONS,
  defineBlock,
  HEADER_ICON_LONGEST,
  HEADER_TONES,
  interactionProblem,
  type InteractionRow,
  KIND_ROWS_MOST,
  LINE_INTERACTION,
} from "@notorious/model/blocks";

/**
 * A row that is right: a label kind that replaces its text when typed on.
 */
const LABEL_ROW: InteractionRow = Object.freeze({
  textInPlace: "text",
  typing: "replace",
  activation: "edit",
  onCreate: "select",
  drawToAdd: "box",
  dots: "hover",
  handles: "all",
  kindRows: Object.freeze(["flip-horizontal"]),
});

/**
 * `LABEL_ROW` with `key` set to `value`, which its type may not allow: a hostile row.
 */
function rowWith(key: string, value: unknown): InteractionRow {
  const row = { ...LABEL_ROW };
  Reflect.set(row, key, value);
  return row;
}

Deno.test("interaction row: every shared kind and the line declare a row the model accepts", () => {
  for (const definition of Object.values(BLOCK_DEFINITIONS)) {
    assertEquals(interactionProblem(definition.interaction), null, definition.kind);
  }
  assertEquals(interactionProblem(LINE_INTERACTION), null);
  assertEquals(interactionProblem(LABEL_ROW), null);
});

Deno.test("interaction row: the shared kinds' rows are the table's today (§4.23.21)", () => {
  const rows = Object.values(BLOCK_DEFINITIONS).map((definition) => {
    const row = definition.interaction;
    return [definition.kind, row.textInPlace, row.typing, row.activation, row.onCreate, row.dots];
  });
  assertEquals(rows, [
    // Typing adds to a note's body, the one named exception (ADR-0417 addendum, #1837).
    ["note", "text", "append", "edit", "edit", "hover"],
    ["frame", "name", "none", "edit", "edit", "selected"],
    ["boardLink", "none", "none", "open", "select", "hover"],
    ["textBlock", "text", "replace", "edit", "edit", "hover"],
    ["group", "none", "none", "step-in", "select", "none"],
    ["linkCard", "title", "none", "open", "select", "hover"],
  ]);
});

Deno.test("interaction row: a kind with no text in place neither types, edits nor opens on create", () => {
  const none = rowWith("textInPlace", "none");
  assertStringIncludes(interactionProblem(none) ?? "", "typing");
  assertStringIncludes(interactionProblem({ ...none, typing: "none" }) ?? "", "edit");
  const opening = { ...none, typing: "none", activation: "open", onCreate: "edit" } as const;
  assertStringIncludes(interactionProblem(opening) ?? "", "on create");
  // A diagram's source is its own text: it may open on create.
  assertEquals(interactionProblem({ ...opening, activation: "source" }), null);
});

Deno.test("interaction row: at most four kind rows, each named once (boundary)", () => {
  const four = ["a", "b", "c", "d"];
  assertEquals(four.length, KIND_ROWS_MOST);
  assertEquals(interactionProblem(rowWith("kindRows", four)), null);
  assertEquals(interactionProblem(rowWith("kindRows", [])), null);
  assertStringIncludes(interactionProblem(rowWith("kindRows", [...four, "e"])) ?? "", "more");
  assertStringIncludes(interactionProblem(rowWith("kindRows", ["a", "a"])) ?? "", "twice");
  assertStringIncludes(interactionProblem(rowWith("kindRows", "crop")) ?? "", "no kind rows");
});

Deno.test("interaction row: hostile values are refused by name, never read as allowed", () => {
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    for (const field of ["textInPlace", "typing", "activation", "onCreate", "drawToAdd", "dots"]) {
      assertStringIncludes(interactionProblem(rowWith(field, word)) ?? "", field, word);
    }
    // A row id that is a prototype name, a look-alike letter or script shaped text is refused.
    if (!/^[a-z][a-z-]*$/.test(word)) {
      assertStringIncludes(interactionProblem(rowWith("kindRows", [word])) ?? "", "badly", word);
    }
  }
  assertStringIncludes(interactionProblem(rowWith("kindRows", ["сrop"])) ?? "", "badly");
  assertStringIncludes(interactionProblem(rowWith("kindRows", ["<script>"])) ?? "", "badly");
  assertStringIncludes(interactionProblem(rowWith("typing", 1)) ?? "", "typing");
  assertEquals(interactionProblem(undefined), "declares no interaction row");
  assertStringIncludes(
    interactionProblem(rowWith("kindRows", Array(10_000).fill("a"))) ?? "",
    "more",
  );
});

Deno.test("interaction row: a definition without a row, or with a wrong one, is refused", () => {
  assertThrows(
    () => defineBlock({ ...BLOCK_DEFINITIONS.note, interaction: rowWith("typing", "toString") }),
    ArgumentError,
    "the note block definition has an interaction typing",
  );
  assertThrows(
    () => defineBlock({ ...BLOCK_DEFINITIONS.note, interaction: rowWith("kindRows", ["a", "a"]) }),
    ArgumentError,
    "twice",
  );
  // A checked row is frozen with its definition.
  assertEquals(Object.isFrozen(BLOCK_DEFINITIONS.note.interaction.kindRows), true);
});

Deno.test("interaction row: a header names one kit icon, the note's, the frame's, the link card's and the group's so far", () => {
  const headed = Object.values(BLOCK_DEFINITIONS)
    .filter((definition) => definition.interaction.header !== undefined)
    .map((definition) => [definition.kind, definition.interaction.header?.icon]);
  assertEquals(headed, [
    ["note", "notepad-text"],
    ["frame", "frame"],
    ["boardLink", "board"],
    ["group", "square-dashed-mouse-pointer"],
    ["linkCard", "link"],
  ]);
  assertEquals(interactionProblem(rowWith("header", { icon: "notepad-text" })), null);
  assertEquals(interactionProblem(rowWith("header", { icon: "a1-b2" })), null);
  assertEquals(interactionProblem(rowWith("header", undefined)), null);
});

Deno.test("interaction row: a hostile header is refused by name (adversarial)", () => {
  // Every prototype name and hostile text that is no icon name is refused as an icon.
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(word) && word.length <= HEADER_ICON_LONGEST) continue;
    assertStringIncludes(
      interactionProblem(rowWith("header", { icon: word })) ?? "",
      "header",
      word,
    );
  }
  // Look-alike letters, markup, capitals, stray dashes, other types and one character too many.
  for (
    const icon of ["nоtes", "<svg>", "Notes", "-notes", "notes-", "a--b", 7, null, "a".repeat(65)]
  ) {
    assertStringIncludes(
      interactionProblem(rowWith("header", { icon })) ?? "",
      "icon",
      String(icon),
    );
  }
  assertEquals(
    interactionProblem(rowWith("header", { icon: "a".repeat(HEADER_ICON_LONGEST) })),
    null,
  );
  // A header that is no row, or a row with no icon, is refused.
  for (const header of [null, "notes", 1, true]) {
    assertStringIncludes(interactionProblem(rowWith("header", header)) ?? "", "header");
  }
  assertStringIncludes(interactionProblem(rowWith("header", {})) ?? "", "icon");
});

Deno.test("interaction row: a header may hide at rest, and says so with a boolean only (ADR-0455)", () => {
  assertEquals(interactionProblem(rowWith("header", { icon: "image", atRest: false })), null);
  assertEquals(interactionProblem(rowWith("header", { icon: "image", atRest: true })), null);
  assertEquals(BLOCK_DEFINITIONS.group.interaction.header?.atRest, false);
  assertEquals(BLOCK_DEFINITIONS.note.interaction.header?.atRest, undefined);
  for (const atRest of ["false", 0, null, {}, [], ...PROTOTYPE_WORDS]) {
    assertStringIncludes(
      interactionProblem(rowWith("header", { icon: "image", atRest })) ?? "",
      "atRest",
      String(atRest),
    );
  }
});

Deno.test("interaction row: a hover outline is on unless the row turns it off (ADR-0442)", () => {
  assertEquals(interactionProblem({ ...LABEL_ROW, hoverOutline: false }), null);
  assertEquals(interactionProblem({ ...LABEL_ROW, hoverOutline: true }), null);
  for (const value of ["false", 0, 1, null, {}, [], ...PROTOTYPE_WORDS]) {
    assertStringIncludes(interactionProblem(rowWith("hoverOutline", value)) ?? "", "hoverOutline");
  }
});

Deno.test("interaction row: a header may tone its icon, with a tone the model names only (M0.1)", () => {
  for (const tone of HEADER_TONES) {
    assertEquals(interactionProblem(rowWith("header", { icon: "workflow", tone })), null, tone);
  }
  assertEquals(BLOCK_DEFINITIONS.note.interaction.header?.tone, undefined);
  // Adversarial: a prototype name, markup, a look-alike, another case, another type or a style
  // value that is no tone is refused, so a tone never reaches a `var()` as free text.
  const hostile = ["blue)", "Blue", "bl" + String.fromCharCode(0x443) + "e", "<svg>", "red; x", ""];
  for (const tone of [...hostile, 7, null, {}, ...PROTOTYPE_WORDS]) {
    assertStringIncludes(
      interactionProblem(rowWith("header", { icon: "workflow", tone })) ?? "",
      "tone",
      String(tone),
    );
  }
});
