/**
 * The navigation rules (ADR-0278): what a press on each level goes to, which targets may be shown
 * and which are refused by name, the counts and the search with its marks. Ordinary vaults, then
 * the hostile cases: ids that name nothing, prototype words, a project deleted under a menu, look-
 * alike and script-shaped names, a loop in the tree, ten thousand boards.
 */
import { assert, assertEquals } from "@std/assert";
import type { TreeEntry } from "../src/types.ts";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  boardCounts,
  boardsOf,
  entryNamed,
  foldName,
  foldQuery,
  matchRange,
  MAX_KEPT_RECENT,
  MAX_RECENT,
  MAX_RESULTS,
  MAX_SEARCH,
  mergeRecent,
  projectOf,
  projectsOf,
  recentBoards,
  remember,
  resolveGo,
  resolveSwitch,
  searchTargets,
} from "../src/navModel.ts";
import { bigTree, HOSTILE_NAMES, mockSnapshot, treeOf, VAULTS } from "./navFixtures.ts";

const SNAPSHOT = mockSnapshot();
/**
 * The entry named `name` in the mock-up vault, or a failure naming it.
 */
function need(name: string): TreeEntry {
  const found = SNAPSHOT.entries.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no ${name} in the mock-up vault`);
  return found;
}

const BUDGET = need("Trip budget");
const JAPAN = need("Japan trip 2027");

Deno.test("navigation: a press on each level goes to that level's page", () => {
  assertEquals(resolveGo("vault", SNAPSHOT), { move: "home" });
  assertEquals(resolveGo("project", SNAPSHOT), { move: "project", project: JAPAN.id });
  assertEquals(resolveGo("board", SNAPSHOT), { move: "rename" });
});

Deno.test("navigation: with no board shown, the board level is refused and the project level is Home", () => {
  const home = { ...SNAPSHOT, board: null };
  assertEquals(resolveGo("board", home), { move: "refused", reason: "no-board" });
  assertEquals(resolveGo("project", home), { move: "home" });
  assertEquals(resolveGo("vault", home), { move: "home" });
});

Deno.test("navigation: a board whose project was deleted goes Home for the project level", () => {
  const orphan = {
    ...SNAPSHOT,
    entries: SNAPSHOT.entries.filter((entry) => entry.id !== JAPAN.id),
  };
  assertEquals(resolveGo("project", orphan), { move: "home" });
});

Deno.test("navigation: switching to a board, a project or the vault open here", () => {
  assertEquals(resolveSwitch("board", BUDGET.id, SNAPSHOT), { move: "board", entry: BUDGET });
  assertEquals(resolveSwitch("project", JAPAN.id, SNAPSHOT), {
    move: "project",
    project: JAPAN.id,
  });
  assertEquals(resolveSwitch("vault", VAULTS[0]?.id, SNAPSHOT), { move: "home" });
  assertEquals(resolveSwitch("vault", VAULTS[1]?.id, SNAPSHOT), {
    move: "vault",
    path: VAULTS[1]?.path ?? "",
    name: "Work vault",
  });
});

Deno.test("navigation: a kind and an id that disagree, or name nothing, are refused by name", () => {
  // A project's id is no board, and a board's id is no project.
  assertEquals(resolveSwitch("board", JAPAN.id, SNAPSHOT), {
    move: "refused",
    reason: "unknown-board",
  });
  assertEquals(resolveSwitch("project", BUDGET.id, SNAPSHOT), {
    move: "refused",
    reason: "unknown-project",
  });
  assertEquals(resolveSwitch("board", "999@9", SNAPSHOT), {
    move: "refused",
    reason: "unknown-board",
  });
  assertEquals(resolveSwitch("vault", "01JB8QVAULT0000000000NOPE", SNAPSHOT), {
    move: "refused",
    reason: "unknown-vault",
  });
  for (const id of [undefined, null, 7, {}, [], true]) {
    for (const kind of ["vault", "project", "board"] as const) {
      assertEquals(resolveSwitch(kind, id, SNAPSHOT).move, "refused");
    }
  }
});

Deno.test("navigation: a vault another window holds, or one that will not open, is refused and named", () => {
  const held = { ...SNAPSHOT, elsewhere: [VAULTS[1]?.id ?? ""] };
  assertEquals(resolveSwitch("vault", VAULTS[1]?.id, held), {
    move: "refused",
    reason: "elsewhere",
    name: "Work vault",
  });
  const missing = {
    ...SNAPSHOT,
    recent: SNAPSHOT.recent.map((vault) =>
      vault.id === VAULTS[2]?.id ? { ...vault, status: "missing" as const } : vault
    ),
  };
  assertEquals(resolveSwitch("vault", VAULTS[2]?.id, missing), {
    move: "refused",
    reason: "unavailable",
    name: "Archive 2025",
  });
  // A vault removed from the recent list is not found, whatever it was called.
  const forgotten = {
    ...SNAPSHOT,
    recent: SNAPSHOT.recent.filter((vault) => vault.id !== VAULTS[1]?.id),
  };
  assertEquals(resolveSwitch("vault", VAULTS[1]?.id, forgotten), {
    move: "refused",
    reason: "unknown-vault",
  });
});

Deno.test("navigation: hostile: prototype words and look-alike ids name nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES.slice(0, 8)]) {
      for (const kind of ["vault", "project", "board"] as const) {
        assertEquals(resolveSwitch(kind, word, SNAPSHOT).move, "refused", `${kind} ${word}`);
      }
      assertEquals(entryNamed(SNAPSHOT.entries, word), undefined);
    }
    // An id one letter off is not the board.
    assertEquals(entryNamed(SNAPSHOT.entries, `${BUDGET.id}​`), undefined);
    assertEquals(entryNamed(SNAPSHOT.entries, `${BUDGET.id} `), undefined);
  });
});

Deno.test("navigation: a tree that loops ends the walk to a board's project", () => {
  const looped = [
    { id: "1@1", kind: "project" as const, name: "A", parent: "2@1", index: 0, documentId: null },
    { id: "2@1", kind: "board" as const, name: "B", parent: "1@1", index: 0, documentId: "X" },
  ];
  assertEquals(projectOf(looped, "2@1")?.id, "1@1", "the first project above it");
  const onlyBoards = [
    { id: "1@1", kind: "board" as const, name: "A", parent: "2@1", index: 0, documentId: "X" },
    { id: "2@1", kind: "board" as const, name: "B", parent: "1@1", index: 0, documentId: "Y" },
  ];
  assertEquals(projectOf(onlyBoards, "1@1"), undefined);
  assertEquals(projectOf(looped, null), undefined);
});

Deno.test("navigation: projects, their boards (starred first) and their counts", () => {
  assertEquals(projectsOf(SNAPSHOT.entries).length, 5);
  const counts = boardCounts(SNAPSHOT.entries);
  assertEquals(counts.get(JAPAN.id ?? ""), 2);
  const ideas = SNAPSHOT.entries.find((entry) => entry.name === "Ideas");
  assertEquals(counts.get(ideas?.id ?? ""), 12);
  assertEquals(counts.get("__proto__"), undefined);
  const starred = SNAPSHOT.entries.map((entry) =>
    entry.name === "Days and places" ? { ...entry, starred: true } : entry
  );
  assertEquals(boardsOf(starred, JAPAN.id ?? null).map((board) => board.name), [
    "Days and places",
    "Trip budget",
  ]);
  assertEquals(boardsOf(SNAPSHOT.entries, "no-such-project"), []);
});

Deno.test("navigation: search ranks exact, then prefix, then word start, then inside, and names the project", () => {
  const found = searchTargets("budget", SNAPSHOT, []).hits;
  assertEquals(found.map((hit) => `${hit.name} | ${hit.project}`), [
    "Budget | Home renovation",
    "Gift budget | Ideas",
    "Trip budget | Japan trip 2027",
  ]);
  assertEquals(found[0]?.range, [0, 6]);
  assertEquals(found[1]?.range, [5, 11]);
  assert(found.every((hit) => hit.kind === "board"));
  assertEquals(found.find((hit) => hit.name === "Trip budget")?.current, true);
});

Deno.test("navigation: among equal matches the boards opened lately come first", () => {
  const ideas = SNAPSHOT.entries.find((entry) =>
    entry.name === "Inbox" && projectOf(SNAPSHOT.entries, entry.id)?.name === "Ideas"
  );
  const reading = SNAPSHOT.entries.find((entry) =>
    entry.name === "Inbox" && projectOf(SNAPSHOT.entries, entry.id)?.name === "Reading list"
  );
  const quiet = searchTargets("inbox", SNAPSHOT, []).hits;
  assertEquals(quiet.map((hit) => hit.id), [ideas?.id, reading?.id].sort());
  const lately = searchTargets("inbox", SNAPSHOT, [reading?.id ?? "", ideas?.id ?? ""]).hits;
  assertEquals(lately.map((hit) => hit.id), [reading?.id, ideas?.id], "newest first");
});

Deno.test("navigation: search finds projects and vaults too, and marks a vault that cannot be chosen", () => {
  const found = searchTargets("work", SNAPSHOT, []).hits;
  assertEquals(found.map((hit) => `${hit.kind} ${hit.name}`), ["vault Work vault"]);
  const held = { ...SNAPSHOT, elsewhere: [VAULTS[1]?.id ?? ""] };
  assertEquals(searchTargets("work", held, []).hits[0]?.disabled, true);
  const projects = searchTargets("ideas", SNAPSHOT, []).hits;
  assertEquals(projects.map((hit) => hit.kind), ["project", "board"].slice(0, projects.length));
  assertEquals(searchTargets("ideas", SNAPSHOT, []).hits[0]?.name, "Ideas");
});

Deno.test("navigation: a blank query finds nothing, a query is cut, and the folded forms join", () => {
  for (const blank of ["", " ", "\t\n"]) assertEquals(searchTargets(blank, SNAPSHOT, []).hits, []);
  assertEquals(foldQuery("  TRIP  "), "trip");
  assertEquals(foldQuery("x".repeat(MAX_SEARCH * 3)).length, MAX_SEARCH);
  // Full-width letters read as the ordinary ones; the mark covers the letters it matched.
  assertEquals(foldName("ＴＲＩＰ").text, "trip");
  assertEquals(matchRange("ＴＲＩＰ budget", "trip"), [0, 4]);
  assertEquals(matchRange("Trip budget", "zzz"), null);
  assertEquals(matchRange("Trip budget", ""), null);
});

Deno.test("navigation: a look-alike name is not matched by the real one's letters", () => {
  const names = ["Trip budget", "Trіp budget"];
  const entries = treeOf([{ name: "Japan", boards: names }]);
  const snapshot = { ...SNAPSHOT, entries, board: null };
  const hits = searchTargets("trip", snapshot, []).hits;
  assertEquals(hits.map((hit) => hit.name), ["Trip budget"], "Cyrillic i is a different letter");
  // Both are told apart in the list by their names, not folded into one.
  assertEquals(searchTargets("budget", snapshot, []).hits.length, 2);
});

Deno.test("navigation: hostile names are searched and marked as text, and never throw", async () => {
  const entries = treeOf([{ name: "Hostile", boards: [...HOSTILE_NAMES] }]);
  const snapshot = { ...SNAPSHOT, entries, board: null };
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "script", "img", "‮", "​", ...TEXT_EDGES]) {
      const result = searchTargets(word, snapshot, []);
      assert(result.hits.length <= MAX_RESULTS);
    }
  });
  const script = searchTargets("script", snapshot, []).hits[0];
  assertEquals(script?.name, "<script>alert(1)</script>");
  assertEquals(script?.range, [1, 7]);
  assertEquals(searchTargets("__proto__", snapshot, []).hits.map((hit) => hit.name), ["__proto__"]);
});

Deno.test("navigation: ten thousand boards in a thousand projects: results are capped and counted", () => {
  const entries = bigTree(1_000, 10);
  const snapshot = { ...SNAPSHOT, entries, board: null };
  const started = performance.now();
  const result = searchTargets("board 1 of", snapshot, []);
  const took = performance.now() - started;
  assertEquals(result.hits.length, MAX_RESULTS);
  assert(result.more > 0);
  assertFasterThan(took, 500, `searched 11,000 entries in ${took} ms`);
  assertEquals(projectsOf(entries).length, 1_000);
  assertEquals(searchTargets("Project 1000", snapshot, []).hits[0]?.name, "Project 1000");
});

Deno.test("navigation: recent boards are remembered once, newest first, and forgotten when the board is gone", () => {
  let kept: readonly string[] = [];
  for (let each = 0; each < 20; each++) kept = remember(kept, `${each}@1`);
  assertEquals(kept.length, MAX_RECENT);
  assertEquals(kept[0], "19@1");
  assertEquals(remember(kept, "15@1")[0], "15@1");
  assertEquals(remember(kept, "15@1").filter((id) => id === "15@1").length, 1);
  assertEquals(remember(kept, "x@1", 12).length, MAX_RECENT + 1);
  assertEquals(remember(["a", "b", "c"], "d", 2), ["d", "a"]);
  const budget = BUDGET.id ?? "";
  const shown = recentBoards(SNAPSHOT.entries, ["gone@1", budget, JAPAN.id ?? "", "__proto__"]);
  assertEquals(
    shown.map((entry) => entry.name),
    ["Trip budget"],
    "a project and strangers are left out",
  );
});

Deno.test("navigation: recent boards merge what this window remembers with what the core kept", () => {
  const boards = SNAPSHOT.entries.filter((entry) => entry.kind === "board");
  const [first, second, third] = boards;
  const kept = [third?.documentId ?? "", first?.documentId ?? ""];
  // This window's boards first, then the kept ones, each once, in the kept order.
  const merged = mergeRecent(SNAPSHOT.entries, [second?.id ?? ""], kept);
  assertEquals(merged, [second?.id ?? "", third?.id ?? "", first?.id ?? ""]);
  assertEquals(mergeRecent(SNAPSHOT.entries, [], kept), [third?.id ?? "", first?.id ?? ""]);
  assertEquals(mergeRecent(SNAPSHOT.entries, [first?.id ?? ""], kept), [
    first?.id ?? "",
    third?.id ?? "",
  ]);
  assertEquals(mergeRecent([], [first?.id ?? ""], kept), []);
});

Deno.test("navigation: merged recent boards drop ids that name no board, hostile ones included", () => {
  const project = SNAPSHOT.entries.find((entry) => entry.kind === "project");
  const board = SNAPSHOT.entries.find((entry) => entry.kind === "board");
  const hostile = [...PROTOTYPE_WORDS, "gone@1", project?.id ?? "", "", "<script>"];
  const kept = [...PROTOTYPE_WORDS, "01JB8Q00000000000000000NNE", board?.documentId ?? ""];
  assertEquals(mergeRecent(SNAPSHOT.entries, hostile, kept), [board?.id ?? ""]);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("navigation: merged recent boards are bounded and a repeated board is kept once", () => {
  const tree = bigTree(5, 20);
  const many = tree.filter((entry) => entry.kind === "board").slice(0, 50);
  const ids = many.map((entry) => entry.id);
  const merged = mergeRecent(tree, [...ids, ...ids], many.map((entry) => entry.documentId ?? ""));
  assertEquals(merged.length, MAX_KEPT_RECENT);
  assertEquals(new Set(merged).size, merged.length);
});
