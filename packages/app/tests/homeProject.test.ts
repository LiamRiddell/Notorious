/**
 * @module
 * The project Home's sidebar selects (#2299): the person's pick, else the project of the board
 * opened last, else the first; opening a board makes its project the pick, and the pick holds while
 * Home is left and entered again (Settings and Back).
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { homeProjectOf, newBoardParent, useHomeProject } from "../src/homeProject.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { TreeEntry } from "../src/types.ts";

/**
 * An entry of the tree: a project, or a board in `parent`, with its document.
 */
function entry(id: string, kind: "project" | "board", parent: string | null = null): TreeEntry {
  return {
    id,
    kind,
    name: id,
    parent,
    index: 0,
    documentId: kind === "board" ? `doc-${id}` : null,
  };
}

const TREE: readonly TreeEntry[] = [
  entry("1@1", "project"),
  entry("2@1", "project"),
  entry("3@1", "board", "1@1"),
  entry("4@1", "board", "2@1"),
];

Deno.test("home project: the pick, else the project of the board opened last, else the first", () => {
  assertEquals(homeProjectOf(TREE, [], undefined), "1@1", "no pick and no recent: the first");
  assertEquals(homeProjectOf(TREE, ["doc-4@1", "doc-3@1"], undefined), "2@1", "the newest board's");
  assertEquals(homeProjectOf(TREE, ["doc-4@1"], "1@1"), "1@1", "a pick wins over the recent");
  assertEquals(homeProjectOf(TREE, ["doc-4@1"], null), null, "boards in no project, picked");
  assertEquals(homeProjectOf([], [], undefined), null, "no project at all");
});

Deno.test("home project: a pick or a recent board that is gone falls back", () => {
  assertEquals(homeProjectOf(TREE, [], "9@9"), "1@1", "the picked project went away");
  assertEquals(
    homeProjectOf(TREE, ["doc-gone", "doc-4@1"], undefined),
    "2@1",
    "a gone board is skipped",
  );
  // A recent board whose project is gone, and a recent id that names a project, are not boards.
  const orphan = [...TREE, entry("5@1", "board", "9@9")];
  assertEquals(homeProjectOf(orphan, ["doc-5@1"], undefined), "1@1");
  assertEquals(homeProjectOf(TREE, ["doc-1@1"], undefined), "1@1");
});

Deno.test("home project: hostile: prototype names pick and recent nothing", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(homeProjectOf(TREE, [word], word), "1@1", word);
  }
});

Deno.test("home project: opening a board makes its project the pick, and Home keeps it through Settings", () => {
  useHomeProject.getState().choose(null, null);
  useHomeProject.setState({ vault: null, chosen: undefined });
  // A vault whose second project's board is shown.
  const second = entry("4@1", "board", "2@1");
  useAppStore.getState().openBoard(second);
  const pick = useHomeProject.getState();
  assertEquals(homeProjectOf(TREE, [], pick.chosen), "2@1", "Home from the board: its project");
  // Settings and Back leave the pick alone, and Home picked by hand holds too.
  useAppStore.getState().openBoard(null);
  assertEquals(homeProjectOf(TREE, [], useHomeProject.getState().chosen), "2@1");
  useHomeProject.getState().choose(null, "1@1");
  useAppStore.getState().openBoard(null);
  assertEquals(homeProjectOf(TREE, [], useHomeProject.getState().chosen), "1@1");
  // A board in a project the person left Home's pick of: the board's project wins when it opens.
  useAppStore.getState().openBoard(entry("3@1", "board", "1@1"));
  assertEquals(homeProjectOf(TREE, [], useHomeProject.getState().chosen), "1@1");
  useAppStore.getState().openBoard(second);
  assertEquals(homeProjectOf(TREE, [], useHomeProject.getState().chosen), "2@1");
  useAppStore.getState().openBoard(null);
  useHomeProject.setState({ vault: null, chosen: undefined });
});

Deno.test("home project: a new board goes beside the board shown, else into the project Home shows", () => {
  // On a board, beside it, whatever Home had picked.
  assertEquals(newBoardParent(TREE, "4@1", [], "1@1"), "2@1");
  // On a board in no project, in none.
  const loose = [...TREE, entry("6@1", "board", null)];
  assertEquals(newBoardParent(loose, "6@1", [], "1@1"), null);
  // On Home, in the project it shows: the pick, else the last board's, else the first.
  assertEquals(newBoardParent(TREE, null, [], "2@1"), "2@1");
  assertEquals(newBoardParent(TREE, null, ["doc-4@1"], undefined), "2@1");
  assertEquals(newBoardParent(TREE, null, [], undefined), "1@1");
  // Home on the boards in no project makes it in none; with no project at all, in none.
  assertEquals(newBoardParent(TREE, null, [], null), null);
  assertEquals(newBoardParent([], null, [], undefined), null);
  // A board that went away leaves the new one in no project, never in a stale one.
  assertEquals(newBoardParent(TREE, "gone", [], "1@1"), null);
});

Deno.test("home project: hostile: prototype names as the shown board and the pick make none", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(newBoardParent(TREE, word, [word], word), null, word);
    assertEquals(newBoardParent(TREE, null, [word], word), "1@1", word);
  }
});
