/**
 * @module
 * What choosing a note in the navigation panel does (#3983): from Home the board opens and the
 * arrival names the block, from another board it opens as a block link does (the board left goes
 * on the way back), on the board shown it goes to the block through the board's `app.view.go_to`
 * command (the panel closes first; a gone block is said in the port's words; with no port ready the
 * panel stays and a notice says so), and a board that cannot be opened leaves
 * the screen as it was with no arrival left behind.
 */
import { assertEquals, assertNotEquals } from "@std/assert";
import { GO_TO_INPUT } from "@notorious/commands";
import { goToBlocks } from "../src/blockLinks.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { openNote } from "../src/navigationNoteOpen.ts";
import type { NoteRow } from "../src/navigationNotes.ts";
import { setNavHost } from "../src/navigation.ts";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";
import { mockSnapshot, VAULTS } from "./navFixtures.ts";

const ENTRIES = mockSnapshot().entries;
const BOARDS = ENTRIES.filter((entry) => entry.kind === "board" && entry.documentId !== null);

/**
 * A board of the mock-up vault by position.
 */
function boardAt(at: number): TreeEntry {
  const found = BOARDS[at];
  if (found === undefined) throw new Error(`no board ${at} in the mock-up vault`);
  return found;
}

/**
 * The row for a note on `board`.
 */
function rowOn(board: TreeEntry, block = "block-1"): NoteRow {
  return { key: `n:${board.id}:${block}`, board, block, text: "a line" };
}

/**
 * Starts from the app known with `shown` on screen.
 */
function start(shown: TreeEntry | null): void {
  const app: AppSnapshot = {
    vault: { id: VAULTS[0]?.id ?? "", name: "My vault", path: "C:\\Vaults\\My vault" },
    entries: ENTRIES,
    recent: VAULTS,
    defaultLocation: "C:\\Vaults",
    person: "Sam",
  };
  useAppStore.getState().setApp(app);
  useAppStore.getState().openBoard(shown);
  useNavStore.setState({ panel: null, intent: null, recent: [], notice: null });
  setNavHost(null);
}

/**
 * Lets the open's promise settle.
 */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

Deno.test("openNote: from Home the board opens at the block", async () => {
  start(null);
  const target = boardAt(0);
  openNote(rowOn(target, "n9"));
  await settled();
  assertEquals(useAppStore.getState().board?.id, target.id);
  assertEquals(useAppStore.getState().arrival, {
    document: target.documentId ?? "",
    camera: null,
    block: null,
    blocks: ["n9"],
  });
});

Deno.test("openNote: from another board it opens like a block link, and Back keeps the board left", () => {
  const left = boardAt(0);
  const target = boardAt(1);
  start(left);
  openNote(rowOn(target, "n2"));
  const state = useAppStore.getState();
  assertEquals(state.board?.id, target.id);
  assertEquals(state.arrival?.blocks, ["n2"]);
  assertEquals(state.wayBack.length, 1);
});

/**
 * Puts a board runner in the store that records the calls it is given, and runs none.
 */
function recordingRunner(): { command: string; input: unknown }[] {
  const calls: { command: string; input: unknown }[] = [];
  useBoardStore.getState().setRunner({
    run: (call) => void calls.push({ command: call.command, input: call.input }),
    snapToGrid: false,
  });
  return calls;
}

Deno.test("openNote: a note on the board already shown closes the panel and goes to the block by app.view.go_to", () => {
  const shown = boardAt(0);
  start(shown);
  const calls = recordingRunner();
  useNavStore.getState().openPanel({ column: null, query: "x" });
  openNote(rowOn(shown, "n4"));
  assertEquals(useNavStore.getState().panel, null);
  assertEquals(calls, [{
    command: "app.view.go_to",
    input: { board: shown.documentId, blocks: ["n4"] },
  }]);
  assertEquals(useAppStore.getState().board?.id, shown.id);
  assertEquals(useAppStore.getState().arrival, null);
  useBoardStore.getState().setRunner(null);
});

Deno.test("openNote: a block that has gone is said in the port's own words, with the view left alone", () => {
  const shown = boardAt(0);
  start(shown);
  const said: unknown[] = [];
  const shownIds: string[][] = [];
  // The runner answers as the board's port does: through goToBlocks, with the block no longer there.
  useBoardStore.getState().setRunner({
    run: (call) => {
      const input = GO_TO_INPUT.read(call.input, "input");
      goToBlocks(
        {
          board: shown.documentId ?? "",
          has: () => false,
          show: (ids) => void shownIds.push([...ids]),
          say: (message) => void said.push(message),
          openAt: () => false,
        },
        input.board,
        input.blocks,
      );
    },
    snapToGrid: false,
  });
  openNote(rowOn(shown, "n4"));
  assertEquals(shownIds, []);
  assertEquals(said.length, 1);
  assertNotEquals(JSON.stringify(said[0]), "");
  assertEquals(useAppStore.getState().board?.id, shown.id);
  useBoardStore.getState().setRunner(null);
});

Deno.test("openNote: with no board port ready the panel stays open and a notice says so", () => {
  const shown = boardAt(0);
  start(shown);
  useBoardStore.getState().setRunner(null);
  useNavStore.getState().openPanel({ column: null, query: "x" });
  openNote(rowOn(shown));
  assertNotEquals(useNavStore.getState().panel, null);
  assertEquals(
    useNavStore.getState().notice,
    "This board is still opening. Choose the note again in a moment.",
  );
});

Deno.test("openNote: a board with no document, or one the vault no longer lists, leaves no arrival", async () => {
  start(null);
  openNote(rowOn({ ...boardAt(0), documentId: null }));
  openNote(rowOn({ ...boardAt(0), id: "gone@9", documentId: "01JB8Q0000000000000000GONE" }));
  await settled();
  assertEquals(useAppStore.getState().board, null);
  assertEquals(useAppStore.getState().arrival, null);
});
