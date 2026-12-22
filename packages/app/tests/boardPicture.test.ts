/**
 * @module
 * Tests for the board's picture event (`boardInspection.ts`): a block's picture is made only for a
 * block of the open board, an id that is hostile, oversized or unknown gets no picture and never
 * reaches the painter, a second board does not overwrite the first one's answer, and the scale keeps
 * a picture inside its longest side.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import {
  BOARD_PICTURE_EVENT,
  BoardInspector,
  INSPECTION_ID_LIMIT,
  type InspectionScene,
  PICTURE_SIDE,
  pictureScale,
} from "../src/boardInspection.ts";

const HOST = { boardId: "board1", left: 0, top: 0, width: 800, height: 600 };

function sceneOf(ids: readonly string[]): InspectionScene {
  const blocks = new Map<string, SceneBlock>(ids.map((id) => [id, {
    id,
    kind: "stickyNote",
    x: 0,
    y: 0,
    w: 100,
    h: 80,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    locked: false,
    z: "",
    lockedBy: null,
    style: {},
  }]));
  return {
    camera: { x: 0, y: 0, zoom: 1 },
    block: (id) => blocks.get(id),
    blockAt: () => undefined,
  };
}

function ask(target: EventTarget, detail: unknown): unknown {
  const holder = typeof detail === "object" && detail !== null
    ? { ...detail, answer: null }
    : { answer: null };
  target.dispatchEvent(new CustomEvent(BOARD_PICTURE_EVENT, { detail: holder }));
  return holder.answer;
}

Deno.test("picture: a block of the open board is painted, and the answer is the painter's promise", async () => {
  const target = new EventTarget();
  const painted: string[] = [];
  const png = new Blob([new Uint8Array(4)], { type: "image/png" });
  const inspector = new BoardInspector(target, () => sceneOf(["b1"]), () => HOST, (id) => {
    painted.push(id);
    return Promise.resolve(png);
  });
  assertEquals(ask(target, { id: "b1" }), null, "not listening yet");
  inspector.start();
  const answer = ask(target, { id: "b1" });
  assert(answer instanceof Promise);
  assertEquals(await answer, png);
  assertEquals(painted, ["b1"]);
  inspector.stop();
  assertEquals(ask(target, { id: "b1" }), null, "not after stop");
});

Deno.test("picture: an unknown, hostile or oversized id reaches no painter", () => {
  const target = new EventTarget();
  let calls = 0;
  const inspector = new BoardInspector(target, () => sceneOf(["b1"]), () => HOST, () => {
    calls += 1;
    return Promise.resolve(null);
  });
  inspector.start();
  const hostile = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES.map((edge) => String(edge)),
    "b2",
    "../../x",
    "x".repeat(INSPECTION_ID_LIMIT + 1),
  ];
  for (const id of hostile) assertEquals(ask(target, { id }), null);
  for (const wrong of [null, 7, "b1", [], { id: 5 }, { at: { x: 1, y: 1 } }, {}]) {
    assertEquals(ask(target, wrong), null);
  }
  assertEquals(calls, 0);
});

Deno.test("picture: a board with no painter, and one with no scene, answer nothing", () => {
  const target = new EventTarget();
  const without = new BoardInspector(target, () => sceneOf(["b1"]), () => HOST);
  without.start();
  assertEquals(ask(target, { id: "b1" }), null);
  without.stop();
  const closed = new BoardInspector(target, () => null, () => HOST, () => Promise.resolve(null));
  closed.start();
  assertEquals(ask(target, { id: "b1" }), null);
  closed.stop();
});

Deno.test("picture: a second board does not overwrite the first one's answer", async () => {
  const target = new EventTarget();
  const first = new Blob([new Uint8Array(2)], { type: "image/png" });
  const second = new Blob([new Uint8Array(3)], { type: "image/png" });
  const one = new BoardInspector(
    target,
    () => sceneOf(["b1"]),
    () => HOST,
    () => Promise.resolve(first),
  );
  const two = new BoardInspector(
    target,
    () => sceneOf(["b1"]),
    () => HOST,
    () => Promise.resolve(second),
  );
  one.start();
  two.start();
  const answer = ask(target, { id: "b1" });
  assert(answer instanceof Promise);
  assertEquals(await answer, first);
});

Deno.test("picture: the scale is two pixels a unit, less for a block that would pass the longest side", () => {
  assertEquals(pictureScale(100, 80), 2);
  assertEquals(pictureScale(PICTURE_SIDE, 10), 1);
  assertEquals(pictureScale(PICTURE_SIDE * 10, 10), 0.1);
  assertEquals(pictureScale(0, 0), 1);
  assertEquals(pictureScale(Number.NaN, 5), 1);
  assertEquals(pictureScale(Number.POSITIVE_INFINITY, 5), 1);
  assertEquals(pictureScale(-5, -5), 1);
});
