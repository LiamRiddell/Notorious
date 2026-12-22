import { blockDefinition, NEW_FRAME_STYLE, NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  present,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { FIELDS } from "@notorious/commands";
import { CONNECTORS_REGISTRY } from "#connectors-registry";
import { fieldsOf, nullable, optional, ownField, read } from "@notorious/validation";
import type { SceneBlock } from "@notorious/canvas";
import {
  addBlock,
  bendConnector,
  type CommandCall,
  connectBlocks,
  frameAt,
  moveBlocks,
  newItemId,
  reconnectEnd,
  removeBlocks,
  renameBlock,
  reshapeBlocks,
  rotateGroup,
  textEdits,
} from "../module.ts";
import { callInput, placedSize } from "../src/edits.ts";
import { textCallInput } from "./textCalls.ts";

// The connectors plugin's edits too, which the page's line gestures make (ADR-0393).
const registry = CONNECTORS_REGISTRY;

/**
 * Checks every call names a registered edit command and that its input reads, as the board
 * actor will check it.
 */
function assertRunnable(calls: readonly CommandCall[]): void {
  for (const call of calls) {
    const command = registry.edit(call.command);
    assert(command !== undefined, `${call.command} is not an edit command`);
    command.input.read(call.input, "input");
  }
}

const block = (id: string, extra: Partial<SceneBlock> = {}): SceneBlock => ({
  id,
  kind: "note",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
  ...extra,
});

/**
 * Applies text edits to a string the way the board does.
 */
function applyText(text: string, calls: readonly CommandCall[]): string {
  for (const call of calls) {
    const input = textCallInput(call);
    text = call.command === "board.text.delete"
      ? text.slice(0, input.at) + text.slice((input.at ?? 0) + (input.length ?? 0))
      : text.slice(0, input.at) + (input.text ?? "") + text.slice(input.at);
  }
  return text;
}

Deno.test("edits: a new block is centered where asked, inside the frame there", () => {
  const frame = block("f", { kind: "frame", x: 0, y: 0, w: 1_000, h: 1_000 });
  const { id, calls } = addBlock("note", { x: 500, y: 500 }, [frame], "b1");
  assertEquals(id, "b1");
  assertEquals(calls[0]?.input, {
    block: { id: "b1", kind: "note", x: 340, y: 410, w: 320, h: 180, title: "", parent: "f" },
  });
  assertRunnable(calls);
  // A frame placed wholly inside a frame nests in it (#144); one reaching past its edge does not.
  const nested = ownField(addBlock("frame", { x: 500, y: 500 }, [frame]).calls[0]?.input, "block");
  assertEquals(ownField(nested, "parent"), "f", "a frame clicked wholly inside a frame nests");
  const outside = ownField(addBlock("frame", { x: 900, y: 500 }, [frame]).calls[0]?.input, "block");
  assertEquals(ownField(outside, "parent"), undefined, "a frame past the edge stays out");
  assertRunnable(addBlock("sticky", { x: -1e6, y: 1e6 }, []).calls);
});

Deno.test("edits: a drawn box adds its block at that box, its top left where drawn (#58)", () => {
  // A frame is a kind the core keeps whose box is drawn; a shape and a Mermaid diagram are drawn
  // the same way, as their plugins' tests show.
  const drawn = addBlock("frame", { x: 200, y: 200 }, [], "f1", "", undefined, {
    origin: { x: 0, y: 0 },
    width: 200,
    height: 100,
  });
  assertEquals(drawn.calls[0]?.input, {
    block: {
      id: "f1",
      kind: "frame",
      x: 200,
      y: 200,
      w: 200,
      h: 100,
      style: NEW_FRAME_STYLE,
      title: "Frame 1",
    },
  });
  assertRunnable(drawn.calls);
  // A frame drawn narrower than its smallest size is held to it, 80 units.
  const narrow = addBlock("frame", { x: 0, y: 0 }, [], "f2", "", undefined, {
    origin: { x: 0, y: 0 },
    width: 40,
    height: 900,
  });
  assertEquals(ownField(narrow.calls[0]?.input, "block"), {
    id: "f2",
    kind: "frame",
    x: 0,
    y: 0,
    w: 80,
    h: 900,
    style: NEW_FRAME_STYLE,
    title: "Frame 1",
  });
});

Deno.test("edits: the text an add tool's choice gives starts the block, and text given outright wins (#1905)", () => {
  const textOf = (text: string, placement: { text?: string }) => {
    const { calls } = addBlock("note", { x: 0, y: 0 }, [], "n1", text, undefined, placement);
    return ownField(ownField(calls[0]?.input, "block"), "text");
  };
  assertEquals(textOf("", { text: "starter" }), "starter");
  assertEquals(textOf("typed", { text: "starter" }), "typed");
  assertEquals(textOf("", {}), undefined);
  // A frame holds blocks, not text of its own, whatever the tool's choice says.
  const frame = addBlock("frame", { x: 0, y: 0 }, [], "f1", "", undefined, { text: "starter" });
  assertEquals(ownField(ownField(frame.calls[0]?.input, "block"), "text"), undefined);
  assertRunnable(frame.calls);
});

Deno.test("hostile: a drawn size is held to the kind's limits, and one that is no size is the kind's own", async () => {
  // A frame is drawn by a box as a shape is: 720 by 460, and 80 by 80 at the least.
  const frame = present(blockDefinition("frame"), "the frame's definition");
  assertEquals(placedSize(frame, {}), { w: 720, h: 460 });
  assertEquals(placedSize(frame, { width: 100.6, height: 3 }), { w: 101, h: 80 });
  assertEquals(placedSize(frame, { width: 5e9, height: -4 }), { w: 1_000_000, h: 460 });
  await expectPrototypeUntouched(() => {
    for (const value of NUMERIC_EDGES) {
      const size = placedSize(frame, { width: value, height: value });
      assert([size.w, size.h].every(Number.isFinite), String(value));
      const placement = { origin: { x: 0, y: 0 }, width: value, height: value };
      assertRunnable(addBlock("frame", { x: 0, y: 0 }, [], "f1", "", undefined, placement).calls);
    }
  });
});

Deno.test("edits: the innermost frame holds a point", () => {
  const big = block("big", { kind: "frame", w: 1_000, h: 1_000 });
  const small = block("small", { kind: "frame", x: 100, y: 100, w: 200, h: 200 });
  assertEquals(frameAt([big, small], { x: 150, y: 150 }), "small");
  assertEquals(frameAt([big, small], { x: 900, y: 900 }), "big");
  assertEquals(frameAt([big, small], { x: 2_000, y: 0 }), null);
  assertEquals(frameAt([big], { x: 5, y: 5 }, "big"), null);
});

Deno.test("edits: a frame hiding its contents, or inside one, takes nothing dropped on it", () => {
  const big = block("big", { kind: "frame", w: 1_000, h: 1_000 });
  const hidden = block("hidden", {
    kind: "frame",
    x: 100,
    y: 100,
    w: 400,
    h: 400,
    contentHidden: true,
  });
  const inner = block("inner", { kind: "frame", x: 150, y: 150, w: 100, h: 100, parent: "hidden" });
  // The point lands in the outer frame that shows, never under a cover (#128).
  assertEquals(frameAt([big, hidden, inner], { x: 200, y: 200 }), "big");
  assertEquals(frameAt([hidden, inner], { x: 200, y: 200 }), null);
  // A loop in the frames around a frame is walked once.
  const first = block("a", { kind: "frame", w: 50, h: 50, parent: "b" });
  const second = block("b", { kind: "frame", w: 60, h: 60, parent: "a" });
  assertEquals(frameAt([first, second], { x: 10, y: 10 }), "a");
});

Deno.test("edits: a single block dropped into or out of a frame changes its frame too", () => {
  const frame = block("f", { kind: "frame", w: 1_000, h: 1_000 });
  const note = block("n", { x: 2_000, y: 2_000 });
  const into = moveBlocks([{ id: "n", x: 100, y: 100 }], [frame, note]);
  assertEquals(into.map((call) => call.command), ["board.block.move", "board.block.reparent"]);
  assertRunnable(into);
  const inside = block("n", { parent: "f" });
  const out = moveBlocks([{ id: "n", x: 5_000, y: 0 }], [frame, inside]);
  assertEquals(out[1]?.input, { id: "n", parent: null });
  const many = moveBlocks([{ id: "n", x: 1, y: 1 }, { id: "f", x: 2, y: 2 }], [frame, note]);
  assertEquals(many.length, 2, "a card moved together with a frame never joins that frame");
});

Deno.test("edits: typing becomes the smallest delete and insert", () => {
  const cases: [string, string][] = [
    ["2 x 640", "2 x 650"],
    ["hello", "hello world"],
    ["hello world", "world"],
    ["", "new"],
    ["gone", ""],
    ["same", "same"],
    ["a𝒳b", "a𝒴b"],
    ["𝒳𝒳", "𝒳"],
    ["abc", "abXc"],
  ];
  for (const [before, after] of cases) {
    const calls = textEdits("n", before, after);
    assertEquals(applyText(before, calls), after, `${before} to ${after}`);
    assertRunnable(calls);
  }
  assertEquals(textEdits("n", "x", "x"), []);
});

Deno.test("edits: hostile text is carried as text, and refused only past the limits", () => {
  for (
    const text of [
      ...TEXT_EDGES.filter((edge) => !/[\uD800-\uDFFF]/.test(edge)),
      "<script>alert(1)</script>",
    ]
  ) {
    assertRunnable(textEdits("n", "", text));
    assertRunnable(renameBlock("n", "", text.slice(0, 500)));
  }
  for (const word of PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word))) {
    assertRunnable(removeBlocks([word]));
  }
});

