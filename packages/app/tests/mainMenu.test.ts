/**
 * @module
 * The main menu (#451): File always, with New vault, Open vault, Settings and Exit; New board, New
 * project and Manage vaults with a vault, the navigation rows running their commands with their
 * keys (#1213, #1380); Import, Export, Edit and View on a board, each row running its registered
 * command with the command's own key; Agents, Window and Help always. Window's New window
 * (Ctrl+Shift+N) shows a vault no window shows, and is dimmed with the reason where none can open.
 * Nothing a feature lacks is shown. Hostile: vault names that are prototype words or script-shaped
 * text, a hundred vaults, inputs that are not vault ids, and keys on other layouts.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { InputError } from "@notorious/commands";
import { commandKey, mainMenuEntries, type MainMenuState } from "../src/mainMenu.ts";
import type { MenuEntry } from "../src/overlays.tsx";
import type { NavActions } from "../src/navigation.ts";
import { newWindowChoice } from "../src/newWindow.ts";
import { navKeyFor, type NavPress } from "../src/keyboard/navKeys.ts";
import { runNavCommand } from "../src/paletteSources.ts";
import type { VaultRecord } from "../src/types.ts";
import { keyBoard } from "./keyboardHelpers.ts";
import "./aiAgentStandIns.ts";
import { PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins } from "../src/pagePlugins.ts";

/**
 * The menu for `state`, recording what each row asks for.
 */
function menuFor(state: MainMenuState) {
  const done: string[] = [];
  const menu = mainMenuEntries(state, {
    run: (command) => done.push(command),
    settings: (section) => done.push(`settings ${section}`),
    navigate: (command, input) =>
      done.push(input === undefined ? command : `${command} ${input.vault}`),
    manageVaults: () => done.push("manage vaults"),
    preference: (name, value) => done.push(`preference ${name} ${value}`),
    exit: () => done.push("exit"),
  });
  const labels = (rows: readonly MenuEntry[] | undefined) =>
    (rows ?? []).filter((row) => row.separator !== true).map((row) => row.label);
  const submenu = (label: string) => menu.find((row) => row.label === label)?.items;
  const press = (menuLabel: string, row: string) =>
    submenu(menuLabel)?.find((item) => item.label === row)?.run?.();
  return { menu, done, labels, submenu, press };
}

const HOME: MainMenuState = { vault: true, board: false, gridVisible: true, minimapVisible: true };
const BOARD: MainMenuState = { ...HOME, board: true };

Deno.test("main menu: with no vault, File holds New vault, Open vault, Settings and Exit", () => {
  const { menu, labels, submenu, press, done } = menuFor({ ...HOME, vault: false });
  assertEquals(menu.map((row) => row.label), [
    "File",
    "Preferences",
    "Accessibility",
    "Agents",
    "Window",
    "Help",
  ]);
  assertEquals(labels(submenu("File")), ["New vault…", "Open vault…", "Settings", "Exit"]);
  assertEquals(labels(submenu("Help")), ["Keyboard shortcuts", "About Notorious"]);
  // A closed vault still makes or opens one: the launcher's two ways in, from the menu.
  press("File", "New vault…");
  press("File", "Open vault…");
  assertEquals(done, ["app.nav.new_vault", "app.nav.open_vault"]);
});

Deno.test("main menu: on Home a vault adds New board, New project and Manage vaults", () => {
  const { menu, labels, submenu, press, done } = menuFor(HOME);
  // Home has no board's menus, and File has the vault's rows above Settings and Exit.
  assertEquals(menu.map((row) => row.label), [
    "File",
    "Preferences",
    "Accessibility",
    "Agents",
    "Window",
    "Help",
  ]);
  assertEquals(labels(submenu("File")), [
    "New board",
    "New project",
    "New vault…",
    "Open vault…",
    "Manage vaults",
    "Settings",
    "Exit",
  ]);
  // Each row asks for its own thing: the navigation rows by their command's name.
  press("File", "New board");
  press("File", "New project");
  press("File", "New vault…");
  press("File", "Open vault…");
  press("File", "Manage vaults");
  press("File", "Settings");
  press("File", "Exit");
  press("Agents", "Agents and models");
  press("Help", "Keyboard shortcuts");
  press("Help", "About Notorious");
  assertEquals(done, [
    "app.nav.new_board",
    "app.nav.new_project",
    "app.nav.new_vault",
    "app.nav.open_vault",
    "manage vaults",
    "settings general",
    "exit",
    "settings agents",
    "settings keyboard",
    "settings about",
  ]);
});

