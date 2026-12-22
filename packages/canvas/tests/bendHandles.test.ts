/**
 * @module
 * The bend handles of a connector (#102, ADR-0198) and the rules of dragging them: a handle on
 * each waypoint and at the middle of each stretch long enough to hold one, the nearest in reach
 * grabbed (a waypoint before a stretch), the waypoints a drag makes (added in place, moved,
 * snapped level or upright, merged into an end or a neighbor, never past 64), a double press
 * removing a waypoint, and the routes drawing a bend ahead of the board and putting it back.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  type ConnectorPath,
  connectorPath,
  MAX_WAYPOINTS,
  type OutlinedBlock,
  type PathEnd,
  type Waypoint,
} from "@notorious/model/blocks";
import {
  bendHandleAt,
  bendHandles,
  bentWaypoints,
  MERGE_REACH,
  SNAP_REACH,
  snapToNeighbors,
  STRETCH_MIN_PIXELS,
  withoutWaypoint,
} from "../src/bendHandles.ts";
import {
  bendReach,
  type BendTarget,
  DOUBLE_PRESS_MS,
  dragBend,
  isDoublePress,
  startBend,
} from "../src/bendInput.ts";
import { ConnectorRoutes, type RoutedConnector } from "../src/connectorRoutes.ts";

const LEFT: OutlinedBlock = { kind: "note", x: 0, y: 0, w: 200, h: 100 };
const RIGHT: OutlinedBlock = { kind: "note", x: 600, y: 0, w: 200, h: 100 };
const FROM: PathEnd = { block: LEFT, anchor: "right" };
const TO: PathEnd = { block: RIGHT, anchor: "left" };

/**
 * A straight path from LEFT to RIGHT bent through `via`.
 */
function straight(via: readonly Waypoint[] = []): ConnectorPath {
  return present(connectorPath(FROM, TO, 2, undefined, "straight", via));
}

const AT = { snap: SNAP_REACH, merge: MERGE_REACH };
const ENDS = { start: { x: 200, y: 50 }, end: { x: 600, y: 50 } };

Deno.test("bendHandles: a stretch's handle at the middle of a line with no waypoints", () => {
  const handles = bendHandles(straight(), [], 10);
  assertEquals(handles.length, 1);
  const [only] = handles;
  assertEquals(only?.kind, "stretch");
  assertEquals(only?.index, 0);
  // The drawn line stops inside the arrowhead, so its middle is a few units short of 400.
  assertAlmostEquals(present(only).at.x, 400, 5);
  assertAlmostEquals(present(only).at.y, 50, 1e-9);
});

Deno.test("bendHandles: a handle on each waypoint and one at the middle of each stretch between", () => {
  const via = [{ x: 300, y: 150 }, { x: 500, y: -50 }];
  const handles = bendHandles(straight(via), via, 10);
  assertEquals(handles.map((handle) => `${handle.kind}${handle.index}`), [
    "waypoint0",
    "waypoint1",
    "stretch0",
    "stretch1",
    "stretch2",
  ]);
  const middle = (index: number) =>
    present(handles.find((h) => h.kind === "stretch" && h.index === index)).at;
  assertAlmostEquals(middle(1).x, 400, 5);
  assertAlmostEquals(middle(1).y, 50, 1e-9);
  // The first stretch's handle lies on the piece from the start to the first waypoint.
  assertAlmostEquals(middle(0).x, 250, 3);
});

Deno.test("bendHandles: a stretch shorter than the minimum has no handle, so none sits on a waypoint's", () => {
  const via = [{ x: 205, y: 50 }];
  const handles = bendHandles(straight(via), via, STRETCH_MIN_PIXELS);
  assertEquals(handles.filter((handle) => handle.kind === "stretch").map((h) => h.index), [1]);
  // At 64 waypoints no stretch handle is offered, since a drag from it could add none.
  const full = Array.from({ length: MAX_WAYPOINTS }, (_, at) => ({ x: 210 + at * 5, y: 50 }));
  const handles64 = bendHandles(straight(full), full, 0);
  assertEquals(handles64.length, MAX_WAYPOINTS);
  assert(handles64.every((handle) => handle.kind === "waypoint"));
});

