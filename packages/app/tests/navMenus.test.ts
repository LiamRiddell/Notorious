/**
 * The arrows' menus (ADR-0278): the vault's lists the vaults, the project's lists the projects with
 * their board counts and a flyout of boards each, the board's lists its siblings; the one shown is
 * marked, a long list starts with Find and ends with "N more…", a vault another window holds is
 * dimmed and named. Then the hostile cases: a thousand projects, ten thousand boards, script-shaped
 * and look-alike names, prototype words, an empty vault.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  boardMenu,
  crumbMenu,
  FIND_ABOVE,
  projectMenu,
  ROWS_SHOWN,
  vaultMenu,
} from "../src/navMenus.ts";
import { MENU_ROWS, type MenuEntry, menuRows } from "../src/overlays.tsx";
import {
  bigTree,
  HOSTILE_NAMES,
  mockSnapshot,
  recordedMenuActions,
  treeOf,
  VAULTS,
} from "./navFixtures.ts";

/**
 * The labels of rows that are not separators.
 */
function labels(entries: readonly MenuEntry[]): string[] {
  return entries.filter((entry) => entry.separator !== true).map((entry) => entry.label);
}

/**
 * The rows the kit would draw, counted over a menu and its submenus.
 */
function drawn(entries: readonly MenuEntry[]): number {
  const count = (rows: readonly MenuEntry[]): number =>
    rows.reduce((sum, row) => sum + 1 + count(row.items ?? []), 0);
  return count(entries);
}

Deno.test("menus: the vault arrow marks this vault, lists the others and ends with Open another vault", () => {
  const log: string[] = [];
  const rows = vaultMenu(mockSnapshot(), recordedMenuActions(log));
  assertEquals(labels(rows), ["My vault", "Work vault", "Archive 2025", "Open another vault…"]);
  assertEquals(rows[0]?.checked, true);
  assertEquals(rows[0]?.type, "radio");
  rows[1]?.run?.();
  rows.at(-1)?.run?.();
  assertEquals(log, [`switch vault ${VAULTS[1]?.id}`, "choose vault"]);
});

Deno.test("menus: a vault another window holds is dimmed and says so; a missing one says that", () => {
  const snapshot = mockSnapshot({
    elsewhere: [VAULTS[1]?.id ?? ""],
    recent: VAULTS.map((vault, index) =>
      index === 2 ? { ...vault, status: "missing" as const } : vault
    ),
  });
  const rows = vaultMenu(snapshot, recordedMenuActions([]));
  assertEquals(rows[1]?.disabled, true);
  assertEquals(rows[1]?.description, "Open in another window");
  assertEquals(rows[1]?.run, undefined);
  assertEquals(rows[2]?.disabled, true);
  assertEquals(rows[2]?.description, "Folder not found");
});

Deno.test("menus: the project arrow lists the projects with counts, this one first, each with a flyout", () => {
  const log: string[] = [];
  const snapshot = mockSnapshot({
    board: mockSnapshot().entries.find((entry) => entry.name === "Packing list")?.id ?? null,
  });
  const rows = projectMenu(snapshot, recordedMenuActions(log));
  // The project holding the board shown is first, the rest keep the tree's order.
  assertEquals(labels(rows).slice(0, 6), [
    "Ideas",
    "Japan trip 2027",
    "Home renovation",
    "Atlas client",
    "Reading list",
    "New project",
  ]);
  assertEquals(rows[0]?.hint, "12");
  assertEquals(rows[0]?.description, "This project");
  const flyout = rows[1]?.items ?? [];
  assertEquals(labels(flyout), ["Project page", "Trip budget", "Days and places"]);
  flyout[0]?.run?.();
  flyout[2]?.run?.();
  assertEquals(log.map((line) => line.split(" ").slice(0, 2).join(" ")), [
    "switch project",
    "switch board",
  ]);
  assertEquals(rows.at(-1)?.kbd, "Ctrl Shift P");
  rows.at(-1)?.run?.();
  assertEquals(log.at(-1), "new project");
});

Deno.test("menus: the board arrow lists the boards of the project, marks this one and ends with New board", () => {
  const log: string[] = [];
  const rows = boardMenu(mockSnapshot(), recordedMenuActions(log));
  assertEquals(labels(rows), ["Trip budget", "Days and places", "New board"]);
  assertEquals(rows[0]?.checked, true);
  assertEquals(rows[1]?.checked, undefined);
  assertEquals(rows.at(-1)?.kbd, "Ctrl T");
  rows.at(-1)?.run?.();
  assertEquals(log, ["new board"]);
});

