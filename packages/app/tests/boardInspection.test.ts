/**
 * @module
 * Tests for the board's inspection (`boardInspection.ts`): what is at a place, where an item is,
 * how the camera and the canvas's place in the window move the answer, and what is refused: a
 * hostile id, an oversized id, a request of the wrong shape, an item that is gone, a place off the
 * canvas, and a second board that must not overwrite the first one's answer.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { Rect, SceneBlock } from "@notorious/canvas";
import {
  BOARD_INSPECT_EVENT,
  BOARD_MOVED_EVENT,
  BoardInspector,
  inspectBoard,
  INSPECTION_ID_LIMIT,
  INSPECTION_TEXT_LIMIT,
  type InspectionHost,
  type InspectionScene,
} from "../src/boardInspection.ts";

const HOST: InspectionHost = { boardId: "board1", left: 100, top: 50, width: 800, height: 600 };

/**
 * A block with only the fields the inspection reads.
 */
function block(id: string, extra: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "stickyNote",
    x: 10,
    y: 20,
    w: 200,
    h: 100,
    title: "",
    text: "Hello",
    parent: null,
    collapsed: false,
    locked: false,
    z: "",
    lockedBy: null,
    style: {},
    ...extra,
  };
}

/**
 * A scene stand-in holding blocks in a map, so a prototype word is only a key.
 */
function sceneOf(
  blocks: readonly SceneBlock[],
  camera = { x: 0, y: 0, zoom: 1 },
): InspectionScene {
  const byId = new Map(blocks.map((each) => [each.id, each]));
  const within = (area: Rect, point: { x: number; y: number }) =>
    point.x >= area.x && point.x <= area.x + area.w && point.y >= area.y &&
    point.y <= area.y + area.h;
  return {
    camera,
    block: (id) => byId.get(id),
    // The board point under a canvas point: the camera's offset and zoom undone.
    blockAt: (screen) => {
      const point = { x: screen.x / camera.zoom + camera.x, y: screen.y / camera.zoom + camera.y };
      return blocks.find((each) => within({ x: each.x, y: each.y, w: each.w, h: each.h }, point))
        ?.id;
    },
  };
}

Deno.test("inspect: the item at a place is the block drawn there, with its boxes on the board and the screen", () => {
  const scene = sceneOf([block("b1")], { x: 5, y: 10, zoom: 2 });
  // Window point (100 + 40, 50 + 60) is canvas point (40, 60): board (25, 40), inside the block.
  const item = inspectBoard(scene, HOST, { at: { x: 140, y: 110 } });
  assert(item !== null);
  assertEquals(item.id, "b1");
  assertEquals(item.type, "stickyNote");
  assertEquals(item.boardId, "board1");
  assertEquals(item.board, { x: 10, y: 20, width: 200, height: 100 });
  // Board (10, 20) is canvas ((10-5)*2, (20-10)*2) = (10, 20), and the canvas starts at (100, 50).
  assertEquals(item.screen, { x: 110, y: 70, width: 400, height: 200 });
  assertEquals(item.zoom, 2);
  assertEquals(item.visible, true);
  assertEquals(item.text, "Hello");
});

Deno.test("inspect: an item scrolled off the canvas answers by id and says it is not visible", () => {
  const scene = sceneOf([block("b1")], { x: 5000, y: 0, zoom: 1 });
  const item = inspectBoard(scene, HOST, { id: "b1" });
  assert(item !== null);
  assertEquals(item.visible, false);
});

Deno.test("inspect: nothing there, off the canvas, a deleted item and a non-finite place all answer null", () => {
  const scene = sceneOf([block("b1")]);
  assertEquals(inspectBoard(scene, HOST, { at: { x: 100 + 700, y: 50 + 500 } }), null);
  assertEquals(inspectBoard(scene, HOST, { at: { x: 10, y: 10 } }), null, "left of the canvas");
  assertEquals(inspectBoard(scene, HOST, { at: { x: 100 + 801, y: 100 } }), null, "past its end");
  // An item deleted between the pick and the pin pass is gone, not an error.
  assertEquals(inspectBoard(sceneOf([]), HOST, { id: "b1" }), null);
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge) && Math.abs(edge) <= 100_000) continue;
    assertEquals(inspectBoard(scene, HOST, { at: { x: edge, y: 100 } }), null, `x ${edge}`);
  }
});

