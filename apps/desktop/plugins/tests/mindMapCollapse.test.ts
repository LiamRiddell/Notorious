/**
 * @module
 * Collapsing and expanding a mind map branch (#1833, mind-map.md section 13): `board.mindmap.collapse`
 * folds a node so the nodes only it leads to are put away, `collapsed` false shows them again, a
 * node already that way changes nothing, and every refusal names its cause: a block in no map, a
 * leaf with no branch, a frame, a block that is not there, a hostile id and a value that is no
 * boolean. Nothing is moved or removed, and one undo takes a collapse back.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";

const registry = createRegistry([CONNECTORS_COMMANDS]);

/**
 * A map root m with children a and b, a's own child a1, a loose shape z outside the map and a
 * frame f. Lines m to a, m to b and a to a1.
 */
function mapBoard(): Board {
  // The nodes, then the lines between them.
  const made = Board.create();
  const root = { shape: "round_rectangle", mapRoot: true, mapLayout: "right_tree" } as const;
  made.addBlock({ id: "m", kind: "shape", x: 0, y: 0, w: 160, h: 56, text: "Topic", style: root });
  const plain = { shape: "round_rectangle", fill: "none", border: "none" } as const;
  made.addBlock({ id: "a", kind: "shape", x: 240, y: 0, w: 160, h: 56, text: "A", style: plain });
  made.addBlock({ id: "b", kind: "shape", x: 240, y: 72, w: 160, h: 56, text: "B", style: plain });
  made.addBlock({ id: "a1", kind: "shape", x: 480, y: 0, w: 160, h: 56, text: "A1", style: plain });
  made.addBlock({ id: "z", kind: "shape", x: 2000, y: 2000, w: 160, h: 56, text: "Loose" });
  made.addBlock({ id: "f", kind: "frame", x: 3000, y: 0, w: 400, h: 400, title: "Frame" });
  made.addConnector("ma", "m", "a");
  made.addConnector("mb", "m", "b");
  made.addConnector("aa1", "a", "a1");
  made.commit();
  return made;
}

/**
 * The edits `board.mindmap.collapse` plans for `input`, read through its schema first.
 */
function plan(on: Board, input: unknown): readonly BoardOperation[] {
  const found = registry.get("board.mindmap.collapse");
  assert(found?.kind === "edit");
  return found.plan(found.input.read(input, "input"), on, { board: null });
}

/**
 * The code a plan is refused with.
 */
function refusal(run: () => unknown): string {
  return assertThrows(run, CommandError).reason;
}

Deno.test("mind map collapse: a node with a branch folds, and collapsed false unfolds it", () => {
  const on = mapBoard();
  assertEquals(plan(on, { id: "a" }), [{ action: "fold", id: "a", folded: true }]);
  assertEquals(plan(on, { id: "a", collapsed: true }), [{ action: "fold", id: "a", folded: true }]);
  // The root folds too: every branch of the map goes.
  assertEquals(plan(on, { id: "m" }), [{ action: "fold", id: "m", folded: true }]);
  on.setFolded("a", true);
  on.commit();
  assertEquals(plan(on, { id: "a", collapsed: false }), [
    { action: "fold", id: "a", folded: false },
  ]);
});

Deno.test("mind map collapse: a node already that way changes nothing", () => {
  const on = mapBoard();
  // Open already, so expanding is nothing; and a folded node folds no further.
  assertEquals(plan(on, { id: "a", collapsed: false }), []);
  on.setFolded("a", true);
  on.commit();
  assertEquals(plan(on, { id: "a" }), []);
  // A leaf may be expanded (a fold left behind when its lines went), never collapsed.
  assertEquals(plan(on, { id: "a1", collapsed: false }), []);
});

Deno.test("mind map collapse: the registered command reads its input and is a write", () => {
  const found = registry.get("board.mindmap.collapse");
  assert(found?.kind === "edit");
  assertEquals(found.effect, "write");
  assertEquals(found.input.json["required"], ["id"]);
});

Deno.test("mind map collapse: a leaf, a loose shape, a frame and a missing block are refused by name", () => {
  const on = mapBoard();
  assertEquals(refusal(() => plan(on, { id: "a1" })), "invalid");
  assertEquals(refusal(() => plan(on, { id: "b" })), "invalid");
  assertEquals(refusal(() => plan(on, { id: "z" })), "invalid");
  assertEquals(refusal(() => plan(on, { id: "f" })), "bad_block");
  assertEquals(refusal(() => plan(on, { id: "ghost" })), "missing");
});

Deno.test("hostile: prototype names are no block, and look-alike, oversized and malformed input is refused", () => {
  const on = mapBoard();
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(refusal(() => plan(on, { id: word })), "missing", word);
  }
  const hostile: unknown[] = [
    { id: "a".repeat(65) },
    { id: "" },
    { id: "a b" },
    { id: "<script>alert(1)</script>" },
    { id: "a", collapsed: "yes" },
    { id: "a", collapsed: 1 },
    { id: "a", collapsed: null },
    { id: "a", extra: true },
    { collapsed: true },
    { id: ["a"] },
    null,
    "a",
  ];
  // Look-alike letters (a Cyrillic a) and every text edge are no id.
  hostile.push({ id: "\u0430" }, { id: "\u202Ea" }, { id: "a\u200B" });
  for (const edge of TEXT_EDGES) hostile.push({ id: edge });
  for (const input of hostile) {
    assertThrows(() => plan(on, input), InputError, undefined, JSON.stringify(input));
  }
});

Deno.test("mind map collapse: a loop in the lines never hangs the plan", () => {
  const on = mapBoard();
  on.addConnector("a1m", "a1", "m");
  on.commit();
  assertEquals(plan(on, { id: "a1" }), [{ action: "fold", id: "a1", folded: true }]);
  assertEquals(plan(on, { id: "m" }), [{ action: "fold", id: "m", folded: true }]);
});
