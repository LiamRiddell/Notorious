/**
 * @module
 * A collaborator's or an agent's selection follows a block's true edge (#1825, ADR-0689): the edge
 * is carried from the resolved selection to the outline, traced a step of the gap outside it, and
 * the scene hands the overlay the same kept ring its own selection line follows. Boundary: a block
 * too small on screen, a block smaller than twice its offset, the frame's points of rings, a turned
 * block, a group. Hostile: an edge of too few points, of numbers that are not finite, and a
 * camera that cannot be measured, each of which keeps the box and never throws.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES } from "#test-kit";
import type { OutlineRing } from "../src/blocks/drawing.ts";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import type { Camera, Rect } from "../src/camera.ts";
import { OutlineRings, RING_POINT_BUDGET } from "../src/outlineRing.ts";
import {
  drawPeerSelections,
  type OverlayPeerSelection,
  PEER_RING_GAP,
  type PeerSelectionContext,
  peerSelectionInput,
  peerSelectionShapes,
} from "../src/peerSelections.ts";
import { BoardScene } from "../src/scene/boardScene.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

const CAMERA: Camera = { x: 0, y: 0, zoom: 1 };
const VIEW: Rect = { x: 0, y: 0, w: 1_000, h: 800 };
const SCREEN = { width: 1_000, height: 800 };
const BOX: Rect = { x: 10, y: 10, w: 100, h: 100 };

/**
 * A rhombus in a block 100 by 100, clockwise from its top point.
 */
const DIAMOND: OutlineRing = { points: [50, 0, 100, 50, 50, 100, 0, 50], thin: false };

/**
 * One call made on the context.
 */
type Call = readonly [string, ...number[]];

/**
 * A context that records the lines it is asked to draw.
 */
function recorder(): { context: PeerSelectionContext; calls: Call[] } {
  const calls: Call[] = [];
  const record = (name: string) => (...values: number[]) => {
    calls.push([name, ...values]);
  };
  // The name pill is drawn with these; no test here looks at it.
  const quiet = () => {};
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
    closePath: record("closePath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    stroke: () => {
      calls.push(["stroke"]);
    },
    roundRect: quiet,
    fill: quiet,
    fillText: quiet,
    rect: quiet,
    arc: quiet,
  };
  return { context, calls };
}

/**
 * How many calls named `name` were made.
 */
function count(calls: readonly Call[], name: string): number {
  return calls.filter((call) => call[0] === name).length;
}

/**
 * One collaborator's selection of one block at `rect`, `step` steps out, with `edge` if given.
 */
function selectionOf(rect: Rect, edge: OutlineRing | undefined, step = 1): OverlayPeerSelection {
  return {
    session: "ayo",
    label: "Ayo",
    color: 0x2563eb,
    outlines: [edge === undefined ? { rect, ring: step } : { rect, ring: step, edge }],
    box: null,
    bounds: rect,
    ring: step,
  };
}

/**
 * The calls drawing `shapes` under `camera` makes.
 */
function drawn(shapes: readonly OverlayPeerSelection[], camera: Camera = CAMERA): Call[] {
  const { context, calls } = recorder();
  drawPeerSelections(context, shapes, "sans-serif", camera, SCREEN);
  return calls;
}

Deno.test("peer edge: a resolved block carries its edge to its outline, a block with none carries none", () => {
  const rects = new Map([["star", BOX], ["card", { ...BOX, x: 300 }]]);
  const asked: string[] = [];
  const input = peerSelectionInput(
    { session: "ayo", name: "Ayo", selection: ["star", "card", "gone"] },
    0x2563eb,
    (id) => rects.get(id),
    new Set(),
    (id) => (asked.push(id), id === "star" ? DIAMOND : undefined),
  );
  assert(input !== null);
  assert(input.blocks[0]?.edge === DIAMOND, "the same kept ring, not a copy");
  assertEquals("edge" in (input.blocks[1] ?? {}), false);
  assertEquals(asked, ["star", "card"], "a block that is gone is never asked for its edge");
  const [shape] = peerSelectionShapes([input], new Set(), VIEW);
  assert(shape?.outlines[0]?.edge === DIAMOND);
  assertEquals("edge" in (shape.outlines[1] ?? {}), false);
});