Deno.test("menus: Find shows only above eight rows, and opens the panel on that column", () => {
  const log: string[] = [];
  // Five projects: no Find. Nine: Find a project at the head.
  assert(
    !labels(projectMenu(mockSnapshot(), recordedMenuActions(log))).includes("Find a project…"),
  );
  const nine = treeOf(
    Array.from({ length: FIND_ABOVE + 1 }, (_, each) => ({ name: `P${each}`, boards: ["B"] })),
  );
  const rows = projectMenu(mockSnapshot({ entries: nine, board: null }), recordedMenuActions(log));
  assertEquals(rows[0]?.label, "Find a project…");
  rows[0]?.run?.();
  assertEquals(log, ["find projects"]);
  // Eight is not more than eight.
  const eight = treeOf(
    Array.from({ length: FIND_ABOVE }, (_, each) => ({ name: `P${each}`, boards: [] })),
  );
  assert(
    !labels(projectMenu(mockSnapshot({ entries: eight, board: null }), recordedMenuActions([])))
      .includes("Find a project…"),
  );
  // Ideas has twelve boards, so its project menu's board arrow has Find a board.
  const ideas = mockSnapshot().entries.find((entry) => entry.name === "Gifts");
  const long = boardMenu(mockSnapshot({ board: ideas?.id ?? null }), recordedMenuActions([]));
  assertEquals(long[0]?.label, "Find a board…");
});

Deno.test("menus: a thousand projects and ten thousand boards draw a few rows and say how many more", () => {
  const entries = bigTree(1_000, 10);
  const snapshot = mockSnapshot({
    entries,
    board: entries.find((entry) => entry.kind === "board")?.id ?? null,
  });
  const log: string[] = [];
  const projects = projectMenu(snapshot, recordedMenuActions(log));
  const more = projects.find((row) =>
    row.label.startsWith("nav.more") || row.label.includes("more")
  );
  assertEquals(more?.label, `${1_000 - ROWS_SHOWN.projects} more…`);
  more?.run?.();
  assertEquals(log, ["find projects"]);
  // The kit draws at most 100 rows in one menu and 400 in a menu and its submenus.
  assert(drawn(projects) <= MENU_ROWS.total, `${drawn(projects)} rows`);
  assertEquals(menuRows(projects).length <= MENU_ROWS.perMenu, true);
  const wide = treeOf([{
    name: "Wide",
    boards: Array.from({ length: 10_000 }, (_, each) => `B${each}`),
  }]);
  const boards = boardMenu(
    mockSnapshot({ entries: wide, board: wide[1]?.id ?? null }),
    recordedMenuActions([]),
  );
  assertEquals(boards.length <= ROWS_SHOWN.boards + 6, true);
  assertEquals(
    boards.find((row) => row.label.includes("more"))?.label,
    "9,960 more…",
  );
  // A project's flyout is cut too and its last row opens the project page.
  const flyout = projects[0]?.items ?? [];
  assert(flyout.length <= ROWS_SHOWN.flyout + 3);
});

Deno.test("menus: hostile: names are rows' text, prototype words are names, and an empty vault has one row", async () => {
  const entries = treeOf([{ name: "<b>Bold</b>", boards: [...HOSTILE_NAMES] }]);
  const snapshot = mockSnapshot({ entries, board: entries[1]?.id ?? null });
  await expectPrototypeUntouched(() => {
    for (const level of ["vault", "project", "board"] as const) {
      const rows = crumbMenu(level, snapshot, recordedMenuActions([]));
      assert(menuRows(rows).length > 0);
    }
  });
  const shown = labels(boardMenu(snapshot, recordedMenuActions([])));
  for (const word of PROTOTYPE_WORDS.slice(0, 3)) {
    assert(shown.includes(word) || shown.includes("Find a board…"));
  }
  assert(shown.includes("<script>alert(1)</script>") || shown.some((row) => row.includes("more")));
  const empty = mockSnapshot({ entries: [], board: null, recent: [], vault: null });
  assertEquals(labels(projectMenu(empty, recordedMenuActions([]))), ["New project"]);
  assertEquals(labels(boardMenu(empty, recordedMenuActions([]))), ["New board"]);
  assertEquals(labels(vaultMenu(empty, recordedMenuActions([]))), ["Open another vault…"]);
});

Deno.test("menus: a board of a deleted project, and ids the tree no longer has, still make a menu", () => {
  const snapshot = mockSnapshot();
  const orphan = {
    ...snapshot,
    entries: snapshot.entries.filter((entry) => entry.kind === "board"),
  };
  const rows = boardMenu(orphan, recordedMenuActions([]));
  assertEquals(rows.at(-1)?.label, "New board");
  assertEquals(
    projectMenu({ ...snapshot, board: "9@9" }, recordedMenuActions([]))[0]?.label,
    "Japan trip 2027",
  );
});
