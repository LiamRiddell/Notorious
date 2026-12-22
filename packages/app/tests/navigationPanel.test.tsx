/**
 * The navigation panel drawn (ADR-0462): the vault's name at its head, a search field, Home first,
 * Recent, the projects with the boards of the open one, Settings and the Main menu at the foot;
 * the mark's panel is named and controlled; names are text in their own isolates; and the
 * commands that open it (`app.nav.panel`, `app.nav.open`) set the state the dock reads.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NavigationDock } from "../src/navigationDock.tsx";
import { NavigationPanel } from "../src/navigationPanel.tsx";
import { navActions } from "../src/navigation.ts";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { runNavKey } from "../src/keyboard/navKeys.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const ENTRIES: TreeEntry[] = [
  { id: "1@1", kind: "project", name: "Japan trip", parent: null, index: 0, documentId: null },
  { id: "3@1", kind: "board", name: "Budget", parent: "1@1", index: 0, documentId: "doc-budget" },
  {
    id: "4@1",
    kind: "project",
    name: "<script>alert(1)</script>",
    parent: null,
    index: 1,
    documentId: null,
  },
];

/**
 * Gives the app store a vault with `entries`, named `name`.
 */
function openVault(entries: readonly TreeEntry[], name = "My <b>vault</b>"): void {
  const app: AppSnapshot = {
    vault: { id: "01JB8Q00000000000000000VLT", name, path: "C:\\Vaults\\v" },
    entries: [...entries],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
    preferences: { launch: "last", theme: "system", language: "auto" },
    agentEndpoint: null,
    version: "0.3.0",
  };
  useAppStore.getState().setApp(app);
}

/**
 * Draws the panel in a mode.
 */
function draw(mode: "docked" | "overlay"): string {
  return renderToStaticMarkup(
    <NavigationPanel mode={mode} onClose={() => {}} onMainMenu={() => {}} onBoardMenu={() => {}} />,
  );
}

Deno.test("panel: the vault's name, search, Home, Projects, Settings and the Main menu", () => {
  openVault(ENTRIES);
  const html = draw("docked");
  assertStringIncludes(html, 'id="navigation-panel"');
  assertStringIncludes(html, 'aria-label="Navigation"');
  assertStringIncludes(html, 'data-mode="docked"');
  assertStringIncludes(html, "My &lt;b&gt;vault&lt;/b&gt;");
  assertStringIncludes(html, 'id="navigation-search"');
  assertStringIncludes(html, "Search boards and projects");
  assertStringIncludes(html, "Home");
  assertStringIncludes(html, "Projects");
  assertStringIncludes(html, "Japan trip");
  assertStringIncludes(html, "Settings");
  assertStringIncludes(html, "Main menu");
  assert(html.indexOf("Home") < html.indexOf("Projects"), "Home before the projects");
  assert(html.indexOf("Projects") < html.indexOf("Settings"), "Settings at the foot");
});

Deno.test("panel: names are text, in an isolate each, and never markup", () => {
  openVault(ENTRIES);
  const html = draw("overlay");
  assert(!html.includes("<script>alert"), "script-shaped text is text");
  assertStringIncludes(html, "&lt;script&gt;");
  assertStringIncludes(html, '<bdi class="nui-nav-panel__name">Japan trip</bdi>');
  assertStringIncludes(html, 'data-mode="overlay"');
});

Deno.test("panel: a thousand projects draw a screenful of rows, not a thousand", () => {
  const many: TreeEntry[] = Array.from({ length: 1_000 }, (_, at) => ({
    id: `${at + 10}@1`,
    kind: "project" as const,
    name: `Project ${at}`,
    parent: null,
    index: at,
    documentId: null,
  }));
  openVault(many);
  const html = draw("docked");
  const rows = html.split('data-row="').length - 1;
  assert(rows > 0 && rows < 40, `drawn rows: ${rows}`);
  // The spacer is as tall as every row, so the scroll bar is the whole list's.
  assertStringIncludes(html, "height:40120px");
});

Deno.test("panel: with no projects it says so, and with no vault it draws nothing to choose", () => {
  openVault([]);
  assertStringIncludes(draw("docked"), "No projects yet");
  useAppStore.getState().setApp(null);
  assertStringIncludes(draw("docked"), 'id="navigation-panel"');
});

