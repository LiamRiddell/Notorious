/**
 * @module
 * The geometry of Draw an area (drawAreaGeometry.ts, #1735): a rectangle from a drag in either
 * direction, a handle resize with its limits, the keyboard's move and resize, the hit test of the
 * handles and the places of the pill and the island. Whatever it is given, the answer is a
 * rectangle `validArea` accepts or no rectangle, never a crash.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { Camera, Point } from "@notorious/canvas";
import { pictureSize } from "../src/exportOptions.ts";
import {
  anchorWithin,
  AREA_MAX_COORDINATE,
  AREA_MAX_SIDE,
  AREA_MIN_SIDE,
  AREA_STEP,
  areaAfterNudge,
  areaFromCorners,
  areaOfDrag,
  areaOnScreen,
  cursorOfGrip,
  defaultArea,
  dragGrip,
  gripAt,
  nudgeArea,
  nudgeOfKey,
  placeBelow,
  pointOnBoard,
  settleArea,
  startDrag,
} from "../src/drawAreaGeometry.ts";
import { validArea } from "../src/exportOptions.ts";

const NO_KEYS = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
const CAMERA: Camera = { x: 0, y: 0, zoom: 1 };

/**
 * A value as it arrives from outside the page's types, carrying no claim about its shape.
 */
function outside(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

Deno.test("one step is one dot of the canvas grid, and the limits are the command's", () => {
  assertEquals(AREA_STEP, 20);
  assertEquals([AREA_MIN_SIDE, AREA_MAX_SIDE, AREA_MAX_COORDINATE], [1, 1e6, 1e9]);
  // The rectangle the geometry settles to is always one the dialog's own check accepts.
  assert(validArea({ x: 0, y: 0, w: AREA_MIN_SIDE, h: AREA_MIN_SIDE }));
  assert(validArea({ x: 0, y: 0, w: AREA_MAX_SIDE, h: AREA_MAX_SIDE }));
});

Deno.test("a drag in any direction is the same rectangle, the corner pressed staying put", () => {
  const down = areaFromCorners({ x: 10, y: 20 }, { x: 110, y: 70 });
  assertEquals(down, { x: 10, y: 20, w: 100, h: 50 });
  // Right to left, bottom to top, and both: the rectangle is the same, from the other corner.
  assertEquals(areaFromCorners({ x: 110, y: 70 }, { x: 10, y: 20 }), down);
  assertEquals(areaFromCorners({ x: 110, y: 20 }, { x: 10, y: 70 }), down);
  assertEquals(areaFromCorners({ x: 10, y: 70 }, { x: 110, y: 20 }), down);
});

Deno.test("a drag with no width or no height is no area, and a drag of less than a unit is one unit", () => {
  assertEquals(areaFromCorners({ x: 5, y: 5 }, { x: 5, y: 5 }), null);
  assertEquals(areaFromCorners({ x: 5, y: 5 }, { x: 50, y: 5 }), null);
  assertEquals(areaFromCorners({ x: 5, y: 5 }, { x: 5, y: 50 }), null);
  assertEquals(areaFromCorners({ x: 0, y: 0 }, { x: 0.25, y: 0.25 }), {
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  });
});

Deno.test("a drag past a million units stops at a million, from the corner pressed", () => {
  const right = areaFromCorners({ x: 0, y: 0 }, { x: 5e6, y: 100 });
  assertEquals(right, { x: 0, y: 0, w: AREA_MAX_SIDE, h: 100 });
  const left = areaFromCorners({ x: 0, y: 0 }, { x: -5e6, y: -5e6 });
  assertEquals(left, { x: -AREA_MAX_SIDE, y: -AREA_MAX_SIDE, w: AREA_MAX_SIDE, h: AREA_MAX_SIDE });
  assert(validArea(left ?? { x: Number.NaN, y: 0, w: 0, h: 0 }));
});

Deno.test("a drag with a point that is not a number is no area, whatever the edge", () => {
  // Each edge value (NaN, Infinity, huge, tiny) in each of the four numbers of a drag.
  for (const edge of NUMERIC_EDGES) {
    const pairs: [Point, Point][] = [
      [{ x: edge, y: 0 }, { x: 10, y: 10 }],
      [{ x: 0, y: edge }, { x: 10, y: 10 }],
      [{ x: 0, y: 0 }, { x: edge, y: 10 }],
      [{ x: 0, y: 0 }, { x: 10, y: edge }],
    ];
    for (const [from, to] of pairs) {
      const made = areaFromCorners(from, to);
      assert(made === null || validArea(made), `${edge}: ${JSON.stringify(made)}`);
    }
  }
  assertEquals(areaFromCorners({ x: Number.NaN, y: 0 }, { x: 10, y: 10 }), null);
  assertEquals(areaFromCorners({ x: 0, y: 0 }, { x: Infinity, y: 10 }), null);
  assertEquals(areaFromCorners(outside(null), { x: 1, y: 1 }), null);
});

Deno.test("settling turns a negative size round, holds the limits and refuses what is not a number", () => {
  // A negative size is turned round, the sides are held to 1 and a million, and the corner to a billion.
  assertEquals(settleArea({ x: 100, y: 100, w: -40, h: -10 }), { x: 60, y: 90, w: 40, h: 10 });
  assertEquals(settleArea({ x: 0, y: 0, w: 0, h: 0 }), { x: 0, y: 0, w: 1, h: 1 });
  assertEquals(settleArea({ x: 0, y: 0, w: 5e9, h: 1 }), { x: 0, y: 0, w: AREA_MAX_SIDE, h: 1 });
  assertEquals(settleArea({ x: 5e12, y: -5e12, w: 10, h: 10 }), {
    x: AREA_MAX_COORDINATE,
    y: -AREA_MAX_COORDINATE,
    w: 10,
    h: 10,
  });
  for (const edge of NUMERIC_EDGES) {
    for (
      const area of [
        { x: edge, y: 0, w: 10, h: 10 },
        { x: 0, y: edge, w: 10, h: 10 },
        { x: 0, y: 0, w: edge, h: 10 },
        { x: 0, y: 0, w: 10, h: edge },
      ]
    ) {
      const settled = settleArea(area);
      assert(settled === null || validArea(settled), `${edge}`);
      if (!Object.values(area).every(Number.isFinite)) assertEquals(settled, null);
    }
  }
  assertEquals(settleArea(outside(null)), null);
  assertEquals(settleArea(outside("area")), null);
});

Deno.test("an area made of prototype names or strings is no area", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(settleArea(outside({ x: word, y: word, w: word, h: word })), null, word);
    assertEquals(settleArea(outside({ [word]: 1 })), null, word);
  }
  assertEquals(settleArea(outside({ x: "1", y: "1", w: "10", h: "10" })), null);
});