Deno.test("edits: renames, removals, connectors and ids", () => {
  assertEquals(renameBlock("n", "a", "a"), []);
  assertRunnable(renameBlock("n", "a", "b"));
  assertRunnable(removeBlocks(["a", "b"]));
  assertRunnable(connectBlocks("a", "b"));
  // A free end is a point, and takes no anchor (ADR-0089).
  assertRunnable(
    connectBlocks("a", { x: -20, y: 40.5 }, "c1", { fromAnchor: "top", toAnchor: "auto" }),
  );
  assertEquals(connectBlocks("a", { x: 1, y: 2 }, "c1", { toAnchor: "auto" })[0]?.input, {
    id: "c1",
    from: "a",
    to: { x: 1, y: 2 },
  });
  assertRunnable(reconnectEnd("c1", "to", "b", "left"));
  assertRunnable(reconnectEnd("c1", "from", { x: 3, y: 4 }, "auto"));
  assertEquals(reconnectEnd("c1", "from", { x: 3, y: 4 }, "auto")[0]?.input, {
    id: "c1",
    end: "from",
    point: { x: 3, y: 4 },
  });
  const ids = new Set(Array.from({ length: 1_000 }, () => newItemId("b")));
  assertEquals(ids.size, 1_000);
  for (const id of ids) assert(/^b[a-z0-9]{12}$/.test(id));
  assertEquals(newItemId("c", () => 0), "caaaaaaaaaaaa");
});