Deno.test("bendHandles: hostile paths and lists give no handle or a finite one", () => {
  const path = straight();
  assertEquals(bendHandles({ ...path, line: [] }, [], 10), []);
  assertEquals(bendHandles({ ...path, line: [path.start, path.start] }, [], 10), []);
  const nan = bendHandles(path, [{ x: Number.NaN, y: 0 }], 10);
  for (const handle of nan.filter((each) => each.kind === "stretch")) {
    assert(Number.isFinite(handle.at.x) && Number.isFinite(handle.at.y));
  }
  for (const edge of NUMERIC_EDGES) {
    if (typeof edge !== "number") continue;
    const handles = bendHandles(path, [{ x: edge, y: edge }], edge);
    assert(handles.every((handle) => handle.kind === "waypoint" || Number.isFinite(handle.at.x)));
  }
  // Waypoints that double back along the line keep their order along it.
  const back = [{ x: 500, y: 50 }, { x: 300, y: 50 }];
  const handles = bendHandles(straight(back), back, 0);
  assertEquals(handles.length, 5);
});

Deno.test("bendHandleAt: the nearest in reach, a waypoint's before a stretch's, none out of reach", () => {
  const via = [{ x: 400, y: 52 }];
  const handles = bendHandles(straight(via), via, 0);
  const found = bendHandleAt(handles, { x: 401, y: 51 }, 6);
  assertEquals([found?.kind, found?.index], ["waypoint", 0]);
  assertEquals(bendHandleAt(handles, { x: 400, y: 70 }, 6), undefined);
  assertEquals(bendHandleAt([], { x: 0, y: 0 }, 6), undefined);
  assertEquals(
    bendHandleAt(handles, { x: 400, y: 52 }, 0)?.kind,
    "waypoint",
    "reach 0 takes an exact hit",
  );
  assertEquals(bendHandleAt(handles, { x: Number.NaN, y: 0 }, 6), undefined);
  assertEquals(bendHandleAt(handles, { x: 400, y: 52 }, Number.NaN), undefined);
});

Deno.test("bentWaypoints: a stretch's handle adds a waypoint at its place, a waypoint's moves it", () => {
  const list = [{ x: 300, y: 150 }, { x: 500, y: 150 }];
  const added = bentWaypoints(list, { kind: "stretch", index: 1 }, { x: 400, y: 250 }, ENDS, AT);
  assertEquals(added.points, [{ x: 300, y: 150 }, { x: 400, y: 250 }, { x: 500, y: 150 }]);
  assertEquals(added.merged, false);
  const first = bentWaypoints(list, { kind: "stretch", index: 0 }, { x: 250, y: 90 }, ENDS, AT);
  assertEquals(first.points[0], { x: 250, y: 90 });
  const last = bentWaypoints(list, { kind: "stretch", index: 2 }, { x: 550, y: 90 }, ENDS, AT);
  assertEquals(last.points[2], { x: 550, y: 90 });
  const moved = bentWaypoints(list, { kind: "waypoint", index: 0 }, { x: 320, y: 260 }, ENDS, AT);
  assertEquals(moved.points, [{ x: 320, y: 260 }, { x: 500, y: 150 }]);
  assertEquals(list, [{ x: 300, y: 150 }, { x: 500, y: 150 }], "the list given is not changed");
});

Deno.test("bentWaypoints: dropped on an end or a neighbor a waypoint is merged away", () => {
  const list = [{ x: 300, y: 150 }, { x: 500, y: 150 }];
  const onStart = bentWaypoints(list, { kind: "waypoint", index: 0 }, { x: 205, y: 53 }, ENDS, AT);
  assertEquals([onStart.points, onStart.merged], [[{ x: 500, y: 150 }], true]);
  const onEnd = bentWaypoints(list, { kind: "waypoint", index: 1 }, { x: 597, y: 49 }, ENDS, AT);
  assertEquals([onEnd.points, onEnd.merged], [[{ x: 300, y: 150 }], true]);
  const onNeighbor = bentWaypoints(
    list,
    { kind: "waypoint", index: 0 },
    { x: 497, y: 148 },
    ENDS,
    AT,
  );
  assertEquals([onNeighbor.points, onNeighbor.merged], [[{ x: 500, y: 150 }], true]);
  // Added beside an end, the new waypoint is not kept.
  const near = bentWaypoints([], { kind: "stretch", index: 0 }, { x: 203, y: 50 }, ENDS, AT);
  assertEquals([near.points, near.merged], [[], true]);
  // Just outside the reach it stays.
  const apart = bentWaypoints(
    list,
    { kind: "waypoint", index: 0 },
    { x: 200 + MERGE_REACH + 1, y: 50 },
    ENDS,
    { snap: 0, merge: MERGE_REACH },
  );
  assertEquals(apart.merged, false);
});

