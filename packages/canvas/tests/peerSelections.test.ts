/**
 * @module
 * Collaborators' selections in their color (#84, ADR-0148): who has something selected, when two
 * lists draw the same, each selection resolved against the board, the rings stacked around a
 * block shared with the person or another collaborator, the box drawn for a large selection, the
 * name pill kept on screen, and what reaches the 2D context. Boundary: an empty selection, a
 * selection wholly off screen, the frame's outline budget. Hostile: prototype words as ids and
 * sessions, a selection that is no list, 10,000 ids, and a rectangle that cannot be measured.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
} from "#test-kit";
import type { Camera, Rect } from "../src/camera.ts";
import {
  drawPeerSelections,
  MAX_PEER_BLOCKS,
  MAX_PEER_OUTLINES,
  MAX_PEER_RINGS,
  MAX_PEER_SELECTION_IDS,
  type OverlayPeerSelection,
  PEER_RING_GAP,
  PEER_SELECTION_ALPHA,
  peerPillRect,
  type PeerSelection,
  type PeerSelectionContext,
  type PeerSelectionInput,
  peerSelectionInput,
  peerSelectionShapes,
  peerSelectionsOf,
  ringRect,
  sameSelections,
} from "../src/peerSelections.ts";

const CAMERA: Camera = { x: 0, y: 0, zoom: 1 };
const VIEW: Rect = { x: 0, y: 0, w: 1_000, h: 800 };
const SCREEN = { width: 1_000, height: 800 };

/**
 * A block `id` at (`x`, `y`), 100 by 50.
 */
function block(id: string, x = 0, y = 0): { id: string; rect: Rect } {
  return { id, rect: { x, y, w: 100, h: 50 } };
}

/**
 * A resolved selection of `blocks` for `session`.
 */
function input(session: string, blocks: readonly { id: string; rect: Rect }[]): PeerSelectionInput {
  const rects = blocks.map((entry) => entry.rect);
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.w));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.h));
  return {
    session,
    label: session,
    color: 0x2563eb,
    blocks,
    bounds: { x: left, y: top, w: right - left, h: bottom - top },
  };
}

Deno.test("peer selections: everyone else with something selected, in presence's order", () => {
  const peers = [
    { session: "me", name: "Me", selection: ["a"] },
    { session: "ayo", name: "Ayo", selection: ["a", "b"] },
    { session: "mira", name: "Mira", selection: [] },
    { session: "agent", name: "Agent" },
    { session: "kai", name: "Kai", selection: ["c"] },
  ];
  assertEquals(peerSelectionsOf(peers, "me"), [
    { session: "ayo", name: "Ayo", selection: ["a", "b"] },
    { session: "kai", name: "Kai", selection: ["c"] },
  ]);
  assertEquals(peerSelectionsOf([], "me"), []);
});

Deno.test("peer selections: two lists draw the same only with the same people and ids in order", () => {
  const ayo: PeerSelection = { session: "ayo", name: "Ayo", selection: ["a", "b"] };
  assert(sameSelections([ayo], [{ ...ayo, selection: ["a", "b"] }]));
  assert(sameSelections([], []));
  assertFalse(sameSelections([ayo], [{ ...ayo, selection: ["b", "a"] }]));
  assertFalse(sameSelections([ayo], [{ ...ayo, selection: ["a"] }]));
  assertFalse(sameSelections([ayo], [{ ...ayo, name: "Ayo B" }]));
  assertFalse(sameSelections([ayo], [{ ...ayo, session: "kai" }]));
  assertFalse(sameSelections([ayo], []));
});

Deno.test("peer selections: a selection is resolved to the blocks drawn, those held left out", () => {
  const rects = new Map([["a", { x: 0, y: 0, w: 10, h: 10 }], ["b", {
    x: 20,
    y: 30,
    w: 10,
    h: 10,
  }]]);
  const peer: PeerSelection = {
    session: "ayo",
    name: "  Ayo  ",
    selection: ["a", "gone", "b", "a", "c"],
  };
  const resolved = peerSelectionInput(peer, 0xdb2777, (id) => rects.get(id), new Set(["c"]));
  assertEquals(
    resolved?.blocks.map((entry) => entry.id),
    ["a", "b"],
    "unknown and repeated ids go",
  );
  assertEquals(resolved?.bounds, { x: 0, y: 0, w: 30, h: 40 });
  assertEquals(resolved?.label, "Ayo");
  assertEquals(resolved?.color, 0xdb2777);
  // Every block held, or none on the board: nothing to draw.
  assertEquals(peerSelectionInput(peer, 0, (id) => rects.get(id), new Set(["a", "b"])), null);
  assertEquals(peerSelectionInput(peer, 0, () => undefined, new Set()), null);
});

