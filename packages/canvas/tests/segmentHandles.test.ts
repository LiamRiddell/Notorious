/**
 * @module
 * The segment handles of an elbowed connector (ADR-0198 addendum): a handle at the middle of each
 * interior piece, the move written as waypoints the router draws at right angles with the
 * neighbors keeping their direction, the first and last pieces never offered, and hostile
 * routes, offsets and lists refused or answered with finite points.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  type ConnectorPath,
  connectorPath,
  MAX_WAYPOINTS,
  type OutlinedBlock,
  type PathEnd,
  type Waypoint,
} from "@notorious/model/blocks";
import { bendHandles } from "../src/bendHandles.ts";
import { type BendTarget, dragBend, startBend } from "../src/bendInput.ts";
import {
  elbowHandles,
  elbowRoute,
  movedSegment,
  segmentHandles,
  segmentNormal,
} from "../src/segmentHandles.ts";

const LEFT: OutlinedBlock = { kind: "note", x: 0, y: 0, w: 200, h: 100 };
const LOW: OutlinedBlock = { kind: "note", x: 500, y: 300, w: 200, h: 100 };
const FROM: PathEnd = { block: LEFT, anchor: "right" };
const TO: PathEnd = { block: LOW, anchor: "left" };

/**
 * An elbowed path between two ends through `via`.
 */
function elbowed(
  via: readonly Waypoint[] = [],
  from: PathEnd = FROM,
  to: PathEnd = TO,
): ConnectorPath {
  return present(connectorPath(from, to, 2, undefined, "elbowed", via));
}

/**
 * Every piece of a route runs level or upright.
 */
function rightAngled(route: readonly { x: number; y: number }[]): boolean {
  return route.every((point, at) => {
    const next = route[at + 1];
    return next === undefined || segmentNormal(point, next) !== undefined;
  });
}

/**
 * The direction (level or upright) of each piece of a route.
 */
function directions(route: readonly { x: number; y: number }[]): string[] {
  return route.slice(0, -1).map((point, at) => {
    const next = present(route[at + 1]);
    return segmentNormal(point, next) === "y" ? "level" : "upright";
  });
}

Deno.test("segmentNormal: level moves along y, upright along x, slanted or empty none", () => {
  assertEquals(segmentNormal({ x: 0, y: 5 }, { x: 90, y: 5 }), "y");
  assertEquals(segmentNormal({ x: 7, y: 0 }, { x: 7, y: 90 }), "x");
  assertEquals(segmentNormal({ x: 0, y: 0 }, { x: 5, y: 5 }), undefined);
  assertEquals(segmentNormal({ x: 3, y: 3 }, { x: 3, y: 3 }), undefined);
  assertEquals(
    segmentNormal({ x: Number.NaN, y: 0 }, { x: 1, y: 0 }),
    undefined,
  );
  assertEquals(segmentNormal({ x: 0, y: 0 }, { x: Infinity, y: 0 }), undefined);
});

Deno.test("segmentHandles: one at the middle of each interior piece, none on the first or last", () => {
  const route = elbowRoute(elbowed());
  assertEquals(route, [
    { x: 200, y: 50 },
    { x: 350, y: 50 },
    { x: 350, y: 350 },
    {
      x: 500,
      y: 350,
    },
  ]);
  const handles = segmentHandles(route, 10);
  assertEquals(handles.length, 1);
  assertEquals(handles[0], {
    kind: "segment",
    index: 1,
    axis: "x",
    at: { x: 350, y: 200 },
  });
  // A single bend (an L) has no interior piece.
  assertEquals(segmentHandles(route.slice(0, 3), 0), []);
  assertEquals(segmentHandles([], 0), []);
  assertEquals(
    segmentHandles(route, 301),
    [],
    "a piece shorter than the minimum has no handle",
  );
});

