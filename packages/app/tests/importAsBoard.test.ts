/**
 * @module
 * A JSON Canvas file imported onto a board becomes a board of its own beside it: the new board
 * is made with `vault.board.create`, read through the shared TREE_CHANGE model, filled through
 * `board.run`, read through WRITE_RESULT, and opened. An answer that does not fit is said by
 * name and opens nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { Bridge } from "../src/bridge.ts";
import { importAsBoard } from "../src/boardScreen/boardImport.tsx";
import { readImport } from "../src/importBoard.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";
import { fakeCore } from "./fakeCore.ts";

const SHOWN = "01JB8Q00000000000000000BRD";
const MADE = "01JB8Q00000000000000000NEW";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan",
  parent: null,
  index: 0,
  documentId: null,
};
const TRIP: TreeEntry = { ...PROJECT, id: "2@1", kind: "board", name: "Trip", parent: "1@1" };
const shownTrip: TreeEntry = { ...TRIP, documentId: SHOWN };
const IMPORTED: TreeEntry = { ...shownTrip, id: "3@1", name: "Plan", documentId: MADE };

/**
 * A canvas import holding one text card.
 */
function canvasImport() {
  const nodes = [{ id: "a", type: "text", text: "Hello", x: 0, y: 0, width: 200, height: 100 }];
  const result = readImport([{ name: "Plan.canvas", text: JSON.stringify({ nodes, edges: [] }) }]);
  assert(result.ok);
  return result;
}

/**
 * Puts the app store on a vault showing the Trip board, with nothing said or opened.
 */
function showingTrip(): void {
  const app: AppSnapshot = {
    vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
    entries: [PROJECT, shownTrip],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
  };
  useAppStore.setState({ app, board: shownTrip, wayBack: [], arrival: null, settings: null });
  useBoardStore.getState().say(null);
}

/**
 * A bridge whose core answers a board's creation with `created` and every write as written.
 */
function bridgeAnswering(created: unknown) {
  const core = fakeCore({
    answer: (method) => Promise.resolve(method === "board.run" ? { ok: true, seq: 1 } : created),
  });
  return { core, bridge: new Bridge(core.bindings, { firstId: 1 }) };
}

/**
 * The methods and commands the page sent, in order.
 */
function sentNames(sent: readonly unknown[]): string[] {
  return sent.map((message) => {
    const method = String(Reflect.get(Object(message), "method"));
    const params = Object(Reflect.get(Object(message), "params"));
    return method === "command.run" ? String(Reflect.get(params, "command")) : method;
  });
}

Deno.test("importAsBoard: the new board is made in the shown board's project, filled and opened", async () => {
  showingTrip();
  const change = { entries: [PROJECT, shownTrip, IMPORTED], created: "3@1", board: MADE };
  const { core, bridge } = bridgeAnswering(change);
  await importAsBoard(bridge, SHOWN, "Plan", canvasImport());
  assertEquals(sentNames(core.sent), ["vault.board.create", "board.run"]);
  const create = Object(Reflect.get(Object(core.sent[0]), "params"));
  assertEquals(Reflect.get(create, "input"), { name: "Plan", parent: "1@1" });
  // The tree the core answered is the one the app shows, and the new board is open.
  assertEquals(useAppStore.getState().app?.entries.length, 3);
  assertEquals(useAppStore.getState().board?.documentId, MADE);
  assertEquals(useBoardStore.getState().message, null);
});

Deno.test("importAsBoard: a board name left blank or too long is still a name", async () => {
  showingTrip();
  const { core, bridge } = bridgeAnswering({ entries: [], created: null, board: null });
  await importAsBoard(bridge, SHOWN, "   ", canvasImport());
  // The fake core answered an empty tree; the app shows the Trip board again for the second.
  showingTrip();
  await importAsBoard(bridge, SHOWN, "x".repeat(500), canvasImport());
  const names = core.sent.map((message) => {
    const input = Reflect.get(Object(Reflect.get(Object(message), "params")), "input");
    return String(Reflect.get(Object(input), "name"));
  });
  assertEquals(names, ["Imported board", "x".repeat(200)]);
});

Deno.test("importAsBoard: a creation answer that is not a TREE_CHANGE is said, and nothing opens", async () => {
  for (const answer of [{ reopened: true }, { entries: "all" }, { entries: [], created: 7 }]) {
    showingTrip();
    const { core, bridge } = bridgeAnswering(answer);
    await importAsBoard(bridge, SHOWN, "Plan", canvasImport());
    // Nothing was written into a board the page cannot name, and the Trip board stays shown.
    assertEquals(sentNames(core.sent), ["vault.board.create"], JSON.stringify(answer));
    assertEquals(useAppStore.getState().board?.documentId, SHOWN);
    const said = useBoardStore.getState().message ?? "";
    assert(said.startsWith("the core answered vault.board.create with something unreadable"), said);
  }
});

Deno.test("importAsBoard: hostile: no answer or name reaches the app unread", async () => {
  await expectPrototypeUntouched(async () => {
    for (const [index, answer] of VALUE_EDGES.entries()) {
      showingTrip();
      const { bridge } = bridgeAnswering(answer);
      await importAsBoard(bridge, SHOWN, "Plan", canvasImport());
      // Every odd answer is said by name; the board shown never changes to something unread.
      assertEquals(useAppStore.getState().board?.documentId, SHOWN);
      assert((useBoardStore.getState().message ?? "").length > 0, `value edge ${index}`);
    }
    for (const word of PROTOTYPE_WORDS) {
      showingTrip();
      const { core, bridge } = bridgeAnswering({ entries: [], created: null, board: null });
      await importAsBoard(bridge, SHOWN, word, canvasImport());
      const input = Reflect.get(Object(Reflect.get(Object(core.sent[0]), "params")), "input");
      assertEquals(
        Reflect.get(Object(input), "name"),
        word.trim() === "" ? "Imported board" : word,
      );
    }
  });
});