Deno.test("main menu: on a board, Import, Export, Edit and View run the board's commands", () => {
  const { menu, labels, submenu, press, done } = menuFor({ ...BOARD, gridVisible: false });
  // A board adds Edit and View, and Import and Export to File.
  assertEquals(menu.map((row) => row.label), [
    "File",
    "Edit",
    "View",
    "Preferences",
    "Accessibility",
    "Agents",
    "Window",
    "Help",
  ]);
  assertEquals(labels(submenu("File")), [
    "New board",
    "New project",
    "New vault…",
    "Open vault…",
    "Manage vaults",
    "Import…",
    "Import an exported folder…",
    "Export board…",
    "Settings",
    "Exit",
  ]);
  // Each row runs its command through the board's runner, in the order pressed.
  for (const row of ["Undo", "Redo", "Paste", "Paste in place", "Select all"]) {
    press("Edit", row);
  }
  for (
    const row of [
      "Zoom in",
      "Zoom out",
      "Zoom to fit",
      "Grid",
      "Snap to grid",
      "Minimap",
      "Layers",
      "Comments",
      "Comments panel",
      "Activity",
      "History",
    ]
  ) {
    press("View", row);
  }
  press("File", "Import…");
  press("File", "Import an exported folder…");
  press("File", "Export board…");
  assertEquals(done, [
    "board.history.undo",
    "board.history.redo",
    "app.board.paste",
    "app.board.paste_in_place",
    "board.selection.all",
    "app.view.zoom_in",
    "app.view.zoom_out",
    "app.view.fit",
    "app.view.grid",
    "app.view.snap_to_grid",
    "app.view.minimap",
    "app.layers.toggle",
    "app.comments.toggle",
    "app.comments.panel",
    "app.activity.toggle",
    "app.history.toggle",
    "app.import.open",
    "app.import.folder",
    "app.export.open",
  ]);
  // Grid and Minimap are checked as they show.
  const view = submenu("View") ?? [];
  assertEquals(view.find((row) => row.label === "Grid")?.checked, false);
  assertEquals(view.find((row) => row.label === "Minimap")?.checked, true);
  assertEquals(view.find((row) => row.label === "Layers")?.checked, false, "closed when absent");
  assertEquals(view.find((row) => row.label === "Activity")?.checked, false);
  const recording = menuFor({ ...BOARD, sidePanel: "history" }).submenu("View") ?? [];
  assertEquals(recording.find((row) => row.label === "History")?.checked, true);
  assertEquals(recording.find((row) => row.label === "Activity")?.checked, false);
  const layered = menuFor({ ...BOARD, layersOpen: true }).submenu("View") ?? [];
  assertEquals(layered.find((row) => row.label === "Layers")?.checked, true);
  // Comments are shown unless hidden; their panel is closed unless open (#209).
  assertEquals(view.find((row) => row.label === "Comments")?.checked, true);
  assertEquals(
    view.find((row) => row.label === "Comments panel")?.checked,
    false,
  );
  const hidden = menuFor({ ...BOARD, commentsShown: false, commentsPanelOpen: true })
    .submenu("View") ?? [];
  assertEquals(hidden.find((row) => row.label === "Comments")?.checked, false);
  assertEquals(
    hidden.find((row) => row.label === "Comments panel")?.checked,
    true,
  );
  assertEquals(view.find((row) => row.label === "Snap to grid")?.checked, false, "off when absent");
  const snapping = menuFor({ ...BOARD, snapToGrid: true }).submenu("View") ?? [];
  assertEquals(snapping.find((row) => row.label === "Snap to grid")?.checked, true);
});