Deno.test("bentWaypoints: snaps level or upright with the two neighbors, each axis alone", () => {
  const list = [{ x: 300, y: 150 }];
  const level = bentWaypoints(list, { kind: "waypoint", index: 0 }, { x: 350, y: 54 }, ENDS, AT);
  assertEquals(level.points, [{ x: 350, y: 50 }]);
  const upright = bentWaypoints(
    list,
    { kind: "waypoint", index: 0 },
    { x: 203 + 100, y: 200 },
    ENDS,
    { snap: 6, merge: 0 },
  );
  assertEquals(upright.points, [{ x: 303, y: 200 }], "no neighbor within reach of 303");
  const upstart = bentWaypoints(list, { kind: "waypoint", index: 0 }, { x: 204, y: 200 }, ENDS, {
    snap: 6,
    merge: 0,
  });
  assertEquals(upstart.points, [{ x: 200, y: 200 }]);
  const none = bentWaypoints(list, { kind: "waypoint", index: 0 }, { x: 350, y: 54 }, ENDS, {
    snap: 0,
    merge: 0,
  });
  assertEquals(none.points, [{ x: 350, y: 54 }]);
});

Deno.test("bentWaypoints: a 65th waypoint is not added; a waypoint's own move at 64 is", () => {
  const full = Array.from({ length: MAX_WAYPOINTS }, (_, at) => ({ x: 210 + at * 5, y: 120 }));
  const refused = bentWaypoints(full, { kind: "stretch", index: 3 }, { x: 300, y: 300 }, ENDS, AT);
  assertEquals([refused.points.length, refused.merged], [MAX_WAYPOINTS, true]);
  const moved = bentWaypoints(full, { kind: "waypoint", index: 3 }, { x: 300, y: 300 }, ENDS, AT);
  assertEquals([moved.points.length, moved.merged], [MAX_WAYPOINTS, false]);
});

Deno.test("hostile: bentWaypoints with points that are no numbers or names of inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    for (const edge of NUMERIC_EDGES) {
      if (typeof edge !== "number") continue;
      const result = bentWaypoints(
        [{ x: 300, y: 150 }],
        { kind: "waypoint", index: 0 },
        { x: edge, y: edge },
        ENDS,
        AT,
      );
      assert(
        result.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y)),
        `${edge}`,
      );
    }
    for (const word of PROTOTYPE_WORDS) {
      const kind = word === "stretch" ? "stretch" : "waypoint";
      const result = bentWaypoints([], { kind, index: 0 }, { x: 300, y: 150 }, ENDS, AT);
      assert(result.points.length <= 1, word);
    }
    // An index past the list, or negative, changes nothing it should not.
    for (const index of [-1, 5, 1.5, Number.NaN]) {
      const result = bentWaypoints(
        [{ x: 1, y: 1 }],
        { kind: "waypoint", index },
        { x: 300, y: 150 },
        ENDS,
        AT,
      );
      assert(result.points.length <= 2, `${index}`);
    }
  });
});

Deno.test("snapToNeighbors and withoutWaypoint on ordinary, empty and out of range input", () => {
  assertEquals(snapToNeighbors({ x: 5, y: 5 }, [], 6), { x: 5, y: 5 });
  assertEquals(snapToNeighbors({ x: 5, y: 5 }, [{ x: 8, y: 100 }], 6), { x: 8, y: 5 });
  assertEquals(snapToNeighbors({ x: 5, y: 5 }, [{ x: 8, y: 100 }, { x: 6, y: 9 }], 6), {
    x: 6,
    y: 9,
  });
  assertEquals(snapToNeighbors({ x: 5, y: 5 }, [{ x: 5, y: 5 }], 0), { x: 5, y: 5 });
  const list = [{ x: 1, y: 1 }, { x: 2, y: 2 }];
  assertEquals(withoutWaypoint(list, 0), [{ x: 2, y: 2 }]);
  assertEquals(withoutWaypoint(list, 9), list);
  assertEquals(withoutWaypoint(list, -1), list);
  assertEquals(withoutWaypoint([], 0), []);
});

/**
 * A target on a connector with the given handle.
 */
function target(kind: "waypoint" | "stretch", index: number): BendTarget {
  return {
    connector: "c",
    handle: { kind, index, at: { x: 400, y: 50 } },
    waypoints: [{ x: 400, y: 50 }],
    ...ENDS,
  };
}

