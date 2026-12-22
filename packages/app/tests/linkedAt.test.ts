/**
 * @module
 * The block with a link a click follows while the board is presented (#1253): the block drawn
 * under the point, only when it links somewhere and neither Shift nor Alt is held. Hostile: a
 * block gone since the hit test and prototype names are no link.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { linkedBlockAt } from "../src/linkedAt.ts";

/**
 * A scene of blocks at points: `blocks` maps a block to its link, or undefined for no link.
 */
function linkScene(blocks: Readonly<Record<string, string | undefined>>, at: string | undefined) {
  return {
    blockAt: () => at,
    block: (id: string) => (Object.hasOwn(blocks, id) ? { href: blocks[id] } : undefined),
  };
}

Deno.test("present click: the block under the point is followed only when it links somewhere", () => {
  const none = { shift: false, alt: false };
  const scene = linkScene({ button: "https://example.com/", plain: undefined }, "button");
  assertEquals(linkedBlockAt(scene, { x: 1, y: 1 }, none), "button");
  assertEquals(
    linkedBlockAt(linkScene({ plain: undefined }, "plain"), { x: 1, y: 1 }, none),
    undefined,
  );
  assertEquals(linkedBlockAt(linkScene({}, undefined), { x: 1, y: 1 }, none), undefined);
  // A block that has gone since the hit test is no link.
  assertEquals(linkedBlockAt(linkScene({}, "gone"), { x: 1, y: 1 }, none), undefined);
  // Shift selects and Alt measures, so neither follows.
  assertEquals(linkedBlockAt(scene, { x: 1, y: 1 }, { shift: true, alt: false }), undefined);
  assertEquals(linkedBlockAt(scene, { x: 1, y: 1 }, { shift: false, alt: true }), undefined);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(linkedBlockAt(linkScene({}, word), { x: 1, y: 1 }, none), undefined, word);
  }
});
