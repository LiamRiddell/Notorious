/**
 * @module
 * The board a restart reopens on (app-flows.md, "Restoring the last session"): the vault's
 * remembered board when the tree still has it as a board, else Home.
 */
import { assertEquals } from "@std/assert";
import { restoreTarget } from "../src/shownBoard.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const BUDGET: TreeEntry = {
  id: "3@1",
  kind: "board",
  name: "Budget",
  parent: null,
  index: 0,
  documentId: "01JB8Q00000000000000000BUD",
};
const PROJECT: TreeEntry = {
  ...BUDGET,
  id: "1@1",
  kind: "project",
  name: "Japan",
  documentId: null,
};

/**
 * An app with a vault that remembers `board`, and `entries` in its tree.
 */
function app(board: string | null | undefined, entries: readonly TreeEntry[]): AppSnapshot {
  return {
    vault: {
      id: "01JB8Q00000000000000000VLT",
      name: "My vault",
      path: "C:\Vaults\My vault",
      ...(board === undefined ? {} : { board }),
    },
    entries: [...entries],
    recent: [],
    defaultLocation: "C:\Vaults",
    person: "Sam",
  };
}

Deno.test("restore: the remembered board, when the tree still has it", () => {
  assertEquals(restoreTarget(app(BUDGET.documentId, [PROJECT, BUDGET])), BUDGET);
});

Deno.test("restore: Home when nothing is remembered, the board is gone, or no vault is open", () => {
  assertEquals(restoreTarget(null), null);
  assertEquals(restoreTarget(app(null, [BUDGET])), null);
  // An older core sends no board at all.
  assertEquals(restoreTarget(app(undefined, [BUDGET])), null);
  assertEquals(restoreTarget(app(BUDGET.documentId, [PROJECT])), null);
  // A project never matches, even with the same document id.
  assertEquals(
    restoreTarget(
      app("01JB8Q00000000000000000PRJ", [{ ...PROJECT, documentId: "01JB8Q00000000000000000PRJ" }]),
    ),
    null,
  );
  assertEquals(restoreTarget({ ...app(BUDGET.documentId, [BUDGET]), vault: null }), null);
});
