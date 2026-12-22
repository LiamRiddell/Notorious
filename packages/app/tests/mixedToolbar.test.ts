/**
 * @module
 * Tests of the bar over a mixed selection (#59): one kind's items over blocks that disagree
 * (Mixed, up to two colors, one change for all); two and three kinds showing only the sections
 * every kind offers, in the first kind's order; a frame (the frames plugin's, stood in for here)
 * selected with its own child acting on each block once; a block removed while a choice is made
 * skipped and the rest set; and `__proto__` and `constructor` as block ids.
 */
import "#sticky-page";
import "./frameStandIns.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { viewOf } from "../src/blocks/registry.ts";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import { type ComposedSection, composeToolbar } from "../src/blocks/selectionToolbar.ts";
import type { ActionTarget } from "../src/blocks/shared/contract.ts";
import { BoardStyles } from "../src/boardStyles.ts";

/**
 * A block of `kind` with its defaults filled in.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "",
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * The bar for blocks grouped by kind, each kind offering its view's sections.
 */
function bar(...groups: (readonly SceneBlock[])[]): readonly ComposedSection[] {
  const offers: ToolbarOffer[] = groups.map((blocks) => {
    const kind = blocks[0]?.kind ?? "note";
    const view = viewOf(kind);
    assert(view !== undefined, kind);
    return { kind, sections: view.toolbar, blocks };
  });
  return composeToolbar(offers, { editing: false, covers: true, lockedBy: () => undefined });
}

/**
 * The composed section whose id starts with `prefix`.
 */
function sectionStarting(sections: readonly ComposedSection[], prefix: string): ComposedSection {
  const found = sections.find((section) => section.id.startsWith(prefix));
  assert(found !== undefined, `no section ${prefix}`);
  return found;
}

const PINK = block("s1", "sticky", { style: { fill: "pink" } });
const YELLOW = block("s2", "sticky", { style: { fill: "yellow" } });

Deno.test("mixed: two stickies of two colors show Mixed and both colors, one change for both", () => {
  const color = sectionStarting(bar([PINK, YELLOW]), "style.fill").controls[0];
  assert(color !== undefined);
  assertEquals(color.state, "mixed");
  assertEquals(color.panel?.colors, ["pink", "yellow"], "the circle split in their two colors");
  assertEquals(color.panel?.ids, ["s1", "s2"], "a choice sets both");
  // Folded into More, each color row is one board.block.style for both.
  assert("items" in color.does);
  const green = color.does.items.find((row) => row.id === "fill.green");
  assertEquals(green?.does, {
    command: "board.block.style",
    input: { ids: ["s1", "s2"], patch: { fill: "green" } },
  });
  assertEquals(green?.checked, undefined, "nothing checked over two colors");
});

Deno.test("mixed: one value across the selection reads that value, not Mixed", () => {
  const color =
    sectionStarting(bar([PINK, block("s3", "sticky", { style: { fill: "pink" } })]), "style.fill")
      .controls[0];
  assertEquals(color?.state, "pink");
  assertEquals(color?.panel?.colors, ["pink"]);
});

Deno.test("mixed: a note and a sticky show only the sections both offer, in the note's order", () => {
  const ids = bar([block("n1", "note")], [PINK]).map((section) => section.id);
  assertEquals(ids, [
    "filter",
    "switch-type",
    "style.align.textAlign.verticalAlign",
    "react",
    "layout.align",
    "group",
    "comment",
    "lock",
  ]);
  // The note's own fill, border and folding, and the sticky's sixteen colors, are left out.
  assert(!ids.some((id) => id.startsWith("style.fill") || id === "collapse"));
  // The sticky's bar has no Edit cell (the reference whiteboard's has none), so a note and a sticky
  // share none.
  assert(!ids.includes("edit"));
});

Deno.test("mixed: a note, a sticky and a frame share only Filter, Align and Lock", () => {
  const ids = bar([block("n1", "note")], [PINK], [block("f1", "frame")]).map((each) => each.id);
  assertEquals(ids, ["filter", "react", "layout.align", "comment", "lock"]);
});

Deno.test("mixed: a frame selected with its own sticky acts on each block once", () => {
  const frame = block("f1", "frame");
  const child = block("s1", "sticky", { parent: "f1" });
  const lock = sectionStarting(bar([frame], [child]), "lock").controls[0];
  assertEquals(lock?.does, { command: "board.block.lock", each: [{ ids: ["f1", "s1"] }] });
});

Deno.test("mixed: a block removed while a color is chosen is skipped and the rest are set", () => {
  const runs: ActionTarget[] = [];
  const onBoard = new Set(["s1", "s3"]);
  const styles = new BoardStyles({
    previewStyle: () => {},
    runAction: (target) => runs.push(target),
    onBoard: (id) => onBoard.has(id),
  });
  styles.restyle(["s1", "s2", "s3"], { fill: "green" });
  assertEquals(runs, [{
    command: "board.block.style",
    input: { ids: ["s1", "s3"], patch: { fill: "green" } },
  }]);
  // Every block gone: nothing is sent.
  onBoard.clear();
  styles.restyle(["s1"], { fill: "green" });
  assertEquals(runs.length, 1);
});

Deno.test("mixed: hostile: __proto__ and constructor as block ids are ids", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = [
      block("__proto__", "sticky", { style: { fill: "pink" } }),
      block("constructor", "sticky", { style: { fill: "yellow" } }),
    ];
    const color = sectionStarting(bar(blocks), "style.fill").controls[0];
    assertEquals(color?.state, "mixed");
    assertEquals(color?.panel?.ids, ["__proto__", "constructor"]);
  });
});