Deno.test("a handle moves its edges and the opposite ones stay, down to one unit", () => {
  const start = { x: 100, y: 100, w: 200, h: 100 };
  assertEquals(dragGrip(start, "se", { x: 50, y: 20 }), { x: 100, y: 100, w: 250, h: 120 });
  assertEquals(dragGrip(start, "nw", { x: 30, y: 10 }), { x: 130, y: 110, w: 170, h: 90 });
  assertEquals(dragGrip(start, "e", { x: 40, y: 999 }), { x: 100, y: 100, w: 240, h: 100 });
  assertEquals(dragGrip(start, "s", { x: 999, y: -30 }), { x: 100, y: 100, w: 200, h: 70 });
  // Dragged past the opposite side it stops at one unit rather than turning inside out.
  const squeezed = dragGrip(start, "w", { x: 5000, y: 0 });
  assertEquals(squeezed.w, AREA_MIN_SIDE);
  assertEquals(squeezed.x + squeezed.w, 300);
});

Deno.test("a handle dragged past a million units keeps the opposite edge where it was", () => {
  const start = { x: 0, y: 0, w: 100, h: 100 };
  const east = dragGrip(start, "e", { x: 9e6, y: 0 });
  assertEquals(east, { x: 0, y: 0, w: AREA_MAX_SIDE, h: 100 });
  const west = dragGrip(start, "w", { x: -9e6, y: 0 });
  assertEquals(west, { x: 100 - AREA_MAX_SIDE, y: 0, w: AREA_MAX_SIDE, h: 100 });
  const north = dragGrip(start, "n", { x: 0, y: -9e6 });
  assertEquals(north.y + north.h, 100);
  assertEquals(north.h, AREA_MAX_SIDE);
});

