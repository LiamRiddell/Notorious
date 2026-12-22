/**
 * @module
 * What removing a frame with its contents plans (#142, ADR-0093): every block inside at any
 * depth, inner blocks first, a block locked in place or of an unknown kind kept with everything
 * it holds; without contents only the block. And what unwrapping plans: each frame removed,
 * refusing a block that is not there or is not a frame.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  CommandError,
  contentsOf,
  createRegistry,
  planRemoval,
  planUnwrap,
  type RemovalSource,
} from "../module.ts";

/**
 * A source over a list of [id, parent, locked?, kind?] rows.
 */
function source(
  rows: readonly (readonly [string, string | null, boolean?, string?])[],
): RemovalSource {
  const parents = new Map(rows.map(([id, parent]) => [id, parent]));
  const locked = new Set(rows.flatMap(([id, , lock]) => lock === true ? [id] : []));
  const known = new Set(rows.flatMap(([id, , , kind]) => kind === "unknown" ? [] : [id]));
  return {
    descendantsOf: (id) => {
      const found: string[] = [];
      const seen = new Set([id]);
      for (let at = -1; at < found.length; at++) {
        const frame = at < 0 ? id : found[at];
        for (const [child, parent] of parents) {
          if (parent === frame && !seen.has(child)) {
            seen.add(child);
            found.push(child);
          }
        }
      }
      return found;
    },
    parentOf: (id) => parents.get(id) ?? null,
    isLocked: (id) => locked.has(id),
    isKnown: (id) => known.has(id),
  };
}

const NESTED = source([
  ["f1", null],
  ["a", "f1"],
  ["f2", "f1"],
  ["c", "f2"],
  ["f3", "f2"],
  ["d", "f3"],
  ["n", null],
]);

Deno.test("removal plans: contents go inner first, each before the frame that holds it", () => {
  const { removed, kept } = contentsOf(NESTED, "f1");
  assertEquals(kept, []);
  assertEquals(new Set(removed), new Set(["a", "f2", "c", "f3", "d"]));
  for (const [child, frame] of [["a", "f1"], ["c", "f2"], ["d", "f3"], ["f3", "f2"]]) {
    const before = removed.indexOf(child ?? "");
    const after = frame === "f1" ? removed.length : removed.indexOf(frame ?? "");
    assert(before < after, `${child} before ${frame}`);
  }
  const edits = planRemoval(NESTED, "f1", true);
  assertEquals(edits.at(-1), { action: "remove", id: "f1" });
  assertEquals(edits.length, 6);
});

Deno.test("removal plans: without contents, or for a block holding nothing, only the block", () => {
  assertEquals(planRemoval(NESTED, "f1", false), [{ action: "remove", id: "f1" }]);
  assertEquals(planRemoval(NESTED, "n", true), [{ action: "remove", id: "n" }]);
  // A block that is not there is left to the board, which refuses it as missing.
  assertEquals(planRemoval(NESTED, "gone", true), [{ action: "remove", id: "gone" }]);
});

Deno.test("removal plans: a locked block stays with everything it holds", () => {
  const board = source([
    ["f1", null],
    ["a", "f1", true],
    ["f2", "f1", true],
    ["c", "f2"],
    ["f3", "f2"],
    ["d", "f3"],
    ["b", "f1"],
  ]);
  const { removed, kept } = contentsOf(board, "f1");
  assertEquals(removed, ["b"]);
  assertEquals(kept, ["a", "f2"]);
});

Deno.test("removal plans: a block of a kind this build does not know stays, with what it holds", () => {
  const board = source([["f1", null], ["x", "f1", false, "unknown"], ["y", "x"], ["b", "f1"]]);
  assertEquals(contentsOf(board, "f1"), { removed: ["b"], kept: ["x"] });
});

Deno.test("removal plans: a loop in the frames is walked once", () => {
  const board = source([["f1", "f2"], ["f2", "f1"], ["a", "f2"]]);
  const { removed } = contentsOf(board, "f1");
  assertEquals(new Set(removed), new Set(["f2", "a"]));
});

Deno.test("removal plans: unwrapping removes each frame, and refuses what is not a frame", () => {
  const kinds = new Map([["f1", "frame"], ["n1", "note"], ["s1", "sticky"]]);
  const reader = { kindOf: (id: string) => kinds.get(id) };
  assertEquals(planUnwrap(reader, ["f1"]), [{ action: "remove", id: "f1" }]);
  const note = assertThrows(() => planUnwrap(reader, ["f1", "n1"]), CommandError);
  assertEquals(note.reason, "bad_block");
  assert(note.message.includes("n1"), note.message);
  const missing = assertThrows(() => planUnwrap(reader, ["gone"]), CommandError);
  assertEquals(missing.reason, "missing");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(assertThrows(() => planUnwrap(reader, [word]), CommandError).reason, "missing");
  }
});

Deno.test("removal plans: the command plans against a real board, locked cards left out", () => {
  const board = Board.create();
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 0, w: 900, h: 900 });
  board.addBlock({ id: "a", kind: "sticky", x: 10, y: 10, w: 100, h: 100, parent: "f1" });
  board.addBlock({ id: "b", kind: "sticky", x: 200, y: 10, w: 100, h: 100, parent: "f1" });
  board.setLocked("b", true, { kind: "person", name: "Ana" });
  const command = createRegistry().edit("board.block.remove");
  assert(command !== undefined);
  const read = command.input.read({ id: "f1", contents: true }, "input");
  assertEquals(command.plan(read, board, { board: null }), [
    { action: "remove", id: "a" },
    { action: "remove", id: "f1" },
  ]);
  // contents is a true or a false, never text or a number.
  for (const contents of ["true", 1, null, {}]) {
    assertThrows(() => command.input.read({ id: "f1", contents }, "input"));
  }
});
