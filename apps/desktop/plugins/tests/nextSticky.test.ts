/**
 * @module
 * The next sticky with `board.sticky.add_next` (#205): 20 units to the right with the tops in
 * line or below with the left sides in line, the same color, shape, size and type size and no
 * text, further out past cards in the way (a locked one too) and the last of 50 spots when all
 * are taken, in the frame under its middle by the capture rule and never growing it; 50 in a
 * row never overlap; and the refusals: a block not there, a block that is not a sticky, a spot
 * past the board's edge and inputs out of shape.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_COORDINATE } from "@notorious/model";
import { NEXT_STICKY_GAP, NEXT_STICKY_STEPS, nextStickyPlace } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import { STICKIES_COMMANDS } from "@notorious/plugin-stickies/commands";

const registry = createRegistry([STICKIES_COMMANDS]);

/**
 * A board with a violet 200 by 200 sticky s at 0,0 reading "Plan", a note n far off, and a
 * frame f holding a sticky in at its left with room beside it.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({
    id: "s",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    text: "Plan",
    style: { fill: "violet", stickyShape: "square", fontSize: 24 },
  });
  made.addBlock({ id: "n", kind: "note", x: 0, y: 5000, w: 300, h: 160 });
  made.addBlock({ id: "f", kind: "frame", x: 1000, y: 0, w: 700, h: 400, title: "Ideas" });
  made.addBlock({ id: "in", kind: "sticky", x: 1020, y: 20, w: 200, h: 200, parent: "f" });
  made.commit();
  return made;
}

/**
 * The edits the command plans for `input`, read through its schema first.
 */
function plan(on: Board, input: unknown): readonly BoardOperation[] {
  const command = registry.get("board.sticky.add_next");
  assert(command?.kind === "edit");
  return command.plan(command.input.read(input, "input"), on, { board: null });
}

/**
 * The block the one add edit adds, as a record.
 */
function added(operations: readonly BoardOperation[]): Record<string, unknown> {
  assertEquals(operations.length, 1, "one add and nothing else");
  const add = operations[0];
  assert(add?.action === "add");
  return { ...add.block };
}

/**
 * Plans the next sticky from `from` and adds it to the board, answering its id.
 */
function addNext(on: Board, from: string, direction: "right" | "below"): string {
  const block = added(plan(on, { from, direction }));
  const id = String(block["id"]);
  for (const operation of plan(on, { from, direction })) {
    if (operation.action === "add") on.addBlock({ ...operation.block, id });
  }
  on.commit();
  return id;
}

Deno.test("next sticky: 20 units to the right top-aligned, or below left-aligned", () => {
  const right = added(plan(board(), { from: "s", direction: "right" }));
  assertEquals([right["x"], right["y"], right["w"], right["h"]], [220, 0, 200, 200]);
  const below = added(plan(board(), { from: "s", direction: "below" }));
  assertEquals([below["x"], below["y"], below["w"], below["h"]], [0, 220, 200, 200]);
});

Deno.test("next sticky: the same color, shape, size and type size, and no text", () => {
  const block = added(plan(board(), { from: "s", direction: "right" }));
  assertEquals(
    [block["kind"], block["style"], block["text"], block["parent"]],
    ["sticky", { fill: "violet", stickyShape: "square", fontSize: 24 }, undefined, undefined],
  );
  // A rectangle stays a rectangle of its size.
  const on = board();
  on.resizeBlock("s", 450, 300);
  on.commit();
  const wide = added(plan(on, { from: "s", direction: "right" }));
  assertEquals([wide["x"], wide["w"], wide["h"]], [470, 450, 300]);
});

Deno.test("next sticky: an empty sticky makes the next one too", () => {
  const on = board();
  on.addBlock({ id: "e", kind: "sticky", x: 0, y: 2000, w: 200, h: 200 });
  on.commit();
  const block = added(plan(on, { from: "e", direction: "right" }));
  assertEquals([block["x"], block["y"], block["style"]], [220, 2000, undefined]);
});

