/**
 * @module
 * A connected copy with `board.block.add_connected` (#79): where the copy goes on each side, a
 * gap away and further out past blocks in the way, what it copies, the connector from the side
 * to the copy's facing side, staying in its frame when it fits, and the refusals: a block that is
 * not there, a frame, a copy past the board's edge, and inputs out of shape.
 */
import "#sticky-kind";
import "../modelJoin.ts";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_COORDINATE } from "@notorious/model";
import { QUICK_GAP, quickCreatePlace } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";

const registry = createRegistry([CONNECTORS_COMMANDS]);

/**
 * A board with a 200 by 100 yellow sticky s at 0,0 reading "Plan", and a frame f holding a note
 * n with room around it.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({
    id: "s",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    text: "Plan",
    style: { fill: "yellow" },
  });
  made.addBlock({ id: "f", kind: "frame", x: 1000, y: 0, w: 1200, h: 600, title: "Flow" });
  made.addBlock({ id: "n", kind: "note", x: 1100, y: 100, w: 300, h: 160, parent: "f" });
  made.commit();
  return made;
}

/**
 * The edits the command plans for `input`, read through its schema first.
 */
function plan(on: Board, input: unknown): readonly BoardOperation[] {
  const command = registry.get("board.block.add_connected");
  assert(command?.kind === "edit");
  return command.plan(command.input.read(input, "input"), on, { board: null });
}

/**
 * The block an add edit adds, as a record.
 */
function added(operations: readonly BoardOperation[]): Record<string, unknown> {
  const add = operations.find((operation) => operation.action === "add");
  assert(add?.action === "add");
  return { ...add.block };
}

Deno.test("add connected: the copy goes a gap away on each side, the size of the block", () => {
  const places = (["right", "left", "bottom", "top"] as const).map((side) => {
    const block = added(plan(board(), { id: "s", side }));
    return [block["x"], block["y"], block["w"], block["h"]];
  });
  assertEquals(places, [
    [280, 0, 200, 100],
    [-280, 0, 200, 100],
    [0, 180, 200, 100],
    [0, -180, 200, 100],
  ]);
});

Deno.test("add connected: a copy takes the kind and style, not the text, joined side to side", () => {
  const operations = plan(board(), { id: "s", side: "right" });
  const block = added(operations);
  assertEquals([block["kind"], block["style"], block["text"]], [
    "sticky",
    { fill: "yellow" },
    undefined,
  ]);
  const connect = operations.find((operation) => operation.action === "connect");
  assert(connect?.action === "connect");
  assertEquals([connect.from, connect.to, connect.fromAnchor, connect.toAnchor], [
    "s",
    block["id"],
    "right",
    "left",
  ]);
  // Without a connector when asked.
  assertEquals(
    plan(board(), { id: "s", side: "right", connect: false }).map((one) => one.action),
    ["add"],
  );
});

Deno.test("add connected: a spot taken moves the copy further out; a frame's inside is free", () => {
  const on = board();
  for (const operation of plan(on, { id: "s", side: "right" })) {
    if (operation.action === "add") on.addBlock(operation.block);
    if (operation.action === "connect") on.addConnector(operation.id, operation.from, operation.to);
  }
  // A second copy steps past the first: three in a row.
  assertEquals(added(plan(on, { id: "s", side: "right" }))["x"], 560);
  // Every spot taken: the tenth is used anyway.
  const all = quickCreatePlace({ x: 0, y: 0, w: 100, h: 100 }, "right", () => true);
  assertEquals(all.x, 10 * (100 + QUICK_GAP));
  // Beside the note inside the frame, the copy stays in the frame.
  const inFrame = added(plan(on, { id: "n", side: "right" }));
  assertEquals([inFrame["x"], inFrame["parent"]], [1480, "f"]);
  // Past the frame's edge it goes on the board.
  const outside = added(plan(on, { id: "n", side: "top" }));
  assertEquals([outside["y"], outside["parent"]], [-160 - QUICK_GAP + 100, undefined]);
});

Deno.test("hostile: a block not there, a frame, or a copy past the board's edge is refused", () => {
  // What the board does not hold, and a frame, are refused by name.
  const missing = assertThrows(() => plan(board(), { id: "gone", side: "right" }), CommandError);
  assertEquals(missing.reason, "missing");
  const frame = assertThrows(() => plan(board(), { id: "f", side: "right" }), CommandError);
  assertEquals(frame.reason, "bad_block");
  // A copy that would land past the board's edge is refused, not cut short.
  const edge = Board.create();
  edge.addBlock({ id: "e", kind: "sticky", x: MAX_COORDINATE - 300, y: 0, w: 200, h: 100 });
  const past = assertThrows(() => plan(edge, { id: "e", side: "right" }), CommandError);
  assertEquals(past.reason, "invalid");
  // Inputs out of shape are refused by the schema before any plan.
  for (
    const input of [
      { id: "s", side: "middle" },
      { id: "s", side: "Right" },
      { id: "s" },
      { id: "s", side: "right", connect: "yes" },
      { id: "s", side: "right", extra: true },
      ...PROTOTYPE_WORDS.map((word) => ({ id: "s", side: word })),
    ]
  ) {
    let refused = false;
    try {
      plan(board(), input);
    } catch (error) {
      refused = error instanceof InputError;
    }
    assert(refused, JSON.stringify(input));
  }
});

Deno.test("add connected: the joining line takes a given style, elbowed unless it names a shape", () => {
  const connector = (input: unknown) =>
    plan(board(), input).find((operation) => operation.action === "connect");
  const plain = connector({ id: "s", side: "right" });
  assert(plain?.action === "connect");
  assertEquals(plain.style, { shape: "elbowed" });
  // The person's last line style (#200): dashed, 4 wide, red, and straight when it says so.
  const styled = connector({
    id: "s",
    side: "right",
    line: { stroke: "dashed", width: 4, color: "red", shape: "straight" },
  });
  assert(styled?.action === "connect");
  assertEquals(styled.style, { shape: "straight", stroke: "dashed", width: 4, color: "red" });
  // A line style out of shape is refused before anything is planned.
  assertThrows(
    () => plan(board(), { id: "s", side: "right", line: { width: "wide" } }),
    InputError,
  );
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(
      () => plan(board(), { id: "s", side: "right", line: JSON.parse(`{"${word}": 1}`) }),
      InputError,
    );
  }
});

Deno.test("add connected: the copy of a mind map root is an ordinary block, never a second root", () => {
  const made = Board.create();
  made.addBlock({
    id: "m",
    kind: "shape",
    x: 0,
    y: 0,
    w: 160,
    h: 56,
    text: "Topic",
    style: { shape: "round_rectangle", mapRoot: true, mapLayout: "right_tree" },
  });
  made.commit();
  const block = added(plan(made, { id: "m", side: "right" }));
  const style = block["style"];
  assert(typeof style === "object" && style !== null);
  assertEquals(Object.getOwnPropertyDescriptor(style, "mapRoot"), undefined);
  assertEquals(Object.getOwnPropertyDescriptor(style, "shape")?.value, "round_rectangle");
});
