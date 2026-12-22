/**
 * @module
 * The core's group plans called directly (#188, ADR-0126): how `planMove` and `planResize` reach a
 * group's members, and which blocks `withMembers` names, with ordinary, boundary and hostile
 * arguments. Grouping and ungrouping are the groups plugin's (ADR-0392), tested with the app's
 * composition (`apps/desktop/plugins/tests/groupPlans.test.ts`).
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_COORDINATE } from "@notorious/model";
import { holdsBlocks, isGroupKind } from "@notorious/model/blocks";
import { planMove, planResize, withMembers } from "../src/groupPlans.ts";

/**
 * A board with stickies a, b and c, a frame f holding sticky d, and group g around a and b.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  made.addBlock({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  made.addBlock({ id: "c", kind: "sticky", x: 0, y: 300, w: 200, h: 200 });
  made.addBlock({ id: "f", kind: "frame", x: 0, y: 1000, w: 800, h: 400 });
  made.addBlock({ id: "d", kind: "sticky", x: 100, y: 1100, w: 200, h: 200, parent: "f" });
  made.addBlock({ id: "g", kind: "group", x: 0, y: 0, w: 500, h: 200 });
  for (const id of ["a", "b"]) made.setParent(id, "g");
  made.commit();
  return made;
}

Deno.test("group plans: the kinds that hold blocks are frames and groups", () => {
  assertEquals([holdsBlocks("frame"), holdsBlocks("group"), holdsBlocks("sticky")], [
    true,
    true,
    false,
  ]);
  assertEquals([isGroupKind("group"), isGroupKind("frame"), isGroupKind(undefined)], [
    true,
    false,
    false,
  ]);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals([holdsBlocks(word), isGroupKind(word)], [false, false], word);
  }
});

Deno.test("group plans: moving a group moves every member by the same step", () => {
  const made = board();
  assertEquals(planMove(made, "g", 50, -20), [
    { action: "move", id: "a", x: 50, y: -20 },
    { action: "move", id: "b", x: 350, y: -20 },
  ]);
  // Any other block, or one that is not there, is one move.
  assertEquals(planMove(made, "c", 5, 5), [{ action: "move", id: "c", x: 5, y: 5 }]);
  assertEquals(planMove(made, "missing", 5, 5), [{ action: "move", id: "missing", x: 5, y: 5 }]);
  // A step past the board's edge keeps every member on it.
  const far = planMove(made, "g", MAX_COORDINATE, 0);
  for (const edit of far) assert(edit.action === "move" && edit.x <= MAX_COORDINATE);
});

Deno.test("group plans: resizing a group scales every member about its top left corner", () => {
  const made = board();
  assertEquals(planResize(made, "g", 1000, 400), [
    { action: "move", id: "a", x: 0, y: 0 },
    { action: "resize", id: "a", w: 400, h: 400 },
    { action: "move", id: "b", x: 600, y: 0 },
    { action: "resize", id: "b", w: 400, h: 400 },
  ]);
  // Shrunk to nothing, each member keeps its kind's smallest size.
  const least = planResize(made, "g", 1, 1);
  for (const edit of least) if (edit.action === "resize") assert(edit.w >= 80 && edit.h >= 40);
  assertEquals(planResize(made, "c", 10, 10), [{ action: "resize", id: "c", w: 10, h: 10 }]);
});

Deno.test("group plans: arranging a group names each block in it after it, once", () => {
  const made = board();
  assertEquals(withMembers(made, ["g", "a"]), ["g", "a", "b"]);
  assertEquals(withMembers(made, ["c"]), ["c"]);
  assertEquals(withMembers(made, []), []);
});

Deno.test("hostile: group plans read prototype words as ids that are not there", async () => {
  const made = board();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(planMove(made, word, 0, 0), [{ action: "move", id: word, x: 0, y: 0 }]);
      assertEquals(withMembers(made, [word]), [word]);
    }
  });
});

Deno.test("group plans: a group locked in place moves and resizes as one edit the board refuses, never its members", () => {
  const locked = board();
  locked.setLocked("g", true, null);
  locked.commit();
  // The edit names the group itself, which the board's lock guard refuses by name; planning the
  // members instead made a change whose undo, which sets the group's box back, the lock refused.
  assertEquals(planMove(locked, "g", 100, 50), [{ action: "move", id: "g", x: 100, y: 50 }]);
  assertEquals(planResize(locked, "g", 1000, 400), [{
    action: "resize",
    id: "g",
    w: 1000,
    h: 400,
  }]);
  // Unlocked again it is read whole, as before.
  locked.setLocked("g", false, null);
  locked.commit();
  assertEquals(planMove(locked, "g", 100, 50).map((each) => each.action), ["move", "move"]);
  // A locked member does not lock the group: the group still plans its members.
  const member = board();
  member.setLocked("a", true, null);
  member.commit();
  assertEquals(planMove(member, "g", 100, 50).length, 2);
});
