/**
 * @module
 * A board dragged from Home onto a project row (#3441): the verdict of a drop (a board into another
 * project goes; into its own project, a project that is gone, a board that is gone or an id that is
 * not a board of that kind does not), the name the ghost shows (control characters, script-shaped
 * text, a thousand letters), the press that finds a board off the page, and that the drop and the
 * row menu's Move to project entry make the very same call. Hostile: prototype names as ids,
 * 1,000 boards, a project given where a board is asked for.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  boardAt,
  DROP_OVER_ATTRIBUTE,
  DROP_PROJECT_ATTRIBUTE,
  dropVerdict,
  GHOST_NAME_LIMIT,
  ghostName,
} from "../src/entryDrag.ts";
import { entryDragHost, liveEntries } from "../src/homeEntryDrag.ts";
import { moveEntries } from "../src/homeBoardMenu.ts";
import { boardActions } from "../src/homeEntryActions.ts";
import { translate } from "../src/language.ts";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { EntryHandlers } from "../src/vaultHome/homeHelpers.ts";
import type { TreeEntry } from "../src/types.ts";

const JAPAN: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan",
  parent: null,
  index: 0,
  documentId: null,
};
const WORK: TreeEntry = { ...JAPAN, id: "2@1", name: "Work", index: 1 };
const BOARD: TreeEntry = {
  id: "3@1",
  kind: "board",
  name: "Itinerary",
  parent: JAPAN.id,
  index: 0,
  documentId: "01JB8Q00000000000000000BRD",
};
const TREE: readonly TreeEntry[] = [JAPAN, WORK, BOARD];

Deno.test("entry drag: a board goes to another project, with the board and the project named", () => {
  const verdict = dropVerdict(TREE, BOARD.id, WORK.id);
  assertEquals(verdict, { ok: true, board: BOARD, project: WORK.id });
});

Deno.test("entry drag: a drop on the project the board is already in goes nowhere", () => {
  assertEquals(dropVerdict(TREE, BOARD.id, JAPAN.id), { ok: false, why: "same-project" });
});

Deno.test("entry drag: a project deleted mid-drag, or a board that is gone, is refused with its reason", () => {
  const withoutWork = TREE.filter((entry) => entry.id !== WORK.id);
  assertEquals(dropVerdict(withoutWork, BOARD.id, WORK.id), { ok: false, why: "project-gone" });
  const withoutBoard = TREE.filter((entry) => entry.id !== BOARD.id);
  assertEquals(dropVerdict(withoutBoard, BOARD.id, WORK.id), { ok: false, why: "board-gone" });
  assertEquals(dropVerdict([], BOARD.id, WORK.id), { ok: false, why: "board-gone" });
});

Deno.test("entry drag: only a board is dragged and only a project is dropped on", () => {
  assertEquals(dropVerdict(TREE, WORK.id, JAPAN.id), { ok: false, why: "board-gone" });
  assertEquals(dropVerdict(TREE, BOARD.id, "3@1"), { ok: false, why: "project-gone" });
});

Deno.test("entry drag: prototype names and empty ids are no board and no project", () => {
  for (const word of [...PROTOTYPE_WORDS, ""]) {
    assertEquals(dropVerdict(TREE, word, WORK.id).ok, false);
    assertEquals(dropVerdict(TREE, BOARD.id, word).ok, false);
    assertEquals(dropVerdict(TREE, word, word).ok, false);
  }
});

Deno.test("entry drag: a thousand boards still answer, each by its own project", () => {
  const boards: TreeEntry[] = Array.from({ length: 1_000 }, (_, at) => ({
    ...BOARD,
    id: `b${at}@1`,
    parent: at % 2 === 0 ? JAPAN.id : WORK.id,
  }));
  const tree = [JAPAN, WORK, ...boards];
  assert(dropVerdict(tree, "b0@1", WORK.id).ok);
  assertEquals(dropVerdict(tree, "b0@1", JAPAN.id), { ok: false, why: "same-project" });
  assert(dropVerdict(tree, "b999@1", JAPAN.id).ok);
});

Deno.test("entry drag: the ghost shows a board's name with control characters flattened", () => {
  assertEquals(ghostName("Trip budget"), "Trip budget");
  assertEquals(ghostName("Trip\u0000\n‮ budget\u0007"), "Trip ‮ budget");
  assertEquals(ghostName("a b c\u007fd\u0085e"), "a b c d e");
  assertEquals(ghostName("\u0000\u0001"), "");
  assertEquals(ghostName(""), "");
});

Deno.test("entry drag: a long or script-shaped name is cut by letters and kept as text", () => {
  const long = ghostName("x".repeat(1_000));
  assertEquals([...long].length, GHOST_NAME_LIMIT);
  assert(long.endsWith("…"));
  // A pair is never split at the cut.
  const pairs = ghostName("\u{1F600}".repeat(100));
  assertEquals([...pairs].length, GHOST_NAME_LIMIT);
  assert(!pairs.includes("�"));
  assertEquals(ghostName("<img src=x onerror=alert(1)>"), "<img src=x onerror=alert(1)>");
});

Deno.test("entry drag: the press finds no board for a missing target", () => {
  assertStrictEquals(boardAt(null, TREE), null);
});

Deno.test("entry drag: the attributes the panel and the light use are the ones the style rule reads", () => {
  assertEquals(DROP_PROJECT_ATTRIBUTE, "data-drop-project");
  assertEquals(DROP_OVER_ATTRIBUTE, "data-drop-over");
});

Deno.test("entry drag: the drop and the Move to project menu entry make the same call", () => {
  const calls: string[] = [];
  const actions = {
    move: (entry: string, parent: string | null) => {
      calls.push(`${entry}>${parent}`);
      return Promise.resolve();
    },
  };
  const handlers: Pick<EntryHandlers, "move" | "projects"> = boardActions(actions, [JAPAN, WORK]);
  const host = entryDragHost(() => TREE, (board, project) => handlers.move?.(board, project));
  const row = moveEntries(BOARD, {
    open: () => {},
    rename: () => {},
    remove: () => {},
    ...handlers,
  }).find((each) => each.label === "Work");
  assert(row !== undefined && "run" in row);
  row.run?.();
  host.move(BOARD, WORK.id);
  assertEquals(calls, ["3@1>2@1", "3@1>2@1"]);
});

Deno.test("entry drag: a refused drop says why in the window's notice", () => {
  const host = entryDragHost(() => TREE, () => {});
  host.refuse("project-gone");
  assertEquals(useNavStore.getState().notice, translate("vaultHome.dropProjectGone"));
  host.refuse("board-gone");
  assertEquals(useNavStore.getState().notice, translate("vaultHome.dropBoardGone"));
  useNavStore.getState().setNotice(null);
});

Deno.test("entry drag: the entries are read from the store now, so a project deleted a frame ago is gone", () => {
  assertStrictEquals(liveEntries(TREE), TREE, "no app open: the render's entries stand");
  useAppStore.getState().setApp({
    vault: null,
    entries: [JAPAN, WORK, BOARD],
    recent: [],
    defaultLocation: "C:\Users\Ana\Documents",
    person: "Ana",
    colors: [],
  });
  const stale = TREE;
  assertEquals(dropVerdict(liveEntries(stale), BOARD.id, WORK.id).ok, true);
  const now = useAppStore.getState().app;
  assert(now !== null);
  useAppStore.getState().setApp({ ...now, entries: [JAPAN, BOARD] });
  assertEquals(liveEntries(stale).some((each) => each.id === WORK.id), false);
  assertEquals(dropVerdict(liveEntries(stale), BOARD.id, WORK.id), {
    ok: false,
    why: "project-gone",
  });
  useAppStore.getState().setApp(null);
});
