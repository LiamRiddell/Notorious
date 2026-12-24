/**
 * @module
 * A copy made from the board as the page draws it. The page puts fields of its own on a block to
 * draw it (a picture it decoded, a table's covers, a tag's name and color, a link's board), and a
 * paste refuses a field it does not know, so a copy that carried one pasted nothing at all: not the
 * picture, and not one block copied with it. `DRAWN_ONLY` is typed as every field a drawn block has
 * and a board's block has not, so a new one does not compile until it is listed here, and then
 * fails until the copy leaves it behind.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { LOADING_PICTURE, type SceneBlock } from "@notorious/canvas";
import { type Block, NO_STYLE } from "@notorious/model/blocks";
import { readFragment } from "@notorious/model/fragment";
import { sceneFragment } from "../src/boardFragments.ts";

/**
 * A picture the vault holds, as an image block names it.
 */
const PICTURE = { asset: "01MAK8KZSSWEHM58PJBYPRA7G6.png", width: 1600, height: 1000 };

/**
 * Every field the page adds to draw a block, each with a value it gives.
 */
const DRAWN_ONLY: Required<Pick<SceneBlock, Exclude<keyof SceneBlock, keyof Block>>> = {
  picture: LOADING_PICTURE,
  covers: new Map([[PICTURE.asset, LOADING_PICTURE]]),
  chips: [{ id: "urgent", name: "Urgent", color: "red" }],
  link: { state: "ok", name: "Budget", project: null, preview: null },
};

/**
 * A block as the board holds it, with `fields` of its own.
 */
function block(id: string, fields: Partial<SceneBlock>): SceneBlock {
  const place = { x: 0, y: 0, w: 200, h: 100, z: "a0", parent: null, collapsed: false };
  const words = { title: "", text: "", style: NO_STYLE };
  return { id, kind: "sticky", ...place, ...words, locked: false, lockedBy: null, ...fields };
}

/**
 * What a paste reads of a copy of `blocks`: through the clipboard, which holds text.
 */
function pasted(blocks: readonly SceneBlock[]): ReturnType<typeof readFragment> {
  const copy = sceneFragment(blocks, [], blocks.map((each) => each.id), null);
  assert(copy.ok, JSON.stringify(copy));
  return readFragment(JSON.parse(JSON.stringify(copy.fragment)));
}

for (const [field, value] of Object.entries(DRAWN_ONLY)) {
  Deno.test(`copy: a block drawn with "${field}" pastes, and the field stays behind`, () => {
    const read = pasted([block("drawn", { [field]: value })]);
    assert(read.ok, JSON.stringify(read));
    assertEquals(Object.hasOwn(read.fragment.blocks[0] ?? {}, field), false);
  });
}

Deno.test("copy: a picture and the sticky beside it both paste, the picture showing the same file", () => {
  const read = pasted([
    block("photo", { kind: "image", text: "Hills", image: PICTURE, picture: LOADING_PICTURE }),
    block("beside", { text: "Beside it" }),
  ]);
  assert(read.ok, JSON.stringify(read));
  assertEquals(read.fragment.blocks.map((each) => [each.kind, each.text, each.image]), [
    ["sticky", "Beside it", undefined],
    ["image", "Hills", PICTURE],
  ]);
});

Deno.test("copy: the board's own block keeps what the page drew on it", () => {
  const drawn = block("photo", { kind: "image", image: PICTURE, picture: LOADING_PICTURE });
  pasted([drawn]);
  assertEquals(drawn.picture, LOADING_PICTURE, "copying changes nothing on the board");
});

Deno.test("copy: a block of a kind this build does not know is left out, whatever it carries", () => {
  const copy = sceneFragment(
    [block("known", { text: "Kept" }), block("odd", { kind: "__proto__", ...DRAWN_ONLY })],
    [],
    ["known"],
    null,
  );
  assert(copy.ok, JSON.stringify(copy));
  assertEquals(copy.fragment.blocks.map((each) => each.text), ["Kept"]);
  const alone = sceneFragment([block("odd", { kind: "constructor" })], [], ["odd"], null);
  assertEquals(alone.ok, false, "a copy of nothing this build knows is refused, never made empty");
});
