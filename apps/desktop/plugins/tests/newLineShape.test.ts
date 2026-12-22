/**
 * @module
 * The shape a new line takes on a board (ADR-0504, #1829): a board made for a person stores
 * `curved` once at creation and its line makers (a connector added without a style, a connected
 * copy, many blocks joined) draw curved lines; a board that says nothing draws the elbowed lines
 * its makers always did; a style given, a stored value that is no shape, and a board with a hostile
 * value are read honestly and never rewritten.
 */
import "#sticky-kind";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";
import { assert, assertEquals } from "@std/assert";
import { Board, OLD_BOARD_LINE_SHAPE, writeLineShape } from "@notorious/model";
import { createRegistry, newLineShape } from "@notorious/commands";
import type { BoardOperation } from "@notorious/protocol";

const registry = createRegistry([CONNECTORS_COMMANDS]);

/**
 * A board with stickies a and b, which says `shape` about its lines, or nothing.
 */
function board(shape?: unknown): Board {
  const made = Board.create();
  made.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 100 });
  made.addBlock({ id: "b", kind: "sticky", x: 600, y: 0, w: 200, h: 100 });
  if (shape !== undefined) writeLineShape(made, shape);
  made.commit();
  return made;
}

/**
 * The shape of every connector an edit command plans for `input`.
 */
function shapesPlanned(on: Board, name: string, input: unknown): (string | undefined)[] {
  const command = registry.get(name);
  assert(command?.kind === "edit");
  const operations: readonly BoardOperation[] = command.plan(
    command.input.read(input, "input"),
    on,
    { board: null },
  );
  return operations.flatMap((each) => each.action === "connect" ? [each.style?.shape] : []);
}

Deno.test("new line shape: a board that says nothing draws elbowed, one that says curved draws curved", () => {
  assertEquals(newLineShape(board()), "elbowed");
  assertEquals(OLD_BOARD_LINE_SHAPE, "elbowed");
  assertEquals(newLineShape(board("curved")), "curved");
  assertEquals(newLineShape(board("straight")), "straight");
  assertEquals(newLineShape(board("elbowed")), "elbowed");
  // A shape that is none is refused when written, so the board stays as it was.
  assertEquals(newLineShape(board("wavy")), "elbowed");
});

Deno.test("new line shape: every maker follows the board, and a style given wins", () => {
  for (const [shape, expected] of [[undefined, "elbowed"], ["curved", "curved"]] as const) {
    const on = board(shape);
    assertEquals(
      shapesPlanned(on, "board.block.add_connected", { id: "a", side: "right" }),
      [expected],
      `quick create on ${shape}`,
    );
    assertEquals(
      shapesPlanned(on, "board.connector.add_many", { from: ["a"], to: "b" }),
      [expected],
      `add_many on ${shape}`,
    );
    assertEquals(
      shapesPlanned(on, "board.connector.add", { id: "c1", from: "a", to: "b" }),
      [expected],
      `connector add on ${shape}`,
    );
    // A style given names its own shape, whatever the board says.
    assertEquals(
      shapesPlanned(on, "board.connector.add_many", {
        from: ["a"],
        to: "b",
        style: { shape: "straight" },
      }),
      ["straight"],
    );
  }
});

Deno.test("new line shape: a plain view of a board, with no document or none that can say, draws elbowed", () => {
  // The page holds plain views of a board, and the page cannot load the model (ADR-0507).
  assertEquals(newLineShape({}), "elbowed");
  assertEquals(newLineShape({ document: {} }), "elbowed");
  assertEquals(newLineShape({ document: { metaValue: () => "curved" } }), "curved");
  assertEquals(newLineShape({ document: { metaValue: () => "wavy" } }), "elbowed");
  assertEquals(newLineShape({ document: { metaValue: () => undefined } }), "elbowed");
});
