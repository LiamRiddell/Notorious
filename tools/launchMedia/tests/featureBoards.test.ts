import { assertEquals } from "@std/assert";
import {
  lineUpPlace,
  lineUpSetupCommands,
  lineUpTurn,
  readingCommands,
  sprintCommands,
  zoomCommands,
} from "../featureBoards.ts";
import { WALL_CLUSTER_SIZE } from "../demoBoard.ts";

Deno.test("lineUpTurn: six paced rounds of one move each, then a closing round with no calls", () => {
  const turn = lineUpTurn("board-1");
  assertEquals(turn.whenAskedAbout, "line up");
  assertEquals(turn.rounds.length, 7);
  for (const round of turn.rounds.slice(0, 6)) {
    assertEquals(round.toolCalls.length, 1);
    assertEquals(round.pauseMs !== undefined && round.pauseMs > 0, true);
  }
  assertEquals(turn.rounds[6]?.toolCalls.length, 0);
});

Deno.test("lineUpTurn: an empty board name still gives the rounds, naming no board", () => {
  assertEquals(lineUpTurn("").rounds.length, 7);
});

Deno.test("sprintCommands and readingCommands: blocks with ids that are unique on their board", () => {
  for (const calls of [sprintCommands(), readingCommands()]) {
    const ids = calls.map((call) => JSON.stringify(call).match(/"id":"([^"]+)"/)?.[1]);
    assertEquals(new Set(ids).size, ids.length);
    assertEquals(ids.includes(undefined), false);
  }
});

Deno.test("lineUpPlace: three columns, no two places the same, close enough for a small crop", () => {
  const places = Array.from({ length: 8 }, (_, index) => lineUpPlace(index));
  assertEquals(new Set(places.map((place) => `${place.x},${place.y}`)).size, 8);
  assertEquals(new Set(places.map((place) => place.x)).size, 3);
  const farthest = Math.max(...places.map((place) => Math.max(place.x, place.y)));
  assertEquals(farthest <= 720, true);
});

Deno.test("lineUpSetupCommands: removes four ideas and moves the other eight, none of them twice", () => {
  const calls = lineUpSetupCommands();
  assertEquals(calls.length, 12);
  assertEquals(calls.slice(0, 4).every((call) => call.command === "board.block.remove"), true);
  const moved = calls.slice(4).map((call) => call.input["id"]);
  assertEquals(new Set(moved).size, 8);
  assertEquals(moved.includes("idea-9"), false);
});

Deno.test("zoomCommands: two frames of stickies, so a small window holds both", () => {
  assertEquals(zoomCommands().length, 2 * (WALL_CLUSTER_SIZE + 1));
});