/**
 * The commands a list of calls runs, in order.
 */
const commands = (calls: readonly CommandCall[]) => calls.map((call) => call.command);

/**
 * The reparent calls in a list, as id and new frame.
 */
const reparents = (calls: readonly CommandCall[]) =>
  calls.filter((call) => call.command === "board.block.reparent").map((call) => call.input);

/**
 * Checks the board refuses a call's input, as the board actor would.
 */
function assertRefused(call: CommandCall): void {
  const command = registry.edit(call.command);
  assert(command !== undefined, `${call.command} is not an edit command`);
  assertThrows(() => command.input.read(call.input, "input"));
}

Deno.test("edits: every moved card whose frame stays put joins the frame its middle lands in", () => {
  const left = block("left", { kind: "frame", w: 1_000, h: 1_000 });
  const right = block("right", { kind: "frame", x: 2_000, w: 1_000, h: 1_000 });
  const loose = block("a");
  const framed = block("b", { parent: "left" });
  // A loose card and a card from another frame both land in the right frame.
  const calls = moveBlocks(
    [{ id: "a", x: 2_100, y: 100 }, { id: "b", x: 2_300, y: 300 }],
    [left, right, loose, framed],
  );
  assertEquals(commands(calls), [
    "board.block.move",
    "board.block.move",
    "board.block.reparent",
    "board.block.reparent",
  ]);
  assertEquals(reparents(calls), [{ id: "a", parent: "right" }, { id: "b", parent: "right" }]);
  assertRunnable(calls);
  // A card that stays inside its frame, and cards that leave one or join one.
  const stay = moveBlocks([{ id: "b", x: 500, y: 500 }], [left, right, framed]);
  assertEquals(commands(stay), ["board.block.move"], "a card that stays in its frame keeps it");
  const out = moveBlocks([{ id: "b", x: -5_000, y: 0 }, { id: "a", x: 1, y: 1 }], [
    left,
    right,
    loose,
    framed,
  ]);
  assertEquals(reparents(out), [{ id: "b", parent: null }, { id: "a", parent: "left" }]);
  assertRunnable(out);
});

Deno.test("edits: frames moving along take no cards in; a frame nests only wholly inside", () => {
  const moving = block("moving", { kind: "frame", w: 1_000, h: 1_000 });
  const still = block("still", { kind: "frame", x: 5_000, w: 1_000, h: 1_000 });
  const inMoving = block("inside", { parent: "moving" });
  const loose = block("loose", { x: 3_000 });
  // One frame carries its card onto a frame that stays put, with a loose card along.
  const calls = moveBlocks(
    [
      { id: "moving", x: 5_000, y: 0 },
      { id: "inside", x: 5_100, y: 100 },
      { id: "loose", x: 5_400, y: 400 },
    ],
    [moving, still, inMoving, loose],
  );
  // The frame lands exactly on the one that stayed, edges and all, so it nests in it (#144).
  assertEquals(
    reparents(calls),
    [{ id: "moving", parent: "still" }, { id: "loose", parent: "still" }],
    "the card in the moving frame stays in it; the loose card joins the frame that stayed",
  );
  // A frame dropped partly over a frame stays out of it; one dragged out leaves for the board.
  const onlyFrame = moveBlocks([{ id: "moving", x: 5_100, y: 100 }], [moving, still]);
  assertEquals(commands(onlyFrame), ["board.block.move"], "a frame partly over a frame stays out");
  const framedFrame = block("child", { kind: "frame", parent: "still", w: 10, h: 10 });
  const leaving = moveBlocks([{ id: "child", x: -9_000, y: 0 }], [still, framedFrame]);
  assertEquals(reparents(leaving), [{ id: "child", parent: null }], "a frame dragged out leaves");
  // A frame larger than the one it is dropped on never nests in it.
  const large = block("large", { kind: "frame", w: 2_000, h: 2_000 });
  const over = moveBlocks([{ id: "large", x: 4_500, y: -500 }], [large, still]);
  assertEquals(reparents(over), [], "a frame larger than the target stays out");
  const together = moveBlocks(
    [{ id: "loose", x: 10, y: 10 }, { id: "moving", x: 0, y: 0 }],
    [moving, loose],
  );
  assertEquals(reparents(together), [], "a card moving with a frame does not join that frame");
});

