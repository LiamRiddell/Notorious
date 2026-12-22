/**
 * @module
 * Removing a text block left empty (#172): the rule for blank text (empty, spaces, line breaks,
 * zero-width and look-alike blank characters, against one visible character) and
 * `board.block.remove` with `onlyIfBlank`, which plans the removal only while the block holds no
 * visible title or text, so text someone typed into it meanwhile keeps it.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { createRegistry, type EditCommand, InputError, isBlankText } from "../module.ts";

const registry = createRegistry();

/**
 * The remove command, or a failed test.
 */
function removeCommand(): EditCommand {
  const command = registry.edit("board.block.remove");
  if (command === undefined) throw new Error("board.block.remove is not registered");
  return command;
}

/**
 * A board holding text block t1 reading `text`, with `title`.
 */
function board(text: string, title = "", id = "t1"): Board {
  const made = Board.create();
  made.addBlock({ id, kind: "textBlock", x: 0, y: 0, w: 200, h: 40, text, title });
  made.commit();
  return made;
}

/**
 * What the command plans for `input` on `on`, its input read first.
 */
function plan(input: unknown, on: Board) {
  const command = removeCommand();
  return command.plan(command.input.read(input, "input"), on, { board: null });
}

Deno.test("blank text: nothing, spaces, tabs and line breaks are blank", () => {
  for (const text of ["", " ", "   ", "\t", "\n", "\r\n", " \n\t ", "\u00A0", "\u2028\u2029"]) {
    assertEquals(isBlankText(text), true, JSON.stringify(text));
  }
});

Deno.test("blank text: characters that draw nothing are blank", () => {
  const invisible = [
    "\u200B", // zero-width space
    "\u200C\u200D", // zero-width non-joiner and joiner
    "\u2060", // word joiner
    "\uFEFF", // byte order mark
    "\u00AD", // soft hyphen
    "\u200E\u200F\u202E", // direction marks and an override
    "\u3164", // Hangul filler
    "\uFE0F", // variation selector
    "\u180E", // Mongolian vowel separator
  ];
  for (const text of invisible) assertEquals(isBlankText(text), true, JSON.stringify(text));
  assertEquals(isBlankText(` ${invisible.join("\n")} `), true, "all of them at once");
});

Deno.test("blank text: one visible character is not blank", () => {
  for (
    const text of ["a", " a ", "\u200Bx", ".", "0", "\u{1F600}", "\n\n-", "<script>", "\u00E9"]
  ) {
    assertEquals(isBlankText(text), false, JSON.stringify(text));
  }
});

Deno.test("blank text: a very long blank text is still read quickly and right", () => {
  const long = " \n".repeat(500_000);
  assertEquals(isBlankText(long), true);
  assertEquals(isBlankText(`${long}x`), false);
});

Deno.test("remove if blank: a blank text block is removed", () => {
  for (const text of ["", "  \n ", "\u200B"]) {
    assertEquals(plan({ id: "t1", onlyIfBlank: true }, board(text)), [
      { action: "remove", id: "t1" },
    ]);
  }
});

Deno.test("remove if blank: a block holding text or a title plans nothing", () => {
  assertEquals(plan({ id: "t1", onlyIfBlank: true }, board("a")), []);
  assertEquals(plan({ id: "t1", onlyIfBlank: true }, board("", "Named")), []);
});

Deno.test("remove if blank: without it, or false, a block is removed whatever it holds", () => {
  assertEquals(plan({ id: "t1" }, board("kept")), [{ action: "remove", id: "t1" }]);
  assertEquals(plan({ id: "t1", onlyIfBlank: false }, board("kept")), [
    { action: "remove", id: "t1" },
  ]);
});

Deno.test("remove if blank: a missing block is left for the board to refuse by name", () => {
  assertEquals(plan({ id: "gone", onlyIfBlank: true }, board("")), [
    { action: "remove", id: "gone" },
  ]);
});

Deno.test("remove if blank: hostile: a flag that is not true or false is refused", () => {
  for (const flag of ["true", 1, null, {}, []]) {
    assertThrows(() => plan({ id: "t1", onlyIfBlank: flag }, board("")), InputError);
  }
});

Deno.test("remove if blank: hostile: prototype ids are ids like any other", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each))) {
      assertEquals(plan({ id: word, onlyIfBlank: true }, board("", "", word)), [
        { action: "remove", id: word },
      ], word);
      assertEquals(plan({ id: word, onlyIfBlank: true }, board("x", "", word)), [], word);
    }
  });
});