Deno.test("panel dock: draws the screen beside it, shut with nothing kept, and says its phase", () => {
  openVault(ENTRIES);
  useNavStore.setState({ docked: false });
  // A narrow window, where nothing kept means shut (ADR-0575).
  Object.assign(globalThis, { innerWidth: 500 });
  try {
    const html = renderToStaticMarkup(
      <NavigationDock enabled settingsShown={false} onMainMenu={() => {}} onBoardMenu={() => {}}>
        <p id="screen">The screen</p>
      </NavigationDock>,
    );
    assertStringIncludes(html, 'class="nui-dock"');
    assertStringIncludes(html, 'data-phase="closed"');
    assertStringIncludes(html, '<p id="screen">The screen</p>');
    assert(!html.includes('id="navigation-panel"'), "a shut panel is not drawn");
    // Before a vault is open there is no panel, whatever was kept.
    const none = renderToStaticMarkup(
      <NavigationDock
        enabled={false}
        settingsShown={false}
        onMainMenu={() => {}}
        onBoardMenu={() => {}}
      >
        <p id="screen">The screen</p>
      </NavigationDock>,
    );
    assert(!none.includes('id="navigation-panel"'));
  } finally {
    Reflect.deleteProperty(globalThis, "innerWidth");
  }
  useNavStore.setState({ docked: null });
});

Deno.test("panel commands: toggle, set, and Go to opens it with the search asked for", () => {
  useNavStore.setState({ docked: false, panel: null });
  navActions.panel();
  assertEquals(useNavStore.getState().docked, true);
  navActions.panel();
  assertEquals(useNavStore.getState().docked, false);
  navActions.panel(true);
  navActions.panel(true);
  assertEquals(useNavStore.getState().docked, true, "setting twice keeps it open");
  navActions.panel(false);
  assertEquals(useNavStore.getState().docked, false);
  navActions.open(undefined, "trip");
  assertEquals(useNavStore.getState().docked, true, "Ctrl+O opens a shut panel");
  assertEquals(useNavStore.getState().panel?.query, "trip");
  // Ctrl+Shift+B on a screen with no board runs the same command.
  useNavStore.setState({ docked: true });
  runNavKey("panel", navActions);
  assertEquals(useNavStore.getState().docked, false);
  useNavStore.setState({ docked: null, panel: null });
});

Deno.test("panel: a heading row is presentation with no level, a project and a board keep theirs", () => {
  openVault(ENTRIES);
  const html = draw("docked");
  const rows = [...html.matchAll(/<div[^>]*data-row="\d+"[^>]*>/g)].map((row) => row[0]);
  const headings = rows.filter((row) => row.includes('role="presentation"'));
  assert(headings.length > 0, "the Projects heading is a presentation row");
  assert(headings.every((row) => !row.includes("aria-level")), "no level on a presentation row");
  const trees = rows.filter((row) => row.includes('role="treeitem"'));
  assert(
    trees.length > 0 && trees.every((row) => row.includes("aria-level")),
    "items keep a level",
  );
});

Deno.test("panel: the vault button has a name before a vault is known, and keeps its own name after (#3173)", () => {
  useAppStore.getState().setApp(null);
  assertStringIncludes(draw("docked"), 'aria-label="Vaults"');
  openVault([]);
  assert(!draw("docked").includes('aria-label="Vaults"'), "a named vault is read by its own text");
  // A name that is only spaces is no name: the button says Vaults instead of nothing.
  openVault([], "   ");
  assertStringIncludes(draw("docked"), 'aria-label="Vaults"');
});

Deno.test("panel: New project is the first row of the projects, and a project row carries its id for the menu", () => {
  openVault(ENTRIES);
  const html = draw("docked");
  assertStringIncludes(html, "New project");
  assert(html.indexOf("Projects") < html.indexOf("New project"), "New project under the heading");
  assert(
    html.indexOf("New project") < html.indexOf("Japan trip"),
    "New project before the projects",
  );
  assertStringIncludes(html, 'data-entry="1@1"');
});