Deno.test("main menu: each row shows the key its command runs on, and only that", () => {
  const { submenu } = menuFor(BOARD);
  const key = (menuLabel: string, row: string) =>
    submenu(menuLabel)?.find((item) => item.label === row)?.kbd;
  assertEquals(key("Edit", "Undo"), commandKey("board.history.undo"));
  assert(key("Edit", "Undo")?.includes("Z"));
  assertEquals(key("File", "Export board…"), commandKey("app.export.open"));
  // Import has no key, so its row shows none.
  assertEquals(key("File", "Import…"), undefined);
  // New board and New project show the navigation keys bound on every screen (#1213).
  assertEquals(key("File", "New board"), commandKey("app.nav.new_board"));
  assertEquals(key("File", "New board"), "Ctrl T");
  assertEquals(key("File", "New project"), commandKey("app.nav.new_project"));
  assertEquals(key("File", "New project"), "Ctrl Shift P");
  // New vault and Open vault have no key of their own, and show none (#1380).
  assertEquals(key("File", "New vault…"), undefined);
  assertEquals(key("File", "Open vault…"), undefined);
  assertEquals(key("Window", "New window"), commandKey("app.nav.new_window"));
  assertEquals(key("Window", "New window"), "Ctrl Shift N");
});

Deno.test("main menu: with no vault there is no New board or New project to run", () => {
  const { submenu } = menuFor({ ...HOME, vault: false });
  const rows = (submenu("File") ?? []).map((row) => row.label);
  assert(!rows.includes("New board"));
  assert(!rows.includes("New project"));
});

Deno.test("main menu: New board and New project run their commands once per press", () => {
  // Pressing a row twice asks twice; nothing is remembered or batched between presses.
  const { press, done } = menuFor(BOARD);
  press("File", "New project");
  press("File", "New project");
  press("File", "New board");
  assertEquals(done, ["app.nav.new_project", "app.nav.new_project", "app.nav.new_board"]);
});

Deno.test("commandKey: an unknown or hostile name has no key", () => {
  for (const name of ["", "app.nothing", "board.history.undo ", ...PROTOTYPE_WORDS]) {
    assertEquals(commandKey(name), undefined, name);
  }
});

/**
 * Navigation actions that record what each one was asked for.
 */
function recordingNav(): { nav: NavActions; asked: string[] } {
  const asked: string[] = [];
  const nav: NavActions = {
    go: (level) => void asked.push(`go ${level}`),
    switch: (kind, id) => {
      asked.push(`switch ${kind} ${id}`);
      return Promise.resolve();
    },
    open: () => void asked.push("open"),
    panel: (open) => void asked.push(`panel ${open ?? "toggle"}`),
    newBoard: () => {
      asked.push("new board");
      return Promise.resolve();
    },
    newProject: () => void asked.push("new project"),
    newVault: () => void asked.push("new vault"),
    openVault: () => void asked.push("open vault"),
    newWindow: (vault) => {
      asked.push(`new window ${vault ?? "-"}`);
      return Promise.resolve();
    },
  };
  return { nav, asked };
}

Deno.test("runNavCommand: the menu's and the palette's commands do what their keys do", () => {
  const { nav, asked } = recordingNav();
  runNavCommand("app.nav.new_board", nav);
  runNavCommand("app.nav.new_project", nav);
  runNavCommand("app.nav.open", nav);
  assertEquals(asked, ["new board", "new project", "open"]);
});

Deno.test("runNavCommand: an unknown, look-alike or hostile name does nothing", () => {
  const { nav, asked } = recordingNav();
  const names = [
    "",
    "app.nav.new_board ",
    "APP.NAV.NEW_BOARD",
    "app.nav.new‐board",
    "app․nav.new_project",
    "app.nav.go",
    "<script>app.nav.new_board</script>",
    "x".repeat(100_000),
    ...PROTOTYPE_WORDS,
  ];
  for (const name of names) runNavCommand(name, nav);
  assertEquals(asked, []);
});

const ONE = "01J0000000000000000000000A";
const TWO = "01J0000000000000000000000B";
const THREE = "01J0000000000000000000000C";

/**
 * A vault on the recent list.
 */
function listed(id: string, name: string, status: VaultRecord["status"] = null): VaultRecord {
  return { id, name, path: `C:\\Vaults\\${name}`, lastOpened: "2026-11-01T09:00:00.000Z", status };
}

/**
 * The app showing vault ONE, with `recent` on the list and the host's window state.
 */
function shown(
  recent: readonly VaultRecord[],
  windows: { canOpen: boolean; elsewhere: readonly string[] } | undefined,
) {
  return {
    vault: { id: ONE, name: "Research", path: "C:\\Vaults\\Research" },
    recent,
    ...(windows === undefined ? {} : { windows }),
  };
}

/**
 * A vault id of the recent list's form, numbered.
 */