Deno.test("edits: a moved card picks the innermost frame and counts the edge as inside", () => {
  const big = block("big", { kind: "frame", w: 1_000, h: 1_000 });
  const small = block("small", { kind: "frame", x: 100, y: 100, w: 200, h: 200 });
  const note = block("n", { x: 5_000 });
  const inner = moveBlocks([{ id: "n", x: 150, y: 150 }], [big, small, note]);
  assertEquals(reparents(inner), [{ id: "n", parent: "small" }]);
  const edge = moveBlocks([{ id: "n", x: 950, y: -50 }], [big, note]);
  assertEquals(reparents(edge), [{ id: "n", parent: "big" }], "the middle on the edge is inside");
  const past = moveBlocks([{ id: "n", x: 951, y: -50 }], [big, note]);
  assertEquals(reparents(past), [], "one unit past the edge is outside");
});

Deno.test("edits: moves of unknown blocks, empty moves and many moves", () => {
  assertEquals(moveBlocks([], []), []);
  assertEquals(moveBlocks([], [block("n")]), []);
  const unknown = moveBlocks([{ id: "ghost", x: 1, y: 1 }], [block("f", { kind: "frame" })]);
  assertEquals(commands(unknown), ["board.block.move"], "a block not on the board only moves");
  const frames = Array.from(
    { length: 200 },
    (_, index) => block(`f${index}`, { kind: "frame", x: index * 1_000, w: 900, h: 900 }),
  );
  const notes = Array.from({ length: 5_000 }, (_, index) => block(`n${index}`, { y: 5_000 }));
  const moves = notes.map((note, index) => ({ id: note.id, x: (index % 200) * 1_000, y: 0 }));
  const calls = moveBlocks(moves, [...frames, ...notes]);
  assertEquals(calls.length, 10_000);
  assertEquals(reparents(calls)[201], { id: "n201", parent: "f1" });
});

Deno.test("edits: hostile moves never throw, and the board refuses what is out of range", async () => {
  const frame = block("f", { kind: "frame", w: 1_000, h: 1_000 });
  for (const value of NUMERIC_EDGES) {
    const calls = moveBlocks([{ id: "n", x: value, y: value }], [frame, block("n")]);
    const move = present(calls[0], "the move");
    assertEquals(move.input, { id: "n", x: value, y: value });
    if (!Number.isFinite(value) || Math.abs(value) > 1e9) assertRefused(move);
    else assertRunnable(calls);
  }
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const blocks = [block(word, { kind: "frame" }), block(`${word}card`)];
      moveBlocks([{ id: `${word}card`, x: 10, y: 10 }, { id: word, x: 1, y: 1 }], blocks);
      moveBlocks([{ id: word, x: 10, y: 10 }], [block("f", { kind: "frame" }), block(word)]);
    }
  });
  const proto = moveBlocks([{ id: "__proto__", x: 10, y: 10 }], [frame, block("__proto__")]);
  assertEquals(reparents(proto), [{ id: "__proto__", parent: "f" }]);
});

Deno.test("edits: a reshape moves and resizes only what changed", () => {
  const note = block("n", { x: 10, y: 20, w: 100, h: 100 });
  assertEquals(reshapeBlocks([{ id: "n", x: 10, y: 20, w: 100, h: 100 }], [note]), []);
  const grown = reshapeBlocks([{ id: "n", x: 10, y: 20, w: 300, h: 100 }], [note]);
  assertEquals(grown, [{ command: "board.block.resize", input: { id: "n", w: 300, h: 100 } }]);
  const shifted = reshapeBlocks([{ id: "n", x: 0, y: 20, w: 100, h: 100 }], [note]);
  assertEquals(shifted, [{ command: "board.block.move", input: { id: "n", x: 0, y: 20 } }]);
  const both = reshapeBlocks([{ id: "n", x: 0, y: 0, w: 110, h: 120 }], [note]);
  assertEquals(commands(both), ["board.block.move", "board.block.resize"]);
  assertRunnable(both);
  const minusZero = reshapeBlocks([{ id: "n", x: 0, y: 0, w: 1, h: 1 }], [
    block("n", { x: -0, y: -0, w: 1, h: 1 }),
  ]);
  assertEquals(minusZero, [], "minus zero is the same place");
  const unknown = reshapeBlocks([{ id: "ghost", x: 10, y: 20, w: 100, h: 100 }]);
  assertEquals(commands(unknown), ["board.block.move", "board.block.resize"]);
  assertEquals(reshapeBlocks([], [note]), []);
  const several = reshapeBlocks(
    [{ id: "n", x: 10, y: 20, w: 50, h: 100 }, { id: "m", x: 1, y: 1, w: 100, h: 100 }],
    [note, block("m", { x: 0, y: 0 })],
  );
  assertEquals(commands(several), ["board.block.resize", "board.block.move"]);
});

