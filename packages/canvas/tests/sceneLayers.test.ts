/**
 * The board's layers as the scene reads them (#135, ADR-0134): each layer's place, a block on its
 * outermost holder's layer, Default for a layer the board does not have, and Default never hidden
 * or locked. Hostile ids, loops of holders and repeated layers give honest answers.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type LayeredSceneBlock, type SceneLayer, SceneLayers } from "../src/sceneLayers.ts";

const DEFAULT: SceneLayer = { id: "default", hidden: false, locked: false };
const TOP: SceneLayer = { id: "top", hidden: false, locked: false };

/**
 * A lookup over `blocks` by id.
 */
function lookup(
  blocks: Record<string, LayeredSceneBlock>,
): (id: string) => LayeredSceneBlock | undefined {
  const map = new Map(Object.entries(blocks));
  return (id) => map.get(id);
}

Deno.test("scene layers: a board with only Default puts every block on the bottom place", () => {
  const layers = new SceneLayers();
  assertEquals(layers.layered, false);
  const blockOf = lookup({ note: { parent: null, layer: "top" } });
  // Nothing set yet, and Default alone, read the same.
  assertEquals(layers.levelOf("note", blockOf), 0);
  assertEquals(layers.layerOf("note", blockOf), "default");
  assertEquals(layers.set([DEFAULT]), { order: true, hidden: false, locked: false });
  assertEquals(layers.layered, false);
  assertEquals(layers.levelOf("note", blockOf), 0);
  assertEquals(layers.hides("note", blockOf), false);
  assertEquals(layers.locks("note", blockOf), false);
});

Deno.test("scene layers: a block stacks at its layer's place, Default for an unknown layer", () => {
  const layers = new SceneLayers();
  layers.set([DEFAULT, { id: "middle", hidden: false, locked: false }, TOP]);
  const blockOf = lookup({
    low: { parent: null },
    middle: { parent: null, layer: "middle" },
    high: { parent: null, layer: "top" },
    lost: { parent: null, layer: "removed" },
  });
  assertEquals(layers.levelOf("low", blockOf), 0);
  assertEquals(layers.levelOf("middle", blockOf), 1);
  assertEquals(layers.levelOf("high", blockOf), 2);
  assertEquals(layers.levelOf("lost", blockOf), 0);
  assertEquals(layers.layerOf("lost", blockOf), "default");
  // A block the scene does not have reads as on Default.
  assertEquals(layers.levelOf("missing", blockOf), 0);
});

Deno.test("scene layers: Default moved above another layer stacks above it", () => {
  const layers = new SceneLayers();
  layers.set([TOP, DEFAULT]);
  const blockOf = lookup({ low: { parent: null }, high: { parent: null, layer: "top" } });
  assertEquals(layers.levelOf("low", blockOf), 1);
  assertEquals(layers.levelOf("high", blockOf), 0);
});

Deno.test("scene layers: a held block is on its outermost holder's layer", () => {
  const layers = new SceneLayers();
  layers.set([DEFAULT, TOP]);
  const blockOf = lookup({
    frame: { parent: null, layer: "top" },
    inner: { parent: "frame" },
    deep: { parent: "inner", layer: "default" },
    // A holder the scene does not have: the block's own layer.
    orphan: { parent: "gone", layer: "top" },
  });
  assertEquals(layers.layerOf("inner", blockOf), "top");
  assertEquals(layers.layerOf("deep", blockOf), "top");
  assertEquals(layers.layerOf("orphan", blockOf), "top");
});

Deno.test("scene layers: a loop of holders stops where it comes back round", () => {
  const layers = new SceneLayers();
  layers.set([DEFAULT, TOP]);
  const blockOf = lookup({
    one: { parent: "two", layer: "top" },
    two: { parent: "one" },
    self: { parent: "self", layer: "top" },
  });
  // Each answer is a layer the board has; none hangs.
  assert(["top", "default"].includes(layers.layerOf("one", blockOf)));
  assert(["top", "default"].includes(layers.layerOf("two", blockOf)));
  assertEquals(layers.layerOf("self", blockOf), "top");
});