Deno.test("peer selections: a ring around each block on screen, stacked past the person's own", () => {
  const [shape] = peerSelectionShapes(
    [input("ayo", [block("a"), block("b", 200)])],
    new Set(),
    VIEW,
  );
  assertEquals(shape?.outlines.map((outline) => outline.ring), [1, 1]);
  assertEquals(shape?.box, null);
  assertEquals(shape?.ring, 1);
  // Selected by the person too, the collaborator's ring moves out past the person's line.
  const [shared] = peerSelectionShapes([input("ayo", [block("a")])], new Set(["a"]), VIEW);
  assertEquals(shared?.outlines.map((outline) => outline.ring), [2]);
  assertEquals(shared?.ring, 2);
});

Deno.test("peer selections: two people on one block stack outward, at most three deep", () => {
  const peers = ["ayo", "mira", "kai", "lee"].map((session) => input(session, [block("a")]));
  const shapes = peerSelectionShapes(peers, new Set(), VIEW);
  assertEquals(shapes.map((shape) => shape.outlines.map((outline) => outline.ring)), [
    [1],
    [2],
    [3],
    [],
  ]);
  assertEquals(shapes.length, 4, "the fourth keeps its name pill");
  assertEquals(MAX_PEER_RINGS, 3);
  const withOwn = peerSelectionShapes(peers.slice(0, 3), new Set(["a"]), VIEW);
  assertEquals(withOwn.map((shape) => shape.outlines.length), [1, 1, 0]);
});

Deno.test("peer selections: boundary: off screen nothing, past the limits one box", () => {
  assertEquals(
    peerSelectionShapes([input("ayo", [block("a", 5_000, 5_000)])], new Set(), VIEW),
    [],
  );
  // On screen in part: only the blocks on screen are outlined.
  const [part] = peerSelectionShapes(
    [input("ayo", [block("a"), block("b", 5_000, 5_000)])],
    new Set(),
    VIEW,
  );
  assertEquals(part?.outlines.length, 1);
  const many = Array.from({ length: MAX_PEER_BLOCKS + 1 }, (_, index) => block(`b${index}`));
  const [large] = peerSelectionShapes([input("agent", many)], new Set(), VIEW);
  assertEquals(large?.outlines, []);
  assertEquals(large?.box, { x: 0, y: 0, w: 100, h: 50 });
  // Past the frame's budget, the next selection is drawn as its box.
  const full = Array.from({ length: MAX_PEER_BLOCKS }, (_, index) => block(`b${index}`, index));
  const peers = Array.from(
    { length: MAX_PEER_OUTLINES / MAX_PEER_BLOCKS + 1 },
    (_, index) =>
      input(`p${index}`, full.map((entry) => ({ ...entry, id: `${index}-${entry.id}` }))),
  );
  const shapes = peerSelectionShapes(peers, new Set(), VIEW);
  const outlined = shapes.reduce((sum, shape) => sum + shape.outlines.length, 0);
  assertEquals(outlined, MAX_PEER_OUTLINES);
  assert(shapes.at(-1)?.box !== null, "the last drawn as its box");
});

Deno.test("peer selections: a ring sits whole pixels out from the edge, a step per ring", () => {
  const rect = { x: 10.4, y: 20.6, w: 100, h: 50 };
  assertEquals(ringRect(rect, 1, CAMERA), {
    x: 10 - PEER_RING_GAP,
    y: 21 - PEER_RING_GAP,
    w: 106,
    h: 56,
  });
  assertEquals(ringRect(rect, 2, { x: 10, y: 20, zoom: 2 }).x, 1 - PEER_RING_GAP * 2);
});

Deno.test("peer selections: the name pill sits above the outermost ring, kept on screen", () => {
  const shape: OverlayPeerSelection = {
    session: "ayo",
    label: "Ayo",
    color: 0x2563eb,
    outlines: [],
    box: null,
    bounds: { x: 100, y: 100, w: 50, h: 50 },
    ring: 2,
  };
  // The chip's width is given whole (its text, padding and any agent mark: `namePillWidth`), and
  // it is `block-chip-height` 20 tall (#1809).
  const pill = peerPillRect(shape, 20, CAMERA, SCREEN);
  assertEquals(pill, { x: 93, y: 72, w: 20, h: 20 });
  // At the top left corner of the screen, and past its right edge, it moves in.
  assertEquals(
    peerPillRect({ ...shape, bounds: { x: -500, y: -500, w: 600, h: 600 } }, 20, CAMERA, SCREEN).x,
    0,
  );
  assertEquals(
    peerPillRect({ ...shape, bounds: { x: 990, y: 0, w: 5, h: 5 } }, 20, CAMERA, SCREEN),
    {
      x: 980,
      y: 0,
      w: 20,
      h: 20,
    },
  );
  for (const value of NUMERIC_EDGES) {
    const odd = peerPillRect(shape, value, CAMERA, SCREEN);
    assert([odd.x, odd.y, odd.w, odd.h].every(Number.isFinite), `${value}: ${JSON.stringify(odd)}`);
  }
});

/**
 * A 2D context that records the calls the selections are drawn with, and each property set.
 */
