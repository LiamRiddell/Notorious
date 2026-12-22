/**
 * @module
 * What an undo step is called (#1738, protocol 59): a run's first command's title, one line and
 * cut, or none; an entry keeps its first label when changes merge into it; the step that undoes it
 * hands the label to the step that redoes it; and the depth names what Undo and Redo would take.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_STEP_LABEL, runLabel, WriterHistory } from "../module.ts";

/**
 * A registry that knows two titles.
 */
const REGISTRY = {
  get: (name: unknown) =>
    name === "board.block.move"
      ? { title: "Move blocks" }
      : name === "board.block.rename"
      ? { title: "  Rename\n a block  " }
      : undefined,
};

Deno.test("step labels: a run is called by its first command's title, or nothing", () => {
  const run = (...names: string[]) =>
    runLabel(REGISTRY, names.map((command) => ({ command, input: {} })));
  assertEquals(run("board.block.move", "board.block.rename"), "Move blocks");
  assertEquals(run("board.block.rename"), "Rename a block");
  assertEquals(run(), null);
  assertEquals(run("board.unknown"), null);
  for (const word of PROTOTYPE_WORDS) assertEquals(run(word), null, word);
  const long = { get: () => ({ title: "x".repeat(10_000) }) };
  assertEquals(runLabel(long, [{ command: "a", input: {} }])?.length, MAX_STEP_LABEL);
});

Deno.test("step labels: kept through a merge, handed from undo to redo, named in the depth", () => {
  const history = new WriterHistory();
  const edit = (at: number) => [{ action: "delete" as const, id: "a", at, length: 1 }];
  history.record(edit(0), "g", undefined, "Edit text");
  history.record(edit(1), "g", undefined, "Something else");
  assertEquals(history.sizes, { undo: 1, redo: 0, undoLabel: "Edit text" });
  const entry = history.take("undo");
  assertEquals(entry?.label, "Edit text", "a merged entry keeps its first label");
  history.stepped("undo", edit(2), undefined, entry?.label ?? null);
  assertEquals(history.sizes, { undo: 0, redo: 1, redoLabel: "Edit text" });
  history.record(edit(3));
  assertEquals(history.sizes, { undo: 1, redo: 0 }, "a change of raw edits has no label");
});
