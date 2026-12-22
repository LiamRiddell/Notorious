/**
 * @module
 * The main menu, the Clover in the title bar (app-flows.md, "The main menu, with the flows'
 * additions"): Restart to update when one is ready, then File, Edit, View, Agents, Window and
 * Help. Each row runs a registered command or opens a place the app already has; a row whose
 * feature is not built yet is left out rather than shown disabled, and a row that cannot run now
 * is dimmed with the reason under it. Edit and View are the board's, so they show only on a
 * board, and run through the board's command runner like its keys. File's New board, New project,
 * New vault and Open vault, and Window's New window, run the navigation commands, which work on
 * every screen (#1213, #1380).
 */
import { chordLabel } from "@notorious/commands";
import { translate } from "./language.ts";
import { NEW_WINDOW_ROWS, type NewWindowChoice, newWindowReason } from "./newWindow.ts";
import type { MenuEntry } from "./overlays.tsx";
import type { SettingsSection } from "./settingsScreen.tsx";
import { APP_KEY_MAP } from "./keyboard/appKeys.ts";
import { pluginEditMenuEntries, pluginMainMenuViews } from "./plugins/pageComposition.ts";
import { commandIsShown, featureChoiceIsOn } from "./blocks/pluginRows.ts";

/**
 * What the menu depends on.
 */
export interface MainMenuState {
  /**
   * A vault is open, so File's vault rows apply.
   */
  readonly vault: boolean;
  /**
   * A board is on screen, so Edit, View, Import and Export apply.
   */
  readonly board: boolean;
  readonly gridVisible: boolean;
  readonly minimapVisible: boolean;
  /**
   * Whether the Layers panel is open (#140); closed when absent.
   */
  readonly layersOpen?: boolean;
  /**
   * Whether the comment pins are drawn (#209); shown when absent.
   */
  readonly commentsShown?: boolean;
  /**
   * Whether the Comments panel is open (#209); closed when absent.
   */
  readonly commentsPanelOpen?: boolean;
  /**
   * Whether the Frames panel is open (#104); closed when absent.
   */
  readonly framesOpen?: boolean;
  /**
   * Which view the board's side panel shows (#453); closed when absent.
   */
  readonly sidePanel?: "activity" | "history" | null;
  /**
   * Whether moved blocks snap to the grid; off when absent.
   */
  readonly snapToGrid?: boolean;
  /**
   * What Window's New window can show (#1380, `newWindowChoice`); no window can open when absent.
   */
  readonly newWindow?: NewWindowChoice;
  /**
   * What this device's preferences say (#1734): what a mouse wheel does, whether blocks line up
   * with guides, whether keys without Ctrl or Alt run board shortcuts, and whether motion is
   * reduced; each as its default when absent.
   */
  readonly wheel?: "pans" | "zooms";
  readonly guides?: boolean;
  readonly singleKeys?: boolean;
  readonly motion?: "system" | "on" | "off";
  /**
   * Whether More contrast and Precise selection are on (#2964, #2965); off when absent.
   */
  readonly contrast?: boolean;
  readonly precise?: boolean;
}

/**
 * The navigation commands File's and Window's rows run: a new board in the current project, a new
 * project, a new vault, another vault opened here, and a vault in a window of its own.
 */
export type MenuNavCommand =
  | "app.nav.new_board"
  | "app.nav.new_project"
  | "app.nav.new_vault"
  | "app.nav.open_vault"
  | "app.nav.new_window";

/**
 * What the menu's rows do.
 */
export interface MainMenuActions {
  /**
   * Runs a registered board command, as its key would.
   */
  readonly run: (command: string, input?: Record<string, unknown>) => void;
  readonly settings: (section: SettingsSection) => void;
  /**
   * Runs a navigation command on any screen, as its key does (ADR-0278); New window's rows name
   * the vault they show.
   */
  readonly navigate: (command: MenuNavCommand, input?: { readonly vault: string }) => void;
  readonly manageVaults: () => void;
  /**
   * Keeps one of this device's preferences, as `app.preference.set` does (#1734).
   */
  readonly preference: (name: string, value: string) => void;
  /**
   * Quits, asking first when quitting would lose changes or stop an agent.
   */
  readonly exit: () => void;
}

/**
 * The first key bound to `command` in the app's key map, as the kit's key caps read it.
 */
export function commandKey(command: string): string | undefined {
  const bound = APP_KEY_MAP.all().find((binding) => binding.command === command);
  return bound === undefined ? undefined : chordLabel(bound.chord);
}

