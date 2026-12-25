/// <reference lib="dom" />
/**
 * @module
 * The board screen's whole chrome on the small board (ADR-0046, ADR-0076): the app's title bar in
 * its path layout above the board (the vault, the project and the board, the board menu behind
 * More), and over the board the kit's tool rail with Undo and Redo, who else is here and the zoom
 * card with the minimap, all drawn by the app's own parts from the board store. The title bar's
 * board menu runs its rows through the harness's command runner, as the app's runs them through
 * the board screen's; what it asks of the vault and the core is recorded in CHROME_ASKS.
 */
import { type ReactNode, useLayoutEffect, useMemo, useState } from "react";
import type { TreeKind } from "../../packages/app/tests/navFixtures.ts";
import { type BoardMenuDoers, useBoardMenu } from "../../packages/app/src/boardMenuWiring.ts";
import { PopupMenu } from "../../packages/app/src/overlays.tsx";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { AppTitleBar, followBarEnd } from "../../packages/app/src/titleBar.tsx";
import { BoardIslandContext } from "../../packages/app/src/boardIsland.tsx";
import type { PresenceEntry } from "../../packages/app/src/types.ts";
import { Nui } from "@notorious/ui/kit";
import { BoardHarness } from "./boardHarness/boardHarness.tsx";
import { ToastLayer } from "../../packages/app/src/toastLayer.tsx";
import { applyMoreContrast } from "../../packages/app/src/appearancePreferences.ts";
import { smallBoard } from "./fixtures/baseBoards.ts";

/**
 * The chrome story's arguments.
 */
export interface ChromeStoryArgs {
  /**
   * Whether others are on the board.
   */
  readonly peers: boolean;
  /**
   * How many others are on the board, in place of `peers` when set (#151): the first an agent,
   * the rest people, each with a pointer on the board (`storyPeople`).
   */
  readonly people?: number;
  /**
   * The board menu's submenus drawn open when it first opens, as its `open` path ("view/grid"),
   * or "" for none.
   */
  readonly menuPath: string;
  /**
   * The board a board link opened this one from, drawn as Back in the title bar (#418), or ""
   * for none.
   */
  readonly back?: string;
  /**
   * How the grid is drawn when the story opens (#149); dots when absent.
   */
  readonly grid?: "dots" | "lines" | "none";
  /**
   * The platform the keyboard shortcuts sheet writes its keys for (#185).
   */
  readonly platform?: "windows" | "macos";
  /**
   * The keys a person rebound, by shortcut row id, as chord text (#1736): those rows read
   * "Changed" in the sheet.
   */
  readonly rebound?: Readonly<Record<string, readonly string[]>>;
  /**
   * Whether the keyboard shortcuts sheet is open when the story opens.
   */
  readonly shortcuts?: boolean;
  /**
   * The contrast the board is drawn for (#230): Windows high contrast or more contrast, or the
   * page's own when absent.
   */
  readonly contrast?: "forced" | "more";
  /**
   * The vault the arrows' menus list: the mock-up's five projects, a thousand projects of ten
   * boards, none, or hostile names; the mock-up's when absent (ADR-0275).
   */
  readonly tree?: TreeKind;
  /**
   * Whether the second vault is open in another window, so its row is dimmed and named.
   */
  readonly held?: boolean;
  /**
   * Whether an Undo toast floats over the board, in the page's toast layer (#2993), so the toast
   * stack is a region the keyboard tour goes round.
   */
  readonly toast?: boolean;
  /**
   * Whether the More contrast setting is on while the story shows (#2964): the page's contrast
   * policy is told, as the app tells it from the kept setting, and told off again when the story
   * goes, so no story after it draws with more contrast.
   */
  readonly moreContrast?: boolean;
}

/**
 * What the board menu asked of the vault and the core, oldest first, for the plays to read.
 */
export const CHROME_ASKS: string[] = [];

/**
 * Two people and an agent on the board.
 */
