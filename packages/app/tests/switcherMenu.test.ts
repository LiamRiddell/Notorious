/**
 * The board switcher's row menu (issue #31): a board card's menu less Export, each item a
 * registered command, and Rename in the title bar for the board shown.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  leaveDeletedBoard,
  rowMenuBoard,
  rowMenuEntries,
  runTreeCommand,
} from "../src/switcherMenu.tsx";
import { Bridge } from "../src/bridge.ts";
import { MAX_NOTICE } from "../src/navigation.ts";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { fakeCore } from "./fakeCore.ts";
import type { TreeEntry } from "../src/types.ts";

const entry = (id: string, kind: "project" | "board", name: string, parent: string | null) =>
  ({
    id,
    kind,
    name,
    parent,
    index: 0,
    documentId: kind === "board" ? "01JB8Q00000000000000000BRD" : null,
  }) satisfies TreeEntry;

const JAPAN = entry("1@1", "project", "Japan", null);
const WORK = entry("2@1", "project", "Work", null);
const BUDGET = entry("3@1", "board", "Budget", "1@1");
const PLAN = entry("4@1", "board", "Plan", "1@1");

/**
 * The row menu for `board`, recording what each item asks for.
 */
function menuFor(board: TreeEntry, shown: string | null) {
  const done: string[] = [];
  const menu = rowMenuEntries(board, {
    entries: [JAPAN, WORK, BUDGET, PLAN],
    shown,
    open: (picked) => done.push(`open ${picked.name}`),
    renameShown: () => done.push("rename in the title bar"),
    duplicate: (picked) => (done.push(`duplicate ${picked.name}`), Promise.resolve()),
    rename: (picked) => done.push(`rename ${picked.name}`),
    tree: (command, input) => done.push(`${command} ${JSON.stringify(input)}`),
  });
  const run = (label: string) => menu.find((item) => item.label === label)?.run?.();
  return { menu, done, run };
}

Deno.test("row menu: a board card's menu, less Export, every item a command", () => {
  const { menu, done, run } = menuFor(BUDGET, PLAN.id);
  assertEquals(menu.map((item) => item.label), [
    "Open",
    "Rename board",
    "Duplicate",
    "Move to project",
    "Star",
    "",
    "Delete board",
  ]);
  // Each item runs, then a move into the other project from the submenu.
  run("Open");
  run("Rename board");
  run("Duplicate");
  run("Star");
  run("Delete board");
  menu.find((item) => item.label === "Move to project")?.items?.[0]?.run?.();
  assertEquals(done, [
    "open Budget",
    "rename Budget",
    "duplicate Budget",
    'vault.entry.star {"entry":"3@1","starred":true}',
    'vault.entry.remove {"entry":"3@1"}',
    'vault.entry.move {"entry":"3@1","parent":"2@1"}',
  ]);
});

Deno.test("row menu: the board shown is renamed in the title bar; a starred one offers Unstar", () => {
  const shown = menuFor(BUDGET, BUDGET.id);
  shown.run("Rename board");
  assertEquals(shown.done, ["rename in the title bar"]);
  const starred = menuFor({ ...BUDGET, starred: true }, null);
  assert(starred.menu.some((item) => item.label === "Unstar"));
  starred.run("Unstar");
  assertEquals(starred.done, ['vault.entry.star {"entry":"3@1","starred":false}']);
  // Move to project offers each project the board is not in, and no way out of every project.
  const move = starred.menu.find((item) => item.label === "Move to project");
  assertEquals(move?.items?.map((item) => item.label), ["Work"]);
});

Deno.test("row menu: only a board in the tree opens a menu", async () => {
  const entries = [JAPAN, WORK, BUDGET, PLAN];
  assertEquals(rowMenuBoard(entries, BUDGET.id), BUDGET);
  // A project, a board that has gone, and anything else the switcher could send open nothing.
  const refused: unknown[] = [JAPAN.id, "9@9", "", " 3@1", "3@1 ", "3​@1", "x".repeat(100_000)];
  refused.push(null, undefined, 3, {}, ["3@1"], "<script>alert(1)</script>");
  for (const board of refused) assertEquals(rowMenuBoard(entries, board), undefined, String(board));
  assertEquals(rowMenuBoard([], BUDGET.id), undefined);
  for (const word of PROTOTYPE_WORDS) {
    await expectPrototypeUntouched(() => assertEquals(rowMenuBoard(entries, word), undefined));
  }
});

Deno.test("row menu: a board with a script-shaped name keeps the menu's own words", () => {
  const hostile = { ...BUDGET, name: "<img src=x onerror=alert(1)>" };
  const { menu, done, run } = menuFor(hostile, null);
  assertEquals(menu.map((item) => item.label).filter((label) => label !== ""), [
    "Open",
    "Rename board",
    "Duplicate",
    "Move to project",
    "Star",
    "Delete board",
  ]);
  run("Delete board");
  // The command names the board by its id, never by its name.
  assertEquals(done, ['vault.entry.remove {"entry":"3@1"}']);
});

/**
 * Home on screen with the tree as the core has it, no notice and no failure.
 */
function onHome(): void {
  useAppStore.setState({ failure: null, board: null });
  useAppStore.getState().setApp({
    vault: { id: "01JB8Q00000000000000000VAT", name: "My vault", path: "C:\\Vaults\\My vault" },
    entries: [JAPAN, WORK, BUDGET, PLAN],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
  });
  useNavStore.getState().setNotice(null);
}

