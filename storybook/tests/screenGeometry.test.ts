/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES } from "#test-kit";
import "../harness/pluginComposition.ts";
import { drawingOf, MAX_ZOOM, MIN_ZOOM, type Rect } from "@notorious/canvas";
import { FRAME_NAME_BAND } from "../../packages/plugin-frames/src/frameDrawing.ts";
import {
  cameraOnMiddle,
  EMPTY_MARGIN,
  emptyScreenPoint,
  gripRect,
  MAX_ROOM_COVERS,
  MAX_SCREEN_SIDE,
  roomyScreenPoint,
  screenCenter,
} from "../harness/screenGeometry.ts";

Deno.test("screen geometry: a block's middle on screen follows the camera", () => {
  const rect = { x: 100, y: 50, w: 200, h: 100 };
  assertEquals(screenCenter({ x: 0, y: 0, zoom: 1 }, rect), { x: 200, y: 100 });
  assertEquals(screenCenter({ x: 100, y: 50, zoom: 0.5 }, rect), {
    x: 50,
    y: 25,
  });
  for (
    const value of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge) || edge <= 0)
  ) {
    assertEquals(
      screenCenter({ x: 0, y: 0, zoom: value }, rect),
      undefined,
      String(value),
    );
  }
  assertEquals(screenCenter({ x: Number.NaN, y: 0, zoom: 1 }, rect), undefined);
  assertEquals(
    screenCenter({ x: 0, y: 0, zoom: 1 }, { ...rect, w: Number.NaN }),
    undefined,
  );
});

Deno.test("screen geometry: the empty point keeps its margin from every block", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  assertEquals(emptyScreenPoint(camera, [], 800, 600), {
    x: EMPTY_MARGIN,
    y: EMPTY_MARGIN,
  });
  const corner = { x: 0, y: 0, w: 300, h: 300 };
  const point = emptyScreenPoint(camera, [corner], 800, 600);
  assert(point !== undefined);
  assert(point.x > 300 + EMPTY_MARGIN || point.y > 300 + EMPTY_MARGIN);
  // A block covering the whole screen leaves no empty point.
  const all = { x: -10, y: -10, w: 2_000, h: 2_000 };
  assertEquals(emptyScreenPoint(camera, [all], 800, 600), undefined);
});

Deno.test("screen geometry: blocks off screen do not count, at any zoom", () => {
  const far = { x: 10_000, y: 10_000, w: 50, h: 50 };
  assertEquals(emptyScreenPoint({ x: 0, y: 0, zoom: 0.05 }, [far], 400, 300), {
    x: EMPTY_MARGIN,
    y: EMPTY_MARGIN,
  });
});

Deno.test("screen geometry: hostile sizes and cameras are refused or bounded", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  for (const size of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(
      emptyScreenPoint(camera, [], size, 600),
      undefined,
      String(size),
    );
    assertEquals(
      emptyScreenPoint(camera, [], 800, size),
      undefined,
      String(size),
    );
  }
  assertEquals(
    emptyScreenPoint({ x: 0, y: 0, zoom: 0 }, [], 800, 600),
    undefined,
  );
  // A huge screen fully covered ends after a bounded search rather than running for ever.
  const cover = {
    x: -1,
    y: -1,
    w: MAX_SCREEN_SIDE * 2,
    h: MAX_SCREEN_SIDE * 2,
  };
  const started = performance.now();
  assertEquals(emptyScreenPoint(camera, [cover], 1e12, 1e12), undefined);
  assertFasterThan(performance.now() - started, 5_000, "the time limit");
});

Deno.test("screen geometry: a camera on the middle of the blocks at a zoom", () => {
  const rects = [{ x: 0, y: 0, w: 100, h: 100 }, {
    x: 900,
    y: 500,
    w: 100,
    h: 100,
  }];
  assertEquals(cameraOnMiddle(rects, 0.5, { width: 1000, height: 600 }), {
    x: 500 - 1000,
    y: 300 - 600,
    zoom: 0.5,
  });
  assertEquals(
    cameraOnMiddle(rects, 100, { width: 0, height: 0 })?.zoom,
    MAX_ZOOM,
  );
  assertEquals(
    cameraOnMiddle(rects, 1e-9, { width: 10, height: 10 })?.zoom,
    MIN_ZOOM,
  );
});

