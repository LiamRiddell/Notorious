/**
 * What the navigation commands do to the window (ADR-0278): `app.nav.go`, `app.nav.switch`,
 * `app.nav.open`, `app.nav.new_board` and `app.nav.new_project` end in `navActions`, which shows
 * Home, a project's page or a board, asks the host for a vault or a board, and for a target that
 * names nothing, a vault another window holds, or a core that fails, leaves the screen as it was
 * with a sentence that says why. Hostile: ids that name no board or project, a project deleted
 * between the menu opening and the choice, prototype words, a host that rejects.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  followRecentBoards,
  MAX_NOTICE,
  navActions,
  navSnapshot,
  noticeText,
  refusalText,
  sayRefusal,
  setNavHost,
} from "../src/navigation.ts";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";
import { mockSnapshot, VAULTS } from "./navFixtures.ts";

const ENTRIES = mockSnapshot().entries;

/**
 * The mock-up vault's entry named `name`, or a failure naming it.
 */
function need(name: string): TreeEntry {
  const found = ENTRIES.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no ${name} in the mock-up vault`);
  return found;
}

const BUDGET = need("Trip budget");
const DAYS = need("Days and places");
const JAPAN = need("Japan trip 2027");

/**
 * The app as the core describes it, showing the mock-up vault.
 */
function appOf(over: Partial<AppSnapshot> = {}): AppSnapshot {
  return {
    vault: { id: VAULTS[0]?.id ?? "", name: "My vault", path: "C:\\Vaults\\My vault" },
    entries: ENTRIES,
    recent: VAULTS,
    defaultLocation: "C:\\Vaults",
    person: "Sam",
    ...over,
  };
}

/**
 * Starts every test from the same screen: the app known, `board` shown, nothing asked of Home, no
 * notice, no host.
 */
function start(board: TreeEntry | null, over: Partial<AppSnapshot> = {}): void {
  useAppStore.getState().setApp(appOf(over));
  useAppStore.getState().openBoard(board);
  useNavStore.setState({ panel: null, intent: null, recent: [], notice: null });
  setNavHost(null);
}

Deno.test("nav: go vault shows Home, and closes the panel", () => {
  start(BUDGET);
  useNavStore.getState().openPanel({ column: null, query: "" });
  useAppStore.getState().openSettings("general");
  navActions.go("vault");
  assertEquals(useAppStore.getState().board, null);
  assertEquals(useAppStore.getState().settings, null);
  assertEquals(useNavStore.getState().panel, null);
  assertEquals(useNavStore.getState().notice, null);
});

Deno.test("nav: go project shows Home with the board's project page asked for, once", () => {
  start(BUDGET);
  navActions.go("project");
  assertEquals(useAppStore.getState().board, null);
  assertEquals(useNavStore.getState().intent, { project: JAPAN.id });
  assertEquals(useNavStore.getState().takeIntent(), { project: JAPAN.id });
  assertEquals(useNavStore.getState().takeIntent(), null, "taken once");
});

Deno.test("nav: go board renames the board shown in place, and refuses with no board", () => {
  start(BUDGET);
  navActions.go("board");
  assertEquals(useAppStore.getState().renaming, true);
  start(null);
  navActions.go("board");
  assertEquals(useAppStore.getState().renaming, false);
  assertEquals(useNavStore.getState().notice, "No board is shown.");
});

Deno.test("nav: switch to a board opens it; to a project shows its page", async () => {
  start(BUDGET);
  await navActions.switch("board", DAYS.id);
  assertEquals(useAppStore.getState().board?.id, DAYS.id);
  await navActions.switch("project", JAPAN.id);
  assertEquals(useAppStore.getState().board, null);
  assertEquals(useNavStore.getState().intent, { project: JAPAN.id });
  assertEquals(useNavStore.getState().notice, null);
});

Deno.test("nav: an id that names no board or project leaves the screen as it was and says so", async () => {
  start(BUDGET);
  const words = [...PROTOTYPE_WORDS, "999@9", "", "\u0000", "x".repeat(300)];
  for (const word of words) {
    await navActions.switch("board", word);
    await navActions.switch("project", word);
    await navActions.switch("vault", word);
  }
  assertEquals(useAppStore.getState().board?.id, BUDGET.id, "still on the board");
  assertEquals(useNavStore.getState().intent, null);
  assertEquals(useNavStore.getState().notice, "That vault is not in the list.");
  // A project's id is no board: the move is refused with the board's sentence.
  await navActions.switch("board", JAPAN.id);
  assertEquals(useNavStore.getState().notice, "That board is not in this vault any more.");
});

Deno.test("nav: a project deleted while its menu was open is refused when chosen", async () => {
  start(BUDGET);
  useAppStore.getState().setEntries(ENTRIES.filter((entry) => entry.id !== JAPAN.id));
  await navActions.switch("project", JAPAN.id);
  assertEquals(useNavStore.getState().notice, "That project is not in this vault any more.");
  assertEquals(useAppStore.getState().board?.id, BUDGET.id);
  useNavStore.getState().setNotice(null);
  // A board removed the same way is refused too.
  useAppStore.getState().setEntries(ENTRIES.filter((entry) => entry.id !== DAYS.id));
  await navActions.switch("board", DAYS.id);
  assertEquals(useNavStore.getState().notice, "That board is not in this vault any more.");
});

Deno.test("nav: the vault open here is Home; another opens through the host; one another window holds is refused by name", async () => {
  // A host that records the folders it is asked to open.
  start(BUDGET);
  const opened: string[] = [];
  setNavHost({
    openVault: (path) => {
      opened.push(path);
      return Promise.resolve();
    },
    chooseVault: () => {},
    openInWindow: () => Promise.resolve(),
    newBoard: () => Promise.resolve(),
  });
  await navActions.switch("vault", VAULTS[0]?.id ?? "");
  assertEquals(useAppStore.getState().board, null, "this vault is its Home");
  await navActions.switch("vault", VAULTS[1]?.id ?? "");
  assertEquals(opened, [VAULTS[1]?.path]);
  // A vault another window holds is refused by name, and the board stays.
  start(BUDGET, { windows: { canOpen: true, elsewhere: [VAULTS[2]?.id ?? ""] } });
  setNavHost({
    openVault: () => Promise.resolve(),
    chooseVault: () => {},
    openInWindow: () => Promise.resolve(),
    newBoard: () => Promise.resolve(),
  });
  await navActions.switch("vault", VAULTS[2]?.id ?? "");
  assertEquals(useNavStore.getState().notice, "Archive 2025 is open in another window.");
  assertEquals(useAppStore.getState().board?.id, BUDGET.id);
});

Deno.test("nav: a host that rejects, or none at all, leaves a sentence and never throws", async () => {
  start(BUDGET);
  await navActions.switch("vault", VAULTS[1]?.id ?? "");
  assertEquals(useNavStore.getState().notice, "Work vault cannot be opened from here.");
  start(BUDGET);
  setNavHost({
    openVault: () => Promise.reject(new Error("That folder is not a vault")),
    chooseVault: () => {},
    openInWindow: () => Promise.resolve(),
    newBoard: () => Promise.reject(new Error("The disk is full")),
  });
  await navActions.switch("vault", VAULTS[1]?.id ?? "");
  assertEquals(useNavStore.getState().notice, "That folder is not a vault");
  await navActions.newBoard();
  assertEquals(useNavStore.getState().notice, "The disk is full");
  setNavHost(null);
});

Deno.test("nav: new board asks the host, new project shows Home with the dialog asked for", async () => {
  start(BUDGET);
  let made = 0;
  setNavHost({
    openVault: () => Promise.resolve(),
    chooseVault: () => {},
    openInWindow: () => Promise.resolve(),
    newBoard: () => {
      made += 1;
      return Promise.resolve();
    },
  });
  useNavStore.getState().openPanel({ column: "boards", query: "x" });
  await navActions.newBoard();
  assertEquals(made, 1);
  assertEquals(useNavStore.getState().panel, null, "the panel closes");
  navActions.newProject();
  assertEquals(useAppStore.getState().board, null);
  assertEquals(useNavStore.getState().intent, { newProject: true });
  setNavHost(null);
});

Deno.test("nav: open starts the panel on a column and a search, and the app not known yet is refused, not thrown", async () => {
  start(BUDGET);
  navActions.open("projects", "ide");
  assertEquals(useNavStore.getState().panel, { column: "projects", query: "ide" });
  navActions.open();
  assertEquals(useNavStore.getState().panel, { column: null, query: "" });
  useAppStore.getState().setApp(null);
  assertEquals(navSnapshot(), null);
  await navActions.switch("board", BUDGET.id);
  navActions.go("vault");
  assertEquals(useNavStore.getState().notice, "That vault is not in the list.");
});

Deno.test("nav: boards shown are remembered newest first, and a vault switch forgets them", () => {
  start(null);
  const stop = followRecentBoards();
  useAppStore.getState().openBoard(BUDGET);
  useAppStore.getState().openBoard(DAYS);
  useAppStore.getState().openBoard(BUDGET);
  useAppStore.getState().openBoard(null);
  assertEquals(useNavStore.getState().recent, [BUDGET.id, DAYS.id]);
  useAppStore.getState().setApp(
    appOf({
      vault: { id: VAULTS[1]?.id ?? "", name: "Work vault", path: "C:\\Vaults\\Work vault" },
    }),
  );
  assertEquals(useNavStore.getState().recent, []);
  stop();
  useAppStore.getState().openBoard(BUDGET);
  assertEquals(useNavStore.getState().recent, [], "stopped");
});

/**
 * The app showing the vault `id`, with the boards the core kept for it.
 */
function appKept(id: string, kept: readonly string[], entries = ENTRIES): AppSnapshot {
  const vault = { id, name: "My vault", path: "C:\\Vaults\\My vault", recentBoards: kept };
  return appOf({ vault, entries });
}

Deno.test("nav: the boards the core kept come back when the vault opens, newest first", () => {
  start(null);
  const first = VAULTS[0]?.id ?? "";
  const stop = followRecentBoards();
  useAppStore.getState().setApp(
    appKept(first, [DAYS.documentId ?? "", BUDGET.documentId ?? ""]),
  );
  assertEquals(useNavStore.getState().recent, [DAYS.id, BUDGET.id]);
  // A board shown now goes in front of them.
  useAppStore.getState().openBoard(BUDGET);
  assertEquals(useNavStore.getState().recent, [BUDGET.id, DAYS.id]);
  stop();
});

Deno.test("nav: a vault switch forgets the first vault's boards and brings the second's", () => {
  start(null);
  const stop = followRecentBoards();
  useAppStore.getState().setApp(appKept(VAULTS[0]?.id ?? "", [BUDGET.documentId ?? ""]));
  assertEquals(useNavStore.getState().recent, [BUDGET.id]);
  useAppStore.getState().setApp(appKept(VAULTS[1]?.id ?? "", []));
  assertEquals(useNavStore.getState().recent, []);
  useAppStore.getState().setApp(appKept(VAULTS[1]?.id ?? "", [DAYS.documentId ?? ""]));
  assertEquals(useNavStore.getState().recent, [DAYS.id]);
  stop();
});

Deno.test("nav: kept documents the tree does not hold, and prototype words, never show", () => {
  start(null);
  const stop = followRecentBoards();
  const kept = [...PROTOTYPE_WORDS, "01JB8Q00000000000000000NNE", BUDGET.documentId ?? ""];
  useAppStore.getState().setApp(appKept(VAULTS[0]?.id ?? "", kept));
  assertEquals(useNavStore.getState().recent, [BUDGET.id]);
  stop();
});

Deno.test("nav: a board deleted while the app runs leaves the recent boards", () => {
  start(null);
  const stop = followRecentBoards();
  const id = VAULTS[0]?.id ?? "";
  const kept = [BUDGET.documentId ?? "", DAYS.documentId ?? ""];
  useAppStore.getState().setApp(appKept(id, kept));
  assertEquals(useNavStore.getState().recent, [BUDGET.id, DAYS.id]);
  const without = ENTRIES.filter((entry) => entry.id !== BUDGET.id);
  useAppStore.getState().setApp(appKept(id, [DAYS.documentId ?? ""], without));
  assertEquals(useNavStore.getState().recent, [DAYS.id]);
  stop();
});

Deno.test("nav: an older core that names no kept boards leaves the window's own list alone", () => {
  start(null);
  const stop = followRecentBoards();
  useAppStore.getState().openBoard(BUDGET);
  useAppStore.getState().setApp(appOf());
  assertEquals(useNavStore.getState().recent, [BUDGET.id]);
  stop();
});

Deno.test("nav: every refusal reads as a sentence, with the vault's name as text", () => {
  assertEquals(
    refusalText({ reason: "elsewhere", name: "<b>Work</b>" }),
    "<b>Work</b> is open in another window.",
  );
  assertEquals(
    refusalText({ reason: "unavailable", name: "__proto__" }),
    "__proto__ cannot be opened from here.",
  );
  for (const reason of ["no-board", "unknown-board", "unknown-project", "unknown-vault"] as const) {
    assertEquals(refusalText({ reason }).endsWith("."), true, reason);
  }
});

Deno.test("nav: a refusal's notice is its reason, trimmed, cut, or a sentence of its own (#1191)", () => {
  assertEquals(noticeText(new Error("  no tree entry 9@9 ")), "no tree entry 9@9");
  assertEquals(noticeText(new Error("")), "That could not be done.");
  // A path in the reason is written with `~`, as the log writes it (#3933).
  assertEquals(
    noticeText(new Error("Could not save c:/USERS/Sam Lee\\Notes/000004.chg: access denied")),
    "Could not save ~\\Notes/000004.chg: access denied",
  );
  assertEquals(noticeText(new Error(" \n\t ")), "That could not be done.");
  // A thrown value that is not an Error carries no reason the page can trust as a sentence.
  for (const value of VALUE_EDGES) assertEquals(noticeText(value), "That could not be done.");
  const long = noticeText(new Error("x".repeat(100_000)));
  assertEquals([...long].length, MAX_NOTICE);
  // Cutting counts characters, so an emoji at the edge is never split into half a pair.
  const emoji = noticeText(new Error("\u{1F469}".repeat(MAX_NOTICE + 1)));
  assertEquals(emoji, `${"\u{1F469}".repeat(MAX_NOTICE)}`);
  // Script-shaped text and prototype names stay text.
  const script = "<img src=x onerror=alert(1)>";
  assertEquals(noticeText(new Error(script)), script);
  for (const word of PROTOTYPE_WORDS) assertEquals(noticeText(new Error(word)), word);
});

Deno.test("nav: sayRefusal leaves the notice and never the failure screen (#1191)", () => {
  start(null);
  useAppStore.setState({ failure: null });
  const reason = "refused: a name cannot hold control or invisible characters";
  sayRefusal(new Error(reason));
  assertEquals(useNavStore.getState().notice, reason);
  assertEquals(useAppStore.getState().failure, null);
});
