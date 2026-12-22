/**
 * The Go to panel's columns and keys (ADR-0278): three columns, the arrow keys within and across
 * them, what Enter does on each row, and the cases that go wrong: a project deleted while the
 * panel is open, a vault another window holds, a column of ten thousand rows, an empty vault, a
 * search with no results.
 */
import { assert, assertEquals } from "@std/assert";
import {
  actionOf,
  chosenProject,
  groupHits,
  highlighted,
  hitAction,
  openingState,
  PANEL_ROWS,
  panelColumns,
  type PanelState,
  pressKey,
  settled,
  stepWithin,
} from "../src/goPanelModel.ts";
import { searchTargets } from "../src/navModel.ts";
import { bigTree, mockSnapshot, treeOf, VAULTS } from "./navFixtures.ts";

const SNAPSHOT = mockSnapshot();

Deno.test("panel: the columns list the vault, the projects with counts and the project's boards", () => {
  const columns = panelColumns(SNAPSHOT, null);
  assertEquals(columns.vault.map((row) => row.kind === "vault" ? row.name : row.kind), [
    "My vault",
    "Work vault",
    "Archive 2025",
    "action",
  ]);
  assertEquals(columns.projects.length, 6, "five projects and New project");
  assertEquals(columns.project?.name, "Japan trip 2027", "the project of the board shown");
  assertEquals(
    columns.boards.map((row) => row.kind === "board" ? row.name : row.kind),
    ["Trip budget", "Days and places", "action"],
  );
  const current = columns.boards[0];
  assertEquals(current?.kind === "board" && current.current, true);
});

Deno.test("panel: the project asked for wins, and one that is gone falls back to the shown board's", () => {
  const ideas = SNAPSHOT.entries.find((entry) => entry.name === "Ideas");
  assertEquals(chosenProject(SNAPSHOT, ideas?.id ?? null)?.name, "Ideas");
  assertEquals(chosenProject(SNAPSHOT, "99@9")?.name, "Japan trip 2027");
  assertEquals(chosenProject({ ...SNAPSHOT, board: null }, "__proto__")?.name, "Japan trip 2027");
  assertEquals(chosenProject({ ...SNAPSHOT, entries: [] }, null), null);
});

Deno.test("panel: the keys move within a column, stop at its ends, and change column", () => {
  const columns = panelColumns(SNAPSHOT, null);
  let state = openingState(SNAPSHOT, null);
  assertEquals(state.column, "boards");
  state = pressKey(state, "down", columns, null);
  assertEquals(state.at.boards, 1);
  state = pressKey(pressKey(state, "down", columns, null), "down", columns, null);
  assertEquals(state.at.boards, 2, "New board is the last row");
  assertEquals(pressKey(state, "up", columns, null).at.boards, 1);
  assertEquals(pressKey(state, "home", columns, null).at.boards, 0);
  state = pressKey(state, "left", columns, null);
  assertEquals(state.column, "projects");
  state = pressKey(pressKey(state, "left", columns, null), "left", columns, null);
  assertEquals(state.column, "vault", "stops at the first column");
  state = pressKey(
    pressKey(pressKey(state, "right", columns, null), "right", columns, null),
    "right",
    columns,
    null,
  );
  assertEquals(state.column, "boards", "stops at the last column");
});

Deno.test("panel: highlighting a project lists its boards, starting at the first", () => {
  const columns = panelColumns(SNAPSHOT, null);
  let state: PanelState = {
    ...openingState(SNAPSHOT, "projects"),
    at: { vault: 0, projects: 0, boards: 1 },
  };
  state = pressKey(state, "down", columns, null);
  const row = highlighted(state, columns);
  assertEquals(row?.kind === "project" && row.name, "Home renovation");
  assertEquals(state.project, row?.kind === "project" ? row.id : "");
  assertEquals(state.at.boards, 0);
  const next = panelColumns(SNAPSHOT, state.project);
  assertEquals(next.project?.name, "Home renovation");
  assertEquals(next.boards.length, 6, "five boards and New board");
});

Deno.test("panel: with a search typed, the arrow keys move through the results and the columns keep still", () => {
  const columns = panelColumns(SNAPSHOT, null);
  const results = searchTargets("budget", SNAPSHOT, []).hits;
  let state = openingState(SNAPSHOT, null);
  state = pressKey(state, "down", columns, results.length);
  assertEquals(state.result, 1);
  state = pressKey(
    pressKey(pressKey(state, "down", columns, results.length), "down", columns, results.length),
    "down",
    columns,
    results.length,
  );
  assertEquals(state.result, results.length - 1, "stops at the last result");
  assertEquals(pressKey(state, "left", columns, results.length).column, state.column);
  assertEquals(pressKey(state, "home", columns, results.length).result, 0);
  assertEquals(pressKey(state, "end", columns, results.length).result, results.length - 1);
  assertEquals(pressKey(state, "down", columns, 0).result, 0, "no results, no step");
});

