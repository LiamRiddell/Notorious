/**
 * Find wired to a board on screen (boardFindWiring.ts, #210): the search over the core asks for
 * this board only, with the best 1,000, and the frame shown for content a hidden frame holds is the
 * outermost one that hides it, with loops and hostile ids answered honestly.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { Bridge } from "../src/bridge.ts";
import { fakeCore } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_SEARCH_HITS } from "@notorious/protocol";
import { hidingFrame, searchThroughCore } from "../src/boardFindWiring.ts";

/**
 * A block as the scene holds it: where it sits, who holds it and whether it hides its contents.
 */
function block(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "frame",
    x: 0,
    y: 0,
    w: 100,
    h: 50,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A scene holding `blocks`, read by id.
 */
function sceneOf(...blocks: SceneBlock[]) {
  const map = new Map(blocks.map((each) => [each.id, each]));
  return { block: (id: string) => map.get(id) };
}

Deno.test("hidingFrame: the frame that hides the block is the one shown", () => {
  const scene = sceneOf(
    block("note", { kind: "note", parent: "frame" }),
    block("frame", { x: 10, y: 20, contentHidden: true }),
  );
  assertEquals(hidingFrame(scene, "note"), { x: 10, y: 20, w: 100, h: 50 });
});

Deno.test("hidingFrame: with frames inside frames, the outermost hiding one is shown", () => {
  const scene = sceneOf(
    block("note", { parent: "inner" }),
    block("inner", { x: 5, y: 5, parent: "outer", contentHidden: true }),
    block("outer", { x: 1, y: 2, contentHidden: true }),
  );
  assertEquals(hidingFrame(scene, "note")?.x, 1);
});

Deno.test("hidingFrame: nothing hides a block in a frame that shows its contents, or in none", () => {
  const scene = sceneOf(block("note", { parent: "frame" }), block("frame"), block("loose"));
  assertEquals(hidingFrame(scene, "note"), undefined);
  assertEquals(hidingFrame(scene, "loose"), undefined);
  assertEquals(hidingFrame(scene, "missing"), undefined);
});

Deno.test("hidingFrame: a loop of holders is walked once, and a holder that is gone ends the walk", () => {
  const loop = sceneOf(
    block("a", { parent: "b" }),
    block("b", { parent: "a", contentHidden: true }),
  );
  assertEquals(hidingFrame(loop, "a")?.w, 100);
  const self = sceneOf(block("a", { parent: "a", contentHidden: true }));
  assertEquals(hidingFrame(self, "a"), undefined);
  assertEquals(hidingFrame(sceneOf(block("a", { parent: "gone" })), "a"), undefined);
});

Deno.test("hidingFrame: prototype words as ids are ordinary ids", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(hidingFrame(sceneOf(), word), undefined, word);
  }
});

Deno.test("searchThroughCore: asks for this board only, the best 1,000, and answers ids, total and reading", async () => {
  // The core answers two hits and three boards still being read; the saved index is on.
  const core = fakeCore({
    answer: () =>
      Promise.resolve({
        total: 2,
        hits: [
          { id: "a", board: BOARD, kind: "note", score: 1 },
          { id: "b", board: BOARD, kind: "note", score: 0.5 },
        ],
        words: [],
        reading: 3,
        savedIndexOff: false,
      }),
  });
  const search = searchThroughCore(new Bridge(core.bindings, { firstId: 1 }), BOARD);
  assertEquals(await search("plan", ["note"]), {
    ids: ["a", "b"],
    total: 2,
    reading: 3,
    savedIndexOff: false,
  });
  assertEquals(core.sent[0], {
    type: "request",
    id: 1,
    method: "search.query",
    params: { query: "plan", limit: MAX_SEARCH_HITS, kinds: ["note"], boards: [BOARD] },
  });
});

Deno.test("searchThroughCore: an encrypted vault whose saved index is off reaches the bar", async () => {
  const core = fakeCore({
    answer: () =>
      Promise.resolve({ total: 0, hits: [], words: [], reading: 0, savedIndexOff: true }),
  });
  const search = searchThroughCore(new Bridge(core.bindings, { firstId: 1 }), BOARD);
  assertEquals((await search("plan", null))?.savedIndexOff, true);
});

Deno.test("searchThroughCore: a refusal from the core reaches the caller, which answers as no result", async () => {
  const core = fakeCore({ answer: () => Promise.reject(new Error("closed")) });
  const search = searchThroughCore(new Bridge(core.bindings), BOARD);
  await assertRejects(() => search("x", null));
});