Deno.test("peer edge: an outline with an edge is traced along it a step of the gap out, not as a box", () => {
  const calls = drawn([selectionOf(BOX, DIAMOND)]);
  assertEquals(count(calls, "strokeRect"), 0);
  assertEquals(count(calls, "lineTo"), 3);
  assertEquals(count(calls, "closePath"), 1);
  assertEquals(count(calls, "stroke"), 1);
  // The top point sits the gap outside both of its edges: the gap over the cosine of 45 degrees up.
  const top = calls.find((call) => call[0] === "moveTo");
  assertAlmostEquals(top?.[1] ?? Number.NaN, 60, 1e-9);
  assertAlmostEquals(top?.[2] ?? Number.NaN, 10 - PEER_RING_GAP * Math.SQRT2, 1e-9);
});

Deno.test("peer edge: each step outward is another gap, so stacked people stay apart", () => {
  const tops = [1, 2, 3].map((step) => {
    const top = drawn([selectionOf(BOX, DIAMOND, step)]).find((call) => call[0] === "moveTo");
    return top?.[2] ?? Number.NaN;
  });
  assertAlmostEquals((tops[0] ?? 0) - (tops[1] ?? 0), PEER_RING_GAP * Math.SQRT2, 1e-9);
  assertAlmostEquals((tops[1] ?? 0) - (tops[2] ?? 0), PEER_RING_GAP * Math.SQRT2, 1e-9);
});

Deno.test("peer edge: an outline with no edge keeps its box, beside one that has an edge", () => {
  const calls = drawn([selectionOf({ ...BOX, x: 300 }, undefined), selectionOf(BOX, DIAMOND)]);
  assertEquals(calls.filter((call) => call[0] === "strokeRect"), [[
    "strokeRect",
    297,
    7,
    106,
    106,
  ]]);
  assertEquals(count(calls, "closePath"), 1);
});

Deno.test("peer edge: boundary: under 12 pixels on screen, or under twice its offset, it is its box", () => {
  // 100 units at 11% is 11 pixels: under the size a ring shows at.
  const far = drawn([selectionOf(BOX, DIAMOND)], { x: 0, y: 0, zoom: 0.11 });
  assertEquals([count(far, "strokeRect"), count(far, "closePath")], [1, 0]);
  // 100 units at 12% is 12 pixels: at the size, and over twice the 3 pixel offset.
  const near = drawn([selectionOf(BOX, DIAMOND)], { x: 0, y: 0, zoom: 0.12 });
  assertEquals([count(near, "strokeRect"), count(near, "closePath")], [0, 1]);
  // Three steps out is 9 pixels: a block 14 pixels across would fold over itself, 18 does not.
  const folded = drawn([selectionOf(BOX, DIAMOND, 3)], { x: 0, y: 0, zoom: 0.14 });
  assertEquals([count(folded, "strokeRect"), count(folded, "closePath")], [1, 0]);
  const clear = drawn([selectionOf(BOX, DIAMOND, 3)], { x: 0, y: 0, zoom: 0.18 });
  assertEquals([count(clear, "strokeRect"), count(clear, "closePath")], [0, 1]);
});

Deno.test("peer edge: boundary: the first edges use the frame's points and the rest are boxes, none left out", () => {
  const fat: OutlineRing = {
    points: Array.from({ length: (RING_POINT_BUDGET / 4 + 1) * 2 }, (_, at) => at % 100),
    thin: false,
  };
  const shapes = Array.from({ length: 5 }, (_, at) => selectionOf({ ...BOX, x: at * 150 }, fat));
  const calls = drawn(shapes);
  // Three whole edges fit under the budget, the other two are boxes.
  assertEquals([count(calls, "closePath"), count(calls, "strokeRect")], [3, 2]);
  // An edge alone past the whole budget is a box.
  const huge: OutlineRing = {
    points: Array.from({ length: (RING_POINT_BUDGET + 1) * 2 }, (_, at) => at % 100),
    thin: false,
  };
  const alone = drawn([selectionOf(BOX, huge)]);
  assertEquals([count(alone, "closePath"), count(alone, "strokeRect")], [0, 1]);
  // The next frame starts with its points again.
  assertEquals(count(drawn([selectionOf(BOX, DIAMOND)]), "closePath"), 1);
});

