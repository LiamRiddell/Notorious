/**
 * @module
 * Shift+Tab and Ctrl+Arrow in a mind map (#1832): `board.mindmap.promote` moves a node and its
 * branch up a level to stand right after its old parent, `board.mindmap.reorder` moves a node one
 * place among its siblings, each laying the whole map out in the same change so no two nodes
 * overlap after any key, and each undone in one step to the same places and lines. Refusals are by
 * name (a root, a first level node, a block in no map); a node already first or last, and a root,
 * change nothing; hostile ids and directions are refused by the schema.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { applyOperations } from "@notorious/collaboration-server";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import {
  CONNECTORS_COMMANDS,
  type MapLayout,
  mapNodesOf,
} from "@notorious/plugin-connectors/commands";

const registry = createRegistry([CONNECTORS_COMMANDS]);
const WRITER = { kind: "person", name: "Tester" } as const;

/**
 * A map root m at 0,0 laid out as `layout`, with children a, b and c, a's children a1 and a2, and a
 * loose shape z outside the map, every node 160 by 56.
 */
function mapBoard(layout: MapLayout = "right_tree"): Board {
  // The root, five nodes under it, a loose shape and each branch's line, then committed as one.
  const made = Board.create();
  const root = {
    shape: "round_rectangle",
    mapRoot: true,
    mapLayout: layout,
    border: "violet",
  } as const;
  made.addBlock({ id: "m", kind: "shape", x: 0, y: 0, w: 160, h: 56, text: "Topic", style: root });
  const plain = { shape: "round_rectangle", fill: "none", border: "none" } as const;
  const node = (id: string, x: number, y: number) =>
    made.addBlock({ id, kind: "shape", x, y, w: 160, h: 56, text: id, style: plain });
  node("a", 240, 0);
  node("b", 240, 72);
  node("c", 240, 144);
  node("a1", 480, 0);
  node("a2", 480, 72);
  made.addBlock({ id: "z", kind: "shape", x: 2000, y: 2000, w: 160, h: 56, text: "Loose" });
  const look = (color: string) => ({
    fromAnchor: "right",
    toAnchor: "left",
    style: { shape: "curved", color, width: 2 },
  } as const);
  made.addConnector("ma", "m", "a", "", undefined, look("violet"));
  made.addConnector("mb", "m", "b", "", undefined, look("red"));
  made.addConnector("mc", "m", "c", "", undefined, look("orange"));
  made.addConnector("aa1", "a", "a1", "", undefined, look("violet"));
  made.addConnector("aa2", "a", "a2", "", undefined, look("violet"));
  made.commit();
  return made;
}

/**
 * The edits `command` plans for `input`, read through its schema first.
 */
function plan(on: Board, command: string, input: unknown): readonly BoardOperation[] {
  const found = registry.get(command);
  assert(found?.kind === "edit");
  return found.plan(found.input.read(input, "input"), on, { board: null });
}

/**
 * Applies a command's plan as one change and answers the edits that undo it.
 */
function run(on: Board, command: string, input: unknown): BoardOperation[] {
  return applyOperations(on, plan(on, command, input), command, WRITER);
}

/**
 * The code a plan is refused with.
 */
function refusal(run: () => unknown): string {
  return assertThrows(run, CommandError).reason;
}

/**
 * The ids of a node's children, ordered by where they stand down the page.
 */
function childrenOf(on: Board, id: string): string[] {
  return on.connectorsTouching(id)
    .flatMap((line) => line.from === id && typeof line.to === "string" ? [line.to] : [])
    .sort((one, other) => (on.block(one)?.y ?? 0) - (on.block(other)?.y ?? 0));
}

/**
 * The node a line comes into `id` from.
 */
function parentOf(on: Board, id: string): string | undefined {
  const line = on.connectorsTouching(id).find((one) => one.to === id);
  return typeof line?.from === "string" ? line.from : undefined;
}

/**
 * The pair of nodes of the map that overlap, or none.
 */
function overlapping(on: Board): string[] {
  const nodes = mapNodesOf(on, "m").flatMap((id) => on.block(id) ?? []);
  const found: string[] = [];
  for (const [at, one] of nodes.entries()) {
    for (const other of nodes.slice(at + 1)) {
      const apart = one.x + one.w <= other.x || other.x + other.w <= one.x ||
        one.y + one.h <= other.y || other.y + other.h <= one.y;
      if (!apart) found.push(`${one.id} ${other.id}`);
    }
  }
  return found;
}

/**
 * Every node's place and every line's ends, to compare a board before and after.
 */
function snapshot(on: Board): string {
  const blocks = ["m", "a", "b", "c", "a1", "a2", "z"].map((id) => {
    const block = on.block(id);
    return `${id}:${block?.x},${block?.y}`;
  });
  const lines = ["ma", "mb", "mc", "aa1", "aa2"].map((id) => {
    const line = on.connector(id);
    return `${id}:${line?.from}>${line?.to} ${line?.fromAnchor}/${line?.toAnchor} ${line?.style?.color}`;
  });
  return [...blocks, ...lines].join("\n");
}

Deno.test("promote: a node goes up a level and stands right after its old parent", () => {
  const on = mapBoard();
  run(on, "board.mindmap.promote", { id: "a1" });
  assertEquals(parentOf(on, "a1"), "m");
  assertEquals(childrenOf(on, "m"), ["a", "a1", "b", "c"]);
  assertEquals(childrenOf(on, "a"), ["a2"]);
  assertEquals(overlapping(on), []);
  // The node's line leaves the root on its right and comes in on its left, in the branch's color.
  const line = on.connectorsTouching("a1").find((one) => one.to === "a1");
  assertEquals([line?.fromAnchor, line?.toAnchor], ["right", "left"]);
});