Deno.test("edits: hostile reshapes never throw, and the board refuses impossible sizes", async () => {
  const note = block("n");
  for (const value of NUMERIC_EDGES) {
    const calls = reshapeBlocks([{ id: "n", x: 0, y: 0, w: value, h: value }], [note]);
    assertEquals(calls, [{
      command: "board.block.resize",
      input: { id: "n", w: value, h: value },
    }]);
    if (!(value >= 1 && value <= 1e6)) assertRefused(present(calls[0], "the resize"));
    else assertRunnable(calls);
  }
  const nan = reshapeBlocks([{ id: "n", x: Number.NaN, y: 0, w: 100, h: 100 }], [note]);
  assertEquals(commands(nan), ["board.block.move"], "a place that is not a number is a change");
  assertRefused(present(nan[0], "the move"));
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const calls = reshapeBlocks([{ id: word, x: 1, y: 1, w: 50, h: 50 }], [block(word)]);
      assertEquals(commands(calls), ["board.block.move", "board.block.resize"]);
    }
  });
});

/**
 * The fields a move or a reparent carries, read through the board's own command fields.
 */
const PLACE_CALL_INPUT = fieldsOf({
  id: FIELDS.block,
  x: optional(FIELDS.coordinate),
  y: optional(FIELDS.coordinate),
  parent: optional(nullable(FIELDS.block)),
});

/**
 * Where each moved block ends and the frame it ends in, applying the calls in order as the
 * board does, so a test can check the frame a card ends in still holds its middle.
 */
function settle(
  calls: readonly CommandCall[],
  blocks: readonly SceneBlock[],
): Map<string, SceneBlock> {
  const board = new Map(blocks.map((one) => [one.id, one]));
  for (const call of calls) {
    const input = read(PLACE_CALL_INPUT, call.input, call.command);
    const current = board.get(input.id);
    if (current === undefined) continue;
    if (call.command === "board.block.move") {
      board.set(input.id, { ...current, x: input.x ?? current.x, y: input.y ?? current.y });
    }
    if (call.command === "board.block.reparent") {
      board.set(input.id, { ...current, parent: input.parent ?? null });
    }
  }
  return board;
}

Deno.test("edits: frames inside frames, a card moved between them joins the innermost that stays", () => {
  const outer = block("outer", { kind: "frame", w: 2_000, h: 2_000 });
  const inner = block("inner", { kind: "frame", x: 500, y: 500, w: 400, h: 400 });
  const inOuter = block("a", { x: 100, y: 100, parent: "outer" });
  const inInner = block("b", { x: 600, y: 600, parent: "inner" });
  const blocks = [outer, inner, inOuter, inInner];
  // From the outer frame into the inner one, and from the inner one back out to the outer.
  assertEquals(reparents(moveBlocks([{ id: "a", x: 600, y: 600 }], blocks)), [
    { id: "a", parent: "inner" },
  ]);
  assertEquals(reparents(moveBlocks([{ id: "b", x: 1_500, y: 1_500 }], blocks)), [
    { id: "b", parent: "outer" },
  ]);
  // The inner frame dragged with its card wholly inside the outer one nests in it (#144), and the
  // card keeps the inner frame.
  const carried = moveBlocks(
    [{ id: "inner", x: 1_000, y: 1_000 }, { id: "b", x: 1_100, y: 1_100 }],
    blocks,
  );
  assertEquals(reparents(carried), [{ id: "inner", parent: "outer" }]);
  // A card from the outer frame dragged along with the inner frame joins no moving frame.
  const along = moveBlocks(
    [{ id: "inner", x: 1_000, y: 1_000 }, { id: "a", x: 1_100, y: 1_100 }],
    blocks,
  );
  assertEquals(
    reparents(along),
    [{ id: "inner", parent: "outer" }],
    "the card stays in the outer frame, which still holds its middle",
  );
  // Out of both frames at once.
  const out = settle(moveBlocks([{ id: "b", x: 9_000, y: 9_000 }], blocks), blocks);
  assertEquals(out.get("b")?.parent, null);
});

Deno.test("edits: a frame dropped wholly inside nests in the innermost; dragged out it leaves one level", () => {
  // A chain of three: outer holds middle, which holds inner; small is loose on the board.
  const outer = block("outer", { kind: "frame", w: 3_000, h: 3_000 });
  const middle = block("middle", {
    kind: "frame",
    x: 500,
    y: 500,
    w: 1_500,
    h: 1_500,
    parent: "outer",
  });
  const inner = block("inner", { kind: "frame", x: 700, y: 700, w: 600, h: 600, parent: "middle" });
  const small = block("small", { kind: "frame", x: 5_000, w: 200, h: 200 });
  const blocks = [outer, middle, inner, small];
  assertEquals(reparents(moveBlocks([{ id: "small", x: 800, y: 800 }], blocks)), [
    { id: "small", parent: "inner" },
  ]);
  assertEquals(reparents(moveBlocks([{ id: "small", x: 1_400, y: 1_400 }], blocks)), [
    { id: "small", parent: "middle" },
  ]);
  // The inner frame dragged half out of middle leaves for outer, the next frame holding it.
  assertEquals(reparents(moveBlocks([{ id: "inner", x: 1_700, y: 700 }], blocks)), [
    { id: "inner", parent: "outer" },
  ]);
  // A frame never nests in what it holds, even when that is larger than it.
  const holder = block("holder", { kind: "frame", w: 100, h: 100 });
  const big = block("big", {
    kind: "frame",
    x: -500,
    y: -500,
    w: 2_000,
    h: 2_000,
    parent: "holder",
  });
  assertEquals(reparents(moveBlocks([{ id: "holder", x: 0, y: 0 }], [holder, big])), []);
  // A frame hiding its contents takes no frame dropped in it.
  const hidden = block("hidden", {
    kind: "frame",
    x: 5_000,
    w: 1_000,
    h: 1_000,
    contentHidden: true,
  });
  assertEquals(reparents(moveBlocks([{ id: "small", x: 5_100, y: 100 }], [small, hidden])), []);
});

