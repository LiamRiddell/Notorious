/**
 * @module
 * What the scene shows for the Line tool's hover (ADR-0697), on its layers without a renderer:
 * dots on the block pointed at and on no other, ordinary dots on a mind map node, no copy ghosted
 * at a dot, and no peek of a collapsed card.
 */
import { assertEquals } from "@std/assert";
import { BoardScene } from "../src/scene/boardScene.ts";
import { rulesOf } from "../src/blocks/rules.ts";
import { drawingOf } from "../src/blocks/registry.ts";
import { blockDefinition } from "@notorious/model/blocks";

/**
 * What a test changes of the scene: the tool in hand, the hover, the selection and what holds a
 * block.
 */
interface Setup {
  readonly tool: string;
  readonly hover?: string | null;
  readonly dot?: { readonly block: string; readonly side: string } | null;
  readonly selection?: readonly string[];
  readonly kind?: string;
  readonly locked?: boolean;
  readonly heldBy?: string;
  readonly readOnly?: boolean;
  readonly mapNode?: boolean;
}

/**
 * A scene of two 100 unit blocks, `a` at 0,0 and `b` at 300,0, with only what the dots read.
 */
function sceneOf(setup: Setup): { readonly scene: BoardScene; readonly peeked: unknown[] } {
  const scene: BoardScene = Object.create(BoardScene.prototype);
  const peeked: unknown[] = [];
  const kind = setup.kind ?? "note";
  const left: Record<string, number> = { a: 0, b: 300 };
  // The scene is made without its constructor, which needs a page and a renderer.
  const fields: Record<string, unknown> = {
    internalTool: setup.tool,
    internalEditing: null,
    internalReadOnly: setup.readOnly ?? false,
    internalSelection: setup.selection ?? [],
    internalCamera: { x: 0, y: 0, zoom: 1 },
    internalBlocks: new Map(["a", "b"].map((id) => [id, { kind, collapsed: true, style: {} }])),
    input: { busy: false },
    decorations: { hover: setup.hover ?? null, hoverDot: setup.dot ?? null, gesture: null },
    previewLine: null,
    ghostTimer: null,
    dotSince: null,
    peek: { hover: (id: unknown) => peeked.push(id) },
    rulesOf: () => rulesOf(blockDefinition(kind), drawingOf(kind)),
    locked: () => setup.locked ?? false,
    lockedBy: () => setup.heldBy,
    drawnRect: (id: string) => ({ x: left[id] ?? 0, y: 0, w: 100, h: 100 }),
    rotationOf: () => 0,
    dotRoom: () => [0, 0],
    isMapNode: () => setup.mapNode ?? false,
    schedule: () => {},
  };
  for (const [name, value] of Object.entries(fields)) {
    Object.defineProperty(scene, name, { value, writable: true, configurable: true });
  }
  return { scene, peeked };
}

/**
 * What one of the scene's own methods answers, called as the layers above it call it.
 */
function ask(scene: BoardScene, method: string, ...values: unknown[]): unknown {
  const found: unknown = Reflect.get(scene, method);
  return typeof found === "function" ? Reflect.apply(found, scene, values) : undefined;
}

Deno.test("line tool dots: the block pointed at shows them, the one selected does not", () => {
  const { scene } = sceneOf({ tool: "connect", hover: "a", selection: ["b"] });
  assertEquals(ask(scene, "dottedBlocks"), ["a"]);
  assertEquals(ask(scene, "dots"), [
    { x: 50, y: -20 },
    { x: 120, y: 50 },
    { x: 50, y: 120 },
    { x: -20, y: 50 },
  ]);
  const { scene: away } = sceneOf({ tool: "connect", selection: ["b"] });
  assertEquals(ask(away, "dottedBlocks"), []);
  // The select tool still shows both, and any other tool none.
  const { scene: select } = sceneOf({ tool: "select", hover: "a", selection: ["b"] });
  assertEquals(ask(select, "dottedBlocks"), ["a", "b"]);
  const { scene: sticky } = sceneOf({ tool: "sticky", hover: "a" });
  assertEquals(ask(sticky, "dottedBlocks"), []);
});

Deno.test("line tool dots: a kind that shows them only when selected shows them when pointed at", () => {
  // A frame and a sticky keep a resting pointer's hover clean, which is the select tool's matter.
  const { scene } = sceneOf({ tool: "connect", hover: "a", kind: "frame" });
  assertEquals(ask(scene, "dottedBlocks"), ["a"]);
  const { scene: select } = sceneOf({ tool: "select", hover: "a", kind: "frame" });
  assertEquals(ask(select, "dottedBlocks"), []);
  // A group shows none with either tool.
  const { scene: group } = sceneOf({ tool: "connect", hover: "a", kind: "group" });
  assertEquals(ask(group, "dottedBlocks"), []);
});

Deno.test("line tool dots: none on a block locked, held or on a read-only board", () => {
  for (const held of [{ locked: true }, { heldBy: "Sam" }, { readOnly: true }]) {
    const { scene } = sceneOf({ tool: "connect", hover: "a", ...held });
    assertEquals(ask(scene, "dots"), [], JSON.stringify(held));
  }
});

Deno.test("line tool dots: near a block is on it and out to its dots, near a frame only outside it", () => {
  const near = (setup: Partial<Setup>, x: number, y = 50) =>
    ask(sceneOf({ tool: "connect", ...setup }).scene, "nearDots", "a", { x, y });
  assertEquals([near({}, 50), near({}, 110), near({}, 120), near({}, 160)], [
    true,
    true,
    true,
    false,
  ]);
  // The empty middle of a frame is board: the dots go there, whichever way the pointer came.
  const frame = { kind: "frame" };
  assertEquals([near(frame, 50), near(frame, 110), near(frame, 120)], [false, true, true]);
});

Deno.test("line tool dots: a block that shows none has none to be near", () => {
  for (const held of [{ locked: true }, { heldBy: "Sam" }, { kind: "group" }]) {
    const { scene } = sceneOf({ tool: "connect", hover: "a", ...held });
    assertEquals(ask(scene, "nearDots", "a", { x: 110, y: 50 }), false, JSON.stringify(held));
  }
  const { scene } = sceneOf({ tool: "connect" });
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertEquals(ask(scene, "nearDots", "a", { x: value, y: 50 }), false, String(value));
  }
});

Deno.test("line tool dots: a mind map node shows ordinary dots, plus circles only when selecting", () => {
  const count = (tool: string, pluses: boolean) => {
    const answer = ask(sceneOf({ tool, hover: "a", mapNode: true }).scene, "dots", pluses);
    return Array.isArray(answer) ? answer.length : -1;
  };
  assertEquals([count("connect", false), count("connect", true)], [4, 0]);
  assertEquals([count("select", false), count("select", true)], [0, 4]);
});

Deno.test("line tool dots: resting on a dot ghosts no copy", () => {
  const dot = { block: "a", side: "right" };
  const { scene } = sceneOf({ tool: "connect", hover: "a", dot });
  assertEquals(ask(scene, "ghost"), null);
  // No wait was begun, so none ends in a ghost.
  assertEquals([Reflect.get(scene, "dotSince"), Reflect.get(scene, "ghostTimer")], [null, null]);
});

Deno.test("line tool dots: pointing at a collapsed card opens no peek", () => {
  const over = (tool: string) => {
    const { scene, peeked } = sceneOf({ tool, hover: "a" });
    ask(scene, "peekHover", Reflect.get(scene, "decorations"));
    return peeked;
  };
  assertEquals(over("connect"), [null]);
  assertEquals(over("select"), ["a"]);
});