Deno.test("inspect: a hostile id is a map key, never a property, and an oversized or odd one is refused", () => {
  const scene = sceneOf([block("b1")]);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(inspectBoard(scene, HOST, { id: word }), null, word);
  }
  // A block that really has a prototype word as its id is found as any other.
  assertEquals(
    inspectBoard(sceneOf([block("__proto__")]), HOST, { id: "__proto__" })?.id,
    "__proto__",
  );
  assertEquals(inspectBoard(scene, HOST, { id: "b".repeat(INSPECTION_ID_LIMIT + 1) }), null);
  assertEquals(inspectBoard(scene, HOST, { id: "x".repeat(1_000_000) }), null);
  for (const text of TEXT_EDGES) {
    if (text === "") assertEquals(inspectBoard(scene, HOST, { id: text }), null);
    else assertEquals(inspectBoard(scene, HOST, { id: text }), null, JSON.stringify(text));
  }
});

Deno.test("inspect: a request of the wrong shape is refused whole", () => {
  const scene = sceneOf([block("b1")]);
  for (
    const request of [
      null,
      undefined,
      "b1",
      7,
      [],
      {},
      { id: 7 },
      { id: ["b1"] },
      { at: 5 },
      { at: { x: "1", y: 2 } },
      { at: { x: 1 } },
      { at: { x: 150, y: 90, z: 1 } },
      { id: "b1", at: "no" },
    ]
  ) {
    assertEquals(inspectBoard(scene, HOST, request), null, JSON.stringify(request));
  }
  // A request that also carries the answer's place, as the event's detail does, still reads.
  assertEquals(inspectBoard(scene, HOST, { id: "b1", answer: null })?.id, "b1");
});

Deno.test("inspect: the title and text are cut to the answer's limit without splitting a pair", () => {
  const long = "a".repeat(INSPECTION_TEXT_LIMIT - 2) + "\u{1F600}".repeat(3);
  const scene = sceneOf([block("b1", { text: long, title: `  one\n\ttwo  ` })]);
  const item = inspectBoard(scene, HOST, { id: "b1" });
  assert(item !== null);
  assert(item.text.length <= INSPECTION_TEXT_LIMIT);
  assert(item.text.endsWith("…"));
  assert(!/[\ud800-\udbff]…$/.test(item.text), "no lone high surrogate before the ellipsis");
  assertEquals(item.title, "one two", "white space is collapsed");
});

/**
 * The kind of an answer the inspector put in an event's detail, or null when it holds none.
 */
function kindOf(answer: unknown): unknown {
  return typeof answer === "object" && answer !== null ? Reflect.get(answer, "type") : null;
}

Deno.test("inspector: the event is answered while the board is open, never after stop, and a second board does not overwrite", () => {
  const target = new EventTarget();
  // Both boards hold a block "b1", of different kinds, so which one answered can be told.
  const first = new BoardInspector(target, () => sceneOf([block("b1")]), () => HOST);
  const second = new BoardInspector(
    target,
    () => sceneOf([block("b1", { kind: "frame" })]),
    () => HOST,
  );
  const ask = () => {
    const holder: { id: string; answer: unknown } = { id: "b1", answer: null };
    target.dispatchEvent(new CustomEvent(BOARD_INSPECT_EVENT, { detail: holder }));
    return holder.answer;
  };
  assertEquals(ask(), null, "not listening yet");
  first.start();
  first.start();
  second.start();
  assertEquals(kindOf(ask()), "stickyNote", "the first board's answer stands");
  first.stop();
  assertEquals(kindOf(ask()), "frame", "the second board answers when the first closes");
  second.stop();
  assertEquals(ask(), null);
});