Deno.test("dragging the inside moves the area and keeps its size, held within the board's range", () => {
  const start = { x: 0, y: 0, w: 50, h: 40 };
  assertEquals(dragGrip(start, "move", { x: -30, y: 15 }), { x: -30, y: 15, w: 50, h: 40 });
  const far = dragGrip(start, "move", { x: 9e15, y: -9e15 });
  assertEquals([far.x, far.y, far.w, far.h], [AREA_MAX_COORDINATE, -AREA_MAX_COORDINATE, 50, 40]);
});

Deno.test("a travel that is not a number moves nothing, for every grip", () => {
  const start = { x: 10, y: 20, w: 30, h: 40 };
  for (const edge of [Number.NaN, Infinity, -Infinity]) {
    for (const grip of ["move", "nw", "n", "ne", "e", "se", "s", "sw", "w"] as const) {
      assertEquals(dragGrip(start, grip, { x: edge, y: edge }), start, `${grip} ${edge}`);
    }
  }
  // A grip that names no handle is the start, never a crash.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(dragGrip(start, outside(word), { x: 10, y: 10 }), start, word);
  }
  assertEquals(dragGrip(start, "se", outside(null)), start);
});

Deno.test("every area a drag makes is one the export takes, for any travel and any grip", () => {
  const start = { x: -50, y: 80, w: 120, h: 60 };
  for (const edge of NUMERIC_EDGES) {
    for (const grip of ["move", "nw", "ne", "se", "sw", "n", "e", "s", "w"] as const) {
      assert(validArea(dragGrip(start, grip, { x: edge, y: -edge })), `${grip} ${edge}`);
    }
  }
});

Deno.test("an arrow moves the area one dot; Shift and an arrow resize its right and bottom sides", () => {
  const area = { x: 0, y: 0, w: 100, h: 100 };
  const move = nudgeOfKey("ArrowRight", NO_KEYS);
  assertEquals(move, { x: 1, y: 0, resize: false });
  assertEquals(nudgeArea(area, move ?? { x: 0, y: 0, resize: false }), {
    x: AREA_STEP,
    y: 0,
    w: 100,
    h: 100,
  });
  const down = nudgeOfKey("ArrowDown", { ...NO_KEYS, shiftKey: true });
  assertEquals(down, { x: 0, y: 1, resize: true });
  assertEquals(nudgeArea(area, down ?? { x: 0, y: 0, resize: false }), {
    x: 0,
    y: 0,
    w: 100,
    h: 100 + AREA_STEP,
  });
  const narrower = nudgeOfKey("ArrowLeft", { ...NO_KEYS, shiftKey: true });
  assertEquals(nudgeArea(area, narrower ?? { x: 0, y: 0, resize: true }).w, 100 - AREA_STEP);
});

Deno.test("resizing by keyboard stops at one unit and at a million, never inside out", () => {
  const tiny = { x: 10, y: 10, w: 5, h: 5 };
  const shrunk = nudgeArea(tiny, { x: -1, y: -1, resize: true });
  assertEquals([shrunk.x, shrunk.y, shrunk.w, shrunk.h], [10, 10, 1, 1]);
  const big = { x: 0, y: 0, w: AREA_MAX_SIDE, h: AREA_MAX_SIDE };
  assertEquals(nudgeArea(big, { x: 1, y: 1, resize: true }), big);
  // A thousand presses stay a valid area.
  let walking = { x: 0, y: 0, w: 40, h: 40 };
  for (let press = 0; press < 1000; press++) {
    walking = nudgeArea(walking, { x: -1, y: 1, resize: press % 2 === 0 });
    assert(validArea(walking), `press ${press}`);
  }
});

Deno.test("a key is an arrow only without Ctrl, Alt or the Windows key, and only an arrow", () => {
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) {
    assert(nudgeOfKey(key, NO_KEYS) !== null, key);
    assertEquals(nudgeOfKey(key, { ...NO_KEYS, ctrlKey: true }), null);
    assertEquals(nudgeOfKey(key, { ...NO_KEYS, altKey: true }), null);
    assertEquals(nudgeOfKey(key, { ...NO_KEYS, metaKey: true }), null);
  }
  for (const key of ["a", "Enter", "Escape", "Tab", "", " ", ...PROTOTYPE_WORDS]) {
    assertEquals(nudgeOfKey(key, NO_KEYS), null, key);
  }
});

