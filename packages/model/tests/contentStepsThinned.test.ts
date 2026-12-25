/**
 * A content type's steps and a rebase where the history was thinned (ADR-0064, #4389): a step runs
 * on a copy with every cell in it, and held edits land on a vault state that starts at a cut.
 */
import { assertEquals } from "@std/assert";
import {
  applyContentEdits,
  type ContentEdit,
  contentPlainValue,
  type ContentTypePart,
  contentVersion,
  CrdtDocument,
  createContentDocument,
  rebaseHeld,
  runContentSteps,
} from "../module.ts";
import { loroOf, versionRecord } from "../src/crdt.ts";
import { text } from "@notorious/validation";

/**
 * A type whose one step copies each cell of `cells` to `next`.
 */
const TYPE: ContentTypePart = {
  type: "thinnedCells",
  roots: {
    cells: { kind: "map", value: text({ max: 20 }), maxKeys: 100 },
    next: { kind: "map", value: text({ max: 20 }), maxKeys: 100 },
  },
  limits: { maxEdits: 100, maxValueLength: 200 },
  create: () => [],
  summary: () => "",
  searchText: () => "",
  writers: { markdown: () => "" },
  steps: [{
    from: 1,
    describe: "copies each cell to next",
    migrate: (document) =>
      document.page("cells", 0, document.size("cells")).map((entry): ContentEdit => ({
        operation: "set",
        root: "next",
        key: entry.key,
        value: entry.value,
      })),
  }],
};

/**
 * Sets one cell of `document`, as one change.
 */
function setCell(document: CrdtDocument, key: string, value: string): void {
  applyContentEdits(document, TYPE, [{ operation: "set", root: "cells", key, value }], 1);
  document.commit(`set ${key}`);
}

/**
 * A document of cells a, b and c, whole, and the same one with its history kept only after b.
 */
function cells(): { whole: CrdtDocument; thinned: CrdtDocument } {
  const whole = createContentDocument(TYPE, 1);
  setCell(whole, "a", "1");
  setCell(whole, "b", "2");
  const cut = versionRecord(loroOf(whole).oplogVersion());
  setCell(whole, "c", "3");
  const thinned = CrdtDocument.create();
  thinned.import(whole.exportThinnedSnapshot(cut));
  return { whole, thinned };
}

const CELLS = { a: "1", b: "2", c: "3" };

Deno.test("content steps: a step on a thinned document sees every cell and lands", async () => {
  const { thinned } = cells();
  const start = thinned.historyStart();
  const run = await runContentSteps(thinned, TYPE, 2, true);
  assertEquals(run.error, null);
  assertEquals(run.version, 2);
  assertEquals(contentVersion(thinned), 2);
  assertEquals(contentPlainValue(thinned, TYPE), { cells: CELLS, next: CELLS });
  // The document is as thinned as it was, and still takes edits.
  assertEquals(thinned.historyStart(), start);
  setCell(thinned, "d", "4");
  assertEquals(contentPlainValue(thinned, TYPE)["cells"], { ...CELLS, d: "4" });
});

Deno.test("content rebase: held edits land on a thinned vault state with every cell kept", () => {
  const { whole, thinned } = cells();
  const base = whole.version();
  setCell(whole, "held", "mine");
  setCell(thinned, "vault", "theirs");
  const rebased = rebaseHeld(whole, base, thinned.exportSince(null), TYPE, 1, false);
  assertEquals(rebased.edits, 1);
  assertEquals(rebased.conflicts, []);
  assertEquals(
    contentPlainValue(rebased.document, TYPE)["cells"],
    { ...CELLS, vault: "theirs", held: "mine" },
  );
});