Deno.test("inspector: a detail that is not an open question, and a closed scene, are left alone", () => {
  const target = new EventTarget();
  let scene: InspectionScene | null = null;
  const inspector = new BoardInspector(target, () => scene, () => HOST);
  inspector.start();
  const detail: { id: string; answer: unknown } = { id: "b1", answer: null };
  target.dispatchEvent(new CustomEvent(BOARD_INSPECT_EVENT, { detail }));
  assertEquals(detail.answer, null, "no scene: no answer");
  scene = sceneOf([block("b1")]);
  for (
    const hostile of [null, 7, "text", { id: "b1" }, { id: "b1", answer: 0 }, {
      id: "b1",
      answer: {},
    }]
  ) {
    target.dispatchEvent(new CustomEvent(BOARD_INSPECT_EVENT, { detail: hostile }));
  }
  target.dispatchEvent(new Event(BOARD_INSPECT_EVENT));
  inspector.stop();
});

Deno.test("inspector: it tells the page the board moved only while it answers", () => {
  const target = new EventTarget();
  const inspector = new BoardInspector(target, () => null, () => null);
  let heard = 0;
  target.addEventListener(BOARD_MOVED_EVENT, () => heard++);
  inspector.moved();
  assertEquals(heard, 0);
  inspector.start();
  inspector.moved();
  inspector.moved();
  assertEquals(heard, 2);
  inspector.stop();
  inspector.moved();
  assertEquals(heard, 2);
});

/**
 * A scene with one block and one connector whose line holds the board rectangle `bounds`, and that
 * reaches a point within 4 pixels of the line's middle row.
 */
function lineScene(label: string, bounds: Rect | null = { x: 300, y: 40, w: 100, h: 60 }) {
  const base = sceneOf([block("b1")]);
  return {
    ...base,
    connectorAtScreen: (screen: { x: number; y: number }) =>
      Math.abs(screen.y - 70) <= 4 && screen.x >= 300 && screen.x <= 400 ? "c1" : undefined,
    connectorBounds: (id: string) => id === "c1" ? bounds ?? undefined : undefined,
    connector: (id: string) => id === "c1" ? { label } : undefined,
    connectorLocked: (id: string) => id === "c1",
  } satisfies InspectionScene;
}

Deno.test("inspect: a connector within reach of the place answers as a connector with the box of its line", () => {
  const item = inspectBoard(lineScene("Pays for"), HOST, { at: { x: 450, y: 120 } });
  assert(item !== null);
  assertEquals(item.id, "c1");
  assertEquals(item.type, "connector");
  assertEquals(item.title, "Pays for");
  assertEquals(item.locked, true);
  assertEquals(item.parent, null);
  assertEquals(item.board, { x: 300, y: 40, width: 100, height: 60 });
  // By id too, and a block answers first for its own id.
  assertEquals(inspectBoard(lineScene(""), HOST, { id: "c1" })?.type, "connector");
  assertEquals(inspectBoard(lineScene(""), HOST, { id: "b1" })?.type, "stickyNote");
});

Deno.test("inspect: a connector the scene cannot bound, a scene with no connector reading and hostile labels answer safely", () => {
  assertEquals(inspectBoard(lineScene("x", null), HOST, { id: "c1" }), null);
  // A scene that cannot say never answers a connector, and the block under the point still answers.
  assertEquals(inspectBoard(sceneOf([block("b1")]), HOST, { id: "c9" }), null);
  const long = inspectBoard(lineScene("L".repeat(INSPECTION_TEXT_LIMIT * 3)), HOST, { id: "c1" });
  assert(long !== null && long.title.length <= INSPECTION_TEXT_LIMIT);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(inspectBoard(lineScene(""), HOST, { id: word }), null);
  }
});
