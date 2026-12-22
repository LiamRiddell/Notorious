/**
 * @module
 * `board.text.scale` (ADR-0079) as a command: its input, its plan for each anchor, the type size
 * held from 1 to 1,000 with the box following the size it lands on, a scale that changes nothing
 * planning nothing, and the refusals for a missing block, another kind's block and hostile ids.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { CommandError, createRegistry, type EditCommand, InputError } from "../module.ts";

const registry = createRegistry();

/**
 * The scale command, or a failed test.
 */
function scaleCommand(): EditCommand {
  const command = registry.edit("board.text.scale");
  if (command === undefined) throw new Error("board.text.scale is not registered");
  return command;
}

/**
 * A board holding a 200 by 40 text block at 100, 100 in type `fontSize`, and a note.
 */
function board(fontSize?: number): Board {
  const made = Board.create();
  made.addBlock({
    id: "t1",
    kind: "textBlock",
    x: 100,
    y: 100,
    w: 200,
    h: 40,
    ...(fontSize === undefined ? {} : { style: { fontSize } }),
  });
  made.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180 });
  made.commit();
  return made;
}

/**
 * What the command plans for `input` on `on`, its input read first.
 */
function plan(input: unknown, on: Board = board()) {
  const command = scaleCommand();
  return command.plan(command.input.read(input, "input"), on, { board: null });
}

Deno.test("text scale: each anchor stays where it is while the type and box double", () => {
  const cases: [string | undefined, number, number][] = [
    [undefined, 100, 100],
    ["top-left", 100, 100],
    ["top-right", -100, 100],
    ["bottom-right", -100, 60],
    ["bottom-left", 100, 60],
    ["center", 0, 80],
  ];
  for (const [anchor, x, y] of cases) {
    const input = anchor === undefined ? { id: "t1", factor: 2 } : { id: "t1", factor: 2, anchor };
    assertEquals(plan(input), [
      { action: "move", id: "t1", x, y },
      { action: "resize", id: "t1", w: 400, h: 80 },
      { action: "style", id: "t1", style: { fontSize: 48 } },
    ], String(anchor));
  }
});

Deno.test("text scale: the type holds at its limits and a scale to the same size plans nothing", () => {
  assertEquals(plan({ id: "t1", factor: 1 }), []);
  assertEquals(plan({ id: "t1", factor: 1000 }, board(1000)), [], "already the largest");
  assertEquals(plan({ id: "t1", factor: 0.001 }, board(1)), [], "already the smallest");
  const smallest = plan({ id: "t1", factor: 0.001 });
  assertEquals(smallest.at(-1), { action: "style", id: "t1", style: { fontSize: 1 } });
  // 24 to 1 is a twenty-fourth: the box follows the size, never below the kind's 4 by 4.
  assertEquals(smallest[1], { action: "resize", id: "t1", w: 8.33, h: 4 });
});

Deno.test("text scale: refused for no such block and for a kind whose type does not scale", () => {
  const missing = assertThrows(() => plan({ id: "gone", factor: 2 }), CommandError);
  assertEquals(missing.reason, "missing");
  const note = assertThrows(() => plan({ id: "n1", factor: 2 }), CommandError);
  assertEquals(note.reason, "bad_block");
  assertEquals(note.message, "id: n1 is a note, whose type does not scale");
});

Deno.test("text scale: hostile factors, anchors and ids are refused by their field", async () => {
  await expectPrototypeUntouched(() => {
    for (const factor of NUMERIC_EDGES) {
      const usable = Number.isFinite(factor) && factor >= 0.001 && factor <= 1000;
      const read = () => scaleCommand().input.read({ id: "t1", factor }, "input");
      if (usable) read();
      else assertThrows(read, InputError, "input.factor", String(factor));
    }
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(
        () => scaleCommand().input.read({ id: "t1", factor: 2, anchor: word }, "input"),
        InputError,
        "input.anchor",
        word,
      );
      const fits = /^[A-Za-z0-9_-]{1,64}$/.test(word);
      if (fits) {
        const error = assertThrows(() => plan({ id: word, factor: 2 }), CommandError);
        assertEquals(error.reason, "missing", word);
      }
    }
  });
});
