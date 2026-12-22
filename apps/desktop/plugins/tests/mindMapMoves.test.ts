/**
 * @module
 * A mind map's branches, moves and layout (#1903, ADR-0484): a child of a map's root starts a branch
 * in the next palette color (a colorful map) or the root's own, curved or elbowed as the layout
 * says, plain text; a branch moves under another node without ever going under itself; a layout
 * puts every node in place with the root where it was; a branch takes a color; and every refusal
 * names its cause: a block in no map, a frame, a color that is none, a layout that is none.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import {
  CONNECTORS_COMMANDS,
  MAP_BRANCH_COLORS,
  type MapLayout,
  mapNodesOf,
  mapRootOf,
} from "@notorious/plugin-connectors/commands";

const registry = createRegistry([CONNECTORS_COMMANDS]);

/**
 * A map root m (160 by 56 at 0,0) in `layout`, with children a, b and c on its right, a's own child
 * a1, and a loose shape z outside the map. Lines m to a, m to b, m to c and a to a1.
 */
function mapBoard(layout: MapLayout = "two_sided_colorful"): Board {
  // The root, three branches and a deeper node, then a loose shape and each branch's line.
  const made = Board.create();
  const root = {
    shape: "round_rectangle",
    mapRoot: true,
    mapLayout: layout,
    border: "violet",
  } as const;
  made.addBlock({ id: "m", kind: "shape", x: 0, y: 0, w: 160, h: 56, text: "Topic", style: root });
  const plain = { shape: "round_rectangle", fill: "none", border: "none" } as const;
  made.addBlock({ id: "a", kind: "shape", x: 240, y: 0, w: 160, h: 56, text: "A", style: plain });
  made.addBlock({ id: "b", kind: "shape", x: 240, y: 72, w: 160, h: 56, text: "B", style: plain });
  made.addBlock({ id: "c", kind: "shape", x: 240, y: 144, w: 160, h: 56, text: "C", style: plain });
  made.addBlock({ id: "a1", kind: "shape", x: 480, y: 0, w: 160, h: 56, text: "A1", style: plain });
  made.addBlock({ id: "z", kind: "shape", x: 2000, y: 2000, w: 160, h: 56, text: "Loose" });
  const sides = { fromAnchor: "right", toAnchor: "left" } as const;
  const look = (color: string) => ({
    ...sides,
    style: { shape: "curved", color, width: 2 },
  });
  made.addConnector("ma", "m", "a", "", undefined, look("violet"));
  made.addConnector("mb", "m", "b", "", undefined, look("red"));
  made.addConnector("mc", "m", "c", "", undefined, look("orange"));
  made.addConnector("aa1", "a", "a1", "", undefined, look("violet"));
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
 * The code a plan is refused with.
 */
function refusal(run: () => unknown): string {
  return assertThrows(run, CommandError).reason;
}

/**
 * The line a plan draws.
 */
function connected(operations: readonly BoardOperation[]) {
  const line = operations.find((operation) => operation.action === "connect");
  assert(line?.action === "connect");
  return line;
}

Deno.test("mind map branches: the root and the nodes of a map are found by their lines", () => {
  const on = mapBoard();
  assertEquals(mapRootOf(on, "a1")?.id, "m");
  assertEquals(mapRootOf(on, "m")?.id, "m");
  assertEquals(mapRootOf(on, "z"), undefined);
  assertEquals(mapNodesOf(on, "m"), ["m", "a", "b", "c", "a1"]);
  assertEquals(mapNodesOf(on, "a"), ["a", "a1"]);
});

Deno.test("mind map branches: a colorful map's next first level branch takes the next palette color", () => {
  const operations = plan(mapBoard(), "board.mindmap.child", { id: "m" });
  // Three branches already: violet, red and orange; the fourth is the palette's fourth, yellow.
  assertEquals(MAP_BRANCH_COLORS[3], "yellow");
  assertEquals(connected(operations).style, {
    shape: "curved",
    color: "yellow",
    width: 2,
    endCap: "none",
  });
  const add = operations.find((operation) => operation.action === "add");
  assert(add?.action === "add");
  // Plain text: a child copied from the root has no fill and no border, and never the root's mark.
  assertEquals(add.block.style, { shape: "round_rectangle", fill: "none", border: "none" });
});

Deno.test("mind map branches: a deeper child takes its branch's color, a sibling of a branch the next", () => {
  const deeper = plan(mapBoard(), "board.mindmap.child", { id: "a1" });
  assertEquals(connected(deeper).style?.color, "violet");
  const sibling = plan(mapBoard(), "board.mindmap.sibling", { id: "c" });
  assertEquals(connected(sibling).style?.color, "yellow");
});

Deno.test("mind map branches: any other layout draws every branch in the root's color, elbows elbowed", () => {
  const layouts = [
    ["right_tree", "curved"],
    ["right_elbows", "elbowed"],
    ["two_sided", "curved"],
    ["down_elbows", "elbowed"],
  ] as const;
  for (const [layout, shape] of layouts) {
    const style = connected(plan(mapBoard(layout), "board.mindmap.child", { id: "m" })).style;
    assertEquals([style?.shape, style?.color, style?.width], [shape, "violet", 2], layout);
  }
});

Deno.test("mind map branches: a node in no map keeps the elbowed line it always had", () => {
  assertEquals(connected(plan(mapBoard(), "board.mindmap.child", { id: "z" })).style, {
    shape: "elbowed",
  });
});

Deno.test("mind map reparent: a branch's line moves to the new parent and the branch takes its color", () => {
  const operations = plan(mapBoard(), "board.mindmap.reparent", { id: "a", parent: "b" });
  assertEquals(operations.slice(0, 2), [
    { action: "reconnect", id: "ma", end: "from", block: "b", anchor: "right" },
    { action: "reconnect", id: "ma", end: "to", block: "a", anchor: "left" },
  ]);
  // A child of b joins b's branch, in b's color: the lines of a's whole branch take it.
  const colored = operations.flatMap((operation) => operation.action === "line" ? [operation] : []);
  assertEquals(colored.map((operation) => operation.id).sort(), ["aa1", "ma"]);
  for (const operation of colored) assertEquals(operation.style.color, "red");
});

Deno.test("mind map reparent: onto the parent it has already changes nothing", () => {
  assertEquals(plan(mapBoard(), "board.mindmap.reparent", { id: "a", parent: "m" }), []);
});

Deno.test("hostile: a branch under itself or its own branch, a root, a loose node and a frame are refused", () => {
  const reparent = (id: string, parent: string, on = mapBoard()) =>
    refusal(() => plan(on, "board.mindmap.reparent", { id, parent }));
  assertEquals(reparent("a", "a"), "invalid");
  assertEquals(reparent("a", "a1"), "invalid");
  assertEquals(reparent("m", "a"), "invalid");
  assertEquals(reparent("a", "z"), "invalid");
  assertEquals(reparent("a", "ghost"), "missing");
  for (const word of PROTOTYPE_WORDS) assertEquals(reparent(word, "b"), "missing", word);
  const on = mapBoard();
  on.addBlock({ id: "f", kind: "frame", x: 3000, y: 0, w: 400, h: 400, title: "Frame" });
  on.commit();
  assertEquals(reparent("a", "f", on), "bad_block");
});

Deno.test("mind map reparent: a loop in the lines never hangs the walk", () => {
  const on = mapBoard();
  on.addConnector("a1m", "a1", "m");
  on.commit();
  assertEquals(mapNodesOf(on, "m").length, 5);
  assertEquals(
    refusal(() => plan(on, "board.mindmap.reparent", { id: "a", parent: "a1" })),
    "invalid",
  );
});

Deno.test("mind map layout: a layout switch styles every branch and lays the nodes out, the root kept", () => {
  const operations = plan(mapBoard("right_tree"), "board.mindmap.layout", {
    id: "a1",
    layout: "right_elbows",
  });
  assertEquals(operations[0], { action: "style", id: "m", style: { mapLayout: "right_elbows" } });
  // Elbowed lines, the root's violet for every branch.
  const lines = operations.flatMap((operation) => operation.action === "line" ? [operation] : []);
  assertEquals(lines.map((operation) => operation.id).sort(), ["aa1", "ma", "mb", "mc"]);
  for (const operation of lines) {
    assertEquals([operation.style.shape, operation.style.color], ["elbowed", "violet"]);
  }
  // The root is never moved, and every move names a node of the map.
  for (const operation of operations) {
    if (operation.action === "move") assert(["a", "b", "c", "a1"].includes(operation.id));
  }
});

Deno.test("mind map layout: a colorful layout gives each first level branch its own color", () => {
  const operations = plan(mapBoard("right_tree"), "board.mindmap.layout", {
    id: "m",
    layout: "two_sided_colorful",
  });
  const colors = new Map(
    operations.flatMap((operation) =>
      operation.action === "line" ? [[operation.id, operation.style.color] as const] : []
    ),
  );
  assertEquals(colors.get("ma"), "violet");
  assertEquals(colors.get("mb"), "red");
  assertEquals(colors.get("mc"), "orange");
  assertEquals(colors.get("aa1"), "violet", "a branch's lines share its color");
});

Deno.test("mind map layout: a lone root changes nothing", () => {
  const on = Board.create();
  const style = { shape: "round_rectangle", mapRoot: true, mapLayout: "two_sided" } as const;
  on.addBlock({ id: "m", kind: "shape", x: 0, y: 0, w: 160, h: 56, style });
  on.commit();
  assertEquals(plan(on, "board.mindmap.layout", { id: "m" }), []);
});

Deno.test("hostile: a layout of a block in no map, a missing block and a layout that is none are refused", () => {
  assertEquals(refusal(() => plan(mapBoard(), "board.mindmap.layout", { id: "z" })), "invalid");
  assertEquals(
    refusal(() => plan(mapBoard(), "board.mindmap.layout", { id: "ghost" })),
    "missing",
  );
  for (const layout of ["spiral", "", "RIGHT_TREE", 1, null, ...PROTOTYPE_WORDS]) {
    assertThrows(
      () => plan(mapBoard(), "board.mindmap.layout", { id: "m", layout }),
      InputError,
    );
  }
});

Deno.test("mind map color: a branch's lines take the color, a root's whole map and its border too", () => {
  const branch = plan(mapBoard(), "board.mindmap.color", { id: "a", color: "green" });
  assertEquals(branch, [
    { action: "line", id: "ma", style: { color: "green" } },
    { action: "line", id: "aa1", style: { color: "green" } },
  ]);
  const whole = plan(mapBoard(), "board.mindmap.color", { id: "m", color: "#336699" });
  assertEquals(whole[0], { action: "style", id: "m", style: { border: "#336699" } });
  assertEquals(whole.length, 5);
});

Deno.test("hostile: a color that is no palette name or hex, and ids that are no blocks, are refused", () => {
  const colors = ["", "Violet", "#12345", "#gggggg", "javascript:alert(1)", "violet ", "nocolor"];
  for (const color of [...colors, ...PROTOTYPE_WORDS]) {
    const refused = assertThrows(() => plan(mapBoard(), "board.mindmap.color", { id: "a", color }));
    assert(refused instanceof InputError || refused instanceof CommandError, color);
  }
  assertThrows(() => plan(mapBoard(), "board.mindmap.color", { id: "a" }), InputError);
  assertThrows(() => plan(mapBoard(), "board.mindmap.color", { id: "a", color: 7 }), InputError);
  assertEquals(
    refusal(() => plan(mapBoard(), "board.mindmap.color", { id: "ghost", color: "red" })),
    "missing",
  );
});