/**
 * A row that runs a board command, with the command's key when it has one.
 */
function commandRow(
  label: string,
  command: string,
  actions: MainMenuActions,
  extra: Partial<MenuEntry> = {},
): MenuEntry {
  const kbd = commandKey(command);
  return {
    label,
    ...(kbd === undefined ? {} : { kbd }),
    ...extra,
    run: () => actions.run(command),
  };
}

/**
 * A row that runs a navigation command, with the command's key.
 */
function navRow(
  label: string,
  command: MenuNavCommand,
  icon: string,
  actions: MainMenuActions,
): MenuEntry {
  const kbd = commandKey(command);
  return {
    label,
    icon,
    ...(kbd === undefined ? {} : { kbd }),
    run: () => actions.navigate(command),
  };
}

/**
 * File: making and opening things, Settings and Exit.
 */
function fileMenu(state: MainMenuState, actions: MainMenuActions): MenuEntry {
  // Import and Export are the board shown's; New board, New project and Manage vaults need a
  // vault; New vault and Open vault are always there, as the launcher's two ways in are.
  const board = state.board
    ? [
      commandRow(translate("mainMenu.import"), "app.import.open", actions, { icon: "upload" }),
      commandRow(translate("mainMenu.importFolder"), "app.import.folder", actions, {
        icon: "folder-open",
      }),
      commandRow(translate("mainMenu.exportBoard"), "app.export.open", actions, {
        icon: "download",
      }),
    ]
    : [];
  const inVault = state.vault
    ? [
      navRow(translate("mainMenu.newBoard"), "app.nav.new_board", "plus", actions),
      navRow(translate("mainMenu.newProject"), "app.nav.new_project", "folder-plus", actions),
    ]
    : [];
  const vaults = [
    navRow(translate("mainMenu.newVault"), "app.nav.new_vault", "square-plus", actions),
    navRow(translate("mainMenu.openVault"), "app.nav.open_vault", "folder", actions),
    ...(state.vault
      ? [{
        label: translate("mainMenu.manageVaults"),
        icon: "folder-open",
        run: actions.manageVaults,
      }]
      : []),
  ];
  const middle = [...inVault, ...vaults, ...board];
  // Settings and Exit are always there, each after a rule.
  return {
    label: translate("mainMenu.file"),
    items: [
      ...middle,
      { label: "", separator: true },
      {
        label: translate("mainMenu.settings"),
        icon: "settings",
        kbd: "Ctrl ,",
        run: () => actions.settings("general"),
      },
      { label: "", separator: true },
      { label: translate("mainMenu.exit"), icon: "power", run: actions.exit },
    ],
  };
}

/**
 * Edit, on a board: undo and redo, the selection's clipboard and select all, and the plugins' rows.
 */
function editMenu(actions: MainMenuActions): MenuEntry {
  return {
    label: translate("boardMenu.edit"),
    items: [
      commandRow(translate("boardMenu.edit.undo"), "board.history.undo", actions, {
        icon: "undo-2",
      }),
      commandRow(translate("boardMenu.edit.redo"), "board.history.redo", actions, {
        icon: "redo-2",
      }),
      { label: "", separator: true },
      commandRow(translate("boardMenu.edit.paste"), "app.board.paste", actions),
      commandRow(translate("mainMenu.pasteInPlace"), "app.board.paste_in_place", actions),
      commandRow(translate("boardMenu.edit.selectAll"), "board.selection.all", actions),
      // Select inverse keeps its key; its row is held back for the alpha (ADR-0421).
      ...(featureChoiceIsOn("row", "edit.select-inverse")
        ? [commandRow(translate("boardMenu.edit.selectInverse"), "board.selection.invert", actions)]
        : []),
      ...pluginRows(actions),
    ],
  };
}

/**
 * The rows the plugins that are on add to Edit (ADR-0364), such as the voting plugin's Dot vote,
 * after a rule; none, and no rule, when no plugin adds one.
 */
function pluginRows(actions: MainMenuActions): MenuEntry[] {
  const rows = pluginEditMenuEntries(actions.run);
  return rows.length === 0 ? [] : [{ label: "", separator: true }, ...rows];
}

/**
 * View, on a board: the zoom, whether the grid, the minimap and the Layers and Frames panels
 * show, Snap to grid, as the board menu's View has them (#148, #140, #104), and Highlight tags (#987).
 */