const numbered = (index: number) => `01J00000000000000000000${String(index).padStart(3, "0")}`;

Deno.test("main menu: Window's New window shows the newest vault no window shows, with its key", () => {
  const recent = [listed(ONE, "Research"), listed(TWO, "Personal"), listed(THREE, "Archive")];
  const newWindow = newWindowChoice(shown(recent, { canOpen: true, elsewhere: [] }));
  const { labels, submenu, press, done } = menuFor({ ...HOME, newWindow });
  assertEquals(labels(submenu("Window")), ["New window", "Open in new window"]);
  const row = submenu("Window")?.[0];
  assertEquals(row?.kbd, "Ctrl Shift N");
  assertEquals(row?.disabled, undefined);
  // The vault on screen here is never offered: a vault shows in one window (ADR-0271).
  const others = submenu("Window")?.[1]?.items ?? [];
  assertEquals(labels(others), ["Personal", "Archive"]);
  press("Window", "New window");
  others.forEach((vault) => vault.run?.());
  assertEquals(done, [
    "app.nav.new_window",
    `app.nav.new_window ${TWO}`,
    `app.nav.new_window ${THREE}`,
  ]);
});

Deno.test("main menu: New window is dimmed with the reason where no vault can open", () => {
  const recent = [
    listed(ONE, "Research"),
    listed(TWO, "Personal"),
    listed(THREE, "Gone", "missing"),
  ];
  const busy = "Another window can't open right now.";
  const allOpen = "Every vault on your list is already open.";
  const cases: [MainMenuState["newWindow"], string][] = [
    [undefined, busy],
    [newWindowChoice(shown(recent, undefined)), busy],
    [newWindowChoice(shown(recent, { canOpen: false, elsewhere: [] })), busy],
    // Personal is in another window and Gone's folder is missing, so nothing is left to show.
    [
      newWindowChoice(shown(recent, { canOpen: true, elsewhere: [TWO] })),
      "The other vaults on your list can't be opened right now.",
    ],
    [newWindowChoice(shown(recent, { canOpen: true, elsewhere: [TWO, THREE] })), allOpen],
    [newWindowChoice(shown([listed(ONE, "Research")], { canOpen: true, elsewhere: [] })), allOpen],
  ];
  for (const [newWindow, reason] of cases) {
    const { labels, submenu, done } = menuFor({ ...HOME, newWindow });
    assertEquals(labels(submenu("Window")), ["New window"], reason);
    const row = submenu("Window")?.[0];
    assertEquals(row?.disabled, true);
    assertEquals(row?.description, reason);
    assertEquals(row?.kbd, "Ctrl Shift N", "a dimmed row still shows its key");
    assertEquals(row?.run, undefined, "a dimmed row runs nothing");
    assertEquals(done, []);
  }
});

Deno.test("main menu: with no vault open, Window still shows a listed vault in its own window", () => {
  const recent = [listed(ONE, "Research"), listed(TWO, "Personal")];
  const newWindow = newWindowChoice({
    vault: null,
    recent,
    windows: { canOpen: true, elsewhere: [] },
  });
  const { labels, submenu, press, done } = menuFor({ ...HOME, vault: false, newWindow });
  assertEquals(labels(submenu("Window")?.[1]?.items), ["Research", "Personal"]);
  press("Window", "New window");
  assertEquals(done, ["app.nav.new_window"]);
});

Deno.test("main menu: hostile vault names stay plain labels, and a hundred vaults list eight", async () => {
  const names = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    "<img src=x onerror=alert(1)>",
    "Res\u0435arch",
  ];
  await expectPrototypeUntouched(() => {
    const recent = names.map((name, index) => listed(numbered(index), name));
    const newWindow = newWindowChoice(shown(recent, { canOpen: true, elsewhere: [] }));
    const { submenu } = menuFor({ ...HOME, newWindow });
    const rows = submenu("Window")?.[1]?.items ?? [];
    assertEquals(rows.map((row) => row.label), names.slice(0, 8));
  });
  const many = Array.from({ length: 100 }, (_, index) => listed(numbered(index), `Vault ${index}`));
  const newWindow = newWindowChoice(shown(many, { canOpen: true, elsewhere: [] }));
  const { submenu } = menuFor({ ...HOME, newWindow });
  assertEquals(submenu("Window")?.[1]?.items?.length, 8);
});

