/**
 * @module
 * The arranging plugin's view commands on the board's port (#163, #191, #1307, ADR-0376): arrange
 * and flip send the selection's unlocked blocks as one change and say when nothing changed; align
 * and distribute send one `board.block.align` or `board.block.distribute` for the blocks that may
 * move, say a locked block was left out and say when too few may move; each handler is offered
 * only for a selection it can run on. Hostile: inputs of another case or naming inherited
 * properties are refused before anything is sent, ids named like inherited properties go to the
 * board untouched, and 10,000 blocks are one call.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import { NOTHING_TO_ARRANGE } from "@notorious/app/plugin";
import {
  alignCall,
  alignSelection,
  distributeCall,
  distributeSelection,
  selectThreeOrMore,
  selectTwoOrMore,
} from "../src/alignSelection.ts";
import { arrangeCall, arrangeSelection } from "../src/arrangeSelection.ts";
import { flipCall, flipSelection, NOTHING_TO_FLIP } from "../src/flipSelection.ts";
import { ARRANGING_HANDLERS } from "../src/arrangingHandlers.ts";
import { ALIGN_INPUT, ARRANGE_INPUT, DISTRIBUTE_INPUT, FLIP_INPUT } from "../src/arrangingViews.ts";
import { arrangingPort } from "./arrangingPort.ts";

Deno.test("arrange: the selection goes to board.block.arrange; nothing moved is said", async () => {
  const moved = arrangingPort({ selection: ["s1", "s2"] });
  await arrangeSelection(moved.port, "front");
  assertEquals(moved.runs, [[arrangeCall(["s1", "s2"], "front")]]);
  assertEquals(moved.runs[0]?.[0]?.input, { blocks: ["s1", "s2"], to: "front" });
  assertEquals(moved.said, []);
  for (const to of ["front", "back", "forward", "backward"] as const) {
    const still = arrangingPort({ selection: ["s1"], answer: { changed: false } });
    await arrangeSelection(still.port, to);
    assertEquals(still.said, [NOTHING_TO_ARRANGE[to]]);
  }
  // A refusal is said by the run itself; nothing that may move runs nothing.
  const refused = arrangingPort({ selection: ["s1"], answer: null });
  await arrangeSelection(refused.port, "back");
  assertEquals(refused.said, []);
  const none = arrangingPort({ selection: [] });
  await arrangeSelection(none.port, "back");
  assertEquals(none.runs, []);
  // Locked blocks keep their place: the rest go, and the port says some were left out.
  const partly = arrangingPort({ selection: ["s1", "l"], locked: ["l"] });
  await arrangeSelection(partly.port, "front");
  assertEquals([partly.runs, partly.said], [[[arrangeCall(["s1"], "front")]], ["skipped"]]);
});

Deno.test("flip: the selection goes to board.block.flip; a flip that changed nothing is said", async () => {
  const done = arrangingPort({ selection: ["a", "b"] });
  await flipSelection(done.port, "horizontal");
  assertEquals(done.runs, [[flipCall(["a", "b"], "horizontal")]]);
  assertEquals(done.runs[0]?.[0]?.input, { ids: ["a", "b"], axis: "horizontal" });
  assertEquals(done.said, []);
  const still = arrangingPort({ selection: ["s"], answer: { changed: false } });
  await flipSelection(still.port, "vertical");
  assertEquals(still.said, [NOTHING_TO_FLIP]);
  const refused = arrangingPort({ selection: ["a"], answer: null });
  await flipSelection(refused.port, "vertical");
  assertEquals(refused.said, []);
  // Only locked blocks: the hint, and nothing sent.
  const locked = arrangingPort({ selection: ["l"], locked: ["l"] });
  await flipSelection(locked.port, "vertical");
  assertEquals([locked.runs, locked.said], [[], ["Unlock with Ctrl"]]);
});

Deno.test("align selection: one board.block.align for the whole selection", async () => {
  const three = arrangingPort({ selection: ["a", "b", "c"] });
  await alignSelection(three.port, "left");
  await distributeSelection(three.port, "vertical");
  assertEquals(three.runs, [
    [{ command: "board.block.align", input: { ids: ["a", "b", "c"], edge: "left" } }],
    [{ command: "board.block.distribute", input: { ids: ["a", "b", "c"], axis: "vertical" } }],
  ]);
  assertEquals(three.said, []);
  assertEquals(alignCall(["a", "b"], "top"), {
    command: "board.block.align",
    input: { ids: ["a", "b"], edge: "top" },
  });
  assertEquals(distributeCall(["a", "b", "c"], "horizontal").command, "board.block.distribute");
});

Deno.test("align selection: one block, or two to distribute, says so and sends nothing", async () => {
  const one = arrangingPort({ selection: ["a"] });
  await alignSelection(one.port, "left");
  await distributeSelection(one.port, "horizontal");
  assertEquals(one.runs, []);
  assertEquals(one.said, [selectTwoOrMore(), selectThreeOrMore()]);
  const two = arrangingPort({ selection: ["a", "b"] });
  await distributeSelection(two.port, "vertical");
  assertEquals([two.runs, two.said], [[], [selectThreeOrMore()]]);
  assertEquals(selectTwoOrMore(), "Select two or more blocks");
  assertEquals(selectThreeOrMore(), "Select three or more blocks");
  const none = arrangingPort({ selection: [] });
  await alignSelection(none.port, "left");
  assertEquals([none.runs, none.said], [[], []]);
});

Deno.test("align selection: a locked block goes along as the anchor; locked ones short say how to unlock", async () => {
  // A locked block lines the others up to it (#1737): the whole selection is sent, nothing said.
  const partly = arrangingPort({ selection: ["a", "b", "l"], locked: ["l"] });
  await alignSelection(partly.port, "right");
  assertEquals(partly.runs, [[alignCall(["a", "b", "l"], "right")]]);
  assertEquals(partly.said, []);
  const anchored = arrangingPort({ selection: ["a", "l"], locked: ["l"] });
  await alignSelection(anchored.port, "left");
  assertEquals(
    anchored.runs,
    [[alignCall(["a", "l"], "left")]],
    "one free block lines up to one locked",
  );
  // Two of three may move: distribute needs three, and unlocking is what would give it them.
  const short = arrangingPort({ selection: ["a", "b", "l"], locked: ["l"] });
  await distributeSelection(short.port, "horizontal");
  assertEquals([short.runs, short.said], [[], ["Unlock with Ctrl"]]);
  // The hint is the port's, which names the platform's key.
  const mac = arrangingPort({ selection: ["l"], locked: ["l"], platform: "macos" });
  await alignSelection(mac.port, "top");
  assertEquals([mac.runs, mac.said], [[], ["Unlock with Cmd"]]);
});

Deno.test("align selection: ids named like inherited properties go to the board, never looked up", async () => {
  await expectPrototypeUntouched(async () => {
    const named = arrangingPort({ selection: [...PROTOTYPE_WORDS, "a"] });
    await alignSelection(named.port, "bottom");
    assertEquals(named.runs, [[alignCall([...PROTOTYPE_WORDS, "a"], "bottom")]]);
    assertEquals(named.said, []);
  });
});

Deno.test("align selection: 10,000 blocks are one call", async () => {
  const ids = Array.from({ length: 10_000 }, (_, index) => `b${index}`);
  const many = arrangingPort({ selection: ids });
  const started = performance.now();
  await distributeSelection(many.port, "horizontal");
  assertEquals(many.runs.length, 1);
  assertEquals(many.runs[0]?.[0]?.command, "board.block.distribute");
  assertFasterThan(performance.now() - started, 50, "reading 10,000 blocks takes under 50 ms");
});

Deno.test("inputs: one of the ways, axes and edges, and nothing else", async () => {
  assertEquals(ARRANGE_INPUT.read({ to: "front" }, "input"), { to: "front" });
  assertEquals(FLIP_INPUT.read({ axis: "vertical" }, "input"), { axis: "vertical" });
  assertEquals(ALIGN_INPUT.read({ edge: "middle" }, "input"), { edge: "middle" });
  assertEquals(DISTRIBUTE_INPUT.read({ axis: "vertical" }, "input"), { axis: "vertical" });
  const cases = [
    [ARRANGE_INPUT, "to", ["Front", "top"]],
    [FLIP_INPUT, "axis", ["Horizontal", "diagonal"]],
    [ALIGN_INPUT, "edge", ["Left", "left ", "middles"]],
    [DISTRIBUTE_INPUT, "axis", ["Vertical", "across"]],
  ] as const;
  await expectPrototypeUntouched(() => {
    for (const [schema, name, wrong] of cases) {
      for (const value of [...PROTOTYPE_WORDS, ...wrong, "", 1, null, undefined]) {
        assertThrows(() => schema.read({ [name]: value }, "input"), InputError, undefined, name);
      }
    }
  });
});

Deno.test("handlers: each runs on its port, offered only for a selection it can run on", async () => {
  const blocks = arrangingPort({ selection: ["a", "b", "c"] });
  const lines = arrangingPort({ selection: [], lines: ["c1"] });
  const nothing = arrangingPort({ selection: [] });
  const cases = [
    ["app.selection.arrange", { to: "front" }, true],
    ["app.selection.flip", { axis: "vertical" }, true],
    ["app.selection.align", { edge: "left" }, false],
    ["app.selection.distribute", { axis: "horizontal" }, false],
  ] as const;
  // Each handler offered for blocks, for lines only where it says, never for nothing, and each
  // refusing an input with a field its command does not take.
  for (const [name, input, forLines] of cases) {
    const handler = ARRANGING_HANDLERS[name];
    assert(handler !== undefined, name);
    assertEquals(handler.available?.(input, blocks.port), true, name);
    assertEquals(handler.available?.(input, lines.port), forLines, name);
    assertEquals(handler.available?.(input, nothing.port), false, name);
    handler.run(input, blocks.port);
    assertThrows(() => handler.run({ ...input, extra: true }, blocks.port), InputError);
  }
  // Each run wrote its one change before its first wait.
  await Promise.resolve();
  assertEquals(blocks.runs.map((calls) => calls[0]?.command), [
    "board.block.arrange",
    "board.block.flip",
    "board.block.align",
    "board.block.distribute",
  ]);
});
