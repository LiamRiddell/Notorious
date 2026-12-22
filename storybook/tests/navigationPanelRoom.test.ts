import { assertEquals, assertStringIncludes } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  type PanelRoom,
  panelRoomProblems,
  type RoomRect,
} from "../harness/navigationPanelRoom.ts";

/**
 * A rectangle from its sides.
 */
function rect(left: number, top: number, right: number, bottom: number): RoomRect {
  return { left, top, right, bottom };
}

/**
 * A panel 256 px wide in an 800 by 600 window: the list from 100 to 480, the foot from 480 to 600.
 */
function room(overrides: Partial<PanelRoom> = {}): PanelRoom {
  return {
    list: rect(0, 100, 256, 480),
    foot: rect(0, 480, 256, 600),
    parts: [rect(8, 110, 248, 140), rect(8, 490, 248, 520)],
    windowWidth: 800,
    windowHeight: 600,
    ...overrides,
  };
}

Deno.test("panel room: a list above the foot, inside the window, passes", () => {
  assertEquals(panelRoomProblems(room()), []);
  assertEquals(panelRoomProblems(room({ list: rect(0, 100, 256, 480.9) })), []);
});

Deno.test("panel room: the foot moved over the list fails", () => {
  const found = panelRoomProblems(room({ foot: rect(0, 400, 256, 520) }));
  assertEquals(found.length, 1);
  assertStringIncludes(found[0] ?? "", "the foot has its own room");
});

Deno.test("panel room: a foot or a part past the window fails", () => {
  assertEquals(panelRoomProblems(room({ foot: rect(0, 480, 256, 640) })).length, 1);
  assertEquals(panelRoomProblems(room({ parts: [rect(8, 110, 900, 140)] })).length, 1);
  assertEquals(panelRoomProblems(room({ parts: [rect(-20, 110, 100, 140)] })).length, 1);
  assertEquals(panelRoomProblems(room({ windowWidth: 200 })).length, 1);
});

Deno.test("panel room: no list, no foot or unreadable numbers are refused, never passed", () => {
  assertEquals(panelRoomProblems(room({ list: null })).length, 1);
  assertEquals(panelRoomProblems(room({ foot: null })).length, 1);
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    assertEquals(panelRoomProblems(room({ foot: rect(0, edge, 256, 600) })).length, 1);
    assertEquals(panelRoomProblems(room({ parts: [rect(0, 0, edge, 10)] })).length, 1);
  }
});

Deno.test("panel room: a window size that is not a number is refused", () => {
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    assertEquals(panelRoomProblems(room({ windowWidth: edge })).length, 1);
    assertEquals(panelRoomProblems(room({ windowHeight: edge })).length, 1);
  }
});
