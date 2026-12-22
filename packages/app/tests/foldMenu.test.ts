/**
 * @module
 * Collapse flow and Expand flow on the right-click menu (#550, ADR-0139): `foldRows` offers
 * Collapse flow for the selected blocks a flow leaves for another block that are not folded, and
 * Expand flow for the folded ones, each as one `board.block.fold`; the selection menu places them
 * with the block's own rows, never for a locked block, a block leading nowhere or a loop on
 * itself alone, and not when the menu is not told about flows. Hostile: blocks named like
 * inherited properties, and 10,000 selected blocks.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { type FlowEdge, FlowGraph, NO_STYLE } from "@notorious/model/blocks";
import { foldRows } from "../src/blocks/foldRows.ts";
import { selectionMenu, type SelectionMenuOptions } from "../src/blocks/selectionMenu.ts";

/**
 * A sticky `id` with its defaults filled in.
 */
function sticky(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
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
 * Whether a flow leaves `id` for another block, read from `edges` as the board controller reads it.
 */
function leadsOnIn(edges: readonly FlowEdge[]): (id: string) => boolean {
  return (id) => new FlowGraph(edges).outgoers(id).some((to) => to !== id);
}

const FLOW = [{ id: "c1", from: "a", to: "b" }, { id: "c2", from: "s", to: "s" }];

Deno.test("fold menu: Collapse flow for blocks leading on, Expand flow for folded ones", () => {
  const leadsOn = leadsOnIn(FLOW);
  assertEquals(foldRows([sticky("a")], leadsOn), [{
    id: "fold",
    label: "Collapse flow",
    icon: "list-tree",
    does: { command: "board.block.fold", input: { ids: ["a"], folded: true } },
  }]);
  assertEquals(foldRows([sticky("a", { folded: true })], leadsOn).map((row) => row.does), [
    { command: "board.block.fold", input: { ids: ["a"], folded: false } },
  ]);
  // A mixed selection offers both, each naming only the blocks it changes.
  const mixed = foldRows([sticky("a"), sticky("b", { folded: true }), sticky("z")], leadsOn);
  assertEquals(mixed.map((row) => [row.label, row.does]), [
    ["Collapse flow", { command: "board.block.fold", input: { ids: ["a"], folded: true } }],
    ["Expand flow", { command: "board.block.fold", input: { ids: ["b"], folded: false } }],
  ]);
});

Deno.test("fold menu: nothing for a block leading nowhere, a loop alone, or no flow reading", () => {
  const leadsOn = leadsOnIn(FLOW);
  assertEquals(foldRows([sticky("b")], leadsOn), []);
  assertEquals(foldRows([sticky("s")], leadsOn), []);
  assertEquals(foldRows([sticky("a")], undefined), []);
  assertEquals(foldRows([], leadsOn), []);
});

Deno.test("fold menu: the selection menu holds Collapse flow and Expand flow after the style rows (ADR-0417 addendum)", () => {
  const options: SelectionMenuOptions = {
    lockedBy: () => undefined,
    covers: false,
    leadsOn: leadsOnIn(FLOW),
  };
  const ids = (blocks: SceneBlock[]) =>
    selectionMenu([], blocks, options).sections.flat().map((row) => row.id);
  // No bar cell or palette row can fold or unfold a flow (each needs the block ids), so the menu
  // holds the rows again: Collapse flow where a flow leaves the block, Expand flow where it folds.
  const folding = ids([sticky("a")]);
  assertEquals(folding.includes("fold"), true);
  assertEquals(folding.indexOf("copy-style") < folding.indexOf("fold"), true);
  assertEquals(folding.indexOf("fold") < folding.indexOf("arrange"), true);
  assertEquals(ids([sticky("a", { folded: true })]).includes("unfold"), true);
  // A block no flow leaves has no Collapse flow, a row that cannot apply being left out (N2).
  assertEquals(ids([sticky("z")]).includes("fold"), false);
  assert(foldRows([sticky("a")], leadsOnIn(FLOW)).some((row) => row.id === "fold"));
});

Deno.test("fold menu: hostile: blocks named like inherited properties, and 10,000 selected", async () => {
  await expectPrototypeUntouched(() => {
    const words = [...PROTOTYPE_WORDS];
    const edges = words.slice(1).map((word, at) => ({
      id: `c${at}`,
      from: words[at] ?? "",
      to: word,
    }));
    const rows = foldRows(words.map((word) => sticky(word)), leadsOnIn(edges));
    assertEquals(rows.length, 1);
    const input = rows[0]?.does;
    assert(input !== undefined && "input" in input);
  });
  const many = Array.from({ length: 10_000 }, (_, at) => sticky(`b${at}`));
  const edges = many.map((each, at) => ({ id: `c${at}`, from: each.id, to: `b${at + 1}` }));
  const started = performance.now();
  const leading = new Set(edges.map((edge) => edge.from));
  const rows = foldRows(many, (id) => leading.has(id));
  assertEquals(rows.length, 1);
  assertFasterThan(performance.now() - started, 5_000, "the time limit");
});