Deno.test("hostile: an edge of too few points or of numbers that are not finite is drawn as its box", () => {
  const edges: OutlineRing[] = [
    { points: [], thin: false },
    { points: [1, 2, 3, 4], thin: false },
    ...NUMERIC_EDGES.filter((value) => !Number.isFinite(value)).map((value) => ({
      points: [50, 0, 100, value, 50, 100, 0, 50],
      thin: false,
    })),
  ];
  assert(edges.length > 2, "the edges hold a number that is not finite");
  for (const edge of edges) {
    const calls = drawn([selectionOf(BOX, edge)]);
    assertEquals([count(calls, "strokeRect"), count(calls, "closePath")], [1, 0]);
    assertEquals(count(calls, "moveTo") + count(calls, "lineTo"), 0, "no line to a bad point");
  }
});

Deno.test("hostile: a camera that cannot be measured draws no line to a point that is not a number", () => {
  for (const value of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    for (const camera of [{ x: value, y: 0, zoom: 1 }, { x: 0, y: 0, zoom: value }]) {
      const calls = drawn([selectionOf(BOX, DIAMOND)], camera);
      for (const call of calls) {
        if (call[0] !== "moveTo" && call[0] !== "lineTo") continue;
        assert(call.slice(1).every((part) => Number.isFinite(part)), `${call.join(" ")}`);
      }
    }
  }
});

Deno.test("hostile: 2,000 outlined stars a frame cost well under a frame, and only so many are traced", () => {
  // Ten corners, five out and five in, each an x and a y.
  const star: OutlineRing = {
    points: Array.from({ length: 20 }, (_, at) => {
      const angle = (Math.floor(at / 2) / 10) * Math.PI * 2;
      const reach = Math.floor(at / 2) % 2 === 0 ? 50 : 20;
      return 50 + reach * (at % 2 === 0 ? Math.cos(angle) : Math.sin(angle));
    }),
    thin: false,
  };
  const shapes = Array.from(
    { length: 2_000 },
    (_, at) => selectionOf({ ...BOX, x: (at % 40) * 20, y: Math.floor(at / 40) * 15 }, star),
  );
  const calls = drawn(shapes);
  assertEquals(count(calls, "closePath"), RING_POINT_BUDGET / 10, "the budget in ten point stars");
  assertEquals(count(calls, "closePath") + count(calls, "strokeRect"), 2_000, "every one drawn");
  // Twenty frames warm the code up, then fifty are timed.
  const { context } = recorder();
  for (let frame = 0; frame < 20; frame++) {
    drawPeerSelections(context, shapes, "sans-serif", CAMERA, SCREEN);
  }
  const started = performance.now();
  for (let frame = 0; frame < 50; frame++) {
    drawPeerSelections(context, shapes, "sans-serif", CAMERA, SCREEN);
  }
  const perFrame = (performance.now() - started) / 50;
  assertFasterThan(perFrame, 4, `a frame took ${perFrame} ms`);
});

/**
 * A star block as the scene keeps it.
 */
function star(id: string, rotation?: number): SceneBlock {
  const block: SceneBlock = {
    id,
    kind: "shape",
    x: 10,
    y: 10,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: { shape: "star" },
    z: "",
    locked: false,
    lockedBy: null,
  };
  return rotation === undefined ? block : { ...block, rotation };
}

/**
 * A scene without its renderer holding `blocks`, of which `groups` gather others, with an agent
 * that has all of them selected. Its kinds' drawing answers DIAMOND as every block's edge.
 */