Deno.test("next sticky: a spot taken, a locked card too, moves it on; a frame's inside is free", () => {
  const on = board();
  on.addBlock({ id: "t", kind: "note", x: 230, y: 50, w: 100, h: 100 });
  on.setLocked("t", true, null);
  on.commit();
  assertEquals(added(plan(on, { from: "s", direction: "right" }))["x"], 440);
  // Every spot taken: the 50th is used anyway.
  const all = nextStickyPlace({ x: 0, y: 0, w: 100, h: 100 }, "below", () => true);
  assertEquals([all.x, all.y], [0, NEXT_STICKY_STEPS * (100 + NEXT_STICKY_GAP)]);
  // A frame is no obstacle: beside the sticky in it, the next one is in the frame.
  const inFrame = added(plan(on, { from: "in", direction: "right" }));
  assertEquals([inFrame["x"], inFrame["parent"]], [1240, "f"]);
});

Deno.test("next sticky: at a frame's edge the middle decides, and the frame never grows", () => {
  const on = board();
  // Two more to the right fill the frame; the fourth's middle is past its right side, 1700.
  const second = addNext(on, "in", "right");
  const third = addNext(on, second, "right");
  assertEquals(on.block(third)?.parent, "f", "its middle still inside");
  const out = added(plan(on, { from: third, direction: "right" }));
  assertEquals([out["x"], out["parent"]], [1680, undefined], "its middle, 1780, past the side");
  const past = Board.create();
  past.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 400, h: 400 });
  past.addBlock({ id: "a", kind: "sticky", x: 100, y: 100, w: 200, h: 200, parent: "f" });
  past.commit();
  const beyond = added(plan(past, { from: "a", direction: "right" }));
  assertEquals([beyond["x"], beyond["parent"]], [320, undefined], "middle 420 is outside");
  assertEquals([past.block("f")?.w, past.block("f")?.h], [400, 400]);
});

Deno.test("next sticky: 50 in a row, each from the last, never overlap", () => {
  const on = board();
  let from = "s";
  const made: string[] = [];
  for (let press = 0; press < 50; press++) {
    from = addNext(on, from, press % 2 === 0 ? "right" : "below");
    made.push(from);
  }
  assertEquals(new Set(made).size, 50);
  for (const id of made) {
    const block = on.block(id);
    assert(block !== undefined);
    const inside = { x: block.x + 1, y: block.y + 1, w: block.w - 2, h: block.h - 2 };
    assertEquals(on.blocksOverlapping(inside, new Set([id])), [], id);
  }
});

Deno.test("hostile: a block not there, not a sticky, or past the board's edge is refused", () => {
  const missing = assertThrows(() => plan(board(), { from: "gone", direction: "right" }));
  assert(missing instanceof CommandError);
  assertEquals(missing.reason, "missing");
  for (const other of ["n", "f"]) {
    const refused = assertThrows(() => plan(board(), { from: other, direction: "right" }));
    assert(refused instanceof CommandError);
    assertEquals([refused.reason, refused.message], [
      "bad_block",
      "Only sticky notes can add a next sticky",
    ]);
  }
  const edge = Board.create();
  edge.addBlock({ id: "e", kind: "sticky", x: MAX_COORDINATE - 300, y: 0, w: 200, h: 200 });
  edge.commit();
  const past = assertThrows(() => plan(edge, { from: "e", direction: "right" }));
  assert(past instanceof CommandError);
  assertEquals(past.reason, "invalid");
  // Inputs out of shape are refused by the schema before any plan.
  for (
    const input of [
      { from: "s", direction: "left" },
      { from: "s", direction: "Right" },
      { from: "s" },
      { direction: "right" },
      { from: 1, direction: "right" },
      { from: "x".repeat(100_000), direction: "right" },
      { from: "s‮", direction: "right" },
      { from: "<script>", direction: "right" },
      { from: "s", direction: "right", extra: true },
      ...PROTOTYPE_WORDS.map((word) => ({ from: "s", direction: word })),
      ...PROTOTYPE_WORDS.map((word) => ({ from: word, direction: "right" })),
    ]
  ) {
    let refused = false;
    try {
      plan(board(), input);
    } catch (error) {
      refused = error instanceof InputError || error instanceof CommandError;
    }
    assert(refused, JSON.stringify(input).slice(0, 60));
  }
});