const PEERS: readonly PresenceEntry[] = Object.freeze([
  {
    kind: "person",
    name: "Ayo",
    session: "peer-ayo",
    cursor: null,
    selection: [],
  },
  {
    kind: "person",
    name: "Mira",
    session: "peer-mira",
    cursor: null,
    selection: [],
  },
  {
    kind: "agent",
    name: "Research agent",
    session: "peer-agent",
    cursor: null,
    selection: [],
  },
]);

/**
 * The names the people bar's stories give the people on the board, in the order they arrive.
 */
const NAMES = [
  "Ayo",
  "Mira",
  "Bea",
  "Cai",
  "Dee",
  "Eli",
  "Fen",
  "Gus",
  "Hal",
  "Ira",
  "Jo",
];

/**
 * `count` others on the board for the people bar's stories (#151): first an agent, so the bar
 * shows it after the people, then people, each pointing somewhere on the board.
 */
export function storyPeople(count: number): PresenceEntry[] {
  return Array.from(
    { length: Math.max(0, Math.floor(count)) },
    (_, index): PresenceEntry => {
      const name = index === 0 ? "Research agent" : NAMES[(index - 1) % NAMES.length] ?? "Someone";
      return {
        kind: index === 0 ? "agent" : "person",
        name: index > NAMES.length ? `${name} ${index}` : name,
        session: `peer-${index}`,
        cursor: { x: 100 + index * 60, y: 80 + index * 40 },
        selection: [],
      };
    },
  );
}

/**
 * The board the title bar names.
 */
const BOARD = Object.freeze({
  id: "board-trip",
  name: "Trip budget",
  project: "Japan trip 2027",
});

/**
 * Nothing to do: a title bar action the story does not follow.
 */
const NOTHING = (): void => {};

/**
 * The title bar and the board island over the story's board, wired as the app wires them: the
 * island's state goes to the board's chrome through the context, and the bar is given to `render`.
 */
function StoryIsland(
  props: {
    readonly menuPath: string;
    readonly back?: string | undefined;
    readonly tree?: TreeKind | undefined;
    readonly held?: boolean | undefined;
    readonly render: (titleBar: ReactNode) => ReactNode;
  },
): ReactNode {
  const [renaming, setRenaming] = useState(false);
  const [mainMenu, setMainMenu] = useState(false);
  const doers = useMemo((): BoardMenuDoers => ({
    page: (call) => useBoardStore.getState().runner?.run(call),
    core: (call) => void CHROME_ASKS.push(call.command),
    rename: () => setRenaming(true),
    duplicate: () => void CHROME_ASKS.push("duplicate"),
    details: () => void CHROME_ASKS.push("details"),
    reveal: () => void CHROME_ASKS.push("reveal"),
    remove: () => void CHROME_ASKS.push("remove"),
  }), []);
  const menu = useBoardMenu("system", doers);
  // The submenus the story names are drawn open until the menu first closes, so a person (or
  // the keyboard check) then opens and closes it as on a board.
  const [pathShown, setPathShown] = useState(props.menuPath !== "");
  const openMenu = (open: boolean) => {
    if (!open) setPathShown(false);
    menu.setOpen(open);
  };
  const island = {
    board: BOARD,
    vault: "My vault",
    working: false,
    renaming,
    menu: {
      open: menu.open,
      items: menu.items,
      ...(pathShown ? { path: props.menuPath } : {}),
    },
    back: props.back === undefined || props.back === ""
      ? null
      : { label: props.back, onBack: () => void CHROME_ASKS.push("back") },
    actions: {
      goTo: () => void CHROME_ASKS.push("go to"),
      go: (level: string) => {
        CHROME_ASKS.push("go " + level);
        if (level === "board") setRenaming(true);
      },
      boardMenu: openMenu,
      boardCommand: menu.choose,
      commitRename: () => setRenaming(false),
      cancelRename: () => setRenaming(false),
      mainMenu: () => setMainMenu(true),
    },
  };
  return (
    <BoardIslandContext.Provider value={island}>
      {props.render(
        <>
          <AppTitleBar
            vault
            actions={{ mainMenu: () => setMainMenu(true), search: NOTHING }}
          />
          {!mainMenu ? null : <StoryMainMenu onClose={() => setMainMenu(false)} />}
        </>,
      )}
    </BoardIslandContext.Provider>
  );
}