Deno.test("with no area drawn an arrow makes the default one in the middle of the view, on the grid", () => {
  const view = { w: 1000, h: 600 };
  const made = areaAfterNudge(null, { x: 1, y: 0, resize: false }, view, CAMERA);
  assert(made !== null && validArea(made));
  assertEquals([made.w, made.h], [16 * AREA_STEP, 10 * AREA_STEP]);
  assertEquals([made.x % AREA_STEP, made.y % AREA_STEP], [0, 0]);
  // Centered on the middle of the view, within a dot.
  assert(Math.abs(made.x + made.w / 2 - 500) <= AREA_STEP);
  assert(Math.abs(made.y + made.h / 2 - 300) <= AREA_STEP);
  // Panned and zoomed, it is still the middle of what the person sees.
  const panned = defaultArea(view, { x: 1000, y: -400, zoom: 2 });
  assert(panned !== null && Math.abs(panned.x + panned.w / 2 - 1250) <= AREA_STEP);
  // With one drawn it is moved, not made again.
  assertEquals(areaAfterNudge(made, { x: 0, y: 1, resize: false }, view, CAMERA)?.y, made.y + 20);
});

Deno.test("no default area for a view or a camera that cannot be measured", () => {
  assertEquals(defaultArea({ w: 0, h: 600 }, CAMERA), null);
  assertEquals(defaultArea({ w: 800, h: Number.NaN }, CAMERA), null);
  assertEquals(defaultArea({ w: 800, h: 600 }, { x: 0, y: 0, zoom: 0 }), null);
  assertEquals(defaultArea({ w: 800, h: 600 }, { x: Infinity, y: 0, zoom: 1 }), null);
  assertEquals(defaultArea({ w: 800, h: 600 }, { x: 0, y: 0, zoom: -2 }), null);
});

Deno.test("screen and board units agree at every zoom, and a camera that cannot be read gives none", () => {
  for (const zoom of [0.02, 0.5, 1, 4, 64]) {
    const camera = { x: 300, y: -200, zoom };
    const area = { x: 340, y: -150, w: 100, h: 50 };
    const shown = areaOnScreen(camera, area);
    assertEquals(shown, { x: 40 * zoom, y: 50 * zoom, w: 100 * zoom, h: 50 * zoom });
    const back = pointOnBoard(camera, { x: shown?.x ?? 0, y: shown?.y ?? 0 });
    assert(Math.abs((back?.x ?? 0) - area.x) < 1e-9 && Math.abs((back?.y ?? 0) - area.y) < 1e-9);
  }
  assertEquals(areaOnScreen({ x: 0, y: 0, zoom: 0 }, { x: 0, y: 0, w: 1, h: 1 }), null);
  assertEquals(areaOnScreen({ x: 0, y: 0, zoom: Number.NaN }, { x: 0, y: 0, w: 1, h: 1 }), null);
  assertEquals(areaOnScreen(CAMERA, { x: Number.NaN, y: 0, w: 1, h: 1 }), null);
  assertEquals(pointOnBoard({ x: 0, y: 0, zoom: -1 }, { x: 1, y: 1 }), null);
  assertEquals(pointOnBoard(CAMERA, { x: Infinity, y: 1 }), null);
});

Deno.test("a press grips a handle, else the inside, else nothing", () => {
  const onScreen = { x: 100, y: 100, w: 300, h: 200 };
  assertEquals(gripAt(onScreen, { x: 100, y: 100 }), "nw");
  assertEquals(gripAt(onScreen, { x: 400, y: 300 }), "se");
  assertEquals(gripAt(onScreen, { x: 250, y: 100 }), "n");
  assertEquals(gripAt(onScreen, { x: 400, y: 200 }), "e");
  // A press within the hit target of a handle takes it, one past it takes the inside or nothing.
  assertEquals(gripAt(onScreen, { x: 108, y: 108 }), "nw");
  assertEquals(gripAt(onScreen, { x: 250, y: 200 }), "move");
  assertEquals(gripAt(onScreen, { x: 20, y: 20 }), null);
  assertEquals(gripAt(onScreen, { x: 900, y: 900 }), null);
});

