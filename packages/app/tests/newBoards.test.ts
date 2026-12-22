/**
 * @module
 * A new board shows at once (#2053): from the press until the core has made it, the title bar
 * names the new board, never the board left behind, and every key is held, none reaching the
 * board left; once made it opens with its name ready to type over. Fault injection: a create
 * delayed 3 seconds, one that fails (the board left comes back, nothing held is played), and a
 * person who goes Home meanwhile (the board is made but not opened over Home).
 */
import { assert, assertEquals } from "@std/assert";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeChange, TreeEntry } from "../src/types.ts";
import { BridgeError } from "../src/bridge.ts";
import { NEW_BOARD_INPUT } from "../src/heldInput.ts";
import {
  makeShown,
  namePending,
  newBoardClosed,
  newBoardReady,
  renameTarget,
  usePendingBoard,
} from "../src/newBoards.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan",
  parent: null,
  index: 0,
  documentId: null,
};
const TRIP: TreeEntry = {
  ...PROJECT,
  id: "2@1",
  kind: "board",
  name: "Trip",
  parent: "1@1",
  documentId: "01JB8Q00000000000000000TRP",
};
const MADE: TreeEntry = {
  ...TRIP,
  id: "3@1",
  name: "Untitled board",
  documentId: "01JB8Q00000000000000000NEW",
};

/**
 * The app on a vault showing Trip.
 */
function showingTrip(): void {
  const app: AppSnapshot = {
    vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
    entries: [PROJECT, TRIP],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
  };
  useAppStore.setState({
    app,
    board: TRIP,
    wayBack: [],
    arrival: null,
    settings: null,
    renaming: false,
  });
  usePendingBoard.setState({ pending: null });
}

const CHANGE: TreeChange = {
  entries: [PROJECT, TRIP, MADE],
  created: MADE.id,
  board: MADE.documentId,
};

Deno.test("new board: a create delayed 3 s shows the new name at once and opens the board", async () => {
  showingTrip();
  const started = performance.now();
  const making = makeShown(
    "Untitled board",
    PROJECT.id,
    () => new Promise<TreeChange>((resolve) => setTimeout(() => resolve(CHANGE), 3_000)),
  );
  // At once: the new board's name, never Trip's, and keys are held.
  assertEquals(usePendingBoard.getState().pending?.name, "Untitled board");
  assertEquals(usePendingBoard.getState().pending?.project, "Japan");
  NEW_BOARD_INPUT.hold({
    kind: "key",
    key: "n",
    code: "KeyN",
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
  });
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  assert(usePendingBoard.getState().pending !== null, "still being made a second in");
  const made = await making;
  assert(performance.now() - started >= 2_900, "the create was held back 3 s");
  assertEquals(made?.id, MADE.id);
  // The board opens under its empty canvas, which stays, holding input, until it is ready.
  assertEquals(usePendingBoard.getState().pending?.board, MADE.documentId);
  assertEquals(useAppStore.getState().board?.id, MADE.id);
  assertEquals(useAppStore.getState().renaming, true, "its name is ready to type over");
  assertEquals(NEW_BOARD_INPUT.held.length, 1, "the held key waits for the new board");
  newBoardReady(MADE.documentId ?? "");
  assertEquals(usePendingBoard.getState().pending, null, "ready, the canvas gives way");
  NEW_BOARD_INPUT.drop();
});

Deno.test("new board: a create that fails brings the board left back and drops what was held", async () => {
  showingTrip();
  const made = await makeShown("Untitled board", PROJECT.id, () => {
    NEW_BOARD_INPUT.hold({ kind: "press", x: 1, y: 1, button: 0, detail: 1 });
    return Promise.reject(new BridgeError("the vault is full"));
  });
  assertEquals(made, null);
  assertEquals(usePendingBoard.getState().pending, null);
  assertEquals(useAppStore.getState().board?.id, TRIP.id);
  assertEquals(NEW_BOARD_INPUT.held.length, 0);
});