function viewMenu(state: MainMenuState, actions: MainMenuActions): MenuEntry {
  // The zoom rows, then the switches and panels, each checked as the board shows it now.
  return {
    label: translate("boardMenu.view"),
    items: [
      commandRow(translate("boardMenu.view.zoomIn"), "app.view.zoom_in", actions),
      commandRow(translate("boardMenu.view.zoomOut"), "app.view.zoom_out", actions),
      commandRow(translate("boardMenu.view.zoomToFit"), "app.view.fit", actions),
      { label: "", separator: true },
      commandRow(translate("boardMenu.view.grid"), "app.view.grid", actions, {
        checked: state.gridVisible,
      }),
      {
        label: translate("boardMenu.edit.snapToGrid"),
        type: "switch",
        checked: state.snapToGrid === true,
        run: (on) => actions.run("app.view.snap_to_grid", { on: on ?? state.snapToGrid !== true }),
      },
      ...panelRows(state, actions),
      // The composed plugins' rows that are on, such as the tags plugin's Highlight tags (#987).
      ...pluginMainMenuViews(actions.run),
    ],
  };
}

/**
 * View's switches and panels, each checked as the board shows it now.
 */
function panelRows(state: MainMenuState, actions: MainMenuActions): MenuEntry[] {
  // Each row is a command with its key; a row is checked while its panel or switch is on, and a
  // row of a plugin that is off is left out (#1546, ADR-0357).
  return [
    ...shownRow(translate("boardMenu.view.minimap"), "app.view.minimap", actions, {
      type: "switch",
      checked: state.minimapVisible,
    }),
    ...shownRow(translate("boardMenu.view.layers"), "app.layers.toggle", actions, {
      checked: state.layersOpen === true,
    }),
    ...shownRow(translate("boardMenu.view.comments"), "app.comments.toggle", actions, {
      type: "switch",
      checked: state.commentsShown !== false,
    }),
    ...shownRow(translate("boardMenu.view.commentsPanel"), "app.comments.panel", actions, {
      checked: state.commentsPanelOpen === true,
    }),
    ...shownRow(translate("boardMenu.view.frames"), "app.frames.toggle", actions, {
      checked: state.framesOpen === true,
    }),
    ...shownRow(translate("mainMenu.presentFrames"), "app.view.present", actions),
    ...shownRow(translate("mainMenu.activity"), "app.activity.toggle", actions, {
      checked: state.sidePanel === "activity",
    }),
    ...shownRow(translate("boardMenu.board.history"), "app.history.toggle", actions, {
      checked: state.sidePanel === "history",
    }),
  ];
}

/**
 * The row of `commandRow` while its command may be offered, and none while the command is a
 * plugin's that is off, as the board menu leaves such a row out (`pluginRows.ts`).
 */
function shownRow(
  label: string,
  command: string,
  actions: MainMenuActions,
  extra: Partial<MenuEntry> = {},
): MenuEntry[] {
  return commandIsShown(command) ? [commandRow(label, command, actions, extra)] : [];
}

/**
 * Window (#1380): New window, which shows the vault opened most recently that no window shows in a
 * window of its own, with its key, then Open in new window, each such vault by name. A vault shows
 * in one window at a time (ADR-0271), so neither opens the vault on screen here a second time;
 * where no vault can open, New window is dimmed with the reason under it and the list is left out.
 */
function windowMenu(state: MainMenuState, actions: MainMenuActions): MenuEntry {
  const choice = state.newWindow ?? { ready: false, reason: "unavailable" };
  const label = translate("mainMenu.newWindow");
  const newWindow = navRow(label, "app.nav.new_window", "app-window", actions);
  if (!choice.ready) {
    // A dimmed row runs nothing, and says why under its label.
    const kbd = commandKey("app.nav.new_window");
    const dimmed: MenuEntry = {
      label,
      icon: "app-window",
      ...(kbd === undefined ? {} : { kbd }),
      disabled: true,
      description: newWindowReason(choice.reason),
    };
    return { label: translate("mainMenu.window"), items: [dimmed] };
  }
  return {
    label: translate("mainMenu.window"),
    items: [
      newWindow,
      {
        label: translate("welcome.openInNewWindow"),
        icon: "arrow-up-right",
        items: choice.vaults.slice(0, NEW_WINDOW_ROWS).map((vault) => ({
          label: vault.name,
          icon: "folder",
          run: () => actions.navigate("app.nav.new_window", { vault: vault.id }),
        })),
      },
    ],
  };
}

/**
 * A radio row that keeps `value` as the preference `name` and is checked while it is the choice.
 */