/**
 * A bridge to a core that refuses every request with `reason`.
 */
function refusingBridge(reason: string): Bridge {
  return new Bridge(fakeCore({ answer: () => Promise.reject(new Error(reason)) }).bindings);
}

Deno.test("row menu: a Star on a board an agent just deleted says so and keeps Home (#1191)", async () => {
  onHome();
  const reason = "no tree entry 3@1";
  await runTreeCommand(refusingBridge(reason), "vault.entry.star", {
    entry: BUDGET.id,
    starred: true,
  });
  assertEquals(useNavStore.getState().notice, reason);
  assertEquals(useAppStore.getState().failure, null, "Home stays on screen");
  assertEquals(useAppStore.getState().app?.entries.length, 4, "the tree is as it was");
});

Deno.test("row menu: every refused row action, on Home or a board, is a notice (#1191)", async () => {
  const refused: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
    [
      "vault.entry.rename",
      { entry: BUDGET.id, name: "\u{1F469}‍\u{1F4BB} Dev" },
      "refused: a name cannot hold control or invisible characters",
    ],
    ["vault.entry.move", { entry: BUDGET.id, parent: "9@9" }, "no tree entry 9@9"],
    ["vault.entry.remove", { entry: "9@9" }, "no tree entry 9@9"],
    ["vault.entry.star", { entry: "<script>alert(1)</script>", starred: true }, "<b>no</b>"],
  ];
  for (const board of [null, BUDGET]) {
    for (const [command, input, reason] of refused) {
      onHome();
      useAppStore.getState().openBoard(board);
      await runTreeCommand(refusingBridge(reason), command, input);
      assertEquals(useNavStore.getState().notice, reason, command);
      assertEquals(useAppStore.getState().failure, null, command);
      assertEquals(useAppStore.getState().board, board, "the screen shown stays");
    }
  }
});

Deno.test("row menu: a refusal too long, empty, or named like a prototype stays a short notice", async () => {
  onHome();
  await runTreeCommand(refusingBridge("x".repeat(100_000)), "vault.entry.star", { entry: "3@1" });
  // The bridge refuses an oversized reason as unreadable; either way the notice stays short.
  const long = useNavStore.getState().notice ?? "";
  assert(long !== "" && [...long].length <= MAX_NOTICE, long);
  await runTreeCommand(refusingBridge(""), "vault.entry.star", { entry: "3@1" });
  assertEquals(useNavStore.getState().notice, "That could not be done.");
  for (const word of PROTOTYPE_WORDS) {
    await expectPrototypeUntouched(() =>
      runTreeCommand(refusingBridge(word), "vault.entry.star", { entry: word })
    );
    assertEquals(useNavStore.getState().notice, word);
  }
  assertEquals(useAppStore.getState().failure, null);
});

Deno.test("row menu: an action the core takes answers the tree it now has", async () => {
  onHome();
  const starred = { ...BUDGET, starred: true };
  const core = fakeCore({
    answer: () => Promise.resolve({ entries: [JAPAN, starred], created: null, board: null }),
  });
  await runTreeCommand(new Bridge(core.bindings), "vault.entry.star", {
    entry: BUDGET.id,
    starred: true,
  });
  assertEquals(useAppStore.getState().app?.entries, [JAPAN, starred]);
  assertEquals(useNavStore.getState().notice, null);
});

Deno.test("row menu: an answer that does not fit the tree's shape is a notice, not a crash", async () => {
  onHome();
  const core = fakeCore({ answer: () => Promise.resolve({ entries: "not a tree" }) });
  await runTreeCommand(new Bridge(core.bindings), "vault.entry.star", { entry: BUDGET.id });
  assert((useNavStore.getState().notice ?? "").includes("unreadable"));
  assertEquals(useAppStore.getState().failure, null);
  assertEquals(useAppStore.getState().app?.entries.length, 4);
});

Deno.test("row menu: deleting the board on screen leaves it for Home once the tree no longer holds it", async () => {
  onHome();
  useAppStore.getState().openBoard(BUDGET);
  // The tree answers without the board: the delete went through.
  const tree = () => {
    useAppStore.getState().setEntries([JAPAN, WORK, PLAN]);
    return Promise.resolve();
  };
  const menu = rowMenuEntries(BUDGET, {
    entries: [JAPAN, WORK, BUDGET, PLAN],
    shown: BUDGET.id,
    open: () => {},
    renameShown: () => {},
    duplicate: () => Promise.resolve(),
    rename: () => {},
    tree,
  });
  menu.find((item) => item.label === "Delete board")?.run?.();
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(useAppStore.getState().board, null);
});

Deno.test("row menu: a board that is still in the tree, or not the one on screen, stays", () => {
  onHome();
  useAppStore.getState().openBoard(BUDGET);
  // A delete the vault refused leaves the entry in the tree: the board stays on screen.
  leaveDeletedBoard(BUDGET.id);
  assertEquals(useAppStore.getState().board?.id, BUDGET.id);
  // Another board's deletion never moves the person.
  useAppStore.getState().setEntries([JAPAN, WORK, BUDGET]);
  leaveDeletedBoard(PLAN.id);
  assertEquals(useAppStore.getState().board?.id, BUDGET.id);
  // Home on screen stays Home.
  useAppStore.getState().openBoard(null);
  leaveDeletedBoard(BUDGET.id);
  assertEquals(useAppStore.getState().board, null);
});
