/**
 * @module
 * What frames hiding their contents keep off the screen (#128): every block inside at any depth,
 * nested hidden frames included, never the hidden frame itself, a loop walked once, 10,000
 * children quickly; the connectors touching only hidden blocks; a frame drawn again when it is
 * hidden or shown. The cover and its mark are the frames plugin's drawing, tested there.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { hidesContents, NO_STYLE } from "@notorious/model/blocks";
import { sameDrawing, type SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import {
  concealedBy,
  touchesFolded,
  touchesOnlyHidden,
  withContents,
} from "../src/hiddenContent.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";

/**
 * A frame, hidden or not.
 */
function frame(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "f1",
    kind: "frame",
    x: 0,
    y: 0,
    w: 720,
    h: 460,
    title: "Plan",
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
 * A lookup of what each frame holds, from [child, parent] pairs.
 */
function holding(pairs: readonly (readonly [string, string])[]) {
  const children = new Map<string, string[]>();
  for (const [child, parent] of pairs) children.set(parent, [...children.get(parent) ?? [], child]);
  return (id: string) => children.get(id);
}

Deno.test("hidden content: everything inside a hidden frame at any depth, not the frame", () => {
  const childrenOf = holding([["a", "f1"], ["f2", "f1"], ["c", "f2"], ["d", "f3"], ["n", "f9"]]);
  assertEquals(concealedBy(["f1"], childrenOf), new Set(["a", "f2", "c"]));
  // A hidden frame inside a hidden one is hidden itself, with what it holds.
  assertEquals(concealedBy(["f1", "f2"], childrenOf), new Set(["a", "f2", "c"]));
  // Only the inner frame hidden: the outer frame's other cards still show.
  assertEquals(concealedBy(["f2"], childrenOf), new Set(["c"]));
  assertEquals(concealedBy([], childrenOf), new Set());
  assertEquals(concealedBy(["missing"], childrenOf), new Set());
});

Deno.test("hidden content: a loop in the frames is walked once and never hides the frame itself", () => {
  const childrenOf = holding([["f2", "f1"], ["f1", "f2"], ["a", "f2"]]);
  assertEquals(concealedBy(["f1"], childrenOf), new Set(["f2", "a"]));
  assertEquals(concealedBy(["f1"], holding([["f1", "f1"]])), new Set());
});

Deno.test("with contents: the ids first, then each level of what their frames hold", () => {
  const childrenOf = holding([["a", "f1"], ["f2", "f1"], ["c", "f2"], ["d", "f3"], ["b", "f1"]]);
  assertEquals(withContents(["f1"], childrenOf), ["f1", "a", "f2", "b", "c"]);
  assertEquals(withContents(["f2", "f3"], childrenOf), ["f2", "f3", "c", "d"]);
  // Hostile: a block listed twice, an id that is not on the board, and nothing at all.
  assertEquals(withContents(["f2", "f2", "ghost"], childrenOf), ["f2", "ghost", "c"]);
  assertEquals(withContents([], childrenOf), []);
});

Deno.test("with contents: a parent loop is walked once and a self parent adds nothing", () => {
  const loop = holding([["f2", "f1"], ["f1", "f2"], ["a", "f2"]]);
  assertEquals(withContents(["f1"], loop).sort(), ["a", "f1", "f2"]);
  assertEquals(withContents(["f1"], holding([["f1", "f1"]])), ["f1"]);
});

Deno.test("with contents: prototype words are ordinary ids and 10,000 blocks cost the frame only", () => {
  const pairs: (readonly [string, string])[] = PROTOTYPE_WORDS.map((word) => [word, "f1"] as const);
  for (let at = 0; at < 10_000; at++) pairs.push([`other${at}`, `elsewhere${at % 50}`]);
  const childrenOf = holding(pairs);
  assertEquals(withContents(["f1"], childrenOf), ["f1", ...PROTOTYPE_WORDS]);
  let looked = 0;
  withContents(["f1"], (id) => {
    looked++;
    return childrenOf(id);
  });
  assertEquals(looked, 1 + PROTOTYPE_WORDS.length);
});

Deno.test("hidden content: prototype words as ids are ordinary ids", () => {
  const pairs = PROTOTYPE_WORDS.map((word) => [word, "f1"] as const);
  assertEquals(concealedBy(["f1"], holding(pairs)), new Set(PROTOTYPE_WORDS));
});

Deno.test("hidden content: 10,000 children in nested frames are worked out quickly", () => {
  const pairs: [string, string][] = [];
  for (let frame = 0; frame < 100; frame++) {
    pairs.push([`g${frame}`, "big"]);
    for (let card = 0; card < 99; card++) pairs.push([`g${frame}c${card}`, `g${frame}`]);
  }
  const childrenOf = holding(pairs);
  const started = performance.now();
  const hidden = concealedBy(["big"], childrenOf);
  const took = performance.now() - started;
  assertEquals(hidden.size, 10_000);
  assertFasterThan(took, 50, `${took.toFixed(1)} ms`);
});

Deno.test("hidden content: a connector touching only hidden blocks is hidden with them", () => {
  const hidden = new Set(["a", "b"]);
  assert(touchesOnlyHidden({ from: "a", to: "b" }, hidden));
  assert(touchesOnlyHidden({ from: "a", to: { x: 10, y: 10 } }, hidden));
  assertFalse(touchesOnlyHidden({ from: "a", to: "n" }, hidden));
  assertFalse(touchesOnlyHidden({ from: { x: 0, y: 0 }, to: { x: 10, y: 10 } }, hidden));
  assertFalse(touchesOnlyHidden({ from: "n", to: "m" }, new Set()));
});

Deno.test("hidden content: a connector with an end a fold puts away goes with it (#550)", () => {
  const away = new Set(["b"]);
  // From the folded block to one it hides, and between hidden ones, as either end.
  assert(touchesFolded({ from: "a", to: "b" }, away));
  assert(touchesFolded({ from: "b", to: "a" }, away));
  assert(touchesFolded({ from: "b", to: { x: 1, y: 1 } }, away));
  assertFalse(touchesFolded({ from: "a", to: "c" }, away));
  assertFalse(touchesFolded({ from: { x: 0, y: 0 }, to: { x: 1, y: 1 } }, away));
  assertFalse(touchesFolded({ from: "a", to: "b" }, new Set()));
  // Hostile: ends named like inherited properties are ordinary ids.
  for (const word of PROTOTYPE_WORDS) {
    assertFalse(touchesFolded({ from: word, to: "a" }, away), word);
    assert(touchesFolded({ from: "a", to: word }, new Set([word])), word);
  }
});

Deno.test("hidden content: hiding or showing a frame draws it again", () => {
  const look = { results: [], theme: FALLBACK_THEME, showText: false };
  const shown = frame();
  assert(sameDrawing({ ...look, block: shown }, { ...look, block: { ...shown } }));
  assertFalse(
    sameDrawing({ ...look, block: shown }, { ...look, block: { ...shown, contentHidden: true } }),
  );
});

Deno.test("hides contents: a collapsed frame puts away what it holds, as a covered one does (#3511)", () => {
  assert(hidesContents(frame({ collapsed: true })));
  assert(hidesContents(frame({ contentHidden: true }), true));
  assertFalse(hidesContents(frame(), true));
  // A block that holds nothing hides nothing, collapsed or not (a collapsed note).
  assertFalse(hidesContents(frame({ kind: "note", collapsed: true }), false));
});

Deno.test("hides contents: collapsing an outer frame conceals the inner frames and their blocks, and positions are untouched", () => {
  const outer = frame({ collapsed: true });
  const inner = frame({ id: "f2", parent: "f1" });
  const childrenOf = holding([["f2", "f1"], ["c", "f2"], ["a", "f1"], ["other", "f9"]]);
  const hiding = [outer, inner].filter((block) => hidesContents(block, true)).map((block) =>
    block.id
  );
  assertEquals(hiding, ["f1"]);
  assertEquals(concealedBy(hiding, childrenOf), new Set(["f2", "c", "a"]));
  // Expanding brings every one back; nothing about a block's rectangle is read or written here.
  assertEquals(concealedBy([], childrenOf), new Set());
  assertEquals(inner.x, 0);
  assertEquals(inner.y, 0);
});

Deno.test("hides contents: a block dragged into a collapsed frame is concealed, one moved out is shown", () => {
  const hiding = ["f1"];
  const before = holding([["a", "f1"]]);
  const dragged = holding([["a", "f1"], ["new", "f1"]]);
  assertEquals(concealedBy(hiding, before), new Set(["a"]));
  assertEquals(concealedBy(hiding, dragged), new Set(["a", "new"]));
  assertEquals(concealedBy(hiding, holding([["new", "f1"]])), new Set(["new"]));
});

Deno.test("hides contents: a collapsed frame that was deleted conceals nothing and prototype ids are ordinary", () => {
  assertEquals(concealedBy([], holding([["a", "f1"]])), new Set());
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(concealedBy([word], holding([["a", word]])), new Set(["a"]), word);
  }
  assertFalse(hidesContents({}, true));
});