function choiceRow(
  actions: MainMenuActions,
  name: string,
  value: string,
  label: string,
  chosen: boolean,
): MenuEntry {
  return {
    label,
    type: "radio",
    checked: chosen,
    run: () => actions.preference(name, value),
  };
}

/**
 * Preferences (#1734, design specification 4.20.1): what the scroll wheel does, smart guides and
 * single-key shortcuts, each as this device keeps it. Smart guides and Single-key shortcuts are
 * switch rows, which keep the menu open; flipping one keeps the opposite choice.
 */
function preferencesMenu(state: MainMenuState, actions: MainMenuActions): MenuEntry {
  // Each preference reads as its default until the core says otherwise: pans, on and on.
  const wheel = state.wheel ?? "pans";
  const guides = state.guides !== false;
  const keys = state.singleKeys !== false;
  return {
    label: translate("mainMenu.preferences"),
    items: [
      {
        label: translate("mainMenu.scrollWheel"),
        icon: "mouse-pointer-2",
        items: [
          choiceRow(actions, "wheel", "pans", translate("mainMenu.wheelPans"), wheel === "pans"),
          choiceRow(actions, "wheel", "zooms", translate("mainMenu.wheelZooms"), wheel === "zooms"),
        ],
      },
      {
        label: translate("mainMenu.smartGuides"),
        type: "switch",
        checked: guides,
        run: (on) => actions.preference("alignment", (on ?? !guides) ? "on" : "off"),
      },
      {
        label: translate("mainMenu.singleKeys"),
        type: "switch",
        checked: keys,
        run: (on) => actions.preference("singleKeys", (on ?? !keys) ? "on" : "off"),
      },
    ],
  };
}

/**
 * Accessibility (#1734): Reduce motion with Match system, On and Off, and the keyboard shortcuts
 * sheet. More contrast and Precise selection are switches over their own settings (#2964, #2965).
 */
function accessibilityMenu(state: MainMenuState, actions: MainMenuActions): MenuEntry {
  // Each setting reads as off or system until the core says otherwise; the two switches keep the
  // menu open and say the state the kit's Switch was flipped to.
  const motion = state.motion ?? "system";
  const contrast = state.contrast === true;
  const precise = state.precise === true;
  const motionRow = (value: "system" | "on" | "off", label: string) =>
    choiceRow(actions, "motion", value, label, motion === value);
  return {
    label: translate("mainMenu.accessibility"),
    items: [
      {
        label: translate("mainMenu.reduceMotion"),
        items: [
          motionRow("system", translate("mainMenu.motionSystem")),
          motionRow("on", translate("mainMenu.motionOn")),
          motionRow("off", translate("mainMenu.motionOff")),
        ],
      },
      {
        label: translate("mainMenu.moreContrast"),
        type: "switch",
        checked: contrast,
        run: (on) => actions.preference("contrast", (on ?? !contrast) ? "on" : "off"),
      },
      {
        label: translate("mainMenu.preciseSelection"),
        type: "switch",
        checked: precise,
        run: (on) => actions.preference("precise", (on ?? !precise) ? "on" : "off"),
      },
      {
        label: translate("boardMenu.help.keyboardShortcuts"),
        icon: "keyboard",
        run: () => actions.settings("keyboard"),
      },
    ],
  };
}

/**
 * The main menu's rows after the update rows.
 */
export function mainMenuEntries(state: MainMenuState, actions: MainMenuActions): MenuEntry[] {
  // File always; Edit and View only on a board; then Agents, Window and Help. Each word is read
  // from the catalog now, in the language shown, since the menu is built when it opens. Pause all
  // agents waits and is left out.
  return [
    fileMenu(state, actions),
    ...(state.board ? [editMenu(actions), viewMenu(state, actions)] : []),
    preferencesMenu(state, actions),
    accessibilityMenu(state, actions),
    {
      label: translate("mainMenu.agents"),
      items: [
        {
          label: translate("mainMenu.agentsAndModels"),
          icon: "assistant",
          run: () => actions.settings("agents"),
        },
      ],
    },
    windowMenu(state, actions),
    {
      label: translate("boardMenu.help"),
      items: [
        {
          label: translate("boardMenu.help.keyboardShortcuts"),
          icon: "keyboard",
          run: () => actions.settings("keyboard"),
        },
        {
          label: translate("mainMenu.about"),
          icon: "info",
          run: () => actions.settings("about"),
        },
      ],
    },
  ];
}
