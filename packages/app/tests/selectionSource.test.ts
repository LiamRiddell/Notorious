/**
 * @module
 * The board on the page as the selection commands read it (#50, ADR-0101): Select all leaves out
 * what a frame hides (#128) and what is locked, and the connectors touching only hidden blocks; a
 * frame scope takes what the frame holds at any depth; an area and a lasso's loop (#169) take what
 * the pointer's would; a plan's selection splits into the blocks and the connectors the scene
 * keeps apart.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { planAll, planArea, planLasso, planSet } from "@notorious/commands";
import { areaTakes, blockDefinition, LassoLoop, NO_STYLE } from "@notorious/model/blocks";
import {
  NO_SCENE,
  type SceneSelection,
  sceneSelectionSource,
  splitSelection,
} from "../src/selectionSource.ts";

/**
 * A block, locked or not, in a frame or not.
 */
function block(
  id: string,
  locked = false,
  parent: string | null = null,
  kind = "sticky",
): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent,
    collapsed: false,
    z: "",
    locked,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A scene of `blocks` and `connectors`, with `hidden` concealed.
 */
function scene(
  blocks: readonly SceneBlock[],
  connectors: readonly SceneConnector[] = [],
  hidden: ReadonlySet<string> = new Set(),
): SceneSelection {
  const byId = new Map(blocks.map((one) => [one.id, one]));
  return {
    block: (id) => byId.get(id),
    blocks: () => blocks,
    connectors: () => connectors,
    concealed: (id) => hidden.has(id),
    locked: (id) => byId.get(id)?.locked === true,
    areaHits: (area, mode) =>
      blocks.filter((one) =>
        !one.locked && !hidden.has(one.id) &&
        areaTakes(mode, blockDefinition(one.kind)?.marquee ?? "touch", area, one)
      ).map((one) => one.id),
    lassoHits: (loop) =>
      blocks.filter((one) => !one.locked && !hidden.has(one.id) && loop.holds(one)).map((one) =>
        one.id
      ),
  };
}

Deno.test("selection source: Select all leaves out hidden and locked blocks", () => {
  const hidden = new Set(["c", "d"]);
  const blocks = [block("a"), block("b", true), block("c"), block("d", true), block("e")];
  assertEquals(planAll(sceneSelectionSource(scene(blocks, [], hidden))).selection, ["a", "e"]);
  assertEquals(planAll(sceneSelectionSource(NO_SCENE)).selection, []);
  // Prototype words are ordinary ids.
  const words = PROTOTYPE_WORDS.map((word) => block(word));
  assertEquals(planAll(sceneSelectionSource(scene(words))).selection, [...PROTOTYPE_WORDS]);
});

Deno.test("selection source: a block on a locked layer is locked though it is not itself", () => {
  const blocks = [block("free"), block("on-locked-layer")];
  const layered: SceneSelection = {
    ...scene(blocks),
    locked: (id) => id === "on-locked-layer",
  };
  const source = sceneSelectionSource(layered);
  assertEquals(planAll(source).selection, ["free"]);
  assertEquals(source.item("on-locked-layer")?.locked, true);
});

Deno.test("selection source: Select all leaves out connectors touching only hidden blocks", () => {
  const hidden = new Set(["c", "d"]);
  const blocks = [block("c"), block("d"), block("n")];
  const connectors: SceneConnector[] = [
    { id: "cd", from: "c", to: "d", label: "" },
    { id: "cn", from: "c", to: "n", label: "" },
    { id: "cfree", from: "c", to: { x: 5, y: 5 }, label: "" },
    { id: "free", from: { x: 0, y: 0 }, to: { x: 5, y: 5 }, label: "" },
  ];
  const source = sceneSelectionSource(scene(blocks, connectors, hidden));
  const plan = planAll(source);
  assertEquals(plan.selection, ["n", "cn", "free"]);
  assertEquals(splitSelection(source, plan), { blocks: ["n"], connectors: ["cn", "free"] });
});

Deno.test("selection source: a frame scope takes what it holds at any depth", () => {
  const blocks = [
    block("f", false, null, "frame"),
    block("inner", false, "f", "frame"),
    block("a", false, "f"),
    block("b", false, "inner"),
    block("held", true, "inner"),
    block("out"),
  ];
  const connectors: SceneConnector[] = [
    { id: "ab", from: "a", to: "b", label: "" },
    { id: "a-out", from: "a", to: "out", label: "" },
  ];
  const source = sceneSelectionSource(scene(blocks, connectors));
  assertEquals(planAll(source, "f").selection, ["inner", "a", "b", "ab"]);
  assertEquals(source.descendantsOf("out"), []);
});

