/**
 * @module
 * Joining a released block to the block near it (#508, ADR-0249): the call a drag's release makes
 * (the connectors plugin's proximityConnect.ts). Ordinary: the moved blocks, once each. Boundary: the command's
 * limit and an empty move. Hostile: frames, blocks that are gone, names like inherited
 * properties, and a name given twice.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { MOST_NEAR_BLOCKS, proximityCalls } from "#connectors-page";

/**
 * A block of `kind` at the origin, as the board sends it.
 */
function block(id: string, kind = "sticky"): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: id,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
  };
}

/**
 * The call that joins `ids`.
 */
function joining(ids: readonly string[]) {
  return [{ command: "board.block.connect_near", input: { ids } }];
}

Deno.test("proximity connect: the moved blocks are joined in one call, once each", () => {
  const blocks = [block("a"), block("b"), block("c")];
  assertEquals(proximityCalls([{ id: "a" }, { id: "b" }], blocks), joining(["a", "b"]));
  assertEquals(
    proximityCalls([{ id: "b" }, { id: "a" }, { id: "b" }], blocks),
    joining(["b", "a"]),
  );
});

Deno.test("proximity connect: nothing moved, or nothing joinable, makes no call", () => {
  const blocks = [block("a"), block("f", "frame")];
  assertEquals(proximityCalls([], blocks), []);
  assertEquals(proximityCalls([{ id: "f" }], blocks), []);
  assertEquals(proximityCalls([{ id: "a" }], []), []);
});

Deno.test("proximity connect: a frame in the move is left out, since the command refuses it whole", () => {
  const blocks = [block("a"), block("f", "frame"), block("b")];
  assertEquals(
    proximityCalls([{ id: "a" }, { id: "f" }, { id: "b" }], blocks),
    joining(["a", "b"]),
  );
});

Deno.test("proximity connect: a block that is gone is left out, not asked for", () => {
  assertEquals(proximityCalls([{ id: "gone" }, { id: "a" }], [block("a")]), joining(["a"]));
});

Deno.test("proximity connect: names like inherited properties are not on the board", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(proximityCalls([{ id: word }], [block("a")]), [], word);
  }
  // The same words as real block ids are joined as any other id is.
  const odd = PROTOTYPE_WORDS.map((word) => block(word));
  assertEquals(proximityCalls([{ id: "__proto__" }], odd), joining(["__proto__"]));
});

Deno.test("proximity connect: a drag of more blocks than the command reads joins the first of them", () => {
  const blocks = Array.from({ length: MOST_NEAR_BLOCKS + 5 }, (_, index) => block(`b${index}`));
  const [call] = proximityCalls(blocks, blocks);
  const ids = call?.input["ids"];
  assertEquals(Array.isArray(ids) ? ids.length : -1, MOST_NEAR_BLOCKS);
  assertEquals(Array.isArray(ids) ? ids[0] : undefined, "b0");
});