Deno.test("an area too small on screen offers fewer handles but can always be moved", () => {
  const small = { x: 100, y: 100, w: 30, h: 30 };
  assertEquals(gripAt(small, { x: 115, y: 115 }), "move");
  // Under 16 pixels there is no handle at all.
  const tiny = { x: 100, y: 100, w: 10, h: 10 };
  assertEquals(gripAt(tiny, { x: 100, y: 100 }), "move");
  assertEquals(gripAt(tiny, { x: 90, y: 90 }), null);
});

Deno.test("a press or an area that is not a number grips nothing", () => {
  for (const edge of NUMERIC_EDGES.filter((each) => !Number.isFinite(each))) {
    assertEquals(gripAt({ x: 0, y: 0, w: 100, h: 100 }, { x: edge, y: 10 }), null);
    assertEquals(gripAt({ x: edge, y: 0, w: 100, h: 100 }, { x: 10, y: 10 }), null);
  }
  assertEquals(gripAt(outside(null), { x: 1, y: 1 }), null);
});

Deno.test("the cursor follows the grip: arrows on handles, move inside, crosshair to draw", () => {
  assertEquals(cursorOfGrip(null), "crosshair");
  assertEquals(cursorOfGrip("move"), "move");
  assertEquals(cursorOfGrip("nw"), "nwse-resize");
  assertEquals(cursorOfGrip("ne"), "nesw-resize");
  assertEquals(cursorOfGrip("n"), "ns-resize");
  assertEquals(cursorOfGrip("w"), "ew-resize");
});

Deno.test("a new area appears after the drag threshold and is the same from the other side", () => {
  const press = startDrag({ x: 200, y: 200 }, null, CAMERA);
  assertEquals(press?.grip, "new");
  if (press === null) throw new Error("the press began");
  // A click or a shake of a pixel draws nothing.
  assertEquals(areaOfDrag(press, { x: 201, y: 201 }, CAMERA), null);
  assertEquals(areaOfDrag(press, { x: 200, y: 200 }, CAMERA), null);
  assertEquals(areaOfDrag(press, { x: 300, y: 260 }, CAMERA), { x: 200, y: 200, w: 100, h: 60 });
  // Right to left and upward from the same press.
  assertEquals(areaOfDrag(press, { x: 100, y: 140 }, CAMERA), { x: 100, y: 140, w: 100, h: 60 });
});

Deno.test("a drag on a zoomed board is in board units, whatever the zoom", () => {
  for (const zoom of [0.1, 0.5, 2, 8]) {
    const camera = { x: 1000, y: 1000, zoom };
    const press = startDrag({ x: 100 * zoom, y: 50 * zoom }, null, camera);
    if (press === null) throw new Error("the press began");
    const made = areaOfDrag(press, { x: 300 * zoom, y: 250 * zoom }, camera);
    assert(made !== null);
    assert(Math.abs(made.w - 200) < 1e-9 && Math.abs(made.h - 200) < 1e-9, `${zoom}`);
    assert(Math.abs(made.x - 1100) < 1e-9 && Math.abs(made.y - 1050) < 1e-9, `${zoom}`);
  }
});

Deno.test("a press on a handle, on the inside and outside the area begin three different drags", () => {
  const area = { x: 100, y: 100, w: 300, h: 200 };
  assertEquals(startDrag({ x: 100, y: 100 }, area, CAMERA)?.grip, "nw");
  assertEquals(startDrag({ x: 250, y: 200 }, area, CAMERA)?.grip, "move");
  assertEquals(startDrag({ x: 700, y: 700 }, area, CAMERA)?.grip, "new");
  const moving = startDrag({ x: 250, y: 200 }, area, CAMERA);
  if (moving === null) throw new Error("the press began");
  assertEquals(areaOfDrag(moving, { x: 270, y: 230 }, CAMERA), { x: 120, y: 130, w: 300, h: 200 });
  // A press that cannot be placed on the board begins nothing.
  assertEquals(startDrag({ x: Number.NaN, y: 1 }, area, CAMERA), null);
  assertEquals(startDrag({ x: 1, y: 1 }, area, { x: 0, y: 0, zoom: 0 }), null);
});

