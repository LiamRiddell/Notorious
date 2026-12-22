/**
 * @module
 * The guard of the public build over the screen (#1546, ADR-0357), with every plugin package the
 * app composes composed as the shipped page composes them (`#every-plugin-page`). With only the core
 * plugins on, as a public build starts: the rail and its flyouts, a core block's context toolbar,
 * the board's and a block's right-click menus, a line's menu, the add prompt, the board menu, the
 * main menu with its Edit and View, the side panel's views, the Settings views, the vault's rows,
 * the board's views, layers, panels and dialogs and the people's rows offer nothing of a plugin
 * that is off: no command it owns, no kind or tool it owns. The palette and the keys follow the
 * same host. Turning a released plugin on adds only what it (and what it needs) owns, and turning it
 * off takes all of it away again, with no reload. Adversarial: a snapshot that says an unreleased
 * plugin is on while the core holds it back, a plugin turned on and off two hundred times, and a
 * menu built while the plugins change.
 *
 * The public alpha (0.33.0, ADR-0409) ships exactly the owner's choice: the plugins it holds back
 * (tables, stamps, diagrams, layers, tags, voting, sync) show nothing on screen, in the palette or in the
 * keys, even with every shipping plugin on; the developer switch, which a development run's core
 * alone sets, brings them back.
 */
import "#every-plugin-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EVERY_PLUGIN_REFUSALS } from "#every-plugin-page";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  PLUGIN_IDS,
  type PluginId,
  pluginOfCommand,
  pluginOfKind,
  PLUGINS,
} from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import type { SceneBlock } from "@notorious/canvas";
import { applyPagePlugins, PAGE_PLUGINS, toolOwner } from "../src/pagePlugins.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
import { paletteRows } from "../src/commandPalette.ts";
import { railSlots } from "../src/toolSlots.ts";
import { shortcutGroups } from "../src/keyboard/shortcutGroups.ts";
import { shownSlots } from "../src/blocks/pluginRows.ts";
import { viewsInOrder } from "../src/blocks/registry.ts";
import { boardMenu } from "../src/blocks/boardMenu.ts";
import { connectorMenu, selectionMenu } from "../src/blocks/selectionMenu.ts";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import { KindInstances } from "../src/blocks/kindInstances.ts";
import { moreEntries, quickAdds } from "../src/boardPrompt.tsx";
import { boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import { type MainMenuActions, mainMenuEntries, type MainMenuState } from "../src/mainMenu.ts";
import type { MenuEntry } from "../src/overlays.tsx";
import {
  pluginEditMenuEntries,
  pluginMainMenuViews,
  pluginOwnRows,
  useSidePanelView,
  useToolbarPanel,
} from "../src/plugins/pageComposition.ts";
import { useSettingsView, useVaultRows } from "../src/plugins/pluginAppViews.tsx";
import {
  PluginBoardDialogs,
  PluginBoardLayers,
  PluginBoardPanels,
  PluginBoardViews,
  PluginPresentingViews,
  usePresenceTrailing,
} from "../src/plugins/pluginBoardViews.tsx";
import { PluginWindowLayers, useTitleBarItems } from "../src/plugins/pluginWindowLayers.tsx";
import type { AppSnapshot } from "../src/types.ts";

/**
 * The core plugins, on in every build.
 */
const CORE: readonly PluginId[] = PLUGINS.filter((plugin) => plugin.core).map((plugin) =>
  plugin.id
);

/**
 * The plugins held back as unreleased (ADR-0403).
 */
const HELD: readonly PluginId[] = PLUGINS.filter((plugin) => plugin.availability === "unreleased")
  .map((
    plugin,
  ) => plugin.id);

/**
 * The snapshot a public build's core sends: the core plugins and `on` on, every other plugin off,
 * the unreleased ones held back, and any of them named in `claimed` said to be on all the same.
 */
function publicView(on: readonly PluginId[] = [], claimed: readonly PluginId[] = []): PluginsView {
  const enabled = PLUGIN_IDS.map((id) => [
    id,
    CORE.includes(id) || on.includes(id) || claimed.includes(id),
  ]);
  return { enabled: Object.fromEntries(enabled), pinned: [], unreleased: HELD };
}

/**
 * The snapshot a development run's core sends with the developer switch open (ADR-0403): `on` and
 * the core plugins on, and nothing held back.
 */
function developerView(on: readonly PluginId[]): PluginsView {
  return { ...publicView(on), unreleased: [] };
}

/**
 * Runs `body` with the page following a public build's snapshot, every plugin back on after.
 */
function inPublicBuild(body: () => void): void {
  applyPagePlugins(publicView());
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system" },
  agentEndpoint: null,
  version: "0.16.0",
};

const AT = { x: 10, y: 20 };
const BOARD = { at: AT, blocks: 3, locked: 1, view: { x: 0, y: 0, w: 800, h: 600 } };
const MENU = { lockedBy: () => undefined, covers: true, connectors: 0 };
const NOTHING = () => {};
const MENU_VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: true,
  canRedo: false,
  selected: 2,
  theme: "system",
};

