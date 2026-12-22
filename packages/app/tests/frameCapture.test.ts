/**
 * @module
 * Frames taking in and letting go of cards (#110): a frame drawn over 0, 1 and 1,000 cards, a
 * card half inside (its middle decides), a card already in a frame the new one covers (the
 * innermost keeps it), a resize shrinking past children, a moved frame, Ctrl at the release
 * keeping every frame, cards held by someone else or locked in place left out by name, and
 * 10,000 cards worked out quickly.
 */
import "#sticky-page";
import { assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { addBlock, framedMove, framedReshape } from "../src/edits.ts";
import { frameCapture, heldOutMessage } from "../src/frameCapture.ts";
import { assertFasterThan } from "#test-kit";

/**
 * A block with its defaults filled in.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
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
    ...fields,
  };
}

/**
 * No one else holds anything.
 */
const NOBODY = () => undefined;

/**
 * The reparents among `calls`, as `id>parent`.
 */
function reparents(
  calls: readonly { command: string; input: Record<string, unknown> }[],
): string[] {
  return calls.filter((call) => call.command === "board.block.reparent").map((call) =>
    `${String(call.input["id"])}>${String(call.input["parent"])}`
  );
}

Deno.test("frame capture: a frame hiding its contents takes in and lets go of nothing", () => {
  const cards = [
    block("in", "sticky", { x: 100, y: 100 }),
    block("held", "sticky", { x: 900, y: 900, parent: "f" }),
  ];
  const frame = { id: "f", kind: "frame", parent: null, contentHidden: true };
  const capture = frameCapture(frame, { x: 0, y: 0, w: 500, h: 500 }, cards, new Set(), NOBODY);
  assertEquals(capture.calls, []);
  const shown = frameCapture(
    { ...frame, contentHidden: false },
    { x: 0, y: 0, w: 500, h: 500 },
    cards,
    new Set(),
    NOBODY,
  );
  assertEquals(reparents(shown.calls), ["in>f", "held>null"]);
});

Deno.test("frame capture: a frame drawn over cards takes in those whose middle it covers", () => {
  // 0 cards: nothing changes; 1 card: it joins; a card half inside joins only by its middle.
  const empty = addBlock("frame", { x: 0, y: 0 }, [], "f", "", undefined, {
    origin: { x: 0, y: 0 },
    width: 500,
    height: 500,
    capture: { heldBy: NOBODY },
  });
  assertEquals(empty.calls.length, 1);
  const cards = [
    block("in", "sticky", { x: 100, y: 100 }),
    block("half", "note", { x: 450, y: 100 }),
    block("out", "note", { x: 470, y: 100 }),
  ];
  const drawn = addBlock("frame", { x: 0, y: 0 }, cards, "f", "", undefined, {
    origin: { x: 0, y: 0 },
    width: 500,
    height: 500,
    capture: { heldBy: NOBODY },
  });
  assertEquals(drawn.calls[0]?.command, "board.block.add");
  assertEquals(reparents(drawn.calls), ["in>f", "half>f"]);
  // Without capture (Ctrl held, or an add from elsewhere) a frame takes in nothing.
  const kept = addBlock("frame", { x: 0, y: 0 }, cards, "f", "", undefined, {
    origin: { x: 0, y: 0 },
    width: 500,
    height: 500,
  });
  assertEquals(kept.calls.length, 1);
});

Deno.test("frame capture: the innermost frame keeps its cards; a frame around joins the new one", () => {
  const blocks = [
    block("outer", "frame", { x: 0, y: 0, w: 2000, h: 2000 }),
    block("inner", "frame", { x: 100, y: 100, w: 400, h: 400, parent: "outer" }),
    block("a", "sticky", { x: 150, y: 150, parent: "inner" }),
    block("b", "sticky", { x: 700, y: 150, parent: "outer" }),
    block("c", "sticky", { x: 900, y: 900 }),
  ];
  // A new frame inside the outer one, over a, b and c: b (whose frame is around it) joins; a stays
  // in the inner frame; c, on the board, joins as well (none is around nothing).
  const frame = block("new", "frame", { x: 0, y: 0, w: 1100, h: 1100, parent: "outer" });
  const capture = frameCapture(frame, frame, [...blocks, frame], new Set(), NOBODY);
  assertEquals(reparents(capture.calls), ["b>new", "c>new"]);
  // A frame never takes in a frame by being drawn over it.
  assertEquals(reparents(capture.calls).some((line) => line.startsWith("inner")), false);
});

Deno.test("frame capture: a resize takes in and lets go, and Ctrl keeps every frame", () => {
  const frame = block("f", "frame", { x: 0, y: 0, w: 1000, h: 1000, parent: "outer" });
  const blocks = [
    block("outer", "frame", { x: -100, y: -100, w: 3000, h: 3000 }),
    frame,
    block("kept", "sticky", { x: 100, y: 100, parent: "f" }),
    block("left", "sticky", { x: 800, y: 800, parent: "f" }),
    block("joins", "sticky", { x: 100, y: 300, parent: "outer" }),
  ];
  const change = { id: "f", x: 0, y: 0, w: 500, h: 500 };
  const framed = framedReshape([change], blocks, { capture: { heldBy: NOBODY } });
  assertEquals(reparents(framed.calls), ["left>outer", "joins>f"]);
  assertEquals(framed.calls[0]?.command, "board.block.resize");
  const kept = framedReshape([change], blocks, { keepParents: true, capture: { heldBy: NOBODY } });
  assertEquals(reparents(kept.calls), []);
  // Without capture a resize changes no frame, as before #110.
  assertEquals(reparents(framedReshape([change], blocks).calls), []);
});

Deno.test("frame capture: a moved frame takes in what it lands on; Ctrl at the release takes nothing", () => {
  const blocks = [
    block("f", "frame", { x: 0, y: 0, w: 400, h: 400 }),
    block("mine", "sticky", { x: 50, y: 50, parent: "f" }),
    block("there", "sticky", { x: 1050, y: 50 }),
  ];
  // The frame and its card move together; the sticky it lands on joins it.
  const moves = [{ id: "f", x: 1000, y: 0 }, { id: "mine", x: 1050, y: 50 }];
  const moved = framedMove(moves, blocks, { capture: { heldBy: NOBODY } });
  assertEquals(reparents(moved.calls), ["there>f"]);
  assertEquals(reparents(framedMove(moves, blocks, { keepParents: true }).calls), []);
  // A card dropped with Ctrl held keeps its frame too.
  const card = framedMove([{ id: "there", x: 100, y: 100 }], blocks, { keepParents: true });
  assertEquals(reparents(card.calls), []);
  assertEquals(reparents(framedMove([{ id: "there", x: 100, y: 100 }], blocks).calls), ["there>f"]);
});

Deno.test("frame capture: cards held by someone else or locked in place stay, named", () => {
  const frame = block("f", "frame", { x: 0, y: 0, w: 1000, h: 1000 });
  const blocks = [
    frame,
    block("held", "sticky", { x: 100, y: 100 }),
    block("locked", "sticky", { x: 300, y: 100, locked: true }),
    block("free", "sticky", { x: 500, y: 100 }),
  ];
  const capture = frameCapture(
    frame,
    frame,
    blocks,
    new Set(),
    (id) => id === "held" ? "Ana" : undefined,
  );
  assertEquals(reparents(capture.calls), ["free>f"]);
  assertEquals([capture.heldBy, capture.lockedStayed], ["Ana", true]);
  assertEquals(heldOutMessage("Ana"), "Held by Ana, so left out of the frame");
});

Deno.test("hostile: a frame box that is no number, or a block that is no frame, takes in nothing", () => {
  const blocks = [block("a", "sticky", { x: 10, y: 10 })];
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const frame = block("f", "frame");
    const rect = { x: value, y: 0, w: 1000, h: 1000 };
    assertEquals(frameCapture(frame, rect, blocks, new Set(), NOBODY).calls, []);
  }
  for (const kind of ["sticky", "__proto__", "hologram"]) {
    const card = block("c", kind, { w: 1000, h: 1000 });
    assertEquals(frameCapture(card, card, blocks, new Set(), NOBODY).calls, []);
  }
});