Deno.test("elbowHandles: waypoints and segments on a Z, the stretch handles where no piece is interior", () => {
  const z = elbowed();
  assertEquals(elbowHandles(z, [], 10).map((h) => h.kind), ["segment"]);
  const bent = [{ x: 350, y: 50 }, { x: 350, y: 350 }];
  const kinds = elbowHandles(elbowed(bent), bent, 10).map((h) => `${h.kind}${h.index}`);
  assertEquals(kinds, ["waypoint0", "waypoint1", "segment1"]);
  // A straight run or an L is offered the stretch handle, so a waypoint can still be added.
  const level = elbowed([], { block: LEFT, anchor: "right" }, {
    block: { kind: "note", x: 500, y: 0, w: 200, h: 100 },
    anchor: "left",
  });
  assertEquals(elbowHandles(level, [], 10), bendHandles(level, [], 10));
  assertEquals(elbowHandles(level, [], 10).map((h) => h.kind), ["stretch"]);
});

Deno.test("movedSegment: the middle piece of a Z moves and its neighbors lengthen", () => {
  const route = elbowRoute(elbowed());
  const moved = present(movedSegment([], route, 1, 60));
  assertEquals(moved, [{ x: 410, y: 50 }, { x: 410, y: 350 }]);
  const drawn = elbowed(moved);
  assertEquals(drawn.via, [{ x: 410, y: 50 }, { x: 410, y: 350 }]);
  assertEquals(directions(elbowRoute(drawn)), ["level", "upright", "level"]);
  assertEquals(movedSegment([], route, 1, -100), [{ x: 250, y: 50 }, {
    x: 250,
    y: 350,
  }]);
  // Negative zero is stored as zero.
  assertEquals(
    Object.is(present(movedSegment([], route, 1, -200))[0]?.x, 150),
    true,
  );
});

Deno.test("movedSegment: an offset of zero leaves the list as it is, as a copy", () => {
  const list = [{ x: 350, y: 50 }, { x: 350, y: 350 }];
  const same = present(movedSegment(list, elbowRoute(elbowed(list)), 1, 0));
  assertEquals(same, list);
  assert(same !== list && same[0] !== list[0]);
});

Deno.test("movedSegment: a piece of a longer route moves, pins its neighbors, and the rest stays", () => {
  // From a block's right side round to the left side of a block above and to its left: five pieces.
  const above: OutlinedBlock = {
    kind: "note",
    x: 100,
    y: -300,
    w: 200,
    h: 100,
  };
  const path = elbowed([], { block: LEFT, anchor: "right" }, {
    block: above,
    anchor: "left",
  });
  const route = elbowRoute(path);
  assert(
    route.length >= 6,
    `a route of five pieces or more, got ${route.length - 1}`,
  );
  const handles = segmentHandles(route, 1);
  assertEquals(handles.map((handle) => handle.index), [1, 2, 3]);
  const before = directions(route);
  // Moving the upright piece at x 224 pins the corner behind it and the one ahead of it.
  const first = present(movedSegment([], route, 1, 40));
  assertEquals(first, [{ x: 264, y: 50 }, { x: 264, y: -100 }, {
    x: 76,
    y: -100,
  }]);
  assertEquals(
    elbowRoute(elbowed(first, FROM, { block: above, anchor: "left" })),
    [
      { x: 200, y: 50 },
      { x: 264, y: 50 },
      { x: 264, y: -100 },
      { x: 76, y: -100 },
      { x: 76, y: -250 },
      { x: 100, y: -250 },
    ],
  );
  // Moving the level piece at y -100 keeps the pieces on both sides upright.
  const second = present(movedSegment([], route, 2, 40));
  assertEquals(second, [{ x: 224, y: 50 }, { x: 224, y: -60 }, {
    x: 76,
    y: -60,
  }, {
    x: 76,
    y: -250,
  }]);
  for (const handle of handles) {
    for (const offset of [-80, -7, 23, 90]) {
      const points = movedSegment([], route, handle.index, offset);
      if (points === null) continue;
      const drawn = elbowRoute(
        elbowed(points, { block: LEFT, anchor: "right" }, {
          block: above,
          anchor: "left",
        }),
      );
      assert(
        rightAngled(drawn),
        `right angles at ${handle.index} by ${offset}`,
      );
      // The moved piece lies where it was put and keeps its direction.
      const axis = present(handle.axis);
      const from = present(route[handle.index]);
      const target = (axis === "x" ? from.x : from.y) + offset;
      assert(
        drawn.some((point, at) => {
          const next = drawn[at + 1];
          return next !== undefined && segmentNormal(point, next) === axis &&
            Math.abs((axis === "x" ? point.x : point.y) - target) < 1e-6 &&
            Math.abs((axis === "x" ? next.x : next.y) - target) < 1e-6;
        }),
        `piece ${handle.index} sits ${offset} along ${axis}`,
      );
      assertEquals(drawn[0], route[0], "the start does not move");
      assertEquals(
        drawn[drawn.length - 1],
        route[route.length - 1],
        "the end does not move",
      );
      assertEquals(directions(drawn).length > 0, before.length > 0);
    }
  }
});