Deno.test("edits: a nudge across a frame's edge changes the frame, one within it does not", () => {
  const frame = block("f", { kind: "frame", w: 1_000, h: 1_000 });
  // The card's middle sits exactly on the right edge: one unit right leaves, one left stays.
  const card = block("n", { x: 950, y: 100, parent: "f" });
  assertEquals(reparents(moveBlocks([{ id: "n", x: 951, y: 100 }], [frame, card])), [
    { id: "n", parent: null },
  ]);
  assertEquals(reparents(moveBlocks([{ id: "n", x: 949, y: 100 }], [frame, card])), []);
  // A frame nudged with everything it holds changes no card's frame.
  const held = [block("a", { parent: "f" }), block("b", { x: 900, parent: "f" })];
  const nudged = moveBlocks(
    [{ id: "f", x: 10, y: 0 }, { id: "a", x: 10, y: 0 }, { id: "b", x: 910, y: 0 }],
    [frame, ...held],
  );
  assertEquals(commands(nudged), ["board.block.move", "board.block.move", "board.block.move"]);
});

Deno.test("edits: a frame removed mid-drag by someone else leaves no card in it", () => {
  // The card still names its frame, which a remote patch removed while the card was dragged.
  const orphan = block("n", { x: 100, y: 100, parent: "gone" });
  const other = block("other", { kind: "frame", x: 3_000, w: 1_000, h: 1_000 });
  const stay = moveBlocks([{ id: "n", x: 150, y: 150 }], [orphan, other]);
  assertEquals(reparents(stay), [{ id: "n", parent: null }], "a frame not on the board holds none");
  const into = moveBlocks([{ id: "n", x: 3_100, y: 100 }], [orphan, other]);
  assertEquals(reparents(into), [{ id: "n", parent: "other" }]);
  assertRunnable(into);
  // The removed frame was being dragged too: its move names a block that is gone, which the
  // board refuses, so the change is refused whole and the card's frame is not touched.
  const dragged = moveBlocks([{ id: "gone", x: 0, y: 0 }, { id: "n", x: 3_100, y: 100 }], [
    orphan,
    other,
  ]);
  assertEquals(commands(dragged), ["board.block.move", "board.block.move"]);
  // The dragged card itself removed: only the move is sent, and the board refuses it.
  assertEquals(commands(moveBlocks([{ id: "n", x: 3_100, y: 100 }], [other])), [
    "board.block.move",
  ]);
});

Deno.test("edits: frames of negative size, at no number or of endless size", () => {
  const card = block("n", { x: 5_000 });
  // The card's middle lands at (500, 500).
  const moveTo = (frames: readonly SceneBlock[]) =>
    reparents(moveBlocks([{ id: "n", x: 450, y: 450 }], [...frames, card]));
  const negative = block("negative", { kind: "frame", x: 1_000, y: 1_000, w: -1_000, h: -1_000 });
  assertEquals(moveTo([negative]), [], "a frame of negative size holds nothing");
  const nan = block("nan", { kind: "frame", x: Number.NaN, w: 1_000, h: 1_000 });
  assertEquals(moveTo([nan]), [], "a frame at no number holds nothing");
  const endless = block("endless", {
    kind: "frame",
    x: Number.NEGATIVE_INFINITY,
    y: Number.NEGATIVE_INFINITY,
    w: Number.POSITIVE_INFINITY,
    h: Number.POSITIVE_INFINITY,
  });
  const finite = block("finite", { kind: "frame", w: 1_000, h: 1_000 });
  assertEquals(moveTo([endless, finite]), [{ id: "n", parent: "finite" }]);
  assertEquals(moveTo([finite, endless]), [{ id: "n", parent: "finite" }]);
});

Deno.test("edits: a card that names itself as its frame, and ids shaped like prototypes", async () => {
  const frame = block("f", { kind: "frame", w: 1_000, h: 1_000 });
  const self = block("n", { x: 5_000, parent: "n" });
  const calls = moveBlocks([{ id: "n", x: 10, y: 10 }], [frame, self]);
  assertEquals(commands(calls)[0], "board.block.move", "a broken parent never throws");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      // A frame named like a prototype key that is moving, holding a card it carries.
      const moving = block(word, { kind: "frame", w: 1_000, h: 1_000 });
      const held = block("card", { parent: word });
      const still = block("still", { kind: "frame", x: 2_000, w: 1_000, h: 1_000 });
      const carried = moveBlocks(
        [{ id: word, x: 2_000, y: 0 }, { id: "card", x: 2_100, y: 100 }],
        [moving, held, still],
      );
      // The frame lands exactly on the still one and nests; the card it carries stays in it.
      assertEquals(reparents(carried), [{ id: word, parent: "still" }], word);
    }
  });
});

