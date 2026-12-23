/**
 * The undo and redo toast's store (#3981): the toast belongs to the board its step was taken on,
 * is gone when another board is shown or none, takes no step in place across boards, drops a step
 * told late for a board that is no longer on show, and still works with no board on show.
 */
import { assertEquals } from "@std/assert";
import { toldAgentSteps, toldStep, useUndoToastStore } from "../src/undoToastStore.ts";

/**
 * Starts each test with no toast and no board on show.
 */
function clean(): void {
  useUndoToastStore.getState().showBoard(null);
  useUndoToastStore.getState().told(null);
}

const titleOf = (): string | null => useUndoToastStore.getState().toast?.title ?? null;

Deno.test("undo toast store: a toast about board A is gone when board B is shown (#3981)", () => {
  clean();
  const store = useUndoToastStore.getState();
  store.showBoard("A");
  toldStep("A", "undo", 1, null, "Paste text");
  assertEquals(titleOf(), "Undid: Paste text");
  store.showBoard("B");
  assertEquals(useUndoToastStore.getState().toast, null);
  assertEquals(useUndoToastStore.getState().shownBoard, "B");
});

Deno.test("undo toast store: the same board shown again keeps its toast; leaving every board takes it", () => {
  clean();
  const store = useUndoToastStore.getState();
  store.showBoard("A");
  toldStep("A", "undo", 1, null, "Paste text");
  store.showBoard("A");
  assertEquals(titleOf(), "Undid: Paste text");
  store.showBoard(null);
  assertEquals(useUndoToastStore.getState().toast, null);
});

Deno.test("undo toast store: a step told late for a board that is not on show is dropped", () => {
  clean();
  const store = useUndoToastStore.getState();
  store.showBoard("B");
  toldStep("A", "undo", 1, null, "Paste text");
  toldAgentSteps("A", [{ step: "undo", name: "Scout", touched: 2 }]);
  assertEquals(useUndoToastStore.getState().toast, null);
  toldStep("B", "redo", 1, null, "Move");
  assertEquals(titleOf(), "Redid: Move");
});

Deno.test("undo toast store: steps on two boards never coalesce into one toast", () => {
  clean();
  toldStep("A", "undo", 1, null, "Paste text");
  toldStep("B", "undo", 1, null, "Move");
  const toast = useUndoToastStore.getState().toast;
  assertEquals([toast?.board, toast?.count, toast?.title], ["B", 1, "Undid: Move"]);
  toldStep("B", "undo", 1, null, "Color");
  assertEquals(useUndoToastStore.getState().toast?.title, "Undid 2 changes");
});

Deno.test("undo toast store: with no board on show a step is told, as in a test or a story", () => {
  clean();
  toldStep("A", "undo", 3, "Kept 1", null);
  assertEquals(titleOf(), "Undid: a change to 3 blocks");
  assertEquals(useUndoToastStore.getState().toast?.kept, "Kept 1");
  // A hostile board name is only compared, never read as anything else.
  useUndoToastStore.getState().showBoard("__proto__");
  assertEquals(useUndoToastStore.getState().toast, null);
});