Deno.test("movedSegment: waypoints behind and ahead are kept, those on the moved piece and its neighbors dropped", () => {
  const above: OutlinedBlock = {
    kind: "note",
    x: 100,
    y: -300,
    w: 200,
    h: 100,
  };
  const ends = [{ block: LEFT, anchor: "right" }, {
    block: above,
    anchor: "left",
  }] as const;
  const route = elbowRoute(elbowed([], ends[0], ends[1]));
  const index = present(segmentHandles(route, 1).find((h) => h.index >= 2)).index;
  const corner = present(route[index]);
  const onPiece = { x: corner.x, y: corner.y };
  const list = [onPiece];
  const points = present(movedSegment(list, route, index, 30));
  assert(
    !points.some((point) => point.x === onPiece.x && point.y === onPiece.y && index === 0),
  );
  assert(points.length <= MAX_WAYPOINTS);
  // The result is the same list whether the waypoint was on the piece or not.
  assertEquals(points, movedSegment([], route, index, 30));
});

Deno.test("movedSegment: refuses what cannot be written", () => {
  // Pieces that are not inner, indexes that name no piece, and numbers that are not numbers.
  const route = elbowRoute(elbowed());
  assertEquals(
    movedSegment([], route, 0, 10),
    null,
    "the first piece is not movable",
  );
  assertEquals(
    movedSegment([], route, 2, 10),
    null,
    "the last piece is not movable",
  );
  assertEquals(movedSegment([], route, 3, 10), null);
  assertEquals(movedSegment([], route, -1, 10), null);
  assertEquals(movedSegment([], route, 1.5, 10), null);
  assertEquals(movedSegment([], route, Number.NaN, 10), null);
  assertEquals(movedSegment([], route, 1, Number.NaN), null);
  assertEquals(movedSegment([], route, 1, Infinity), null);
  assertEquals(movedSegment([], route, 1, 2e9), null, "past the board's bound");
  assertEquals(movedSegment([], route, 1, -2e9), null);
  assertEquals(movedSegment([], [], 1, 10), null);
  const slanted = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 20 }, {
    x: 40,
    y: 20,
  }];
  assertEquals(
    movedSegment([], slanted, 1, 5),
    null,
    "a slanted piece has no normal",
  );
});

Deno.test("movedSegment: never passes MAX_WAYPOINTS", () => {
  const route = elbowRoute(elbowed());
  const full = Array.from(
    { length: MAX_WAYPOINTS },
    (_, at) => ({ x: at, y: 0 }),
  );
  // The waypoints are far from the route: those before the piece stay, so the list is refused.
  const crowded = movedSegment(full, route, 1, 10);
  assert(crowded === null || crowded.length <= MAX_WAYPOINTS);
});

Deno.test("movedSegment: hostile lists give finite points or a refusal, and nothing global changes", async () => {
  await expectPrototypeUntouched(() => hostileLists());
});

