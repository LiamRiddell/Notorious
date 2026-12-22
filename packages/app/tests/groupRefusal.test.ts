/**
 * @module
 * Why a selection cannot be grouped (#188, ADR-0126, ADR-0392), the core's reading that the
 * selection menu's Group row and the groups plugin's Ctrl+G share: two or more blocks on the
 * board, none a frame or locked in place, all in one frame or none; with ordinary, boundary and
 * hostile ids.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { FRAME_GROUP, groupRefusal, LOCKED_GROUP, SPLIT_GROUP } from "../src/groupRefusal.ts";

/**
 * A block of `kind` with its defaults.
 */
function block(id: string, kind = "sticky", parent: string | null = null, locked = false) {
  const made: SceneBlock = {
    id,
    kind,
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent,
    collapsed: false,
    z: "",
    locked,
    lockedBy: null,
    style: NO_STYLE,
  };
  return made;
}

/**
 * A reader over `blocks` by id.
 */
function reader(blocks: readonly SceneBlock[]) {
  const byId = new Map(blocks.map((each) => [each.id, each]));
  return (id: string) => byId.get(id);
}

Deno.test("group refusal: two or more blocks in one frame, none a frame or locked", () => {
  const read = reader([block("a", "sticky", "f"), block("b", "note", "f"), block("c")]);
  assertEquals(groupRefusal(["a", "b"], read), null);
  assertEquals(groupRefusal(["a", "c"], read), SPLIT_GROUP);
});

Deno.test("group refusal: fewer than two blocks on the board leaves nothing to say", () => {
  const read = reader([block("a")]);
  assertEquals(groupRefusal(["a"], read), "");
  assertEquals(groupRefusal([], read), "");
  assertEquals(groupRefusal(["a", "missing"], read), "");
});

Deno.test("group refusal: a frame, then a lock, then two frames, in that order", () => {
  const read = reader([
    block("f", "frame"),
    block("l", "sticky", null, true),
    block("a"),
    block("b", "sticky", "f"),
  ]);
  assertEquals(groupRefusal(["a", "f", "l"], read), FRAME_GROUP);
  assertEquals(groupRefusal(["a", "l", "b"], read), LOCKED_GROUP);
  assertEquals(groupRefusal(["a", "b"], read), SPLIT_GROUP);
});

Deno.test("group refusal: groups group like any block, and a kind this build does not know too", () => {
  const read = reader([block("g", "group"), block("a"), block("x", "laterKind")]);
  assertEquals(groupRefusal(["g", "a", "x"], read), null);
});

Deno.test("hostile: prototype words and look-alike ids are blocks that are not there", () => {
  expectPrototypeUntouched(() => {
    const read = reader([block("a"), block("а")]);
    assertEquals(groupRefusal([...PROTOTYPE_WORDS], read), "");
    assertEquals(groupRefusal(["a", "а"], read), null);
    assertEquals(groupRefusal(["a", ...PROTOTYPE_WORDS], read), "");
  });
});