Deno.test("a drag with a pointer that is not a number leaves the area alone", () => {
  const area = { x: 100, y: 100, w: 300, h: 200 };
  const press = startDrag({ x: 250, y: 200 }, area, CAMERA);
  if (press === null) throw new Error("the press began");
  assertEquals(areaOfDrag(press, { x: Number.NaN, y: 5 }, CAMERA), null);
  assertEquals(areaOfDrag(press, { x: Infinity, y: 5 }, CAMERA), null);
  // A drag of a new area from an area that does not exist moves nothing.
  const lost = { ...press, grip: "se" as const, start: null };
  assertEquals(areaOfDrag(lost, { x: 300, y: 300 }, CAMERA), null);
});

Deno.test("the pill and island sit under the area, over it when there is no room, never off the view", () => {
  const area = { x: 100, y: 100, w: 300, h: 200 };
  assertEquals(placeBelow(area, 800, 80, 8), 308);
  // No room under: above the area.
  assertEquals(placeBelow({ x: 0, y: 500, w: 100, h: 290 }, 800, 80, 8), 412);
  // No room above or under: at the bottom of the view.
  assertEquals(placeBelow({ x: 0, y: 10, w: 100, h: 780 }, 800, 80, 8), 712);
  // A view shorter than the box, and numbers that are not numbers, give a place on the view.
  assertEquals(placeBelow({ x: 0, y: 0, w: 10, h: 10 }, 20, 80, 8), 0);
  assertEquals(placeBelow({ x: 0, y: Number.NaN, w: 1, h: 1 }, 800, 80, 8), 0);
  assertEquals(placeBelow(area, Infinity, 80, 8), 0);
});

Deno.test("an anchor stays on the view, and is the edge for a number that is not one", () => {
  assertEquals(anchorWithin(50, 100), 50);
  assertEquals(anchorWithin(-30, 100), 0);
  assertEquals(anchorWithin(130, 100), 100);
  assertEquals(anchorWithin(Number.NaN, 100), 0);
  assertEquals(anchorWithin(10, Infinity), 0);
  assertEquals(anchorWithin(10, -5), 0);
  assertFalse(Number.isNaN(anchorWithin(5, Number.NaN)));
});

Deno.test("the area is whole board units, so the pill's size is exactly the export's at 100% and at 2x", () => {
  const fractional = [
    areaFromCorners({ x: 10.3, y: 20.6 }, { x: 110.7, y: 80.2 }),
    dragGrip({ x: 0, y: 0, w: 100, h: 50 }, "se", { x: 0.4, y: 0.4 }),
    dragGrip({ x: 0, y: 0, w: 100, h: 50 }, "move", { x: 0.5, y: 0.49 }),
    settleArea({ x: 0.5, y: -0.5, w: 100.4, h: 99.5 }),
    settleArea({ x: 5.2, y: 5.2, w: -100.4, h: -30.6 }),
  ];
  for (const area of fractional) {
    assert(area !== null);
    for (const number of [area.x, area.y, area.w, area.h]) {
      assert(Number.isInteger(number), JSON.stringify(area));
    }
    // What the pill shows is the area's own width and height; the export at 2x doubles exactly.
    assertEquals(pictureSize(area, { scale: 2, width: null }).width, area.w * 2);
    assertEquals(pictureSize(area, { scale: 2, width: null }).height, area.h * 2);
    assertEquals(pictureSize(area, { scale: 1, width: null }).width, area.w);
  }
  // The boundary of the report: 100.4 wide used to show 100 and export 201 pixels at 2x.
  const edge = settleArea({ x: 0, y: 0, w: 100.4, h: 50 });
  assertEquals(edge?.w, 100);
  assertEquals(
    pictureSize(edge ?? { x: 0, y: 0, w: 1, h: 1 }, { scale: 2, width: null }).width,
    200,
  );
  // A side that rounds to nothing still holds the smallest side.
  assertEquals(settleArea({ x: 0, y: 0, w: 0.4, h: 0.2 })?.w, AREA_MIN_SIDE);
});