function sceneWith(blocks: readonly SceneBlock[], groups: readonly string[] = []): BoardScene {
  const scene: BoardScene = Object.create(BoardScene.prototype);
  const kept = new Map(blocks.map((block) => [block.id, block]));
  // Only the fields and reads the selections go through; the renderer is never made.
  const fields: Record<string, unknown> = {
    internalBlocks: kept,
    internalConcealed: new Set(),
    internalSelection: [],
    internalTheme: FALLBACK_THEME,
    styled: new Map(),
    shownStyled: new Map(),
    turning: new Map(),
    rings: new OutlineRings(),
    locks: [],
    session: "me",
    version: 1,
    preview: null,
    pending: new Map(),
    peerSelectionCache: null,
    peerSelections: [{
      session: "agent",
      name: "Agent",
      selection: blocks.map((block) => block.id),
      agent: true,
    }],
    drawnRect: (id: string) => {
      const block = kept.get(id);
      return block === undefined ? undefined : { x: block.x, y: block.y, w: block.w, h: block.h };
    },
    rulesOf: (id: string) => ({ gathers: groups.includes(id) }),
    moduleOf: () => ({ drawing: { outlineRing: () => DIAMOND } }),
  };
  for (const [name, value] of Object.entries(fields)) Reflect.set(scene, name, value);
  return scene;
}

/**
 * The collaborators' selections `scene` hands its overlay for the board on screen.
 */
function handed(scene: BoardScene): readonly OverlayPeerSelection[] {
  const read: unknown = Reflect.get(scene, "overlayPeerSelections");
  assert(typeof read === "function");
  return read.call(scene, VIEW);
}

Deno.test("scene: an agent's selection of a star reaches the overlay with the star's kept edge and is traced", () => {
  const scene = sceneWith([star("a")]);
  const shapes = handed(scene);
  assertEquals(shapes.length, 1);
  assertEquals(shapes[0]?.agent, true);
  assert(shapes[0]?.outlines[0]?.edge === DIAMOND, "the ring the person's own line follows");
  const calls = drawn(shapes);
  assertEquals([count(calls, "strokeRect"), count(calls, "closePath")], [0, 1]);
  // The frame after gets the same objects back: nothing is made again while the board stands still.
  assert(handed(scene)[0]?.outlines[0]?.edge === DIAMOND);
  const rings: unknown = Reflect.get(scene, "rings");
  assert(rings instanceof OutlineRings);
  assertEquals(rings.made, 1);
});

Deno.test("scene: a turned star and a group are handed over without an edge and drawn as their boxes", () => {
  const turned = sceneWith([star("a", 45)]);
  assertEquals("edge" in (handed(turned)[0]?.outlines[0] ?? {}), false);
  const calls = drawn(handed(turned));
  assertEquals([count(calls, "strokeRect"), count(calls, "closePath")], [1, 0]);
  const grouped = sceneWith([star("g")], ["g"]);
  assertEquals("edge" in (handed(grouped)[0]?.outlines[0] ?? {}), false);
  assertEquals(count(drawn(handed(grouped)), "strokeRect"), 1);
});

Deno.test("scene: a star resized by someone else is handed over with a new edge at its new size", () => {
  const scene = sceneWith([star("a")]);
  const sized: OutlineRing[] = [];
  Reflect.set(scene, "moduleOf", () => ({
    drawing: {
      outlineRing: (block: SceneBlock): OutlineRing => {
        const ring = { points: [0, 0, block.w, 0, block.w, block.h], thin: false };
        sized.push(ring);
        return ring;
      },
    },
  }));
  assert(handed(scene)[0]?.outlines[0]?.edge === sized[0]);
  // The change arrives: the block is a new object at a new size, and the board's version moves.
  const blocks: unknown = Reflect.get(scene, "internalBlocks");
  assert(blocks instanceof Map);
  blocks.set("a", { ...star("a"), w: 300 });
  Reflect.set(scene, "version", 2);
  const edge = handed(scene)[0]?.outlines[0]?.edge;
  assert(edge !== undefined && edge === sized[1]);
  assertEquals(Math.max(...edge.points), 300);
});
