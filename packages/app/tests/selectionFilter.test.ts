/**
 * @module
 * Filter for a mixed selection (#56): a row per kind with its count and the kind's plural, lines
 * counted as a kind of their own, nothing for a selection of one kind, and a press keeping only
 * that kind through `board.selection.filter`, which changes the selection and not the board.
 */
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import {
  filterLabel,
  filterMenuRow,
  filterRows,
  filterSection,
  selectionKinds,
} from "../src/blocks/selectionFilter.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * A block of `kind`.
 */
function block(id: string, kind: string): SceneBlock {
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
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * `count` blocks of `kind`, named with `prefix`.
 */
function many(prefix: string, kind: string, count: number): SceneBlock[] {
  return Array.from({ length: count }, (_, at) => block(`${prefix}${at}`, kind));
}

Deno.test("filter: a row per kind with its plural and count, in the protocol's order", () => {
  const blocks = [...many("s", "sticky", 12), ...many("n", "note", 3), block("f", "frame")];
  const rows = filterRows(selectionKinds(blocks, 2));
  assertEquals(rows.map((row) => row.label), ["Notes 3", "Stickies 12", "Frames 1", "Lines 2"]);
  assertEquals(rows[1]?.does, { command: "board.selection.filter", input: { kind: "sticky" } });
  assertEquals(rows[3]?.does, { command: "board.selection.filter", input: { kind: "connector" } });
  assertEquals(filterLabel("textBlock", 1), "Text blocks 1");
  assertEquals(filterLabel("boardLink", 4), "Board links 4");
});

Deno.test("filter: one kind, or nothing, offers no Filter", () => {
  assertEquals(filterRows(selectionKinds([])), []);
  assertEquals(filterRows(selectionKinds(many("s", "sticky", 5))), []);
  assertEquals(filterRows(selectionKinds([], 3)), []);
  assertEquals(filterMenuRow(selectionKinds(many("s", "sticky", 2))), null);
  assertEquals(filterSection(selectionKinds([block("n", "note")])), null);
  // Stickies and lines are two kinds.
  assertEquals(filterRows(selectionKinds([block("s", "sticky")], 1)).length, 2);
});

Deno.test("filter: kinds this build does not know count, but are never offered", () => {
  for (const kind of [...PROTOTYPE_WORDS, "hologram", "nоte"]) {
    const rows = filterRows(selectionKinds([block("n", "note"), block("x", kind)]));
    assertEquals(rows.map((row) => row.label), ["Notes 1"], kind);
  }
  assertEquals(filterRows(selectionKinds([block("x", "hologram"), block("y", "__proto__")])), []);
});

Deno.test("filter: the toolbar's Filter section sits first and opens the same rows", () => {
  const counts = selectionKinds([block("n", "note"), block("s", "sticky")]);
  const section = filterSection(counts);
  assert(section !== null);
  assertEquals(section.id, "filter");
  assert(section.order < 10, "Filter comes before every kind's section");
  const control = section.controls[0];
  assertEquals(control?.control.label, "Filter");
  assertEquals(control?.does, { items: filterRows(counts) });
  assertEquals(filterMenuRow(counts)?.does, { items: filterRows(counts) });
});

Deno.test("filter: 10,000 selected blocks are counted at once", () => {
  const blocks = [...many("s", "sticky", 6_000), ...many("n", "note", 4_000)];
  const started = performance.now();
  const rows = filterRows(selectionKinds(blocks, 10));
  assertFasterThan(performance.now() - started, 50, "counting stays well within a frame or two");
  assertEquals(rows.map((row) => row.label), ["Notes 4000", "Stickies 6000", "Lines 10"]);
});

Deno.test("filter: pressing a row keeps only that kind, on the screen alone", () => {
  const { port, log } = recordingPort({
    selection: ["n1", "n2"],
    connectors: ["c1"],
    notes: ["n1", "n2"],
    lines: ["c1"],
  });
  const commands = new PageCommands(port);
  commands.run("board.selection.filter", { kind: "connector" });
  assertEquals([port.selection, port.connectorSelection], [[], ["c1"]]);
  // A kind the selection holds none of keeps it and says so.
  commands.run("board.selection.filter", { kind: "sticky" });
  assertEquals(port.connectorSelection, ["c1"]);
  assertEquals(log.at(-1), "say There are no stickies in the selection");
  // Nothing ran on the board: filtering is not an undo step.
  assert(!log.some((line) => line.startsWith("board.")));
});