Deno.test("promote: a branch moves with its node, and its lines take the new branch's color", () => {
  // A grandchild with a child of its own: a1 under a2, so promoting a2 carries a1 along.
  const lone = mapBoard();
  lone.removeConnector("aa1");
  lone.addConnector("a2a1", "a2", "a1", "", undefined, {
    fromAnchor: "right",
    toAnchor: "left",
    style: { shape: "curved", color: "violet", width: 2 },
  });
  lone.commit();
  run(lone, "board.mindmap.promote", { id: "a2" });
  assertEquals(parentOf(lone, "a2"), "m");
  assertEquals(parentOf(lone, "a1"), "a2");
  assertEquals(overlapping(lone), []);
});

Deno.test("promote: one undo step brings back every place and every line", () => {
  const on = mapBoard();
  const before = snapshot(on);
  const undo = run(on, "board.mindmap.promote", { id: "a2" });
  assert(snapshot(on) !== before, "the key changed the map");
  applyOperations(on, undo, "undo", WRITER, true);
  assertEquals(snapshot(on), before);
});

Deno.test("promote: a root, a first level node and a block in no map are refused by name", () => {
  const on = mapBoard();
  assertEquals(refusal(() => plan(on, "board.mindmap.promote", { id: "m" })), "invalid");
  assertEquals(refusal(() => plan(on, "board.mindmap.promote", { id: "b" })), "invalid");
  assertEquals(refusal(() => plan(on, "board.mindmap.promote", { id: "z" })), "invalid");
  assertEquals(refusal(() => plan(on, "board.mindmap.promote", { id: "nobody" })), "missing");
});

Deno.test("reorder: a node moves one place earlier or later among its siblings", () => {
  const on = mapBoard();
  run(on, "board.mindmap.reorder", { id: "c", direction: "earlier" });
  assertEquals(childrenOf(on, "m"), ["a", "c", "b"]);
  run(on, "board.mindmap.reorder", { id: "a", direction: "later" });
  assertEquals(childrenOf(on, "m"), ["c", "a", "b"]);
  assertEquals(overlapping(on), []);
  // Its branch goes with it: a's children stand beside a.
  assertEquals(childrenOf(on, "a"), ["a1", "a2"]);
});

Deno.test("reorder: a node already first or last, and a root, change nothing", () => {
  const on = mapBoard();
  assertEquals(plan(on, "board.mindmap.reorder", { id: "a", direction: "earlier" }), []);
  assertEquals(plan(on, "board.mindmap.reorder", { id: "c", direction: "later" }), []);
  assertEquals(plan(on, "board.mindmap.reorder", { id: "m", direction: "later" }), []);
});

Deno.test("reorder: one undo step brings back the places", () => {
  const on = mapBoard();
  const before = snapshot(on);
  const undo = run(on, "board.mindmap.reorder", { id: "b", direction: "later" });
  assert(snapshot(on) !== before);
  applyOperations(on, undo, "undo", WRITER, true);
  assertEquals(snapshot(on), before);
});

Deno.test("reorder: a map laid out down orders siblings across the page", () => {
  const on = mapBoard("down_tree");
  // Laid out down, the children are read left to right: lay them out first, then move one.
  run(on, "board.mindmap.layout", { id: "m" });
  const across = () =>
    on.connectorsTouching("m").flatMap((line) =>
      line.from === "m" && typeof line.to === "string" ? [line.to] : []
    ).sort((one, other) => (on.block(one)?.x ?? 0) - (on.block(other)?.x ?? 0));
  assertEquals(across(), ["a", "b", "c"]);
  run(on, "board.mindmap.reorder", { id: "c", direction: "earlier" });
  assertEquals(across(), ["a", "c", "b"]);
  assertEquals(overlapping(on), []);
});

Deno.test("reorder: a block in no map is refused by name", () => {
  const on = mapBoard();
  assertEquals(
    refusal(() => plan(on, "board.mindmap.reorder", { id: "z", direction: "earlier" })),
    "invalid",
  );
});

Deno.test("keys: no two nodes overlap after any of a long run of promotes and reorders", () => {
  const on = mapBoard("two_sided");
  run(on, "board.mindmap.layout", { id: "m" });
  const keys: [string, unknown][] = [
    ["board.mindmap.reorder", { id: "c", direction: "earlier" }],
    ["board.mindmap.promote", { id: "a1" }],
    ["board.mindmap.reorder", { id: "a2", direction: "later" }],
    ["board.mindmap.reorder", { id: "b", direction: "earlier" }],
    ["board.mindmap.promote", { id: "a2" }],
    ["board.mindmap.reorder", { id: "a1", direction: "later" }],
  ];
  for (const [command, input] of keys) {
    try {
      run(on, command, input);
    } catch (problem) {
      // A key the map has no use for is refused by name, never a crash.
      assert(problem instanceof CommandError, String(problem));
    }
    assertEquals(overlapping(on), [], `${command} ${JSON.stringify(input)}`);
  }
});

Deno.test("hostile: ids and directions that are not ids and directions are refused by the schema", () => {
  const on = mapBoard();
  for (const word of PROTOTYPE_WORDS) {
    try {
      plan(on, "board.mindmap.promote", { id: word });
    } catch (problem) {
      assert(problem instanceof CommandError || problem instanceof InputError, word);
    }
  }
  for (const direction of ["", "up", "EARLIER", "earlier ", null, 3, "__proto__"]) {
    assertThrows(
      () => plan(on, "board.mindmap.reorder", { id: "a", direction }),
      InputError,
    );
  }
  assertThrows(() => plan(on, "board.mindmap.reorder", { direction: "earlier" }), InputError);
});