function recordingContext(): { context: PeerSelectionContext; calls: Call[] } {
  const calls: Call[] = [];
  // Methods record their arguments; the properties the drawing sets record each value set.
  const record = (name: string) => (...values: unknown[]) => {
    calls.push({ name, values });
  };
  const property = (name: string, initial: unknown) => {
    let value = initial;
    return {
      get: () => value,
      set: (next: unknown) => {
        value = next;
        calls.push({ name: `set ${name}`, values: [next] });
      },
    };
  };
  const context: PeerSelectionContext = {
    lineWidth: 1,
    font: "",
    textBaseline: "alphabetic",
    textAlign: "start",
    globalAlpha: 1,
    strokeStyle: "",
    fillStyle: "",
    strokeRect: record("strokeRect"),
    beginPath: record("beginPath"),
    roundRect: record("roundRect"),
    fill: record("fill"),
    fillText: record("fillText"),
    rect: record("rect"),
    arc: record("arc"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    stroke: record("stroke"),
    closePath: record("closePath"),
  };
  // The properties whose values the tests read back, each set through a recording accessor.
  for (const name of ["lineWidth", "globalAlpha", "strokeStyle", "fillStyle"] as const) {
    Object.defineProperty(context, name, property(name, context[name]));
  }
  return { context, calls };
}

/**
 * One call made on the context, or one property set.
 */
interface Call {
  readonly name: string;
  readonly values: readonly unknown[];
}

Deno.test("peer selections: drawn faint in the color, the name at full strength as text", () => {
  const { context, calls } = recordingContext();
  const [shape] = peerSelectionShapes([input("ayo", [block("a", 10, 10)])], new Set(), VIEW);
  assert(shape !== undefined);
  drawPeerSelections(context, [{ ...shape, label: "<img src=x>" }], "sans-serif", CAMERA, SCREEN);
  const names = calls.map((call) => call.name);
  assertEquals(calls.find((call) => call.name === "set globalAlpha")?.values, [
    PEER_SELECTION_ALPHA,
  ]);
  assertEquals(calls.find((call) => call.name === "strokeRect")?.values, [7, 7, 106, 56]);
  assertEquals(calls.find((call) => call.name === "fillText")?.values[0], "<img src=x>");
  assert(names.lastIndexOf("set globalAlpha") < names.indexOf("fillText"), "the pill drawn opaque");
  assertEquals(context.globalAlpha, 1, "the context left opaque");
  calls.length = 0;
  drawPeerSelections(context, [], "sans-serif", CAMERA, SCREEN);
  assertEquals(calls, [], "nothing to draw costs nothing");
});

Deno.test("peer selections: hostile: prototype words, a selection no list, 10,000 ids", async () => {
  await expectPrototypeUntouched(() => {
    const rects = new Map(
      PROTOTYPE_WORDS.map((word, index) => [word, { x: index * 10, y: 0, w: 5, h: 5 }]),
    );
    const peers = peerSelectionsOf(
      PROTOTYPE_WORDS.map((word) => ({
        session: word,
        name: word,
        selection: [...PROTOTYPE_WORDS],
      })),
      "me",
    );
    const inputs = peers.flatMap((peer) =>
      peerSelectionInput(peer, 0, (id) => rects.get(id), new Set()) ?? []
    );
    const shapes = peerSelectionShapes(inputs, new Set(PROTOTYPE_WORDS), VIEW);
    assertEquals(shapes.length, PROTOTYPE_WORDS.length);
  });
  const odd = [{ session: "x", name: "X", selection: "a" }, {
    session: "y",
    name: "Y",
    selection: [1, null, "b"],
  }];
  // A selection from outside is read as presence sends it, whatever it holds.
  assertEquals(peerSelectionsOf(JSON.parse(JSON.stringify(odd)), "me"), [{
    session: "y",
    name: "Y",
    selection: ["b"],
  }]);
  const huge = Array.from({ length: 50_000 }, (_, index) => `b${index}`);
  const [capped] = peerSelectionsOf([{ session: "agent", name: "Agent", selection: huge }], "me");
  assertEquals(capped?.selection.length, MAX_PEER_SELECTION_IDS);
  // A rectangle that cannot be measured is left out.
  const broken = peerSelectionInput(
    { session: "a", name: "A", selection: ["a", "b"] },
    0,
    (id) => id === "a" ? { x: Number.NaN, y: 0, w: 1, h: 1 } : { x: 0, y: 0, w: 1, h: 1 },
    new Set(),
  );
  assertEquals(broken?.blocks.map((entry) => entry.id), ["b"]);
});

Deno.test("peer selections: hostile: 15 people with 500 blocks each cost well under a frame", () => {
  const peers = Array.from({ length: 15 }, (_, person) =>
    input(
      `p${person}`,
      Array.from({ length: MAX_PEER_BLOCKS }, (_, index) =>
        block(`b${person}-${index}`, index % 900, person * 40)),
    ));
  // The first frames warm the code up, as the board's first frames do.
  for (let frame = 0; frame < 50; frame++) peerSelectionShapes(peers, new Set(), VIEW);
  const started = performance.now();
  for (let frame = 0; frame < 200; frame++) peerSelectionShapes(peers, new Set(), VIEW);
  const perFrame = (performance.now() - started) / 200;
  assertFasterThan(perFrame, 0.5, `a frame took ${perFrame} ms`);
});
