/**
 * @module
 * The launcher, the vault's home, the main menu, the first run and the notices that come with the
 * window say their words through the catalog (#1057, ADR-0272, ADR-0275): shown in the accented
 * pseudo-language none of their English is left, the text people typed is not touched, counts
 * follow the plural rule, and the page is written right to left in the mirrored one. What the app
 * writes into a vault (a starting point, the sample project) is made in the language shown then.
 */
import { assert, assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { accent } from "@notorious/i18n";
import { ownField } from "@notorious/validation";
import { agentList, closeWarning } from "../src/closeConfirm.tsx";
import { sizeRefusal } from "../src/importBoard.ts";
import { appTranslator, showLanguage, translate } from "../src/language.ts";
import { mainMenuEntries, type MainMenuState } from "../src/mainMenu.ts";
import { ENGLISH, type MessageId } from "../src/messages/english.ts";
import { LAZY_MESSAGES } from "../src/messages/lazy.ts";
import { Onboarding } from "../src/onboarding.tsx";
import type { MenuEntry } from "../src/overlays.tsx";
import { sampleBoards, sampleProjectName } from "../src/sampleProject.ts";
import { STARTING_POINTS, startingCalls, startingPoint } from "../src/startingPoints.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";
import { boardCount, cardMeta, editedAgo } from "../src/vaultHome/homeHelpers.ts";
import { entryMenu, removalLine } from "../src/vaultHome/homeEntryMenu.tsx";
import { nameDialogLook } from "../src/vaultHome/nameDialog.tsx";
import { pageHeader, startingMenu, VaultHome } from "../src/vaultHome/vaultHome.tsx";
import { vaultMenuEntries } from "../src/navigationVaultMenu.ts";
import { reachDialog, saveBanner, skippedReason } from "../src/vaultHealth.tsx";
import { Welcome } from "../src/welcome.tsx";
import { updateMenuEntries, whatsNewTitle } from "../src/whatsNew.tsx";
import { crashReportText } from "../src/crashFacts.ts";

const PAGE = { documentElement: { lang: "", dir: "" } };

/**
 * Runs `run` with `code` shown, then shows English again.
 */
async function inLanguage<Result>(code: string, run: () => Result): Promise<Result> {
  await showLanguage(code, appTranslator, PAGE);
  try {
    return run();
  } finally {
    await showLanguage("en", appTranslator, PAGE);
  }
}

/**
 * Every label in a menu and its submenus, and the lines under them.
 */
function words(entries: readonly MenuEntry[]): string[] {
  return entries.flatMap((entry) => [
    ...(entry.label === "" ? [] : [entry.label]),
    ...(entry.description === undefined ? [] : [entry.description]),
    ...words(entry.items ?? []),
  ]);
}

/**
 * Checks that `english` words are all missing from `html` and their accented forms all there.
 */
function assertAccented(html: string, ids: readonly MessageId[]): void {
  for (const id of ids) {
    const english = ENGLISH[id];
    assert(!html.includes(`>${english}<`), `${id} is still English: ${english}`);
    assertStringIncludes(html, accent(english).replaceAll("&", "&amp;").replaceAll("'", "&#x27;"));
  }
}

const vault = {
  id: "01JB8Q00000000000000000VLT",
  name: "My vault",
  path: "C:\\Vaults\\My vault",
};
const board = (id: string, name: string, parent: string | null): TreeEntry => ({
  id,
  kind: "board",
  name,
  parent,
  index: 0,
  documentId: `d${id}`,
});
const project: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan",
  parent: null,
  index: 0,
  documentId: null,
};
const APP: AppSnapshot = {
  vault,
  entries: [project],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};
const HOME_ACTIONS = {
  createProject: () => Promise.resolve(null),
  trySample: () => Promise.resolve(null),
  createBoard: async () => {},
  rename: async () => {},
  remove: () => Promise.resolve(null),
  restore: async () => {},
  openBoard: () => {},
  closeVault: () => {},
};
const WELCOME_ACTIONS = {
  createVault: async () => {},
  openVault: async () => {},
  forgetVault: async () => {},
  refresh: async () => {},
};
const ONBOARDING_ACTIONS = {
  createVault: async () => {},
  openVault: async () => {},
  createProject: () => Promise.resolve(null),
  move: () => {},
  finish: () => {},
  setUpAgents: () => {},
};