Deno.test("panel: Recently deleted sits at the foot above Settings only while a removal is kept, with its count", () => {
  openVault(ENTRIES);
  assert(!draw("docked").includes("Recently deleted"));
  const app = useAppStore.getState().app;
  if (app === null) throw new Error("the vault was just opened");
  const removal = {
    id: "r1",
    removedAt: "2026-10-06T11:00:00.000Z",
    kind: "board" as const,
    name: "<b>gone</b>",
    parent: null,
    boards: 1,
  };
  useAppStore.getState().setApp({ ...app, removed: [removal, { ...removal, id: "r2" }] });
  const html = draw("docked");
  assertStringIncludes(html, "Recently deleted");
  assert(!html.includes("<b>gone</b>"), "the panel names no removal, only how many");
  assert(html.indexOf("Japan trip") < html.indexOf("Recently deleted"), "after the list");
  assert(html.indexOf("Recently deleted") < html.indexOf("Settings"), "above Settings");
  assertStringIncludes(html, "nui-nav-panel__foot");
  assert(html.indexOf("nui-nav-panel__foot") < html.indexOf("Recently deleted"), "in the foot");
});

Deno.test("Home has one sidebar: the navigation panel's, never a second one of its own", () => {
  openVault(ENTRIES);
  const app = useAppStore.getState().app;
  if (app === null) throw new Error("the vault was just opened");
  const idle = () => Promise.resolve();
  for (const theme of ["light", "dark"]) {
    for (const dir of ["ltr", "rtl"]) {
      const html = renderToStaticMarkup(
        <div data-theme={theme} dir={dir}>
          <VaultHome
            app={app}
            actions={{
              createProject: () => Promise.resolve(null),
              createBoard: idle,
              rename: idle,
              remove: () => Promise.resolve(null),
              restore: idle,
              openBoard: () => {},
              closeVault: () => {},
            }}
          />
        </div>,
      );
      const label = `${theme} ${dir}`;
      assert(!html.includes("home-sidebar"), `no home sidebar, ${label}`);
      assert(!html.includes("<nav"), `no rail, ${label}`);
      assert(!html.includes("Collapse sidebar") && !html.includes("Expand sidebar"), label);
      assert(!html.includes("Show sidebar"), `no menu button for a sidebar that is gone, ${label}`);
      assertStringIncludes(html, "Japan trip");
    }
  }
});

Deno.test("panel: a project and a board row carry a More button named for the row, after the row's own button", () => {
  openVault([...ENTRIES, {
    id: "6@1",
    kind: "board",
    name: "Loose ideas",
    parent: null,
    index: 2,
    documentId: "doc-loose",
  }]);
  const html = draw("docked");
  for (const name of ["Japan trip", "Loose ideas"]) {
    const more = html.indexOf(`aria-label="More actions for ${name}"`);
    assert(more >= 0, `${name} has its More button`);
    // The row's own button comes first in the row, so the tab order is the row, then its menu.
    assert(html.lastIndexOf(`${name}</bdi>`, more) >= 0, `${name}: the row's button before More`);
  }
  assertStringIncludes(html, 'aria-haspopup="menu"');
  // A name that tries to break out of the label stays text.
  assert(!html.includes('aria-label="More actions for <script>'), "a hostile name is escaped");
  // Home, New project and the foot rows have no menu of their own.
  assert(!html.includes('aria-label="More actions for Home"'));
  assert(!html.includes('aria-label="More actions for New project"'));
});

/**
 * The dock drawn with the panel kept open and Settings in the state given.
 */
function dockWithSettings(settings: "general" | null, width = 1280): string {
  openVault(ENTRIES);
  useNavStore.setState({ docked: true });
  // A window wide enough that the panel starts open and docked.
  Object.assign(globalThis, { innerWidth: width });
  try {
    return renderToStaticMarkup(
      <NavigationDock
        enabled
        settingsShown={settings !== null}
        onMainMenu={() => {}}
        onBoardMenu={() => {}}
      >
        <p id="screen">The screen</p>
      </NavigationDock>,
    );
  } finally {
    Reflect.deleteProperty(globalThis, "innerWidth");
    useNavStore.setState({ docked: null, panel: null });
  }
}

Deno.test("Settings and the panel are never two sidebars: Settings holds the panel's place (ADR-0574)", () => {
  const shown = dockWithSettings("general");
  assert(!shown.includes('id="navigation-panel"'), "no panel beside Settings' own sidebar");
  assertStringIncludes(shown, 'data-flow="false"');
  assertStringIncludes(shown, '<p id="screen">The screen</p>');
  // Back from Settings the panel is drawn as it was kept.
  assertStringIncludes(dockWithSettings(null), 'id="navigation-panel"');
});

