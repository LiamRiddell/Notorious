/**
 * @module
 * The vaults the navigation stories and tests draw (ADR-0278): the mock-up's own five projects
 * (Japan trip 2027, Home renovation, Atlas client, Reading list, Ideas), a vault with a thousand
 * projects and ten thousand boards, and names that are hostile (script-shaped, prototype words,
 * look-alikes). Pure data, no screen in it.
 */
import { translate } from "../src/language.ts";
import type { MenuActions } from "../src/navMenus.ts";
import type { NavSnapshot } from "../src/navModel.ts";
import type { TreeEntry, VaultRecord } from "../src/types.ts";

/**
 * A project's name and its boards' names.
 */
export interface ProjectOutline {
  readonly name: string;
  readonly boards: readonly string[];
}

/**
 * A board's document id, 26 characters long as the core makes them, from a number.
 */
export function documentId(number: number): string {
  return `01JB8Q${String(number).padStart(20, "0")}`;
}

/**
 * The tree of projects and their boards: ids `p1@1`, `b1@1`, ..., in order.
 */
export function treeOf(projects: readonly ProjectOutline[]): TreeEntry[] {
  const entries: TreeEntry[] = [];
  // Board ids and document ids count up across the projects, so each is its own.
  let board = 0;
  projects.forEach((project, index) => {
    const id = `${index + 1}@1`;
    entries.push({
      id,
      kind: "project",
      name: project.name,
      parent: null,
      index,
      documentId: null,
    });
    project.boards.forEach((name, place) => {
      board += 1;
      entries.push({
        id: `${100_000 + board}@1`,
        kind: "board",
        name,
        parent: id,
        index: place,
        documentId: documentId(board),
      });
    });
  });
  return entries;
}

/**
 * The mock-up's vault: five projects, Japan trip 2027 first with Trip budget in it.
 */
export const MOCK_PROJECTS: readonly ProjectOutline[] = Object.freeze([
  { name: "Japan trip 2027", boards: ["Trip budget", "Days and places"] },
  {
    name: "Home renovation",
    boards: ["Kitchen plan", "Budget", "Contractors", "Palettes", "Timeline"],
  },
  {
    name: "Atlas client",
    boards: [
      "Roadmap Q4",
      "Kick-off",
      "Brief",
      "Risks",
      "Invoices",
      "Contacts",
      "Retro",
      "Handover",
    ],
  },
  { name: "Reading list", boards: ["Inbox"] },
  {
    name: "Ideas",
    boards: [
      "Inbox",
      "Side projects",
      "Gifts",
      "Weekend ideas",
      "Recipes",
      "Packing list",
      "Gift budget",
      "Birthdays",
      "Books",
      "Films",
      "Places",
      "Someday",
    ],
  },
]);

/**
 * The vaults the person has opened.
 */
export const VAULTS: readonly VaultRecord[] = Object.freeze([
  {
    id: "01JB8QVAULT00000000000001",
    path: "C:\\Vaults\\My vault",
    name: "My vault",
    lastOpened: "2026-10-24T09:00:00Z",
    status: null,
  },
  {
    id: "01JB8QVAULT00000000000002",
    path: "C:\\Vaults\\Work vault",
    name: "Work vault",
    lastOpened: "2026-10-23T09:00:00Z",
    status: null,
  },
  {
    id: "01JB8QVAULT00000000000003",
    path: "D:\\Archive 2025",
    name: "Archive 2025",
    lastOpened: "2026-09-01T09:00:00Z",
    status: null,
  },
]);

/**
 * What the navigation reads of the mock-up's vault, with Trip budget shown.
 */
export function mockSnapshot(over: Partial<NavSnapshot> = {}): NavSnapshot {
  const entries = treeOf(MOCK_PROJECTS);
  return {
    entries,
    board: entries.find((entry) => entry.name === "Trip budget")?.id ?? null,
    vault: { id: "01JB8QVAULT00000000000001", name: "My vault" },
    recent: VAULTS,
    elsewhere: [],
    ...over,
  };
}

/**
 * Which vault a story draws: the mock-up's, a thousand projects of ten boards, one with nothing
 * in it, or one whose names are hostile.
 */
export type TreeKind = "mock" | "large" | "empty" | "hostile";

/**
 * What the navigation reads of a kind of vault, showing its first board (the mock-up's Trip
 * budget) and, with `held`, the second vault open in another window.
 */
export function snapshotFor(
  tree: TreeKind = "mock",
  held = false,
): NavSnapshot {
  const entries = tree === "mock"
    ? treeOf(MOCK_PROJECTS)
    : tree === "large"
    ? bigTree(1_000, 10)
    : tree === "hostile"
    ? treeOf([{ name: "<b>Bold</b>", boards: [...HOSTILE_NAMES] }])
    : [];
  const shown = tree === "mock"
    ? entries.find((entry) => entry.name === "Trip budget")
    : entries.find((entry) => entry.kind === "board");
  return mockSnapshot({
    entries,
    board: shown?.id ?? null,
    elsewhere: held ? [VAULTS[1]?.id ?? ""] : [],
  });
}

/**
 * A vault of `projects` projects with `boards` boards each, for the limits: the names are
 * "Project 1", "Board 1 of 1" and so on.
 */
export function bigTree(projects: number, boards: number): TreeEntry[] {
  return treeOf(
    Array.from({ length: projects }, (_, project) => ({
      name: `Project ${project + 1}`,
      boards: Array.from(
        { length: boards },
        (_, board) => `Board ${board + 1} of ${project + 1}`,
      ),
    })),
  );
}

/**
 * Names that are not what they look like: markup, script, inherited properties, a name that is
 * another in a look-alike script, one that reads backwards, and one with an invisible letter.
 */
export const HOSTILE_NAMES: readonly string[] = Object.freeze([
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  "__proto__",
  "constructor",
  "toString",
  "Trip budget",
  "Tr\u0456p budget",
  "Trip\u200B budget",
  "\u202Etegdub pirT",
]);

/**
 * Menu actions that write what they were asked to `log`, for a story or a test.
 */
export function recordedMenuActions(log: string[]): MenuActions {
  return {
    translate,
    pick: (kind, id) => void log.push(`switch ${kind} ${id}`),
    find: (column) => void log.push(`find ${column}`),
    newBoard: () => void log.push("new board"),
    newProject: () => void log.push("new project"),
    chooseVault: () => void log.push("choose vault"),
  };
}
