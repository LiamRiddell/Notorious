/**
 * @module
 * The chrome rows the MVP holds back (ADR-0421, docs/mvp.md section 8, #1787), on the page: with the
 * core's snapshot holding them, Find and replace (Ctrl+H, the find bar's chevron and replace row)
 * and Settings, Numbers are not offered, while Find (Ctrl+F) and the other settings stay. A snapshot
 * that holds nothing (the developer switch) brings each back. The rows this change proves held in
 * effect by the plugin holds (Storage, Move to layer, sticky Tags, the Layers row and the Tags
 * panel) are proven here one by one in a public build. Hostile names open nothing.
 */
import "#every-plugin-page";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { featureOf, featureOfCommand, FEATURES, PLUGIN_IDS, PLUGINS } from "@notorious/plugins";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { commandIsShown } from "../src/blocks/pluginRows.ts";
import { selectionMenu } from "../src/blocks/selectionMenu.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
import { paletteRows } from "../src/commandPalette.ts";
import { sheetRows } from "../src/keyboard/shortcutSheet.ts";
import { boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import { OpenBar } from "../src/findBar.tsx";
import type { FindView } from "../src/boardFind.ts";
import { findSettings, sectionIsShown, settingEntry } from "../src/settingsIndex.ts";
import { SETTINGS_SECTIONS } from "../src/settingsScreen.tsx";
import { useSettingsView } from "../src/plugins/pluginAppViews.tsx";
import { useToolbarPanel } from "../src/plugins/pageComposition.ts";
import { KindInstances } from "../src/blocks/kindInstances.ts";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import type { MessageId } from "../src/messages/english.ts";
import { SETTINGS_MESSAGES } from "../src/messages/lazy/settings.ts";

/**
 * The English words of a settings message, which the search reads in the language shown.
 */
function say(message: MessageId): string {
  const words: unknown = Reflect.get(SETTINGS_MESSAGES, message);
  return typeof words === "string" ? words : message;
}

const FIND_REPLACE = ["app.find.replace_open", "app.find.replace", "app.find.replace_all"];

/**
 * Runs `body` with every plugin on and every feature held back, as the shipped core says.
 */
function withHeld(body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: FEATURES.map((feature) => feature.id) },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * Runs `body` as a public build starts: the plugins the alpha holds back (layers, tags, sync and
 * the rest) held as unreleased and every held feature held.
 */
function inPublicBuild(body: () => void): void {
  const held = PLUGINS.filter((plugin) => plugin.availability === "unreleased").map((one) =>
    one.id
  );
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, !held.includes(id)])),
    pinned: [],
    unreleased: held,
    features: { unreleased: FEATURES.map((feature) => feature.id) },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

const FIND: FindView = {
  query: "plan",
  filter: "all",
  replacing: true,
  replacement: "",
  matchCase: false,
  wholeWord: false,
  outcome: null,
  replacingNow: false,
  matches: [],
  total: 0,
  current: null,
  searching: false,
  indexing: false,
  savedIndexOff: false,
  opened: 1,
};

/**
 * The find bar drawn for `view`.
 */
function drawBar(view: FindView): string {
  return renderToStaticMarkup(
    <OpenBar
      view={view}
      leaving={false}
      insets={null}
      surface={{ current: null }}
      run={() => {}}
    />,
  );
}

Deno.test("the table holds Find and replace and Settings, Numbers as their own rows, each a one line revert", () => {
  const find = featureOf("search.findReplace");
  assertEquals(find?.commands, FIND_REPLACE);
  assertEquals(find?.release, "unreleased");
  assertEquals(featureOf("solve.numbers")?.choices, ["panel:settings.numbers"]);
});

Deno.test("held, Find and replace has no command, palette row, key or sheet row, and Find stays", () => {
  for (const name of FIND_REPLACE) assert(PAGE_REGISTRY.get(name) !== undefined, `${name} open`);
  withHeld(() => {
    for (const name of FIND_REPLACE) {
      assertEquals(PAGE_REGISTRY.get(name), undefined, name);
      assertFalse(commandIsShown(name), name);
    }
    const names = paletteRows(PAGE_REGISTRY, () => true, "windows").map((row) => row.name);
    for (const name of FIND_REPLACE) assertFalse(names.includes(name), `palette ${name}`);
    assert(names.includes("app.find.open"), "Find stays in the palette");
    const bound = PAGE_REGISTRY.bindings().map((one) => one.command);
    assertFalse(bound.includes("app.find.replace_open"), "Ctrl+H is not bound");
    assert(bound.includes("app.find.open"), "Ctrl+F stays");
    const sheet = sheetRows().map((row) => row.id.split(":")[0]);
    assertFalse(sheet.includes("app.find.replace_open"), "no shortcuts sheet row");
    assert(sheet.includes("app.find.open"));
  });
});

Deno.test("held, the find bar draws no chevron, replace row or replace options, even asked to", () => {
  const open = drawBar(FIND);
  assertStringIncludes(open, "data-find-replace-toggle");
  assertStringIncludes(open, "data-find-replace-row");
  withHeld(() => {
    for (const replacing of [true, false]) {
      const held = drawBar({ ...FIND, replacing });
      assertFalse(held.includes("data-find-replace-toggle"), "no chevron");
      assertFalse(held.includes("data-find-replace-row"), "no replace row");
      assertStringIncludes(held, "data-find-bar");
    }
  });
});

