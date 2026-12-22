/**
 * @module
 * The folds the scene draws (#550, ADR-0139): `BlockFolds` notes a block folding, unfolding and
 * changing frame, answers what the folds put away from the connectors with what a hidden frame
 * holds, counts each folded block's hidden blocks once until the folds change, and forgets every
 * fold on clear. Hostile: blocks named like inherited properties, a count asked of a block that is
 * not folded, and 10,000 folded blocks.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { BlockFolds } from "../src/blockFolds.ts";
import type { SceneConnector } from "../src/sceneConnector.ts";

/**
 * A sticky `id`, with `fields` over it.
 */
function block(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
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
 * A connector from `from` to `to`.
 */
function line(id: string, from: SceneConnector["from"], to: SceneConnector["to"]): SceneConnector {
  return { id, from, to, label: "", z: "", fromAnchor: "auto", toAnchor: "auto" };
}

/**
 * The blocks, by id.
 */
function byId(blocks: readonly SceneBlock[]): Map<string, SceneBlock> {
  return new Map(blocks.map((each) => [each.id, each]));
}

Deno.test("block folds: a block folding or unfolding changes what is put away", () => {
  const folds = new BlockFolds();
  assertFalse(folds.folding);
  const plain = block("a");
  // Arriving unfolded with nothing folded changes nothing.
  assertFalse(folds.note(plain, undefined));
  const folded = block("a", { folded: true });
  assert(folds.note(folded, plain));
  assert(folds.folding && folds.has("a"));
  // The same fold again is no change; unfolding is.
  assertFalse(folds.note(folded, folded));
  assert(folds.note(plain, folded));
  assertFalse(folds.folding);
});

Deno.test("block folds: a block changing frame while something is folded is a change", () => {
  const folds = new BlockFolds();
  const loose = block("s");
  assertFalse(folds.note(block("s", { parent: "f" }), loose), "nothing folded");
  folds.note(block("a", { folded: true }), undefined);
  assert(folds.note(block("s", { parent: "f" }), loose));
  assertFalse(folds.note(block("s", { parent: "f", x: 9 }), block("s", { parent: "f" })));
  // A removed block may have carried a flow, so it counts while something is folded.
  assert(folds.drop("s"));
  assert(folds.drop("a"));
  assertFalse(folds.drop("b"));
});

Deno.test("block folds: hidden reads the flows and takes what a hidden frame holds", () => {
  const folds = new BlockFolds();
  const blocks = [
    block("a", { folded: true }),
    block("b", { kind: "frame" }),
    block("held", { parent: "b" }),
    block("c"),
    block("s"),
  ];
  for (const each of blocks) folds.note(each, undefined);
  const lines = [line("ab", "a", "b"), line("ac", "a", "c"), line("sc", "s", "c")];
  const hidden = folds.hidden(lines, byId(blocks));
  assertEquals([...hidden].sort(), ["b", "held"]);
  assertEquals(folds.countOf("a"), 2);
  // Asked again, the count is the one worked out; a block not folded counts nothing.
  assertEquals(folds.countOf("a"), 2);
  assertEquals(folds.countOf("c"), 0);
  assertEquals(folds.countOf("gone"), 0);
  // A free end leads nowhere; with no fold, nothing is hidden and nothing counted.
  folds.note(block("a"), block("a", { folded: true }));
  assertEquals(folds.hidden([line("free", "a", { x: 1, y: 1 })], byId(blocks)).size, 0);
  assertEquals(folds.countOf("a"), 0);
});

Deno.test("block folds: clear forgets every fold and count", () => {
  const folds = new BlockFolds();
  folds.note(block("a", { folded: true }), undefined);
  folds.hidden([line("ab", "a", "b")], byId([block("a", { folded: true }), block("b")]));
  assertEquals(folds.countOf("a"), 1);
  folds.clear();
  assertFalse(folds.folding);
  assertEquals(folds.countOf("a"), 0);
  assertEquals(folds.folded().size, 0);
});

Deno.test("block folds: hostile: ids named like inherited properties fold as any other", async () => {
  await expectPrototypeUntouched(() => {
    const folds = new BlockFolds();
    const words = [...PROTOTYPE_WORDS];
    const blocks = words.map((word, at) => block(word, at === 0 ? { folded: true } : {}));
    for (const each of blocks) folds.note(each, undefined);
    const lines = words.slice(1).map((word, at) => line(`l${at}`, words[at] ?? "", word));
    const hidden = folds.hidden(lines, byId(blocks));
    assertEquals(hidden.size, new Set(words.slice(1)).size);
    assertEquals(folds.countOf(words[0] ?? ""), hidden.size);
  });
});

Deno.test("block folds: hostile: 10,000 folded blocks in a chain", () => {
  const folds = new BlockFolds();
  const count = 10_000;
  const blocks = Array.from({ length: count }, (_, at) => block(`b${at}`, { folded: true }));
  for (const each of blocks) folds.note(each, undefined);
  const lines = blocks.slice(1).map((each, at) => line(`l${at}`, `b${at}`, each.id));
  const started = performance.now();
  assertEquals(folds.hidden(lines, byId(blocks)).size, count - 1);
  assertFasterThan(performance.now() - started, 5_000, "the time limit");
});
