/**
 * The calls a row dragged in the Layers panel runs (#3436): a drop and Alt with Up or Down are one
 * command, `board.layer.arrange`, and land the layer at the same place in the board's order.
 * Ordinary drops, a drop on the row itself, rows past either end, a row another writer removed
 * mid-drag, a list of 1,000 rows and look-alike names.
 */
import "../modelJoin.ts";
import { assertEquals } from "@std/assert";
import { assertFasterThan, present } from "#test-kit";
import { Board } from "@notorious/model";
import type { PageCall } from "@notorious/app/plugin";
import type { Layer } from "@notorious/protocol";
import { planLayerArrange } from "@notorious/plugin-layers/commands";
import {
  layerDropCall as dropCall,
  layerShownLine as shownLine,
  layerStepCall as stepCall,
} from "@notorious/plugin-layers";

/**
 * A layer named `name` keyed `z`.
 */
function layer(name: string, z: string): Layer {
  return { id: name.toLowerCase(), name, z, hidden: false, locked: false };
}

/**
 * A board holding Default and the named layers, bottom to top, and the names it lists from the top.
 */
function boardOf(names: readonly string[]): Board {
  const board = Board.create();
  names.forEach((name, at) => board.setLayer(layer(name, `V${String.fromCharCode(97 + at)}`)));
  return board;
}

/**
 * The layers listed from the top down, as the panel lists them.
 */
function listed(board: Board): Layer[] {
  return [...board.layers()].reverse();
}

/**
 * Runs a `board.layer.arrange` call's plan on the board.
 */
function run(board: Board, call: PageCall | null): string[] {
  if (call === null) return listed(board).map((one) => one.name);
  const input = call.input;
  if (typeof input !== "object" || input === null || !("name" in input)) return [];
  const where = "place" in input && typeof input.place === "number" ? { place: input.place } : {
    to: "to" in input && input.to === "forward" ? ("forward" as const) : ("backward" as const),
  };
  for (const operation of planLayerArrange(board, String(input.name), where)) {
    if (operation.action === "layer") board.setLayer(operation.layer);
  }
  return listed(board).map((one) => one.name);
}

Deno.test("layers drag: a drop one row down and Alt with Down leave the same order", () => {
  const dropped = boardOf(["Alpha", "Beta", "Gamma"]);
  const stepped = boardOf(["Alpha", "Beta", "Gamma"]);
  const rows = listed(dropped);
  const top = present(rows[0]);
  const second = present(rows[1]);
  const drop = dropCall(rows, top.id, second.id, "after");
  const step = stepCall(rows, top.id, 1);
  assertEquals(drop?.command, "board.layer.arrange");
  assertEquals(step?.command, "board.layer.arrange");
  assertEquals(run(dropped, drop), run(stepped, step));
});

Deno.test("layers drag: a drop one row up and Alt with Up leave the same order", () => {
  const dropped = boardOf(["Alpha", "Beta", "Gamma"]);
  const stepped = boardOf(["Alpha", "Beta", "Gamma"]);
  const rows = listed(dropped);
  const bottomMost = present(rows[2]);
  const middle = present(rows[1]);
  const drop = dropCall(rows, bottomMost.id, middle.id, "before");
  assertEquals(run(dropped, drop), run(stepped, stepCall(rows, bottomMost.id, -1)));
});

Deno.test("layers drag: a drop on the row itself, or the line beside it, runs nothing", () => {
  const rows = listed(boardOf(["Alpha", "Beta", "Gamma"]));
  const middle = rows[1]?.id ?? "";
  assertEquals(dropCall(rows, middle, middle, "before"), null);
  assertEquals(dropCall(rows, middle, middle, "after"), null);
  // Above the row below it is where it already is.
  assertEquals(dropCall(rows, middle, rows[2]?.id ?? "", "before"), null);
});

Deno.test("layers drag: a drop past the last row lands at the bottom", () => {
  const board = boardOf(["Alpha", "Beta", "Gamma"]);
  const rows = listed(board);
  const call = dropCall(rows, rows[0]?.id ?? "", rows[rows.length - 1]?.id ?? "", "after");
  assertEquals(call?.input, { name: rows[0]?.name, place: 0 });
  assertEquals(run(board, call).at(-1), rows[0]?.name);
});

Deno.test("layers drag: a row another writer removed mid-drag runs nothing", () => {
  const rows = listed(boardOf(["Alpha", "Beta"]));
  assertEquals(dropCall(rows, "gone", rows[0]?.id ?? "", "before"), null);
  assertEquals(dropCall(rows, rows[0]?.id ?? "", "gone", "before"), null);
  assertEquals(dropCall([], "a", "b", "after"), null);
  assertEquals(stepCall(rows, "gone", 1), null);
});

Deno.test("layers drag: Alt with Up on the top row and Down on the bottom row run nothing", () => {
  const rows = listed(boardOf(["Alpha", "Beta"]));
  assertEquals(stepCall(rows, rows[0]?.id ?? "", -1), null);
  assertEquals(stepCall(rows, rows[rows.length - 1]?.id ?? "", 1), null);
});

Deno.test("layers drag: a list of 1,000 rows answers a drop at once with the right place", () => {
  const rows: Layer[] = Array.from({ length: 1000 }, (_, at) => layer(`L${at}`, `V${at}`));
  const started = performance.now();
  const call = dropCall(rows, "l999", "l0", "before");
  assertEquals(call?.input, { name: "L999", place: 999 });
  assertEquals(dropCall(rows, "l0", "l999", "after")?.input, { name: "L0", place: 0 });
  assertFasterThan(performance.now() - started, 50, "the time limit");
});

Deno.test("layers drag: a name shaped like script or a prototype word is passed as text", () => {
  const rows = [layer("<script>alert(1)</script>", "Va"), layer("__proto__", "Vb")];
  const call = dropCall(rows, "<script>alert(1)</script>", "__proto__", "after");
  assertEquals(call?.input, { name: "<script>alert(1)</script>", place: 0 });
  assertEquals(Object.prototype.hasOwnProperty.call(Object.prototype, "place"), false);
});

Deno.test("layers drag: the line is worked out once for the row under the pointer, not per row", () => {
  const rows: Layer[] = Array.from({ length: 1000 }, (_, at) => layer(`L${at}`, `V${at}`));
  const started = performance.now();
  // One call per render, however many rows: a thousand renders of it stay far under a frame each.
  for (let render = 0; render < 1000; render++) {
    assertEquals(shownLine(rows, "l999", { id: "l500", position: "after" })?.id, "l500");
  }
  assertFasterThan(performance.now() - started, 2000, "the time limit");
  assertEquals(shownLine(rows, "l5", { id: "l5", position: "after" }), null);
  assertEquals(shownLine(rows, null, { id: "l5", position: "after" }), null);
  assertEquals(shownLine(rows, "l1", null), null);
});