Deno.test("main menu: no Ask an agent or Thread row remains, with or without a model; the chat has its own entries", () => {
  const board = menuFor(BOARD);
  assertEquals(board.labels(board.submenu("Agents")), ["Agents and models"]);
  assert(!board.labels(board.submenu("View")).includes("Thread"));
  const home = menuFor(HOME);
  assertEquals(home.labels(home.submenu("Agents")), ["Agents and models"]);
});

/**
 * A Ctrl+Shift press on a key, as the webview reports it on some layout.
 */
function shifted(key: string, code: string): NavPress {
  return {
    key,
    code,
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: true,
    defaultPrevented: false,
    isComposing: false,
  };
}

Deno.test("main menu: New window's Ctrl+Shift+N is the N key on every layout", () => {
  // US and AZERTY type N there; Cyrillic types the letter Te and Greek a capital nu.
  const layouts = [["N", "KeyN"], ["n", "KeyN"], ["\u0422", "KeyN"], ["\u039D", "KeyN"]];
  for (const [key = "", code = ""] of layouts) {
    assertEquals(navKeyFor(shifted(key, code), "board"), "new-window", key);
  }
  // Dvorak's N sits where QWERTY's L is: the letter typed wins, as the board's keys read it.
  assertEquals(navKeyFor(shifted("N", "KeyL"), "board"), "new-window");
  assertEquals(navKeyFor(shifted("L", "KeyN"), "board"), null);
  // Cmd+Shift+N on a Mac; Alt and AltGr keep their characters; Ctrl+N alone is not it.
  const mac = { ...shifted("N", "KeyN"), ctrlKey: false, metaKey: true };
  assertEquals(navKeyFor(mac, "board"), "new-window");
  assertEquals(navKeyFor({ ...shifted("N", "KeyN"), altKey: true }, "board"), null);
  assertEquals(navKeyFor({ ...shifted("N", "KeyN"), shiftKey: false }, "board"), null);
  // On a board the dispatcher reads the same press and runs the registered command.
  for (const [key = "", code = ""] of [["N", "KeyN"], ["\u0422", "KeyN"]]) {
    const board = keyBoard();
    assertEquals(board.press(key, { code, ctrlKey: true, shiftKey: true }), "handled", key);
    assertEquals(board.log, ["new window -"], key);
  }
});

Deno.test("runNavCommand: New vault, Open vault and New window run their navigation", () => {
  const { nav, asked } = recordingNav();
  runNavCommand("app.nav.new_vault", nav);
  runNavCommand("app.nav.open_vault", nav);
  runNavCommand("app.nav.new_window", nav);
  runNavCommand("app.nav.new_window", nav, { vault: TWO });
  assertEquals(asked, ["new vault", "open vault", "new window -", `new window ${TWO}`]);
});

Deno.test("runNavCommand: New window's input that is not a vault id is refused, and nothing runs", () => {
  const { nav, asked } = recordingNav();
  const inputs: unknown[] = [
    { vault: "" },
    { vault: "../vault" },
    { vault: `${TWO} ` },
    { vault: TWO.toLowerCase() },
    { vault: 7 },
    { vault: TWO, extra: true },
    null,
    [],
    "vault",
    ...PROTOTYPE_WORDS.map((word) => ({ vault: word })),
  ];
  for (const input of inputs) {
    const label = JSON.stringify(input);
    assertThrows(
      () => runNavCommand("app.nav.new_window", nav, input),
      InputError,
      undefined,
      label,
    );
  }
  assertEquals(asked, []);
});

Deno.test("main menu: View and Agents leave out the rows of plugins that are off, and bring them back (#1546)", () => {
  const core = ["canvas", "notes", "links", "search", "markdownExport", "vault", "agents"];
  const view = (on: readonly string[]) => ({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, core.includes(id) || on.includes(id)])),
    pinned: [],
  });
  try {
    applyPagePlugins(view([]));
    const off = menuFor(BOARD);
    assertEquals(labels(off, "View").filter((label) => HIDDEN_VIEW_ROWS.includes(label)), []);
    assertEquals(off.labels(off.submenu("Agents")), ["Agents and models"]);
    assert(labels(off, "View").includes("Minimap") && labels(off, "View").includes("Activity"));
    applyPagePlugins(view(["layers", "frames", "history"]));
    const on = labels(menuFor(BOARD), "View");
    for (const row of ["Layers", "Frames", "History"]) assert(on.includes(row), row);
    assertEquals(on.filter((label) => ["Comments", "Comments panel"].includes(label)), []);
  } finally {
    applyPagePlugins(undefined);
  }
});

