/**
 * @module
 * A connector's waypoints as they travel (#102, ADR-0198): the list the edits and reads take, at
 * most 64 points, each a finite point within the board and nothing else; the `waypoints` edit and
 * `connect` carrying them; and the helpers that read, store and compare them.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  CONNECTOR_WAYPOINTS,
  MAX_WAYPOINTS,
  readWaypoints,
  sameWaypoints,
  storedWaypoints,
  WAYPOINT,
} from "../module.ts";
import { BOARD_OPERATION } from "../src/collaborationMessages.ts";
import { BOARD_OPERATION_NAMES } from "../src/collaboration.ts";

Deno.test("waypoints: a point takes two finite coordinates within the board", () => {
  for (const point of [{ x: 0, y: 0 }, { x: -1e9, y: 1e9 }, { x: 0.25, y: -3.5 }]) {
    assert(check(WAYPOINT, point).ok, JSON.stringify(point));
  }
  const bad = [
    {},
    { x: 1 },
    { x: "1", y: 2 },
    { x: Number.NaN, y: 0 },
    { x: 0, y: Number.POSITIVE_INFINITY },
    { x: 1e9 + 1, y: 0 },
    { x: 0, y: -1e9 - 1 },
    { x: 1, y: 2, z: 3 },
    null,
    [1, 2],
    "1,2",
  ];
  for (const point of bad) assert(!check(WAYPOINT, point).ok, JSON.stringify(point));
  for (const edge of NUMERIC_EDGES) {
    if (typeof edge !== "number") continue;
    const inside = Number.isFinite(edge) && Math.abs(edge) <= 1e9;
    assertEquals(check(WAYPOINT, { x: edge, y: 0 }).ok, inside, `${edge}`);
  }
  for (const word of PROTOTYPE_WORDS) assert(!check(WAYPOINT, { x: 1, y: 1, [word]: 1 }).ok, word);
});

Deno.test("waypoints: a list holds 64 points and refuses a 65th", () => {
  const line = (count: number) => Array.from({ length: count }, (_, at) => ({ x: at, y: at }));
  assert(check(CONNECTOR_WAYPOINTS, []).ok);
  assert(check(CONNECTOR_WAYPOINTS, line(MAX_WAYPOINTS)).ok);
  assert(!check(CONNECTOR_WAYPOINTS, line(MAX_WAYPOINTS + 1)).ok);
  assert(!check(CONNECTOR_WAYPOINTS, { length: 1, 0: { x: 1, y: 1 } }).ok);
  assert(!check(CONNECTOR_WAYPOINTS, "points").ok);
});

Deno.test("waypoints: the waypoints edit and connect carry the list, and the edit is named", () => {
  assert(BOARD_OPERATION_NAMES.includes("waypoints"));
  assert(check(BOARD_OPERATION, { action: "waypoints", id: "c1", points: [{ x: 1, y: 2 }] }).ok);
  assert(check(BOARD_OPERATION, { action: "waypoints", id: "c1", points: [] }).ok);
  assert(!check(BOARD_OPERATION, { action: "waypoints", id: "c1" }).ok);
  assert(!check(BOARD_OPERATION, { action: "waypoints", id: "c 1", points: [] }).ok);
  assert(!check(BOARD_OPERATION, { action: "waypoints", id: "c1", points: [{ x: "1", y: 2 }] }).ok);
  const connect = { action: "connect", id: "c1", from: "a", to: "b" };
  assert(check(BOARD_OPERATION, { ...connect, waypoints: [{ x: 1, y: 2 }] }).ok);
  assert(!check(BOARD_OPERATION, { ...connect, waypoints: [{ x: 1 }] }).ok);
});

Deno.test("waypoints: stored values are read leniently, written plainly and compared by value", () => {
  assertEquals(readWaypoints([{ x: 1, y: 2 }, { x: "a" }, null, { x: -0, y: 5 }]), [
    { x: 1, y: 2 },
    { x: 0, y: 5 },
  ]);
  assertEquals(readWaypoints([null]), undefined);
  assertEquals(readWaypoints("text"), undefined);
  assertEquals(readWaypoints(Array.from({ length: 100 }, () => ({ x: 1, y: 1 })))?.length, 64);
  assertEquals(storedWaypoints([{ x: -0, y: 1 }]), [{ x: 0, y: 1 }]);
  assert(Object.is(storedWaypoints([{ x: -0, y: 1 }])[0]?.x, 0));
  assert(sameWaypoints(undefined, undefined));
  assert(sameWaypoints([], undefined));
  assert(!sameWaypoints([{ x: 0, y: 0 }], [{ x: 0, y: 0 }, { x: 0, y: 0 }]));
});