Deno.test("panel: Enter opens a board, a project or a vault, makes things from the action rows, and refuses blocked vaults", () => {
  const columns = panelColumns(SNAPSHOT, null);
  const budget = columns.boards[0];
  assertEquals(actionOf(budget), {
    kind: "switch",
    level: "board",
    id: budget?.kind === "board" ? budget.id : "",
  });
  assertEquals(actionOf(columns.projects[0])?.kind, "switch");
  assertEquals(actionOf(columns.projects.at(-1)), { kind: "new-project" });
  assertEquals(actionOf(columns.boards.at(-1)), { kind: "new-board" });
  assertEquals(actionOf(columns.vault.at(-1)), { kind: "choose-vault" });
  assertEquals(actionOf(undefined), null);
  const held = panelColumns({ ...SNAPSHOT, elsewhere: [VAULTS[1]?.id ?? ""] }, null);
  assertEquals(actionOf(held.vault[1]), null, "another window holds it");
  const hit = searchTargets("work", { ...SNAPSHOT, elsewhere: [VAULTS[1]?.id ?? ""] }, []).hits[0];
  assertEquals(hitAction(hit), null);
  assertEquals(hitAction(undefined), null);
  assertEquals(hitAction(searchTargets("budget", SNAPSHOT, []).hits[0])?.kind, "switch");
});

Deno.test("panel: a project deleted while the panel is open never leaves the highlight on nothing", () => {
  const ideas = SNAPSHOT.entries.find((entry) => entry.name === "Ideas");
  const state: PanelState = {
    column: "projects",
    at: { vault: 0, projects: 4, boards: 9 },
    project: ideas?.id ?? null,
    result: 3,
  };
  const emptied = { ...SNAPSHOT, entries: [], board: null };
  const columns = panelColumns(emptied, state.project);
  assertEquals(columns.project, null);
  const kept = settled(state, columns, null);
  assertEquals(kept.at.projects, 0, "only New project is left");
  assertEquals(kept.at.boards, 0);
  assertEquals(highlighted(kept, columns)?.kind, "action");
  assertEquals(settled(state, panelColumns(SNAPSHOT, null), 2).result, 1);
  assertEquals(
    settled(openingState(SNAPSHOT, null), panelColumns(SNAPSHOT, null), null).column,
    "boards",
  );
});

Deno.test("panel: an empty vault has New project and Open another vault, and no boards column rows", () => {
  const empty = mockSnapshot({ entries: [], board: null });
  const columns = panelColumns(empty, null);
  assertEquals(columns.projects.map((row) => row.kind), ["action"]);
  assertEquals(columns.boards, []);
  assertEquals(columns.project, null);
});

Deno.test("panel: columns of ten thousand rows draw a screenful and count what they left out", () => {
  const entries = bigTree(1_000, 10);
  const columns = panelColumns(mockSnapshot({ entries, board: null }), null);
  assertEquals(columns.projects.length, PANEL_ROWS + 1);
  assertEquals(columns.left.projects, 1_000 - PANEL_ROWS);
  const wide = treeOf([{
    name: "Wide",
    boards: Array.from({ length: 10_000 }, (_, each) => `B${each}`),
  }]);
  const boards = panelColumns(mockSnapshot({ entries: wide, board: null }), null);
  assertEquals(boards.boards.length, PANEL_ROWS + 1);
  assertEquals(boards.left.boards, 10_000 - PANEL_ROWS);
});

Deno.test("panel: a step is kept inside the rows, whatever it is", () => {
  assertEquals(stepWithin(0, -1, 5), 0);
  assertEquals(stepWithin(4, 1, 5), 4);
  assertEquals(stepWithin(2, 1, 0), 0);
  assertEquals(stepWithin(Number.NaN, 1, 5), 0);
  assertEquals(stepWithin(Number.POSITIVE_INFINITY, 1, 5), 0);
  assert(stepWithin(10, 0, 3) === 2);
});

Deno.test("panel: search results are drawn grouped, boards then projects then vaults, each in rank, so the keys follow the screen", () => {
  const hits = searchTargets("ideas", SNAPSHOT, []).hits;
  const grouped = groupHits(hits);
  assertEquals(grouped.length, hits.length);
  const kinds = grouped.map((hit) => hit.kind);
  assertEquals(
    kinds,
    [...kinds].sort((left, right) =>
      ["board", "project", "vault"].indexOf(left) - ["board", "project", "vault"].indexOf(right)
    ),
  );
  assertEquals(
    grouped.filter((hit) => hit.kind === "board").map((hit) => hit.id),
    hits.filter((hit) => hit.kind === "board").map((hit) => hit.id),
  );
  assertEquals(groupHits([]), []);
});