Deno.test("panel commands in Settings: asking for the panel leaves Settings and shows it, never both", () => {
  openVault(ENTRIES);
  for (
    const ask of [() => navActions.panel(), () => navActions.panel(true), () => navActions.open()]
  ) {
    // Kept open, kept shut and not yet decided: the panel is shown either way.
    for (const kept of [true, false, null]) {
      useNavStore.setState({ docked: kept, panel: null });
      useAppStore.setState({ settings: "general" });
      ask();
      assertEquals(useAppStore.getState().settings, null, "Settings was left");
      assertEquals(useNavStore.getState().docked, true, "the panel is open");
    }
  }
  // Closing the panel where Settings holds its place has nothing to close: Settings stays.
  useNavStore.setState({ docked: true });
  useAppStore.setState({ settings: "general" });
  navActions.panel(false);
  assertEquals(useAppStore.getState().settings, "general");
  assertEquals(useNavStore.getState().docked, true, "what was kept is kept");
  useAppStore.setState({ settings: null });
  useNavStore.setState({ docked: null, panel: null });
});

Deno.test("Settings then Back: a docked panel is drawn as kept, and a narrow window never has an overlay at the start", () => {
  // Wide: in Settings none, after Back the panel, as kept.
  assert(!dockWithSettings("general", 1280).includes('id="navigation-panel"'));
  assertStringIncludes(dockWithSettings(null, 1280), 'data-mode="docked"');
  // Narrow, with the panel kept open: Settings draws no overlay either, and Back draws none of its own
  // accord (the dock shuts the overlay as Settings draws, see overlayShutsForSettings).
  assert(!dockWithSettings("general", 700).includes('id="navigation-panel"'));
});

Deno.test("Settings keys: Ctrl+Shift+B and Ctrl+O leave Settings and open the panel, whatever was kept", () => {
  openVault(ENTRIES);
  for (const key of ["panel", "open"] as const) {
    for (const kept of [true, false, null]) {
      useNavStore.setState({ docked: kept, panel: null });
      useAppStore.setState({ settings: "general" });
      runNavKey(key, navActions);
      assertEquals(useAppStore.getState().settings, null, `${key} left Settings, kept ${kept}`);
      assertEquals(useNavStore.getState().docked, true, `${key} opened the panel, kept ${kept}`);
    }
  }
  useNavStore.setState({ docked: null, panel: null });
});

Deno.test("Settings keys: a rapid double press opens the panel and then closes it, as a toggle does, and never throws", () => {
  openVault(ENTRIES);
  useNavStore.setState({ docked: false, panel: null });
  useAppStore.setState({ settings: "general" });
  runNavKey("panel", navActions);
  runNavKey("panel", navActions);
  assertEquals(useAppStore.getState().settings, null);
  assertEquals(useNavStore.getState().docked, false, "the second press is an ordinary toggle");
  // Ten presses in a row end where an ordinary toggle would, with Settings left.
  useAppStore.setState({ settings: "general" });
  for (let press = 0; press < 10; press++) runNavKey("panel", navActions);
  assertEquals(useAppStore.getState().settings, null);
  useNavStore.setState({ docked: null, panel: null });
});

Deno.test("Settings with no vault open: the panel's commands leave it and throw nothing", () => {
  useAppStore.getState().setApp(null);
  useNavStore.setState({ docked: null, panel: null });
  useAppStore.setState({ settings: "general" });
  navActions.panel();
  assertEquals(useAppStore.getState().settings, null);
  useAppStore.setState({ settings: "general" });
  navActions.panel(false);
  assertEquals(useAppStore.getState().settings, "general", "closing has nothing to close");
  navActions.open();
  assertEquals(useAppStore.getState().settings, null);
  useAppStore.setState({ settings: null });
  useNavStore.setState({ docked: null, panel: null });
});

Deno.test("panel: the overlay can take the keyboard on itself, the docked panel is left in the page's order (#3924)", () => {
  openVault(ENTRIES);
  assertStringIncludes(draw("overlay"), 'tabindex="-1"');
  const docked = draw("docked");
  assert(!/<aside[^>]*tabindex/.test(docked), "a docked panel takes no stop of its own");
});