/**
 * The rows of View a plugin owns: Layers, the comments' two, Frames, Present frames and History.
 */
const HIDDEN_VIEW_ROWS = [
  "Layers",
  "Comments",
  "Comments panel",
  "Frames",
  "Present frames",
  "History",
];

/**
 * The labels of the `menu` row of a built menu.
 */
function labels(built: ReturnType<typeof menuFor>, menu: string): string[] {
  return built.labels(built.submenu(menu));
}

Deno.test("main menu: Preferences keeps the wheel, smart guides and single keys, each as the device has them", () => {
  const { labels, submenu, press, done } = menuFor(HOME);
  assertEquals(labels(submenu("Preferences")), [
    "Scroll wheel",
    "Smart guides",
    "Single-key shortcuts",
  ]);
  // Smart guides and single keys are on by default, so a press switches them off.
  press("Preferences", "Smart guides");
  press("Preferences", "Single-key shortcuts");
  assertEquals(done, ["preference alignment off", "preference singleKeys off"]);
  const guides = submenu("Preferences")?.find((row) => row.label === "Smart guides");
  assertEquals(guides?.checked, true);
  // The wheel's choices are radios, the default checked, and a choice keeps its name.
  const wheel = submenu("Preferences")?.find((row) => row.label === "Scroll wheel")?.items ?? [];
  assertEquals(wheel.map((row) => [row.label, row.type, row.checked]), [
    ["Pans the board", "radio", true],
    ["Zooms the board", "radio", false],
  ]);
  wheel[1]?.run?.();
  assertEquals(done.at(-1), "preference wheel zooms");
});

Deno.test("main menu: Preferences and Accessibility read what the device kept, and a switch flips it back", () => {
  // A device that zooms with the wheel and has turned guides, single keys and motion the other way.
  const kept: MainMenuState = {
    ...HOME,
    wheel: "zooms",
    guides: false,
    singleKeys: false,
    motion: "on",
  };
  const { submenu, press, done } = menuFor(kept);
  const checked = (menu: string, label: string) =>
    submenu(menu)?.find((row) => row.label === label)?.checked;
  assertEquals(checked("Preferences", "Smart guides"), false);
  assertEquals(checked("Preferences", "Single-key shortcuts"), false);
  press("Preferences", "Smart guides");
  press("Preferences", "Single-key shortcuts");
  assertEquals(done, ["preference alignment on", "preference singleKeys on"]);
  const wheel = submenu("Preferences")?.find((row) => row.label === "Scroll wheel")?.items ?? [];
  assertEquals(wheel.map((row) => row.checked), [false, true]);
  const motion = submenu("Accessibility")?.find((row) => row.label === "Reduce motion")?.items ??
    [];
  assertEquals(motion.map((row) => [row.label, row.checked]), [
    ["Match system", false],
    ["On", true],
    ["Off", false],
  ]);
});

Deno.test("main menu: Accessibility offers Reduce motion, the two switches and the shortcuts, which open Settings, Keyboard", () => {
  const { labels, submenu, press, done } = menuFor(HOME);
  assertEquals(labels(submenu("Accessibility")), [
    "Reduce motion",
    "More contrast",
    "Precise selection",
    "Keyboard shortcuts",
  ]);
  press("Accessibility", "Keyboard shortcuts");
  assertEquals(done, ["settings keyboard"]);
  // Each motion choice keeps its own name, whatever the state before.
  const motion = submenu("Accessibility")?.find((row) => row.label === "Reduce motion")?.items ??
    [];
  for (const row of motion) row.run?.();
  assertEquals(done.slice(1), [
    "preference motion system",
    "preference motion on",
    "preference motion off",
  ]);
});

Deno.test("main menu: a preference the device kept as nothing known reads as its default", () => {
  // A state built from an older core or a kept value that is no choice: pans, guides, keys, system.
  const odd: MainMenuState = { ...HOME };
  const { submenu } = menuFor(odd);
  const wheel = submenu("Preferences")?.find((row) => row.label === "Scroll wheel")?.items ?? [];
  assertEquals(wheel.map((row) => row.checked), [true, false]);
  const motion = submenu("Accessibility")?.find((row) => row.label === "Reduce motion")?.items ??
    [];
  assertEquals(motion.map((row) => row.checked), [true, false, false]);
});