Deno.test("the vault home says nothing in English when the pseudo-language is shown", async () => {
  const empty = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<VaultHome app={{ ...APP, entries: [] }} actions={HOME_ACTIONS} />),
  );
  assertAccented(empty, [
    "vaultHome.startFirstProject",
    "vaultHome.trySample",
  ]);
  const noBoards = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<VaultHome app={APP} actions={HOME_ACTIONS} />),
  );
  assertAccented(noBoards, ["vaultHome.noBoards", "vaultHome.orStartFrom"]);
  // What a person typed is theirs: the project's name is never accented.
  assertStringIncludes(noBoards, "Japan");
  assertStringIncludes(noBoards, accent("Budget"), "the starting points are read from the catalog");
});

Deno.test("the launcher and Welcome say nothing in English when the pseudo-language is shown", async () => {
  const first = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<Welcome app={APP} actions={WELCOME_ACTIONS} />),
  );
  assertAccented(first, ["welcome.tagline", "welcome.getStarted", "welcome.openExisting"]);
  const recent = [{
    id: "01J0000000000000000000000A",
    name: "<img src=x onerror=alert(1)>",
    path: "C:\\Vaults\\Work",
    lastOpened: "2026-10-06T09:00:00.000Z",
    status: null,
  }];
  const launcher = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<Welcome app={{ ...APP, recent }} actions={WELCOME_ACTIONS} />),
  );
  assertAccented(launcher, ["welcome.recentVaults", "welcome.addVault", "welcome.createNew"]);
  assert(!launcher.includes("<img"), "a vault's name is drawn as text");
  assertStringIncludes(launcher, "&lt;img src=x onerror=alert(1)&gt;");
});

Deno.test("onboarding says nothing in English when the pseudo-language is shown", async () => {
  const steps = [1, 2, 3, 4] as const;
  const html = await inLanguage("en-XA", () =>
    steps.map((step) =>
      renderToStaticMarkup(
        <Onboarding
          app={{ ...APP, agentEndpoint: "http://127.0.0.1:1/mcp" }}
          state={{ step, board: null }}
          actions={ONBOARDING_ACTIONS}
        />,
      )
    ));
  assertAccented(html[0] ?? "", ["welcome.tagline", "welcome.getStarted"]);
  assertAccented(html[1] ?? "", ["onboarding.vaultTitle", "onboarding.vaultDescription"]);
  assertAccented(html[2] ?? "", ["onboarding.projectTitle", "onboarding.projectDescription"]);
  assertAccented(html[3] ?? "", ["onboarding.agentsTitle", "onboarding.agentsFirstTitle"]);
});

Deno.test("the main menu's words come from the catalog, in the language shown", async () => {
  const state: MainMenuState = {
    vault: true,
    board: true,
    gridVisible: true,
    minimapVisible: true,
  };
  const actions = {
    run: () => {},
    settings: () => {},
    navigate: () => {},
    manageVaults: () => {},
    preference: () => {},
    exit: () => {},
  };
  const english = words(mainMenuEntries(state, actions));
  for (const label of ["File", "Import…", "Paste in place", "Present frames", "About Notorious"]) {
    assert(english.includes(label), label);
  }
  const accented = await inLanguage("en-XA", () => words(mainMenuEntries(state, actions)));
  assertEquals(accented.length, english.length);
  for (const [index, label] of accented.entries()) {
    assertEquals(label, accent(english[index] ?? ""));
  }
  assertEquals(words(mainMenuEntries(state, actions)), english, "English again afterwards");
});

