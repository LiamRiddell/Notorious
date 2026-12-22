/**
 * @module
 * The frame a block dragged from the rail will land in is tinted (#1739): the drag announces the
 * board point on a page event, and the listener answers with a quiet drop that names the frame
 * under it. Hostile: announcements that are no points, a board that is not ready, a listener
 * stopped mid-drag, and many announcements in a row.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import type { FileDrop } from "@notorious/canvas";
import {
  announcedPoint,
  announceRailDropTarget,
  listenForRailDrops,
  RAIL_DROP_TARGET_EVENT,
} from "../src/railDropTarget.ts";

/**
 * A page that is an event target, which is all the announcement needs.
 */
function pageOf(): EventTarget {
  return new EventTarget();
}

/**
 * Ports that record every drop shown and answer a frame for points inside a box from (0, 0) to
 * (100, 100).
 */
function portsOf(ready = true): {
  readonly shown: (FileDrop | null)[];
  readonly ports: Parameters<typeof listenForRailDrops>[1];
} {
  const shown: (FileDrop | null)[] = [];
  return {
    shown,
    ports: {
      ready: () => ready,
      frameAt: (point) =>
        point.x >= 0 && point.x <= 100 && point.y >= 0 && point.y <= 100 ? "f" : null,
      show: (drop) => void shown.push(drop),
    },
  };
}

Deno.test("rail drop target: a point over a frame shows that frame, quiet, at the point", () => {
  const page = pageOf();
  const { shown, ports } = portsOf();
  listenForRailDrops(page, ports);
  announceRailDropTarget(page, { x: 40, y: 60 });
  assertEquals(shown, [{ point: { x: 40, y: 60 }, frame: "f", quiet: true }]);
});

Deno.test("rail drop target: a point over the board's own ground names no frame", () => {
  const page = pageOf();
  const { shown, ports } = portsOf();
  listenForRailDrops(page, ports);
  announceRailDropTarget(page, { x: 400, y: 600 });
  assertEquals(shown, [{ point: { x: 400, y: 600 }, frame: null, quiet: true }]);
});

Deno.test("rail drop target: leaving the board, or ending the drag, clears the tint", () => {
  const page = pageOf();
  const { shown, ports } = portsOf();
  listenForRailDrops(page, ports);
  announceRailDropTarget(page, { x: 1, y: 1 });
  announceRailDropTarget(page, null);
  assertEquals(shown.at(-1), null);
  assertEquals(shown.length, 2);
});

Deno.test("rail drop target: a board that is not ready shows nothing", () => {
  const page = pageOf();
  const { shown, ports } = portsOf(false);
  listenForRailDrops(page, ports);
  announceRailDropTarget(page, { x: 1, y: 1 });
  assertEquals(shown, [null]);
});

Deno.test("rail drop target: stopping clears the tint and ends the listening", () => {
  const page = pageOf();
  const { shown, ports } = portsOf();
  const stop = listenForRailDrops(page, ports);
  stop();
  assertEquals(shown, [null]);
  announceRailDropTarget(page, { x: 1, y: 1 });
  assertEquals(shown, [null]);
});

Deno.test("rail drop target: an announcement that is no point is read as none", () => {
  for (const detail of [undefined, null, 5, "x", [], {}, { x: 1 }, { x: "1", y: 2 }]) {
    assertEquals(announcedPoint(new CustomEvent(RAIL_DROP_TARGET_EVENT, { detail })), null);
  }
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    assertEquals(
      announcedPoint(new CustomEvent(RAIL_DROP_TARGET_EVENT, { detail: { x: edge, y: 0 } })),
      null,
    );
    assertEquals(
      announcedPoint(new CustomEvent(RAIL_DROP_TARGET_EVENT, { detail: { x: 0, y: edge } })),
      null,
    );
  }
  assertEquals(announcedPoint(new Event(RAIL_DROP_TARGET_EVENT)), null);
});

Deno.test("rail drop target: a point with extra or prototype names is read as its two numbers", () => {
  const detail = JSON.parse('{"x": 3, "y": 4, "__proto__": {"x": 99}, "constructor": 1}');
  assertEquals(announcedPoint(new CustomEvent(RAIL_DROP_TARGET_EVENT, { detail })), {
    x: 3,
    y: 4,
  });
});

Deno.test("rail drop target: an event of another name is never heard", () => {
  const page = pageOf();
  const { shown, ports } = portsOf();
  listenForRailDrops(page, ports);
  page.dispatchEvent(new CustomEvent("something-else", { detail: { x: 1, y: 1 } }));
  assertEquals(shown, []);
});

Deno.test("rail drop target: ten thousand announcements in a row are each answered once", () => {
  const page = pageOf();
  const { shown, ports } = portsOf();
  listenForRailDrops(page, ports);
  for (let at = 0; at < 10_000; at++) announceRailDropTarget(page, { x: at, y: at });
  assertEquals(shown.length, 10_000);
  assert(shown.every((drop) => drop?.quiet === true));
});
