/**
 * @module
 * A text block's Auto width (#1743, widthToggle.ts): the bar's toggle and the menu's row read
 * whether the selected text blocks follow their text, and a press runs one `board.block.style` that
 * makes them all auto when any is fixed and all fixed when every one is auto. Boundary: no block,
 * a block that is no text block, a mixed selection. Hostile: a thousand blocks, ids of every shape,
 * a style that is not an object.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { AUTO_WIDTH_SECTION, autoWidthRow } from "../src/blocks/text/widthToggle.ts";

/**
 * A block of `kind` with the width mode `mode`, or none.
 */
function block(id: string, mode: "auto" | "fixed" | null, kind = "textBlock"): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 30,
    title: "",
    text: "words",
    parent: null,
    collapsed: false,
    style: mode === null ? NO_STYLE : Object.freeze({ widthMode: mode }),
    z: "",
    locked: false,
    lockedBy: null,
  };
}

const CONTROL = AUTO_WIDTH_SECTION.controls[0];

/**
 * The inputs a press on the bar's toggle runs for `blocks`.
 */
function pressed(blocks: readonly SceneBlock[]) {
  const action = CONTROL?.action;
  assert(action !== undefined && "inputs" in action, "the toggle runs a command");
  return action.inputs({ blocks });
}

Deno.test("auto width: the toggle is on for auto blocks, off for fixed ones and mixed between", () => {
  const state = (blocks: readonly SceneBlock[]) => CONTROL?.state({ blocks });
  assertEquals(state([block("a", "auto"), block("b", null)]), true);
  assertEquals(state([block("a", "fixed")]), false);
  assertEquals(state([block("a", "auto"), block("b", "fixed")]), "mixed");
  assertEquals(state([]), undefined);
  assertEquals(state([block("n", null, "note")]), undefined);
});

Deno.test("auto width: a press makes every block auto when any is fixed, and fixed when all are auto", () => {
  assertEquals(pressed([block("a", "fixed"), block("b", "auto")]), [{
    ids: ["a", "b"],
    patch: { widthMode: "auto" },
  }]);
  assertEquals(pressed([block("a", "auto"), block("b", null)]), [{
    ids: ["a", "b"],
    patch: { widthMode: "fixed" },
  }]);
  // Blocks of other kinds are left out of the press, and no text block runs nothing.
  assertEquals(pressed([block("a", "fixed"), block("n", null, "note")]), [{
    ids: ["a"],
    patch: { widthMode: "auto" },
  }]);
  assertEquals(pressed([block("n", null, "note")]), []);
});

Deno.test("auto width: the toggle is dimmed with its reason for no text block", () => {
  assertEquals(CONTROL?.enabled({ blocks: [block("a", "auto")] }), true);
  const none = CONTROL?.enabled({ blocks: [block("n", null, "note")] });
  assert(none !== true && none !== undefined && none.reason.length > 0);
});

Deno.test("auto width: the menu row is checked while every block follows its text and runs the same press", () => {
  const [on] = autoWidthRow([block("a", "auto")]);
  assertEquals(on?.id, "autoWidth");
  assertEquals(on?.checked, true);
  assertEquals(on?.does, {
    command: "board.block.style",
    input: { ids: ["a"], patch: { widthMode: "fixed" } },
  });
  const [off] = autoWidthRow([block("a", "fixed")]);
  assertEquals(off?.checked, undefined);
  assertEquals(off?.does, {
    command: "board.block.style",
    input: { ids: ["a"], patch: { widthMode: "auto" } },
  });
  assertEquals(autoWidthRow([]), []);
});

Deno.test("auto width: a thousand blocks and hostile ids are one change", () => {
  const many = Array.from(
    { length: 1_000 },
    (_, at) => block(`b${at}`, at % 2 === 0 ? "auto" : "fixed"),
  );
  assertEquals(pressed(many), [{ ids: many.map((each) => each.id), patch: { widthMode: "auto" } }]);
  // Prototype words are ids like any other: carried as text, never read as fields.
  const words = PROTOTYPE_WORDS.map((word) => block(word, "fixed"));
  assertEquals(pressed(words), [{ ids: [...PROTOTYPE_WORDS], patch: { widthMode: "auto" } }]);
});