/**
 * The title bar's main menu as a story draws it, under the Main menu button: Settings alone. It
 * gives the keyboard back to the button when Escape closes it, as the app's does.
 */
export function StoryMainMenu(props: { readonly onClose: () => void }): ReactNode {
  return (
    <PopupMenu
      at={{ x: 8, y: 48 }}
      label="Main menu"
      entries={[{
        label: "Settings",
        icon: "settings",
        kbd: "Ctrl ,",
        run: NOTHING,
      }]}
      onClose={(reason) => {
        props.onClose();
        if (reason === "escape") {
          document.getElementById("titlebar-menu")
            ?.focus();
        }
      }}
    />
  );
}

/**
 * The kit's minimal title bar as the app draws it over a screen with no vault or a crash (the
 * mark and the caption buttons), its Main menu opening the story's main menu as the app's opens
 * its own (#1244).
 */
export function StoryMinimalTitleBar(): ReactNode {
  const [mainMenu, setMainMenu] = useState(false);
  // The app's own bar tells the page where it ends, so a dialog dims only what is below it and the
  // window's buttons stay free (ADR-0690). This one stands in its place, so it tells the page too.
  useLayoutEffect(() => {
    const bar = document.getElementById("titlebar");
    return bar === null ? undefined : followBarEnd(bar, document.documentElement);
  }, []);
  return (
    <>
      <Nui.TitleBar
        id="titlebar"
        variant="minimal"
        captions="web"
        label="Notorious"
        onAction={(name) => {
          if (name === "main-menu") setMainMenu(true);
        }}
      />
      {!mainMenu ? null : <StoryMainMenu onClose={() => setMainMenu(false)} />}
    </>
  );
}

/**
 * The board with its whole chrome, as the board screen draws it under the window's title bar.
 */
export function ChromeStory(args: ChromeStoryArgs): ReactNode {
  // Before the board's scene is made (in a passive effect of its own), so its first theme reads
  // the policy, as the app's layout effect does for the kept setting.
  useLayoutEffect(() => {
    if (args.moreContrast !== true) return;
    applyMoreContrast("on");
    return () => applyMoreContrast("off");
  }, [args.moreContrast]);
  // A fresh story starts with nothing asked.
  const board = useMemo(() => {
    CHROME_ASKS.length = 0;
    useBoardStore.getState().setGridStyle(args.grid ?? "dots");
    useBoardStore.getState().setShortcutsOpen(args.shortcuts === true);
    // The minimap is hidden until asked for (ADR-0462); the chrome stories show it, as before.
    useBoardStore.getState().setMinimapVisible(true);
    return smallBoard();
  }, [args.grid, args.shortcuts]);
  const peers = useMemo(
    () => args.people !== undefined ? storyPeople(args.people) : args.peers ? PEERS : null,
    [args.people, args.peers],
  );
  return (
    <>
      <ChromeIsland args={args} board={board} peers={peers} />
      {args.toast !== true ? null : (
        <ToastLayer>
          <Nui.Toast title="Undid: Move 3 blocks" action="Redo" />
        </ToastLayer>
      )}
    </>
  );
}

/**
 * The island of the chrome story: the title bar over the board harness with its chrome.
 */
function ChromeIsland(
  props: {
    readonly args: ChromeStoryArgs;
    readonly board: ReturnType<typeof smallBoard>;
    readonly peers: readonly PresenceEntry[] | null;
  },
): ReactNode {
  const { args, board, peers } = props;
  return (
    <StoryIsland
      menuPath={args.menuPath}
      back={args.back}
      tree={args.tree}
      held={args.held}
      render={(titleBar) => (
        <BoardHarness
          board={board}
          label="Trip planning"
          chrome
          contextUi
          {...(peers === null ? {} : { peers })}
          {...(args.platform === undefined ? {} : { platform: args.platform })}
          {...(args.rebound === undefined ? {} : { rebound: args.rebound })}
          {...(args.contrast === undefined ? {} : {
            contrast: {
              forced: args.contrast === "forced",
              more: args.contrast === "more",
            },
          })}
          titleBar={titleBar}
        />
      )}
    />
  );
}