Deno.test("selection source: hostile ids find nothing and are reported", () => {
  const source = sceneSelectionSource(scene([block("a")]));
  const plan = planSet(source, ["__proto__", "constructor", "a", "a"]);
  assertEquals(plan.selection, ["a"]);
  assertEquals(plan.dropped, ["__proto__", "constructor"]);
});

Deno.test("selection source: an area selects as the marquee does, touch or precise (#162)", () => {
  const blocks = [
    block("bg", false, null, "shape"),
    block("a"),
    block("held", true),
  ].map((one, at) => at === 0 ? { ...one, x: -100, y: -100, w: 400, h: 400 } : one);
  const source = sceneSelectionSource(scene(blocks));
  // Every block sits at 0..100 but the background; locked ones are never taken.
  const touch = planArea(source, [], { x: 50, y: 50, w: 10, h: 10 }, "touch", false);
  assertEquals(touch.selection, ["bg", "a"]);
  const precise = planArea(source, [], { x: -5, y: -5, w: 110, h: 110 }, "precise", false);
  assertEquals(precise.selection, ["a"]);
  // Added to what was selected; an area of no size keeps the selection as it was.
  assertEquals(
    planArea(source, ["bg"], { x: -5, y: -5, w: 110, h: 110 }, "precise", true).selection,
    ["bg", "a"],
  );
  const empty = planArea(source, ["bg"], { x: 5, y: 5, w: 0, h: 0 }, "precise", false);
  assertEquals(empty.selection, ["bg"]);
  assert(empty.note !== null);
});

Deno.test("selection source: a lasso selects what its loop holds whole, as the pointer's does (#169)", () => {
  const blocks = [
    block("bg", false, null, "shape"),
    block("a"),
    block("held", true),
  ].map((one, at) => at === 0 ? { ...one, x: -100, y: -100, w: 400, h: 400 } : one);
  const source = sceneSelectionSource(scene(blocks));
  const around = [{ x: -5, y: -5 }, { x: 105, y: -5 }, { x: 105, y: 105 }, { x: -5, y: 105 }];
  // The background pokes out of the loop, and a locked block is never taken.
  assertEquals(planLasso(source, [], around, "replace").selection, ["a"]);
  assertEquals(planLasso(source, ["bg"], around, "add").selection, ["bg", "a"]);
  assertEquals(planLasso(source, ["bg", "a"], around, "remove").selection, ["bg"]);
  const empty = planLasso(source, ["bg"], around.slice(0, 2), "replace");
  assertEquals(empty.selection, ["bg"]);
  assert(empty.note !== null);
  // A board not drawn yet holds nothing for a loop.
  assertEquals(NO_SCENE.lassoHits(present(LassoLoop.of(around))), []);
});

Deno.test("selection source: with the scene's index of ends a line is read alone and the lines at a block are not scanned for", () => {
  const blocks = [block("a"), block("b"), block("c")];
  const lines: SceneConnector[] = [
    { id: "ab", from: "a", to: "b", label: "" },
    { id: "bc", from: "b", to: "c", label: "" },
    { id: "free", from: "b", to: { x: 5, y: 5 }, label: "" },
  ];
  let all = 0;
  const base = scene(blocks, lines);
  const indexed: SceneSelection = {
    ...base,
    connectors: () => {
      all++;
      return lines;
    },
    connector: (id) => lines.find((one) => one.id === id),
    connectorsTouching: (id) => lines.filter((one) => one.from === id || one.to === id),
  };
  const source = sceneSelectionSource(indexed);
  assertEquals(source.item("bc")?.ends, ["b", "c"]);
  assertEquals(
    [...(source.linesAt?.("b") ?? [])].map((one) => one.id),
    ["ab", "bc", "free"],
  );
  assertEquals(all, 0, "no read of every line");
  // A scene with no index has no `linesAt`, and the plan scans as it always did.
  assertEquals(sceneSelectionSource(base).linesAt, undefined);
  assertEquals(sceneSelectionSource(NO_SCENE).linesAt, undefined);
});

Deno.test("hostile: a line hidden with its blocks and a missing block have no lines at them", () => {
  const blocks = [block("a"), block("b")];
  const lines: SceneConnector[] = [{ id: "ab", from: "a", to: "b", label: "" }];
  const base = scene(blocks, lines, new Set(["a", "b"]));
  const source = sceneSelectionSource({
    ...base,
    connector: (id) => lines.find((one) => one.id === id),
    connectorsTouching: (id) => lines.filter((one) => one.from === id || one.to === id),
  });
  // The line is read, and is concealed, so the walk passes it over.
  assertEquals([...(source.linesAt?.("a") ?? [])].map((one) => one.concealed), [true]);
  assertEquals([...(source.linesAt?.("gone") ?? [])], []);
  assertEquals([...(source.linesAt?.("__proto__") ?? [])], []);
});