/**
 * A block of `kind`, unlocked, at the origin.
 */
function block(id: string, kind: string): SceneBlock {
  return {
    id,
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
 * One thing the screen offers, by where it is, and the plugin that owns it, or undefined for the
 * core's.
 */
interface Offered {
  readonly where: string;
  readonly owner: PluginId | undefined;
}

/**
 * The plugin that owns a value under `key` of a row, a control or a slot: a command, a kind it
 * makes or a tool it sets.
 */
function ownerOf(key: string, value: string): PluginId | undefined {
  if (key === "command") return pluginOfCommand(value);
  if (key === "kind" || key === "makes") return pluginOfKind(value);
  if (key === "tool") return toolOwner(value);
  return undefined;
}

/**
 * Everything `value` names that a plugin may own, read through its own fields at any depth:
 * commands, kinds, made kinds and tools, as `where`.
 */
function offeredIn(where: string, value: unknown, seen = new Set<object>()): Offered[] {
  if (typeof value !== "object" || value === null || seen.has(value)) return [];
  seen.add(value);
  return Object.entries(value).flatMap(([key, field]): Offered[] => {
    if (typeof field === "string") {
      return key === "command" || key === "kind" || key === "makes" || key === "tool"
        ? [{ where: `${where} ${key} ${field}`, owner: ownerOf(key, field) }]
        : [];
    }
    if (key === "tools" && Array.isArray(field)) {
      return field.map((tool) => ({ where: `${where} tool ${tool}`, owner: toolOwner(tool) }));
    }
    return offeredIn(where, field, seen);
  });
}

/**
 * Every entry of `entries` pressed in turn, a nested menu opened.
 */
function pressAll(entries: readonly MenuEntry[]): void {
  for (const entry of entries) {
    entry.run?.();
    if (entry.items !== undefined) pressAll(entry.items);
  }
}

const MAIN_STATE: MainMenuState = {
  vault: true,
  board: true,
  gridVisible: true,
  minimapVisible: true,
};

/**
 * The commands the main menu's rows run, its Edit's and View's plugin rows among them, and those
 * of the people's own menu, each row pressed in turn.
 */
function menuCommands(): Offered[] {
  const ran: Offered[] = [];
  const record = (where: string, command: string) =>
    ran.push({ where: `${where} ${command}`, owner: pluginOfCommand(command) });
  const actions: MainMenuActions = {
    run: (command) => record("main menu", command),
    settings: NOTHING,
    navigate: NOTHING,
    manageVaults: NOTHING,
    preference: () => {},
    exit: NOTHING,
  };
  pressAll(mainMenuEntries(MAIN_STATE, actions));
  pressAll(pluginOwnRows((call) => record("people", call.command)));
  return ran;
}
/**
 * A core kind's mounted rows and context toolbar for two selected blocks of `kind`, as the board
 * mounts them, the next frame run by hand.
 */
function kindSurfaces(kind: string): Offered[] {
  const blocks = [block("a", kind), block("b", kind)];
  const frames: (() => void)[] = [];
  const instances = new KindInstances({
    selection: () => blocks.map((one) => one.id),
    block: (id) => blocks.find((one) => one.id === id),
    run: () => Promise.resolve(true),
    edit: NOTHING,
    lockedBy: () => undefined,
    say: NOTHING,
    later: (callback) => {
      frames.push(callback);
      return NOTHING;
    },
  });
  instances.selectionChanged();
  for (const callback of frames.splice(0)) callback();
  const toolbar = composeToolbar(instances.toolbarOffers(), {
    editing: false,
    covers: instances.covers(),
    lockedBy: () => undefined,
  });
  const menu = selectionMenu(instances.menuRows(), blocks, MENU);
  instances.close();
  return [...offeredIn(`${kind} toolbar`, toolbar), ...offeredIn(`${kind} menu`, menu)];
}

/**
 * Whether each reader of the plugins' drawn parts finds one, handed to `found` as text.
 */
function Readers(props: { readonly found: (text: string) => void }): ReactNode {
  const found = {
    history: useSidePanelView("history") !== undefined,
    tags: useToolbarPanel("tags") !== undefined,
    storage: useSettingsView("storage") !== undefined,
    agents: useSettingsView("agents") !== undefined,
    encryption: useSettingsView("encryption") !== undefined,
    vaultRows: useVaultRows(APP).length > 0,
    beside: usePresenceTrailing({ run: NOTHING }) !== undefined,
    titleBarItems: useTitleBarItems() !== undefined,
  };
  props.found(JSON.stringify(found));
  return null;
}

/**
 * What the readers of the plugins' drawn parts find now, as text.
 */
function readers(): string {
  let text = "";
  renderToStaticMarkup(<Readers found={(found) => (text = found)} />);
  return text;
}

/**
 * Everything the screen offers now, from every place a plugin can add to.
 */
function onScreen(): Offered[] {
  const slots = shownSlots(railSlots());
  const flyouts = slots.flatMap((slot) =>
    slot.variants.flatMap((variant) => {
      const call = slot.pick?.(variant.id) ?? null;
      return call === null ? [] : offeredIn(`rail ${slot.id} ${variant.id}`, call);
    })
  );
  const made: Offered[] = [];
  const more = moreEntries(
    NOTHING,
    (command) => made.push({ where: `more ${command}`, owner: pluginOfCommand(command) }),
  );
  for (const entry of more) entry.run?.();
  return [
    ...offeredIn("rail", slots),
    ...flyouts,
    ...["note", "textBlock", "linkCard"].flatMap(kindSurfaces),
    ...offeredIn("board menu", boardMenu(viewsInOrder(), BOARD)),
    ...offeredIn("line menu", connectorMenu([])),
    ...quickAdds(true).map((entry) => {
      const kind = typeof entry === "string" ? entry : entry.value;
      return { where: `quick add ${kind}`, owner: pluginOfKind(kind) };
    }),
    ...made,
    ...offeredIn("title bar menu", boardMenuItems(MENU_VIEW)),
    ...menuCommands(),
    ...paletteRows(PAGE_REGISTRY, () => true, "windows").map((row) => ({
      where: `palette ${row.name}`,
      owner: pluginOfCommand(row.name),
    })),
    ...PAGE_REGISTRY.bindings().map((bound) => ({
      where: `key ${bound.command}`,
      owner: pluginOfCommand(bound.command),
    })),
  ];
}

/**
 * The places on screen that offer something of a plugin that is off, or that is not in `allowed`.
 */
function strays(offered: readonly Offered[], allowed?: readonly PluginId[]): string[] {
  return offered.filter((one) =>
    one.owner !== undefined &&
    (allowed === undefined ? !PAGE_PLUGINS.isEnabled(one.owner) : !allowed.includes(one.owner))
  ).map((one) => `${one.where} (${one.owner})`);
}

/**
 * The board's own plugin slots drawn with nothing of their own, joined as text.
 */
function drawnSlots(): string {
  const surface = { current: null };
  return [
    renderToStaticMarkup(<PluginBoardViews insets={null} surface={surface} run={NOTHING} />),
    renderToStaticMarkup(<PluginBoardLayers />),
    renderToStaticMarkup(<PluginBoardDialogs />),
    renderToStaticMarkup(
      <PluginBoardPanels
        insets={null}
        surface={surface}
        run={NOTHING}
        layerOf={() => ""}
        frames={null}
        framesRevision={0}
      />,
    ),
    renderToStaticMarkup(<PluginPresentingViews run={NOTHING} />),
    renderToStaticMarkup(<PluginWindowLayers />),
  ].join("");
}

Deno.test("the app's composition is whole, so the guard sees what the app shows", () => {
  assertEquals(EVERY_PLUGIN_REFUSALS, { handlers: [], repeated: [], kinds: [] });
});

Deno.test("a public build's screen offers nothing of a plugin that is off", () => {
  inPublicBuild(() => {
    const offered = onScreen();
    assertEquals(strays(offered), []);
    const where = offered.map((one) => one.where);
    // The basics and the core kinds are there.
    for (const kept of ["rail tool select", "rail tool note", "palette board.history.undo"]) {
      assert(where.includes(kept), kept);
    }
    assert(where.some((one) => one.startsWith("board menu") && one.endsWith("kind note")));
    assertEquals(quickAdds(true).length, 1, "the add prompt offers a note alone");
  });
});

Deno.test("a public build draws no plugin's view, panel, layer, dialog, Settings view or row", () => {
  inPublicBuild(() => {
    assertEquals(drawnSlots(), "");
    const none = {
      history: false,
      tags: false,
      storage: false,
      agents: false,
      encryption: false,
      vaultRows: false,
      beside: false,
      titleBarItems: false,
    };
    assertEquals(readers(), JSON.stringify(none));
    assertEquals(pluginEditMenuEntries(NOTHING), []);
    assertEquals(pluginMainMenuViews(NOTHING), []);
    assertEquals(pluginOwnRows(NOTHING), []);
  });
});

/**
 * The agent chat's shape commands (agent chat step 4) and context commands (step 5).
 */
const CHAT_COMMANDS = [
  "app.chat.toggle",
  "app.chat.open",
  "app.chat.close",
  "app.chat.leave",
  "app.chat.expand",
  "app.chat.collapse",
  "app.chat.dock",
  "app.chat.float",
  "app.chat.full_screen",
  "app.chat.resize",
  "app.chat.context.add",
  "app.chat.context.pin",
  "app.chat.context.remove",
  "app.chat.context.follow",
];

Deno.test("the agent chat is whole or absent: with the AI agent plugin off no command, row, key, layer or title bar button exists, and with it on all do", () => {
  inPublicBuild(() => {
    for (const name of CHAT_COMMANDS) assertEquals(PAGE_REGISTRY.get(name), undefined, name);
    const rows = paletteRows(PAGE_REGISTRY, () => true, "windows").map((row) => row.name);
    const bound = PAGE_REGISTRY.bindings().map((binding) => binding.command);
    for (const name of CHAT_COMMANDS) {
      assertFalse(rows.includes(name), `palette ${name}`);
      assertFalse(bound.includes(name), `key ${name}`);
    }
    assertEquals(renderToStaticMarkup(<PluginWindowLayers />), "");
    assertStringHas(readers(), '"titleBarItems":false');
    applyPagePlugins(publicView(["aiAgent"]));
    for (const name of CHAT_COMMANDS) assert(PAGE_REGISTRY.get(name) !== undefined, `${name} on`);
    assertEquals(
      PAGE_REGISTRY.bindings().filter(({ binding }) => binding.keys === "Ctrl+J").map((one) =>
        one.command
      ),
      ["app.chat.toggle"],
    );
    assertStringHas(renderToStaticMarkup(<PluginWindowLayers />), "data-chat-layer");
    assertStringHas(readers(), '"titleBarItems":true');
    applyPagePlugins(publicView());
    assertEquals(renderToStaticMarkup(<PluginWindowLayers />), "");
  });
});

/**
 * The released optional plugins, each with the plugins it needs.
 */
const RELEASED = PLUGINS.filter((plugin) => !plugin.core && plugin.availability === "released");

Deno.test("turning each released plugin on adds only what it owns, and turning it off takes it all away", () => {
  inPublicBuild(() => {
    const before = onScreen().map((one) => one.where);
    const found = readers();
    for (const plugin of RELEASED) {
      const allowed = [plugin.id, ...plugin.dependsOn];
      applyPagePlugins(publicView(allowed));
      const added = onScreen().filter((one) => !before.includes(one.where));
      assertEquals(strays(added, allowed), [], plugin.id);
      applyPagePlugins(publicView());
      assertEquals(onScreen().map((one) => one.where), before, `${plugin.id} off again`);
      assertEquals(readers(), found, `${plugin.id}'s views go`);
      assertEquals(drawnSlots(), "", `${plugin.id}'s board views go`);
    }
  });
});

Deno.test("a plugin that is on brings its rows, tools and views to the screen", () => {
  inPublicBuild(() => {
    const before = onScreen().length;
    // The layers wait for their own release, so the developer switch opens them here.
    applyPagePlugins(developerView(["frames", "comments", "history", "layers"]));
    const where = onScreen().map((one) => one.where);
    assert(where.includes("rail tool frame"), "the frame tool");
    assert(where.includes("rail tool comment"), "the comment tool");
    assert(where.some((one) => one.includes("app.layers.toggle")), "Layers in the menus");
    assert(where.length > before);
    assertStringHas(readers(), '"history":true');
  });
});

/**
 * Asserts `text` holds `part`, naming both.
 */
function assertStringHas(text: string, part: string): void {
  assert(text.includes(part), `${part} in ${text}`);
}

Deno.test("adversarial: a snapshot that says an unreleased plugin is on shows nothing of it", () => {
  assert(HELD.length > 0, "one plugin at least is held back");
  // A stored choice of on reaches the snapshot as on, and the core still names it held back.
  applyPagePlugins(publicView([], HELD));
  try {
    for (const id of HELD) assertFalse(PAGE_PLUGINS.isEnabled(id), id);
    assertEquals(strays(onScreen()), []);
    for (const id of HELD) {
      assertFalse(onScreen().some((one) => one.owner === id), `nothing of ${id}`);
    }
    // With every released plugin on too, the held ones still show nothing.
    applyPagePlugins(publicView(RELEASED.map((plugin) => plugin.id), HELD));
    for (const id of HELD) {
      assertFalse(onScreen().some((one) => one.owner === id), `nothing of ${id} beside the rest`);
    }
  } finally {
    applyPagePlugins(undefined);
  }
});

Deno.test("adversarial: a plugin turned on and off two hundred times leaves the screen as it was", () => {
  inPublicBuild(() => {
    const before = onScreen().map((one) => one.where);
    for (let step = 0; step < 200; step++) {
      applyPagePlugins(publicView(step % 2 === 0 ? ["frames", "presentations"] : []));
      // What is built mid-way follows the switch it was built under.
      const menu = boardMenu(viewsInOrder(), BOARD);
      assertEquals(strays(offeredIn("board menu", menu)), [], `step ${step}`);
    }
    applyPagePlugins(publicView());
    assertEquals(onScreen().map((one) => one.where), before);
    assertEquals(drawnSlots(), "");
  });
});

Deno.test("adversarial: a menu built before a plugin goes off is judged again when next built", () => {
  inPublicBuild(() => {
    applyPagePlugins(publicView(["frames"]));
    const open = boardMenu(viewsInOrder(), BOARD);
    assert(offeredIn("open", open).some((one) => one.owner === "frames"), "frames' rows shown");
    applyPagePlugins(publicView());
    // The open menu is not changed under the pointer; the next one has none of the plugin.
    assert(offeredIn("open", open).some((one) => one.owner === "frames"));
    assertEquals(strays(offeredIn("next", boardMenu(viewsInOrder(), BOARD))), []);
  });
});

/**
 * The plugins the public alpha ships beside the core, the owner's choice of 19 November 2026
 * (docs/releases.md, "The public alpha's contents").
 */
const ALPHA_SHIPS: readonly PluginId[] = [
  "stickies",
  "shapes",
  "frames",
  "drawings",
  "images",
  "groups",
  "connectors",
  "subBoards",
  "arranging",
  "templates",
  "presentations",
  "comments",
  "presence",
  "timers",
  "history",
  "solve",
  "aiAgent",
  "encryption",
  "exportExtras",
];

/**
 * The plugins the public alpha holds back until their own releases.
 */
const ALPHA_HOLDS: readonly PluginId[] = [
  "stamps",
  "tables",
  "diagrams",
  "layers",
  "tags",
  "voting",
  "sync",
];

Deno.test("the public alpha ships exactly the owner's choice, and holds back the rest", () => {
  assertEquals(RELEASED.map((plugin) => plugin.id), ALPHA_SHIPS);
  assertEquals(HELD, ALPHA_HOLDS);
  // Presentations need frames and sub boards need links: each ships with what it needs.
  for (const plugin of RELEASED) {
    for (const need of plugin.dependsOn) {
      assert(CORE.includes(need) || ALPHA_SHIPS.includes(need), `${plugin.id} needs ${need}`);
    }
  }
});

Deno.test("with every shipping plugin on, the public alpha's screen, palette and keys offer nothing held back", () => {
  applyPagePlugins(publicView(ALPHA_SHIPS));
  try {
    const offered = onScreen();
    assertEquals(strays(offered), []);
    for (const id of ALPHA_HOLDS) {
      assertFalse(offered.some((one) => one.owner === id), `nothing of ${id}`);
    }
    for (const kind of ["note", "sticky", "shape", "frame", "image"]) {
      const held = kindSurfaces(kind).filter((one) =>
        one.owner !== undefined && ALPHA_HOLDS.includes(one.owner)
      );
      assertEquals(held, [], kind);
    }
    assertEquals(drawnSlots().includes("data-placeholder-unreleased"), false);
  } finally {
    applyPagePlugins(undefined);
  }
});

Deno.test("the developer switch brings the held plugins back", () => {
  applyPagePlugins(developerView([...ALPHA_SHIPS, ...ALPHA_HOLDS]));
  try {
    for (const id of ALPHA_HOLDS) assert(PAGE_PLUGINS.isEnabled(id), id);
    assert(onScreen().some((one) => one.owner === "tables"), "the tables' tools and rows return");
  } finally {
    applyPagePlugins(undefined);
  }
});

Deno.test("Settings, Keyboard lists no tool of a held plugin, and the developer switch brings it back", () => {
  const listed = () => shortcutGroups().flatMap((group) => group.rows.map((row) => row.title));
  const held = ["Table", "Stamp", "Mermaid diagram"];
  applyPagePlugins(publicView(ALPHA_SHIPS));
  try {
    const titles = listed();
    for (const title of held) assertFalse(titles.includes(title), `${title} is not released`);
    assert(titles.includes("Sticky note"), "a released tool is listed");
  } finally {
    applyPagePlugins(undefined);
  }
  applyPagePlugins(developerView([...ALPHA_SHIPS, ...ALPHA_HOLDS]));
  try {
    assert(listed().includes("Table"), "the developer switch lists the tables tool");
  } finally {
    applyPagePlugins(undefined);
  }
});