Deno.test("screen geometry: no zoom, no blocks or broken blocks mean fitting instead", () => {
  const rects = [{ x: 0, y: 0, w: 100, h: 100 }];
  for (const zoom of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(
      cameraOnMiddle(rects, zoom, { width: 100, height: 100 }),
      undefined,
    );
  }
  assertEquals(cameraOnMiddle([], 1, { width: 100, height: 100 }), undefined);
  const broken = [{ x: Number.NaN, y: 0, w: 1, h: 1 }];
  assertEquals(
    cameraOnMiddle(broken, 1, { width: 100, height: 100 }),
    undefined,
  );
  const camera = cameraOnMiddle(rects, 1, { width: Number.NaN, height: -5 });
  assertEquals(camera, { x: 50, y: 50, zoom: 1 });
});

Deno.test("screen geometry: blocks at the largest numbers never make a camera that is not finite", () => {
  const screen = { width: 1280, height: 800 };
  const huge = { x: Number.MAX_VALUE, y: 0, w: Number.MAX_VALUE, h: 10 };
  assertEquals(cameraOnMiddle([huge], 1, screen), undefined);
  // Far apart but finite: the middle of the two is found without overflowing.
  const apart = [
    { x: -Number.MAX_VALUE, y: -10, w: 10, h: 10 },
    { x: Number.MAX_VALUE / 2, y: 0, w: 10, h: 10 },
  ];
  const camera = cameraOnMiddle(apart, 1, screen);
  assert(
    camera !== undefined && Number.isFinite(camera.x) &&
      Number.isFinite(camera.y),
  );
});

Deno.test("screen geometry: a block's grip widens where a press takes it, as the scene's", () => {
  const rect = { x: 100, y: 50, w: 200, h: 100 };
  // The harness reads the grip from the same drawing the scene hit tests with.
  assertEquals(drawingOf("frame").grip, FRAME_NAME_BAND);
  assertEquals(gripRect(rect, FRAME_NAME_BAND, 1), {
    x: 100,
    y: 10,
    w: 200,
    h: 140,
  });
  // The header's band is 40 pixels on screen at every zoom, so 80 board units at 50%.
  assertEquals(gripRect(rect, FRAME_NAME_BAND, 0.5), {
    x: 100,
    y: -30,
    w: 200,
    h: 180,
  });
  // A frame under 32 pixels wide on screen has no band.
  assertEquals(gripRect(rect, FRAME_NAME_BAND, 0.1), rect);
  assertEquals(gripRect(rect, FRAME_NAME_BAND, Number.NaN), rect);
  // A note is grabbed by its block header's band above it, as a frame is (design §3).
  assertEquals(gripRect(rect, drawingOf("note").grip, 1), {
    x: 100,
    y: 10,
    w: 200,
    h: 140,
  });
  const board = {
    above: 1,
    below: 2,
    left: 3,
    right: 4,
    edge: 0,
    unit: "board",
    minimumWidth: 0,
  } as const;
  assertEquals(gripRect(rect, board, 0.5), {
    x: 97,
    y: 49,
    w: 207,
    h: 103,
  });
});

const ROOM = { w: 360, h: 280 };
const SCREEN = { width: 1280, height: 800 };

/**
 * Whether the room around a point lies inside the screen and clear of the given rectangles.
 */
function roomIsClear(
  point: { x: number; y: number },
  blocked: readonly Rect[],
): boolean {
  const room = {
    x: point.x - ROOM.w / 2,
    y: point.y - ROOM.h / 2,
    w: ROOM.w,
    h: ROOM.h,
  };
  const inside = room.x >= EMPTY_MARGIN && room.y >= EMPTY_MARGIN &&
    room.x + room.w <= SCREEN.width - EMPTY_MARGIN &&
    room.y + room.h <= SCREEN.height - EMPTY_MARGIN;
  const apart = blocked.every((other) =>
    room.x + room.w <= other.x || other.x + other.w <= room.x ||
    room.y + room.h <= other.y ||
    other.y + other.h <= room.y
  );
  return inside && apart;
}