Deno.test("counts and times follow the plural rule at zero, one, two and a huge number", async () => {
  assertEquals(boardCount(0), "0 boards");
  assertEquals(boardCount(1), "1 board");
  assertEquals(boardCount(2), "2 boards");
  assertStringIncludes(boardCount(1_000_000_000), "boards");
  const now = new Date("2026-10-24T12:00:00.000Z");
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  assertEquals(editedAgo(ago(0), now), "just now");
  assertEquals(editedAgo(ago(1), now), "1 minute ago");
  assertEquals(editedAgo(ago(2), now), "2 minutes ago");
  assertEquals(editedAgo(ago(60), now), "1 hour ago");
  assertEquals(editedAgo(ago(180), now), "3 hours ago");
  assertEquals(editedAgo(ago(1_440), now), "yesterday");
  assertEquals(editedAgo(ago(1_440 * 3), now), "3 days ago");
  assertEquals(editedAgo(ago(1_440 * 30), now), "Sep 24");
  assertEquals(editedAgo("not a time", now), undefined);
  const summary = { blocks: 2, notes: 1, editedAt: ago(5), tiles: [] };
  assertEquals(cardMeta(summary, now), "2 blocks, edited 5 minutes ago");
  assertEquals(
    cardMeta({ ...summary, blocks: 1, notes: 1 }, now),
    "1 note, edited 5 minutes ago",
  );
  assertEquals(cardMeta({ ...summary, notes: 0, blocks: 1, editedAt: null }, now), "1 block");
  assertEquals(cardMeta({ ...summary, blocks: 0 }, now), "Empty");
  assertEquals(cardMeta(undefined, now), "Not opened here yet");
  const removal = {
    id: "r",
    kind: "project" as const,
    name: "Trip",
    parent: null,
    removedAt: ago(1),
    boards: 0,
  };
  assertEquals(removalLine(removal, now), "Project, deleted 1 minute ago");
  assertEquals(
    removalLine({ ...removal, boards: 1 }, now),
    "Project with 1 board, deleted 1 minute ago",
  );
  assertEquals(
    removalLine({ ...removal, boards: 4 }, now),
    "Project with 4 boards, deleted 1 minute ago",
  );
  // In the pseudo-language the same counts are still read, with the arguments untouched.
  const accented = await inLanguage("en-XA", () => boardCount(3));
  assertStringIncludes(accented, "3");
  assertNotEquals(accented, "3 boards");
});

Deno.test("the menus and headers of Home carry their words and a person's names as text", async () => {
  const labels = (entries: readonly MenuEntry[]) => words(entries);
  const row = { ...board("b1", "<b>Plan</b>", "1@1") };
  const handlers = {
    open: () => {},
    rename: () => {},
    duplicate: () => {},
    remove: () => {},
    star: () => {},
    move: () => {},
    exportBoard: () => {},
    projects: [{ ...project, id: "2@1" }],
  };
  const english = labels(entryMenu(row, handlers));
  for (const label of ["Open", "Rename board", "Duplicate", "Move to project", "Delete board"]) {
    assert(english.includes(label), label);
  }
  const accented = await inLanguage("en-XA", () => labels(entryMenu(row, handlers)));
  assert(!accented.includes("Duplicate") && accented.includes(accent("Duplicate")));
  assert(accented.includes("Japan"), "a project's name is not accented");
  const header = await inLanguage("en-XA", () =>
    pageHeader({
      deletedShown: true,
      empty: false,
      current: undefined,
      boards: 0,
      renaming: false,
      newBoard: () => {},
    }));
  assertEquals(header.title, accent("Recently deleted"));
  const look = await inLanguage("en-XA", () => nameDialogLook({ kind: "project", name: "" }, []));
  assertEquals(look.submit, accent("Create project"));
  const starting = await inLanguage("en-XA", () => words(startingMenu(() => {})));
  assert(starting.includes(accent("Brainstorm")));
  const switcher = await inLanguage(
    "en-XA",
    () =>
      words(vaultMenuEntries([], true, true, {
        show: () => {},
        openVault: () => {},
        openInWindow: () => {},
        settings: () => {},
        exportVault: () => {},
      })),
  );
  assert(switcher.includes(accent("Export vault")));
});

Deno.test("the vault's health and the update and crash notices speak the language shown", async () => {
  const full = { saveProblem: "x", diskFull: true, skipped: [], reach: "ok" } as const;
  const moved = { ...full, saveProblem: null, reach: "moved" } as const;
  const said = await inLanguage("en-XA", () => ({
    banner: saveBanner(full, "Work"),
    dialog: reachDialog(moved, "Work", true),
    reason: skippedReason("truncated"),
    unknown: skippedReason("__proto__"),
    title: whatsNewTitle("0.4.0"),
    menu: words(
      updateMenuEntries(
        { state: "ready", version: "0.4.0" },
        { version: "0.4.0", unseen: false, sections: [] },
        { restart: () => {}, whatsNew: () => {} },
      ),
    ),
    report: crashReportText(
      { version: "0.3.0", when: "never", part: "core", often: { today: 3, week: 3, month: 3 } },
      { say: translate, dateTime: () => "" },
    ),
  }));
  assertEquals(
    said.banner?.description,
    accent("Your changes are kept and will save when there's room."),
  );
  assertStringIncludes(said.banner?.title ?? "", "Work");
  assertEquals(said.dialog?.actions[1], accent("Try again"));
  assertEquals(said.reason, accent("Cut short before its last change"));
  assertEquals(said.unknown, accent("Damaged"), "a prototype word is just damage");
  assertStringIncludes(said.title, "0.4.0");
  assertStringIncludes(said.menu[0] ?? "", "0.4.0");
  assertStringIncludes(said.report, accent("What happened"));
  assertStringIncludes(said.report, accent("The core, which runs your boards"));
  assertStringIncludes(said.report, "0.3.0");
  assert(!said.report.includes(accent("When")), "a time that is not one leaves its row out");
});