Deno.test("new board: going Home meanwhile makes the board but does not open it over Home", async () => {
  showingTrip();
  let finish: (change: TreeChange) => void = () => {};
  const making = makeShown(
    "Untitled board",
    PROJECT.id,
    () => new Promise<TreeChange>((resolve) => (finish = resolve)),
  );
  useAppStore.getState().openBoard(null);
  assertEquals(usePendingBoard.getState().pending, null, "leaving ends the pending screen");
  finish(CHANGE);
  assertEquals((await making)?.id, MADE.id);
  assertEquals(useAppStore.getState().board, null, "Home stays");
});

Deno.test("new board: a name of script-shaped text is a name", async () => {
  showingTrip();
  const making = makeShown(
    "<img src=x onerror=alert(1)>",
    PROJECT.id,
    () => Promise.resolve(CHANGE),
  );
  assertEquals(usePendingBoard.getState().pending?.name, "<img src=x onerror=alert(1)>");
  await making;
});

Deno.test("new board: a board that closes before it is ready lets the window's input go", async () => {
  showingTrip();
  await makeShown("Untitled board", PROJECT.id, () => Promise.resolve(CHANGE));
  NEW_BOARD_INPUT.hold({ kind: "press", x: 1, y: 1, button: 0, detail: 1 });
  assertEquals(newBoardClosed(MADE.documentId ?? ""), 0);
  assertEquals(usePendingBoard.getState().pending, null);
  assertEquals(NEW_BOARD_INPUT.held.length, 0, "nothing held is played to a closed board");
});

Deno.test("new board: the board opens and its name is ready to type over in one state, never one without the other", async () => {
  showingTrip();
  const seen: string[] = [];
  const stop = useAppStore.subscribe((state) => {
    // Every state in which the new board is the one shown has its name open for typing over.
    if (state.board?.id === MADE.id) seen.push(String(state.renaming));
  });
  await makeShown("Untitled board", PROJECT.id, () => Promise.resolve(CHANGE));
  stop();
  assert(seen.length > 0, "the board was shown");
  assertEquals(new Set(seen), new Set(["true"]), "no render of the new board with renaming false");
  newBoardReady(MADE.documentId ?? "");
  NEW_BOARD_INPUT.drop();
});

Deno.test("new board: a rename while the board loads names the entry the core made, not the pending screen", async () => {
  showingTrip();
  // No board being made: the shown board's own entry.
  assertEquals(renameTarget(usePendingBoard.getState().pending, "2@1"), "2@1");
  // Before the core has answered there is nothing to rename.
  usePendingBoard.setState({
    pending: { id: "pending-b1", name: "Untitled board", project: null },
  });
  assertEquals(renameTarget(usePendingBoard.getState().pending, "pending-b1"), null);
  usePendingBoard.setState({ pending: null });
  await makeShown("Untitled board", PROJECT.id, () => Promise.resolve(CHANGE));
  const loading = usePendingBoard.getState().pending;
  assertEquals(loading?.entry, MADE.id, "the pending board knows its entry");
  assertEquals(renameTarget(loading, loading?.id ?? null), MADE.id, "the rename names the entry");
  // The title says what was typed at once, while the board still loads.
  namePending(MADE.id, "Weekly plan");
  assertEquals(usePendingBoard.getState().pending?.name, "Weekly plan");
  // Another board's rename changes nothing.
  namePending("9@1", "Elsewhere");
  assertEquals(usePendingBoard.getState().pending?.name, "Weekly plan");
  newBoardReady(MADE.documentId ?? "");
  namePending(MADE.id, "Too late");
  assertEquals(usePendingBoard.getState().pending, null);
  NEW_BOARD_INPUT.drop();
});

Deno.test("new board: hostile names are only ever text in the pending title", async () => {
  showingTrip();
  await makeShown("Untitled board", PROJECT.id, () => Promise.resolve(CHANGE));
  for (const name of ["", "__proto__", "constructor", "<img src=x onerror=alert(1)>", "\u202e"]) {
    namePending(MADE.id, name);
    assertEquals(usePendingBoard.getState().pending?.name, name);
  }
  assertEquals(Object.hasOwn(Object.prototype, "name"), false);
  newBoardReady(MADE.documentId ?? "");
  NEW_BOARD_INPUT.drop();
});