Deno.test({
  name: "edits: one card listed twice in a move ends in the frame of the place it ends at",
  // Regression, now fixed: moveBlocks (packages/app/src/edits.ts:96-106) works out each move's frame from the
  // block's frame before the change, not after the moves listed before it. With one id listed
  // twice, the first move's reparent is kept while the second move puts the card elsewhere:
  // here the card ends at x 5000, far outside frame "f", yet is reparented into "f".

  fn: () => {
    const frame = block("f", { kind: "frame", w: 1_000, h: 1_000 });
    const card = block("n", { x: 2_000, y: 2_000 });
    const blocks = [frame, card];
    const calls = moveBlocks([{ id: "n", x: 100, y: 100 }, { id: "n", x: 5_000, y: 0 }], blocks);
    const settled = present(settle(calls, blocks).get("n"), "the moved card");
    assertEquals(settled.x, 5_000);
    assertEquals(settled.parent, null, "the card's frame holds its middle, or there is none");
  },
});

Deno.test("edits: a reshape of a block removed mid-gesture, a block listed twice, and many", () => {
  // The block went in a remote patch: both calls are sent, and the board refuses the change.
  const gone = reshapeBlocks([{ id: "gone", x: 1, y: 2, w: 30, h: 40 }], [block("other")]);
  assertEquals(commands(gone), ["board.block.move", "board.block.resize"]);
  assertRunnable(gone);
  const note = block("n", { w: 100, h: 100 });
  const twice = reshapeBlocks(
    [{ id: "n", x: 0, y: 0, w: 200, h: 100 }, { id: "n", x: 0, y: 0, w: 100, h: 100 }],
    [note],
  );
  assertEquals(twice, [{ command: "board.block.resize", input: { id: "n", w: 200, h: 100 } }]);
  // A handle pressed and released in place changes nothing.
  assertEquals(reshapeBlocks([{ id: "n", x: 0, y: 0, w: 100, h: 100 }], [note]), []);
  const many = Array.from({ length: 20_000 }, (_, index) => block(`n${index}`));
  const changes = many.map((one, index) => ({
    id: one.id,
    x: 0,
    y: 0,
    w: 100 + (index % 2),
    h: 100,
  }));
  assertEquals(reshapeBlocks(changes, many).length, 10_000);
});

Deno.test("callInput: a plain object's fields as they are, and no fields for anything else", () => {
  const block = { id: "b1", x: 0 };
  assertEquals(callInput({ block }), { block });
  assertEquals(callInput({}), {});
  for (const value of [null, undefined, 7, "block", [], [1, 2], () => {}]) {
    assertEquals(callInput(value), {}, String(typeof value));
  }
  const many = Object.fromEntries(Array.from({ length: 257 }, (_, index) => [`f${index}`, index]));
  assertEquals(callInput(many), {}, "more fields than a command takes");
});

Deno.test("callInput: hostile: no value or inherited key reaches a command or the prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [...VALUE_EDGES, ...TEXT_EDGES]) {
      const fields = callInput(value);
      assertEquals(typeof fields, "object");
    }
    for (const word of PROTOTYPE_WORDS) {
      // An inherited name is kept as an own field or the input is refused whole, never merged.
      const smuggled = JSON.parse(`{"${word}": {"polluted": true}, "block": {}}`);
      const fields = Object.keys(callInput(smuggled));
      assert(fields.length === 0 || fields.length === 2, `${word}: ${fields.join(", ")}`);
      assertEquals(callInput(JSON.parse(`{"__proto__": {"block": {}}}`))["block"], undefined);
    }
  });
});

Deno.test("edits: bendConnector sets the whole list as one runnable call, and an empty list straightens", () => {
  const points = [{ x: 10, y: -4.5 }, { x: 0, y: 3 }];
  assertRunnable(bendConnector("c1", points));
  assertEquals(bendConnector("c1", points), [{
    command: "board.connector.waypoints.set",
    input: { id: "c1", points },
  }]);
  assertRunnable(bendConnector("c1", []));
  assertEquals(bendConnector("c1", [])[0]?.input, { id: "c1", points: [] });
  // The call holds copies, so a list the caller changes later does not change it.
  const call = bendConnector("c1", points);
  points.push({ x: 1, y: 1 });
  const listed = call[0]?.input["points"];
  assert(Array.isArray(listed));
  assertEquals(listed.length, 2);
  // The board refuses what the call cannot carry: 65 points and a point off the board.
  const registryCall = (list: unknown) =>
    registry.edit("board.connector.waypoints.set")?.input.read({ id: "c1", points: list }, "input");
  assertThrows(() => registryCall(Array.from({ length: 65 }, () => ({ x: 0, y: 0 }))));
  assertThrows(() => registryCall([{ x: 1e12, y: 0 }]));
});