Deno.test("closing names the agents in the language's own joins, and carries odd names as text", async () => {
  assertEquals(agentList(["A", "B", "C"]), "A, B and C");
  assertEquals(agentList(["A", "B"]), "A and B");
  assertEquals(agentList(["__proto__"]), "__proto__");
  assertEquals(agentList([]), "");
  const check = { unsaved: true, agents: ["Planner", "{count}"] };
  assertEquals(
    closeWarning(check, "{vault}")?.description,
    "Changes to {vault} can't be saved right now and will be lost. Planner and {count} are in the middle of a change, which will stop.",
  );
  const accented = await inLanguage("en-XA", () => closeWarning(check, "Work"));
  assertEquals(accented?.title, accent("Close Notorious?"));
  assertStringIncludes(accented?.description ?? "", "Planner");
});

Deno.test("an import's refusals and summary use the catalog, and a missing value never breaks one", async () => {
  const big = 60 * 1024 * 1024;
  assertEquals(
    sizeRefusal([big, big])?.title,
    "These files are 120 MB; the limit for one import is 100 MB.",
  );
  assertEquals(
    sizeRefusal([big * 2])?.title,
    "This file is 120 MB; the limit for one import is 100 MB.",
  );
  const accented = await inLanguage("en-XA", () => sizeRefusal([big * 2]));
  assertEquals(accented?.description, accent("Nothing was imported."));
  // A message asked for without its values still answers, with the argument left out.
  assertEquals(typeof translate("vaultHome.deleted"), "string");
  assertEquals(typeof translate("importBoard.imported", {}), "string");
});

Deno.test("starting points and the sample project are written in the language shown when they are made", async () => {
  const english = startingCalls(startingPoint("plan"), () => "b", () => "c");
  const titles = (calls: typeof english) =>
    calls.map((call) => String(ownField(call.input["block"], "title")));
  assertEquals(titles(english), ["Week 1", "Week 2", "Week 3", "Week 4"]);
  const accented = await inLanguage(
    "en-XA",
    () => titles(startingCalls(startingPoint("plan"), () => "b", () => "c")),
  );
  assertEquals(accented[0], `${accent("Week")} 1`);
  assertEquals(STARTING_POINTS.map((point) => point.label)[2], "Plan", "English once more");
  const sample = await inLanguage("en-XA", () => ({
    name: sampleProjectName(),
    boards: sampleBoards().map((entry) => entry.name),
  }));
  assertEquals(sample.name, accent("Japan trip 2027"));
  assertEquals(sample.boards.length, 4);
  assertEquals(sample.boards[0], accent("Trip budget"));
  // The notes still calculate: their formulas keep the "=" the calculator reads.
  assert(sampleBoards().some((entry) => entry.blocks.some((block) => block.text?.includes(" = "))));
});

Deno.test("the mirrored pseudo-language writes the page right to left for these screens, and back", async () => {
  await showLanguage("ar-XB", appTranslator, PAGE);
  try {
    assertEquals(PAGE.documentElement.dir, "rtl");
    const html = renderToStaticMarkup(<Welcome app={APP} actions={WELCOME_ACTIONS} />);
    assertStringIncludes(html, accent(ENGLISH["welcome.getStarted"]));
  } finally {
    await showLanguage("en", appTranslator, PAGE);
  }
  assertEquals(PAGE.documentElement, { lang: "en", dir: "ltr" });
});

Deno.test("the vault slice's ids are all said by its owners and read as messages", () => {
  const ids = Object.keys(LAZY_MESSAGES.vault);
  assert(ids.length > 200);
  for (const id of ids) {
    assert(/^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/.test(id), id);
    assert(id.length <= 100, id);
  }
});
