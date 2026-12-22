import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertFalse } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { patchReshapes } from "../src/patchShape.ts";

const NOTE: SceneBlock = {
  id: "b1",
  kind: "note",
  x: 0,
  y: 0,
  w: 320,
  h: 200,
  title: "Trip",
  text: "Flights",
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
  parent: null,
};

/**
 * The board before a patch, as the controller reads it from the scene.
 */
function boardOf(...blocks: SceneBlock[]): (id: string) => SceneBlock | undefined {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  return (id) => byId.get(id);
}

Deno.test("patch shape: typing into a title or a text leaves the minimap as it is", () => {
  const before = boardOf(NOTE);
  assertFalse(
    patchReshapes(before, { blocks: [{ ...NOTE, text: "Flights: 2 x 640" }], removed: [] }),
  );
  assertFalse(patchReshapes(before, { blocks: [{ ...NOTE, title: "Japan" }], removed: [] }));
  assertFalse(patchReshapes(before, { blocks: [], removed: [] }));
});

Deno.test("patch shape: adding, removing, moving, resizing or another kind reshapes", () => {
  const before = boardOf(NOTE);
  const reshaped = [
    { ...NOTE, id: "b2" },
    { ...NOTE, x: 1 },
    { ...NOTE, y: -1 },
    { ...NOTE, w: 321 },
    { ...NOTE, h: 199 },
    { ...NOTE, kind: "sticky" },
  ];
  for (const block of reshaped) assert(patchReshapes(before, { blocks: [block], removed: [] }));
  assert(patchReshapes(before, { blocks: [], removed: ["b1"] }));
  // One reshaped block among text edits still counts.
  assert(
    patchReshapes(before, { blocks: [{ ...NOTE, text: "x" }, { ...NOTE, id: "b3" }], removed: [] }),
  );
});

Deno.test("patch shape: hostile values: NaN stays NaN, prototype names are plain ids", async () => {
  const odd = { ...NOTE, x: Number.NaN, w: Number.POSITIVE_INFINITY };
  assertFalse(patchReshapes(boardOf(odd), { blocks: [{ ...odd, text: "y" }], removed: [] }));
  assert(patchReshapes(boardOf(odd), { blocks: [{ ...odd, x: 0 }], removed: [] }));
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const block = { ...NOTE, id: word };
      assert(patchReshapes(boardOf(NOTE), { blocks: [block], removed: [] }));
      assertFalse(
        patchReshapes(boardOf(block), { blocks: [{ ...block, text: word }], removed: [] }),
      );
    }
  });
});

Deno.test("patch shape: a 10,000 block patch of text edits costs well under a frame", () => {
  const blocks = Array.from({ length: 10_000 }, (_, index) => ({ ...NOTE, id: `b${index}` }));
  const before = boardOf(...blocks);
  const edited = blocks.map((block) => ({ ...block, text: "typed" }));
  const start = performance.now();
  assertFalse(patchReshapes(before, { blocks: edited, removed: [] }));
  assertFasterThan(performance.now() - start, 16, "the time limit");
});