Deno.test("frame capture: 1,000 and 10,000 cards under a drawn frame are worked out quickly", () => {
  for (const count of [1_000, 10_000]) {
    const blocks = Array.from(
      { length: count },
      (_, index) =>
        block(`s${index}`, "sticky", { x: (index % 100) * 120, y: Math.floor(index / 100) * 120 }),
    );
    const frame = block("f", "frame", { x: -10, y: -10, w: 12_100, h: 12_100 });
    const started = performance.now();
    const capture = frameCapture(frame, frame, [...blocks, frame], new Set(), NOBODY);
    const took = performance.now() - started;
    assertEquals(capture.calls.length, count);
    // Generous for a shared machine: a drawn frame over 10,000 cards plans in well under a frame.
    assertFasterThan(took, 500, `${count} cards: ${took} ms`);
  }
});

Deno.test("frame capture: a group's member keeps its group when the group lands in a frame", () => {
  const blocks = [
    block("f", "frame", { x: 1000, y: 0, w: 600, h: 600 }),
    block("g", "group", { x: 0, y: 0, w: 300, h: 100 }),
    block("a", "sticky", { x: 0, y: 0, parent: "g" }),
    block("b", "sticky", { x: 200, y: 0, parent: "g" }),
  ];
  // The group and its members move together; only the group joins the frame (#188).
  const moves = [
    { id: "g", x: 1050, y: 50 },
    { id: "a", x: 1050, y: 50 },
    { id: "b", x: 1250, y: 50 },
  ];
  const moved = framedMove(moves, blocks, { capture: { heldBy: NOBODY } });
  assertEquals(reparents(moved.calls), ["g>f"]);
});

Deno.test("frame capture: a collapsed frame takes in and lets go of nothing, an open one does (#3511)", () => {
  const cards = [
    block("in", "sticky", { x: 100, y: 100 }),
    block("held", "sticky", { x: 900, y: 900, parent: "f" }),
  ];
  const frame = { id: "f", kind: "frame", parent: null, collapsed: true };
  const rect = { x: 0, y: 0, w: 500, h: 500 };
  assertEquals(frameCapture(frame, rect, cards, new Set(), NOBODY).calls, []);
  const open = frameCapture({ ...frame, collapsed: false }, rect, cards, new Set(), NOBODY);
  assertEquals(reparents(open.calls), ["in>f", "held>null"]);
  // A collapsed frame with a bad rectangle is still a refusal, never a throw.
  assertEquals(
    frameCapture(frame, { x: Number.NaN, y: 0, w: 1, h: 1 }, cards, new Set(), NOBODY).calls,
    [],
  );
});