/**
 * Runs the hostile lists and offsets through movedSegment.
 */
function hostileLists(): void {
  const route = elbowRoute(elbowed());
  const hostile: Waypoint[][] = [
    [{ x: Number.NaN, y: 0 }],
    [{ x: Infinity, y: -Infinity }],
    ...NUMERIC_EDGES.filter((edge): edge is number => typeof edge === "number")
      .map((edge) => [{ x: edge, y: edge }]),
  ];
  for (const list of hostile) {
    const points = movedSegment(list, route, 1, 25);
    if (points === null) continue;
    assert(points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)));
    assert(points.length <= MAX_WAYPOINTS);
  }
  for (const edge of NUMERIC_EDGES) {
    if (typeof edge !== "number") continue;
    const points = movedSegment([], route, 1, edge);
    assert(
      points === null ||
        points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)),
    );
  }
  // Words that name inherited properties are only text to the route.
  for (const word of PROTOTYPE_WORDS) {
    const odd = { x: 1, y: 2, [word]: 3 };
    movedSegment([odd], route, 1, 5);
  }
}

Deno.test("segmentHandles: hostile routes give no handle or finite ones", () => {
  const nan = [{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }, { x: 5, y: 5 }, {
    x: 9,
    y: 5,
  }];
  assertEquals(segmentHandles(nan, 0), []);
  const huge = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1e308, y: 0 }, {
    x: 1e308,
    y: 5,
  }];
  for (const handle of segmentHandles(huge, 0)) {
    assert(Number.isFinite(handle.at.x));
  }
  assertEquals(segmentHandles(elbowRoute(elbowed()), Number.NaN), []);
});

/**
 * A press on the segment handle of the Z, as the scene builds it.
 */
function target(waypoints: readonly Waypoint[] = []): BendTarget {
  const path = elbowed(waypoints);
  const handle = present(segmentHandles(elbowRoute(path), 1)[0]);
  return {
    connector: "line",
    handle,
    waypoints,
    start: path.start,
    end: path.end,
    route: elbowRoute(path),
  };
}

Deno.test("dragBend: a segment handle moves the piece by the pointer's travel along its normal", () => {
  const gesture = startBend(target(), { x: 100, y: 100 });
  assertEquals(
    dragBend(gesture, { x: 102, y: 100 }, { x: 0, y: 0 }, 1, 6),
    false,
  );
  assertEquals(
    dragBend(gesture, { x: 160, y: 300 }, { x: 0, y: 0 }, 1, 6),
    true,
  );
  // Travel along y is ignored: the upright piece moves left and right only.
  assertEquals(gesture.points, [{ x: 410, y: 50 }, { x: 410, y: 350 }]);
  // At 200% the same pointer travel is half the board distance.
  const zoomed = startBend(target(), { x: 100, y: 100 });
  dragBend(zoomed, { x: 160, y: 100 }, { x: 0, y: 0 }, 2, 6);
  assertEquals(zoomed.points, [{ x: 380, y: 50 }, { x: 380, y: 350 }]);
});

Deno.test("dragBend: a segment handle without a route, or past the bound, changes nothing", () => {
  const { route: _route, ...bare } = target();
  const gesture = startBend(bare, { x: 0, y: 0 });
  assertEquals(dragBend(gesture, { x: 50, y: 0 }, { x: 0, y: 0 }, 1, 6), true);
  assertEquals(gesture.points, null);
  const far = startBend(target(), { x: 0, y: 0 });
  dragBend(far, { x: 5e9, y: 0 }, { x: 0, y: 0 }, 1, 6);
  assertEquals(far.points, null);
  const still = startBend(target(), { x: 0, y: 0 });
  dragBend(still, { x: 0, y: 40 }, { x: 0, y: 0 }, 1, 6);
  assertEquals(
    still.points,
    [],
    "no travel along the normal leaves the waypoints as they are",
  );
});