Deno.test("screen geometry: the point with room is the middle of an empty screen, not its corner (#1114)", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const point = roomyScreenPoint(camera, [], SCREEN.width, SCREEN.height, {
    room: ROOM,
    blocked: [],
  });
  assert(point !== undefined);
  assert(
    Math.abs(point.x - 640) <= 16 && Math.abs(point.y - 400) <= 16,
    JSON.stringify(point),
  );
  assert(roomIsClear(point, []));
});

Deno.test("screen geometry: the point with room keeps clear of the rail, a block and the screen's edges", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  // A rail down the left edge and a block over the middle push the point aside, never onto them.
  const rail = { x: 12, y: 0, w: 56, h: 800 };
  const block = { x: 500, y: 300, w: 300, h: 200 };
  const point = roomyScreenPoint(camera, [block], SCREEN.width, SCREEN.height, {
    room: ROOM,
    blocked: [rail],
  });
  assert(point !== undefined);
  const covered = {
    x: block.x - EMPTY_MARGIN,
    y: block.y - EMPTY_MARGIN,
    w: block.w + 64,
    h: block.h + 64,
  };
  assert(roomIsClear(point, [rail, covered]), JSON.stringify(point));
});

Deno.test("screen geometry: with no room for a block the search says so and the caller falls back", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const all = { x: -10, y: -10, w: 2_000, h: 2_000 };
  assertEquals(
    roomyScreenPoint(camera, [all], 1280, 800, { room: ROOM, blocked: [] }),
    undefined,
  );
  // A room as big as the screen, or bigger, fits nowhere.
  assertEquals(
    roomyScreenPoint(camera, [], 400, 300, { room: ROOM, blocked: [] }),
    undefined,
  );
  // A rail across the whole screen leaves none.
  const wall = { x: 0, y: 0, w: 1280, h: 800 };
  assertEquals(
    roomyScreenPoint(camera, [], 1280, 800, { room: ROOM, blocked: [wall] }),
    undefined,
  );
  // A crowded board is not searched.
  const crowd = Array.from({ length: MAX_ROOM_COVERS + 1 }, (_, index) => ({
    x: (index % 40) * 30,
    y: Math.floor(index / 40) * 30,
    w: 4,
    h: 4,
  }));
  assertEquals(
    roomyScreenPoint(camera, crowd, 1280, 800, { room: ROOM, blocked: [] }),
    undefined,
  );
});

Deno.test("screen geometry: hostile sizes, rooms and cameras are refused for room too", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const ask = (room: { w: number; h: number }) => ({ room, blocked: [] });
  for (const edge of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(
      roomyScreenPoint(camera, [], edge, 800, ask(ROOM)),
      undefined,
      String(edge),
    );
    assertEquals(
      roomyScreenPoint(camera, [], 1280, edge, ask(ROOM)),
      undefined,
      String(edge),
    );
    assertEquals(
      roomyScreenPoint(camera, [], 1280, 800, ask({ w: edge, h: 100 })),
      undefined,
    );
    assertEquals(
      roomyScreenPoint(camera, [], 1280, 800, ask({ w: 100, h: edge })),
      undefined,
    );
  }
  assertEquals(
    roomyScreenPoint({ x: 0, y: 0, zoom: 0 }, [], 1280, 800, ask(ROOM)),
    undefined,
  );
  assertEquals(
    roomyScreenPoint(
      { x: Number.NaN, y: 0, zoom: 1 },
      [],
      1280,
      800,
      ask(ROOM),
    ),
    undefined,
  );
  // A huge screen is bounded rather than searched for ever.
  const started = performance.now();
  roomyScreenPoint(camera, [], 1e12, 1e12, ask(ROOM));
  assertFasterThan(performance.now() - started, 5_000, "the time limit");
});