Deno.test("main menu: the settings are switch rows and the panels stay checked rows (#1734, open question 33)", () => {
  const { submenu } = menuFor(BOARD);
  const typeOf = (menu: string, label: string) =>
    submenu(menu)?.find((row) => row.label === label)?.type;
  // A setting is a switch, which keeps the menu open so several can be flipped in a row.
  for (
    const [menu, label] of [
      ["Preferences", "Smart guides"],
      ["Preferences", "Single-key shortcuts"],
      ["Accessibility", "More contrast"],
      ["Accessibility", "Precise selection"],
      ["View", "Snap to grid"],
      ["View", "Minimap"],
      ["View", "Comments"],
    ] as const
  ) assertEquals(typeOf(menu, label), "switch", `${menu}: ${label}`);
  // A panel opens something, so its row is a checked row that closes the menu, as before.
  for (const label of ["Layers", "Comments panel", "Frames", "Activity", "History"]) {
    assertEquals(typeOf("View", label) === "switch", false, label);
  }
  // A choice among several stays a radio row.
  const wheel = submenu("Preferences")?.find((row) => row.label === "Scroll wheel")?.items ?? [];
  assert(wheel.every((row) => row.type === "radio"), "the wheel's choices are radios");
});

Deno.test("main menu: a switch row says its state and runs its own command once per press", () => {
  const { submenu, press, done } = menuFor({ ...BOARD, snapToGrid: true, minimapVisible: false });
  const states = ["Snap to grid", "Minimap"].map((label) =>
    submenu("View")?.find((row) => row.label === label)?.checked
  );
  assertEquals(states, [true, false]);
  press("View", "Snap to grid");
  press("View", "Minimap");
  press("View", "Minimap");
  assertEquals(done, [
    "app.view.snap_to_grid",
    "app.view.minimap",
    "app.view.minimap",
  ]);
});

Deno.test("main menu: a switch row says the state the kit's Switch was flipped to, whatever the rows were drawn with", () => {
  const { submenu, done } = menuFor(HOME);
  const guides = submenu("Preferences")?.find((row) => row.label === "Smart guides");
  // Drawn on, flipped off, then on again, with the rows never redrawn between.
  guides?.run?.(false);
  guides?.run?.(true);
  guides?.run?.(false);
  assertEquals(done, [
    "preference alignment off",
    "preference alignment on",
    "preference alignment off",
  ]);
  const keys = submenu("Preferences")?.find((row) => row.label === "Single-key shortcuts");
  keys?.run?.(true);
  assertEquals(done.at(-1), "preference singleKeys on");
});

Deno.test("main menu: More contrast and Precise selection read what the device kept, off when it kept nothing, and flip it back (#2964, #2965)", () => {
  const off = menuFor(HOME);
  const state = (menu: ReturnType<typeof menuFor>, label: string) =>
    menu.submenu("Accessibility")?.find((row) => row.label === label)?.checked;
  assertEquals([state(off, "More contrast"), state(off, "Precise selection")], [false, false]);
  off.press("Accessibility", "More contrast");
  off.press("Accessibility", "Precise selection");
  assertEquals(off.done, ["preference contrast on", "preference precise on"]);
  // A device that kept both on shows both on, and a press switches each off.
  const on = menuFor({ ...HOME, contrast: true, precise: true });
  assertEquals([state(on, "More contrast"), state(on, "Precise selection")], [true, true]);
  on.press("Accessibility", "More contrast");
  on.press("Accessibility", "Precise selection");
  assertEquals(on.done, ["preference contrast off", "preference precise off"]);
});

Deno.test("main menu: the two switches say the state the kit's Switch was flipped to, never the one drawn", () => {
  const { submenu, done } = menuFor(HOME);
  const row = (label: string) => submenu("Accessibility")?.find((entry) => entry.label === label);
  row("More contrast")?.run?.(true);
  row("More contrast")?.run?.(false);
  row("Precise selection")?.run?.(true);
  assertEquals(done, [
    "preference contrast on",
    "preference contrast off",
    "preference precise on",
  ]);
});
