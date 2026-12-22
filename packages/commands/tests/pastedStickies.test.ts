/**
 * @module
 * The color and size of pasted stickies (#655, Bulk mode): lines and cells as stickies take the
 * color and size asked for, the sticky's own color leaves the style out, the grid's step follows
 * the size, and a cell too long for a sticky stays a note at its own size. Boundary: no choice,
 * each size, the default color. Hostile: a color and size on a paste that makes one note, and
 * prototype words where a color or size goes, refused by the command's schema.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  clipboardOperations,
  type ClipboardPasteInput,
  type ClipboardPlace,
  CommandError,
  EDIT_COMMANDS,
  PASTED_GAP,
} from "@notorious/commands";

/**
 * A place with no frame and ids counted up; a sticky holds `stickyText` characters at most.
 */
function place(stickyText?: number): ClipboardPlace {
  let next = 0;
  return {
    frameAt: () => null,
    newId: () => `b${++next}`,
    ...(stickyText === undefined ? {} : { stickyText }),
  };
}

/**
 * The blocks a paste adds, as they are added.
 */
function blocks(input: ClipboardPasteInput, at = place()) {
  return clipboardOperations(input, at).operations.flatMap((operation) =>
    operation.action === "add" ? [operation.block] : []
  );
}

/**
 * Four lines pasted as stickies at the origin, with `sticky` when given.
 */
function lines(sticky?: ClipboardPasteInput["sticky"]): ClipboardPasteInput {
  return {
    text: "a\nb\nc\nd",
    as: "lines",
    at: { x: 0, y: 0 },
    ...(sticky === undefined ? {} : { sticky }),
  };
}

Deno.test("pasted stickies: the color and size asked for, the step following the size", () => {
  const made = blocks(lines({ color: "pink", size: "L" }));
  assertEquals(made.length, 4);
  for (const block of made) {
    assertEquals([block.kind, block.w, block.h], ["sticky", 400, 400]);
    assertEquals(block.style, { fill: "pink" });
  }
  // Two columns 400 wide, 20 apart, centered on the point.
  assertEquals(made.map((block) => block.x), [-410, 10, -410, 10]);
  assertEquals((made[1]?.x ?? 0) - (made[0]?.x ?? 0), 400 + PASTED_GAP);
});

Deno.test("pasted stickies: boundary: no choice, each size, and the sticky's own color", () => {
  const plain = blocks(lines());
  assertEquals(
    plain.map((block) => [block.w, block.h, block.style]),
    Array(4).fill([200, 200, undefined]),
  );
  for (const [size, side] of [["S", 200], ["M", 300], ["L", 400]] as const) {
    assertEquals(blocks(lines({ size }))[0]?.w, side, size);
  }
  assertEquals(blocks(lines({ color: "light_yellow" }))[0]?.style, undefined, "its own color");
  // Cells take the choice too.
  const cells = blocks({ table: [["x", "y"]], at: { x: 0, y: 0 }, sticky: { color: "blue" } });
  assertEquals(cells.map((block) => block.style), [{ fill: "blue" }, { fill: "blue" }]);
});

Deno.test("pasted stickies: a line too long for a sticky stays a note, at the note's size", () => {
  const made = blocks(
    {
      text: "short\nmuch longer",
      as: "lines",
      at: { x: 0, y: 0 },
      sticky: { color: "red", size: "M" },
    },
    place(6),
  );
  assertEquals(made.map((block) => block.kind), ["sticky", "note"]);
  assertEquals(made[0]?.style, { fill: "red" });
  assertEquals(made[1]?.style, undefined, "a note takes no sticky color");
});

Deno.test("pasted stickies: hostile: a color and size on a paste that makes one note", () => {
  for (
    const input of [
      { text: "a\nb", at: { x: 0, y: 0 }, sticky: { color: "pink" } },
      { url: "https://example.com", at: { x: 0, y: 0 }, sticky: {} },
      { table: [["a"]], as: "text", at: { x: 0, y: 0 }, sticky: { size: "S" } },
    ] satisfies ClipboardPasteInput[]
  ) {
    const error = assertThrows(() => clipboardOperations(input, place()), CommandError);
    assertEquals(error.reason, "invalid");
  }
});

Deno.test("pasted stickies: hostile: prototype words as a color or size are refused by name", async () => {
  const command = EDIT_COMMANDS.find((each) => each.name === "board.clipboard.paste");
  assert(command !== undefined);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      for (const sticky of [{ color: word }, { size: word }, { [word]: "pink" }]) {
        const input = { text: "a", as: "lines", at: { x: 0, y: 0 }, sticky };
        assertThrows(() => command.input.read(input, "input"), Error, undefined, word);
      }
    }
  });
});