Deno.test("scene layers: hidden and locked layers hide and lock their blocks, never Default", () => {
  const layers = new SceneLayers();
  const changes = layers.set([
    { id: "default", hidden: true, locked: true },
    { id: "top", hidden: true, locked: false },
    { id: "fixed", hidden: false, locked: true },
  ]);
  assertEquals(changes, { order: true, hidden: true, locked: true });
  const blockOf = lookup({
    low: { parent: null },
    high: { parent: null, layer: "top" },
    held: { parent: "high" },
    pinned: { parent: null, layer: "fixed" },
  });
  assertEquals(layers.hides("low", blockOf), false);
  assertEquals(layers.locks("low", blockOf), false);
  assertEquals(layers.hides("high", blockOf), true);
  assertEquals(layers.hides("held", blockOf), true);
  assertEquals(layers.locks("high", blockOf), false);
  assertEquals(layers.locks("pinned", blockOf), true);
  assertEquals(layers.anyHidden && layers.anyLocked, true);
});

Deno.test("scene layers: set answers only what changed", () => {
  const layers = new SceneLayers();
  layers.set([DEFAULT, TOP]);
  assertEquals(layers.set([DEFAULT, TOP]), { order: false, hidden: false, locked: false });
  assertEquals(
    layers.set([DEFAULT, { ...TOP, hidden: true }]),
    { order: false, hidden: true, locked: false },
  );
  assertEquals(
    layers.set([DEFAULT, { ...TOP, hidden: true, locked: true }]),
    { order: false, hidden: false, locked: true },
  );
  assertEquals(
    layers.set([{ ...TOP, hidden: true, locked: true }, DEFAULT]),
    { order: true, hidden: false, locked: false },
  );
  // Back to Default alone.
  assertEquals(layers.set([]), { order: true, hidden: true, locked: true });
  assertEquals(layers.layered, false);
});

Deno.test("scene layers: a layer listed twice keeps its first place", () => {
  const layers = new SceneLayers();
  layers.set([DEFAULT, TOP, { id: "default", hidden: false, locked: false }]);
  const blockOf = lookup({ low: { parent: null }, high: { parent: null, layer: "top" } });
  assertEquals(layers.levelOf("low", blockOf), 0);
  assertEquals(layers.levelOf("high", blockOf), 1);
});

Deno.test("scene layers: prototype names are ordinary ids", async () => {
  await expectPrototypeUntouched(() => {
    const layers = new SceneLayers();
    const given = PROTOTYPE_WORDS.map((id): SceneLayer => ({ id, hidden: true, locked: true }));
    layers.set([DEFAULT, ...given]);
    for (const [at, word] of PROTOTYPE_WORDS.entries()) {
      const blockOf = lookup({ [`block-${at}`]: { parent: null, layer: word } });
      assertEquals(layers.layerOf(`block-${at}`, blockOf), word);
      assertEquals(layers.levelOf(`block-${at}`, blockOf), at + 1);
      assertEquals(layers.hides(`block-${at}`, blockOf), true);
    }
    // A block naming a prototype word the board does not have is on Default.
    const other = new SceneLayers();
    other.set([DEFAULT, TOP]);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(other.layerOf("x", lookup({ x: { parent: null, layer: word } })), "default");
    }
  });
});

Deno.test("scene layers: 200 layers and 10,000 blocks read quickly", () => {
  const layers = new SceneLayers();
  const given: SceneLayer[] = [DEFAULT];
  for (let at = 1; at < 200; at++) {
    given.push({ id: `l${at}`, hidden: at % 2 === 0, locked: false });
  }
  layers.set(given);
  const blocks: Record<string, LayeredSceneBlock> = {};
  for (let at = 0; at < 10_000; at++) {
    blocks[`b${at}`] = at % 3 === 0
      ? { parent: null, layer: `l${at % 200}` }
      : { parent: `b${at - (at % 3)}` };
  }
  const blockOf = lookup(blocks);
  const started = performance.now();
  let hidden = 0;
  for (const id of Object.keys(blocks)) {
    if (layers.hides(id, blockOf)) hidden++;
    assert(layers.levelOf(id, blockOf) < 200);
  }
  assert(hidden > 0);
  assertFasterThan(performance.now() - started, 500, "10,000 blocks read in under 500 ms");
});