Deno.test("edits: rotateGroup moves then turns as one runnable change, one turn call per angle", () => {
  const frame = block("frame", { kind: "frame", x: 0, y: 0, w: 400, h: 400 });
  const inside = block("inside", { kind: "sticky", x: 50, y: 50, parent: "frame" });
  const shapes = [block("s1", { kind: "shape" }), block("s2", { kind: "shape" })];
  const calls = rotateGroup(
    {
      moves: [
        { id: "frame", x: 600, y: 0 },
        { id: "inside", x: 650, y: 50 },
        { id: "s1", x: 10, y: 20 },
      ],
      turns: [{ id: "s1", rotation: 90 }, { id: "s2", rotation: 90 }, { id: "t", rotation: -45 }],
    },
    [frame, inside, ...shapes],
    { keepParents: true },
  ).calls;
  assertEquals(commands(calls), [
    "board.block.move",
    "board.block.move",
    "board.block.move",
    "board.block.rotate",
    "board.block.rotate",
  ]);
  assertEquals(calls[3]?.input, { ids: ["s1", "s2"], rotation: 90 });
  assertEquals(calls[4]?.input, { ids: ["t"], rotation: -45 });
  assertRunnable(calls);
  // A card inside a frame moving along keeps its frame, as a move keeps it.
  const framed = rotateGroup(
    { moves: [{ id: "frame", x: 600, y: 0 }, { id: "inside", x: 650, y: 50 }], turns: [] },
    [frame, inside],
  ).calls;
  assertEquals(reparents(framed), []);
});

Deno.test("edits: hostile rotateGroup: no angle, ids twice, prototype names and many blocks", () => {
  assertEquals(rotateGroup({ moves: [], turns: [] }, []).calls, []);
  const twice = rotateGroup(
    { moves: [], turns: [{ id: "a", rotation: 30 }, { id: "a", rotation: 60 }] },
    [],
  ).calls;
  assertEquals(twice, [{ command: "board.block.rotate", input: { ids: ["a"], rotation: 60 } }]);
  const noAngle = rotateGroup(
    { moves: [], turns: [{ id: "b", rotation: NaN }, { id: "c", rotation: Infinity }] },
    [],
  ).calls;
  assertEquals(noAngle, []);
  const prototypes = rotateGroup(
    { moves: [], turns: ["__proto__", "constructor"].map((id) => ({ id, rotation: 15 })) },
    [],
  ).calls;
  assertEquals(prototypes[0]?.input, { ids: ["__proto__", "constructor"], rotation: 15 });
  assertRunnable(prototypes);
  // 500 blocks turned and moved stay one list of calls, the turns sharing a call per angle.
  const many = rotateGroup(
    {
      moves: Array.from({ length: 500 }, (_, index) => ({ id: `m${index}`, x: index, y: -index })),
      turns: Array.from({ length: 500 }, (_, index) => ({
        id: `m${index}`,
        rotation: index % 2 === 0 ? 90 : -90,
      })),
    },
    [],
    { keepParents: true },
  ).calls;
  assertEquals(many.length, 502);
  assertRunnable(many);
});

Deno.test("edits: a new frame stores its declared white fill, and a style asked for wins (V8, #3492)", () => {
  const added = ownField(addBlock("frame", { x: 400, y: 300 }, [], "f1").calls[0]?.input, "block");
  assertEquals(ownField(added, "style"), NEW_FRAME_STYLE);
  assertEquals(ownField(added, "style"), { fill: "white" });
  const asked = ownField(
    addBlock("frame", { x: 400, y: 300 }, [], "f2", "", undefined, {
      style: { fill: "light_gray" },
    }).calls[0]?.input,
    "block",
  );
  assertEquals(ownField(asked, "style"), { fill: "light_gray" });
  // Another kind is added with no style of its own, and the shared object cannot be changed.
  const note = ownField(addBlock("note", { x: 0, y: 0 }, [], "n1").calls[0]?.input, "block");
  assertEquals(ownField(note, "style"), undefined);
  assert(Object.isFrozen(NEW_FRAME_STYLE));
});

Deno.test("edits: a collapsed frame, or one inside it, takes nothing dropped or added on it (#3511)", () => {
  const big = block("big", { kind: "frame", w: 1_000, h: 1_000 });
  const folded = block("folded", {
    kind: "frame",
    x: 100,
    y: 100,
    w: 400,
    h: 400,
    collapsed: true,
  });
  const inner = block("inner", { kind: "frame", x: 150, y: 150, w: 100, h: 100, parent: "folded" });
  // The point lands in the outer frame that shows, never in the collapsed one or inside it.
  assertEquals(frameAt([big, folded, inner], { x: 200, y: 200 }), "big");
  assertEquals(frameAt([folded, inner], { x: 200, y: 200 }), null);
  // Opened again it takes drops as before.
  assertEquals(frameAt([{ ...folded, collapsed: false }], { x: 200, y: 200 }), "folded");
  // A block dragged onto the collapsed frame joins nothing.
  const small = block("small", { x: 5_000, y: 5_000, w: 50, h: 50 });
  assertEquals(reparents(moveBlocks([{ id: "small", x: 200, y: 200 }], [small, folded])), []);
});