Deno.test("held, Settings has no Numbers section, setting, search result or way in by id", () => {
  assert(SETTINGS_SECTIONS.some((section) => section.id === "numbers"));
  assert(sectionIsShown("numbers"));
  assert(settingEntry("rates") !== undefined);
  assert(findSettings("exchange", say).some((entry) => entry.id === "rates"));
  withHeld(() => {
    assertFalse(sectionIsShown("numbers"));
    assert(sectionIsShown("general") && sectionIsShown("keyboard"), "the others stay");
    assertEquals(settingEntry("rates"), undefined);
    assertFalse(findSettings("exchange", say).some((entry) => entry.section === "numbers"));
    assert(settingEntry("theme") !== undefined, "other settings stay");
    // Names are looked up exactly: a look-alike or a prototype name is no section's, no setting's
    // and no command's, so it holds nothing more and opens nothing while the rows are held.
    for (const name of ["__proto__", "constructor", "numbers ", "Numbers"]) {
      assert(sectionIsShown(name), name);
      assertEquals(settingEntry(name), undefined, name);
      assertEquals(featureOfCommand(name), undefined, name);
      assert(commandIsShown(name), `${name} holds nothing and is held by nothing`);
    }
  });
});

/**
 * One block of `kind`, unlocked.
 */
function block(kind: string): SceneBlock {
  return {
    id: "a",
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * Every row id in a menu, submenus included, read through its own fields.
 */
function rowIds(value: unknown, seen = new Set<object>()): string[] {
  if (typeof value !== "object" || value === null || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value).flatMap(([key, field]) =>
    (key === "id" || key === "value") && typeof field === "string" ? [field] : rowIds(field, seen)
  );
}

const MENU = { lockedBy: () => undefined, covers: true, connectors: 0 };
const LAYERS = [{ id: "base", name: "Layer 1", locked: false }];
const VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: false,
  canRedo: false,
  selected: 0,
  theme: "system",
};

Deno.test("proof of the held in effect rows: a public build has no Storage, Move to layer, sticky Tags, Layers row or Tags panel", () => {
  const menu = () => rowIds(selectionMenu([], [block("note")], { ...MENU, layers: LAYERS }));
  inPublicBuild(() => {
    assertFalse(menu().includes("move-to-layer"), "Move to layer");
    assertFalse(menu().some((id) => id.startsWith("move-to-layer-")), "its layer rows");
    assertFalse(stickyToolbar().includes('"tags":true'), "sticky Tags");
    assertFalse(rowIds(boardMenuItems(VIEW)).includes("view.layers"), "board menu Layers row");
    assert(rowIds(boardMenuItems(VIEW)).includes("view.grid"), "the reader sees the board menu");
    assertFalse(commandIsShown("app.layers.toggle"), "Layers panel command");
    assertFalse(commandIsShown("app.view.highlight_tags"), "Tags highlight command");
    assertEquals(probe(), { storage: false, tags: false }, "Settings, Storage view; Tags panel");
  });
  // With the plugins on, each comes back, so the proofs above are about the hold.
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
  });
  try {
    assert(menu().includes("move-to-layer"), "Move to layer returns");
    assertStringIncludes(stickyToolbar(), '"tags":true', "sticky Tags returns");
    assert(commandIsShown("app.layers.toggle"), "Layers returns");
    assert(rowIds(boardMenuItems(VIEW)).includes("view.layers"), "the Layers row returns");
    assertEquals(probe(), { storage: true, tags: true }, "Storage view and Tags panel return");
  } finally {
    applyPagePlugins(undefined);
  }
});

/**
 * A selected sticky's context toolbar as the board mounts it, as text, the next frame run by hand.
 */
function stickyToolbar(): string {
  const blocks = [block("sticky")];
  const frames: (() => void)[] = [];
  const instances = new KindInstances({
    selection: () => blocks.map((one) => one.id),
    block: (id) => blocks.find((one) => one.id === id),
    run: () => Promise.resolve(true),
    edit: () => {},
    lockedBy: () => undefined,
    say: () => {},
    later: (callback) => {
      frames.push(callback);
      return () => {};
    },
  });
  instances.selectionChanged();
  for (const callback of frames.splice(0)) callback();
  const toolbar = composeToolbar(instances.toolbarOffers(), {
    editing: false,
    covers: instances.covers(),
    lockedBy: () => undefined,
  });
  instances.close();
  return JSON.stringify(toolbar);
}

/**
 * Whether Settings' Storage view and the toolbar's Tags panel exist now.
 */
function probe(): { readonly storage: boolean; readonly tags: boolean } {
  let found = { storage: true, tags: true };
  renderToStaticMarkup(<Probe found={(next) => (found = next)} />);
  return found;
}

/**
 * Reads whether the Storage view and the Tags panel exist.
 */
function Probe(
  props: { readonly found: (found: { storage: boolean; tags: boolean }) => void },
): ReactNode {
  props.found({
    storage: useSettingsView("storage") !== undefined,
    tags: useToolbarPanel("tags") !== undefined,
  });
  return null;
}