Deno.test("dragBend: not a drag until the threshold, then the waypoints the pointer makes", () => {
  const gesture = startBend(target("waypoint", 0), { x: 400, y: 50 });
  assertEquals(dragBend(gesture, { x: 401, y: 50 }, { x: 401, y: 50 }, 1, 3), false);
  assertEquals([gesture.moved, gesture.points], [false, null]);
  assertEquals(dragBend(gesture, { x: 410, y: 150 }, { x: 410, y: 150 }, 1, 3), true);
  assertEquals(gesture.points, [{ x: 410, y: 150 }]);
  // Back near the start it stays a drag.
  assertEquals(dragBend(gesture, { x: 400, y: 50 }, { x: 400, y: 150 }, 1, 3), true);
  assertEquals(gesture.points, [{ x: 400, y: 150 }]);
});

Deno.test("dragBend: reaches scale with the zoom, and a pointer that is no number leaves the drag as it was", () => {
  const zoomed = startBend(target("waypoint", 0), { x: 0, y: 0 });
  dragBend(zoomed, { x: 50, y: 50 }, { x: 301, y: 102 }, 0.5, 3);
  // At half zoom the 8 pixel merge reach is 16 units: (301, 102) is 52 from the end.
  assertEquals(zoomed.points, [{ x: 301, y: 102 }]);
  const broken = startBend(target("waypoint", 0), { x: 0, y: 0 });
  assertEquals(dragBend(broken, { x: 50, y: 50 }, { x: Number.NaN, y: 4 }, 1, 3), false);
  assertEquals(broken.points, null);
  for (const zoom of [0, -1, Number.NaN, Infinity]) {
    const gesture = startBend(target("waypoint", 0), { x: 0, y: 0 });
    dragBend(gesture, { x: 50, y: 50 }, { x: 300, y: 100 }, zoom, 3);
    assert(
      gesture.points === null || gesture.points.every((point) => Number.isFinite(point.x)),
      `${zoom}`,
    );
  }
});

Deno.test("isDoublePress: the same waypoint of the same connector within the time, nothing else", () => {
  const last = { connector: "c", index: 0, time: 1_000 };
  assert(isDoublePress(last, target("waypoint", 0), 1_000 + DOUBLE_PRESS_MS));
  assert(!isDoublePress(last, target("waypoint", 0), 1_000 + DOUBLE_PRESS_MS + 1));
  assert(!isDoublePress(last, target("waypoint", 1), 1_100));
  assert(!isDoublePress(last, target("stretch", 0), 1_100));
  assert(!isDoublePress({ ...last, connector: "other" }, target("waypoint", 0), 1_100));
  assert(!isDoublePress(null, target("waypoint", 0), 1_100));
  assert(!isDoublePress(last, target("waypoint", 0), 900), "a clock that went back");
  assert(!isDoublePress(last, target("waypoint", 0), Number.NaN));
});

Deno.test("bendReach: six pixels at the zoom, a finger's more, none for a zoom that is no number", () => {
  assertEquals(bendReach(1), 6);
  assertEquals(bendReach(2), 3);
  assertEquals(bendReach(0.5, 2), 24);
  for (const zoom of [0, -1, Number.NaN, Infinity]) {
    assertEquals(bendReach(zoom), 0, `${zoom}`);
  }
});

/**
 * A connector between two free points, which the routes draw straight.
 */
interface Line extends RoutedConnector {
  readonly waypoints?: readonly Waypoint[];
}

Deno.test("routes: a bend is drawn through its points ahead of the board, and put back by null", () => {
  const routes = new ConnectorRoutes<Line>();
  const line: Line = { id: "c", from: { x: 0, y: 0 }, to: { x: 400, y: 0 } };
  routes.load([line]);
  const ends = (): [PathEnd, PathEnd] => [{ point: { x: 0, y: 0 } }, { point: { x: 400, y: 0 } }];
  routes.routeAll(ends, 2);
  assertEquals(present(routes.paths.get("c")).line.length, 2);
  routes.bend("c", [{ x: 200, y: 150 }]);
  routes.route(["c"], ends, 2);
  assertEquals(present(routes.paths.get("c")).line.length, 3, "through the dragged point");
  assertEquals(routes.waypointsOf("c"), [{ x: 200, y: 150 }]);
  routes.bend("c", null);
  routes.route(["c"], ends, 2);
  assertEquals(present(routes.paths.get("c")).line.length, 2);
  assertEquals(routes.waypointsOf("c"), []);
  // The board's own waypoints are drawn when no drag is.
  routes.put({ ...line, waypoints: [{ x: 100, y: 80 }, { x: 300, y: 80 }] });
  routes.route(["c"], ends, 2);
  assertEquals(present(routes.paths.get("c")).line.length, 4);
  // A connector removed takes its drag with it.
  routes.bend("c", [{ x: 1, y: 1 }]);
  routes.remove("c");
  assertEquals(routes.waypointsOf("c"), []);
});
