/**
 * @module
 * The board island (ADR-0462): the top start island inside the canvas card, which holds what is
 * about this board alone, so the title bar can hold only what is global. It is the board's path
 * "Project › Board" with its switcher arrow, the board menu, and Back while a board link opened
 * the board (boardTitle.tsx). It is one island of the one island system: `island-size` 48 tall,
 * `radius-island` 16, `island-control` 40 buttons, `chrome-inset` 8 from the card's edge, on the
 * floating material (`nui-float`). It moves with the canvas when the navigation panel docks.
 *
 * The app owns the state (the board, its menu, the rename) and gives it to the island through
 * `BoardIslandContext`, so the board screen draws the island where the rest of the board's chrome
 * is without knowing the app's navigation.
 *
 * ```mermaid
 * flowchart LR
 *   APP["The app: shown board, menu rows, rename"] -->|"BoardIslandContext"| ISLAND["BoardIsland, top start of the canvas"]
 *   ISLAND --> TITLE["BoardTitle: Back, path, menu"]
 *   TITLE -->|"press"| SWITCH["Go to search in the panel"]
 *   TITLE -->|"double press, F2"| RENAME["Rename in place"]
 *   TITLE -->|"menu"| MENU["Board menu: place rows, then the board's rows"]
 * ```
 */
import {
  createContext,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useContext,
  useRef,
} from "react";
import { Nui, type NuiMenuItem } from "@notorious/ui/kit";
import { check, ownField, text } from "@notorious/validation";
import type { CanvasInsets } from "./canvasInsets.ts";
import { useCanvasInset } from "./canvasInsetHook.ts";
import { ISLAND_CLASSES, TOP_START_INSET_CLASSES } from "./islandClasses.ts";
import { translate, useTranslate } from "./language.ts";
import { holdMenuExit } from "./menuExit.ts";
import type { NavLevel } from "./navModel.ts";
import { BOARD_TITLE_IDS, BoardTitle, moveAcross } from "./boardTitle.tsx";
import { type BoardMenuChoice, boardMenuChoice } from "./titleBarMenu.ts";

/**
 * What the island asks the app to do.
 */
export interface BoardIslandActions {
  /**
   * Opens the board switcher: the navigation panel with its search focused (`app.nav.open`).
   */
  goTo(): void;
  /**
   * Goes to a level of the path (`app.nav.go`): the project's page, the vault's home, or the
   * board's name renamed in place.
   */
  go(level: NavLevel): void;
  /**
   * The board menu opens or closes.
   */
  boardMenu(open: boolean): void;
  /**
   * A row of the board menu was chosen.
   */
  boardCommand(choice: BoardMenuChoice): void;
  /**
   * The rename was confirmed with this name.
   */
  commitRename(name: string): void;
  /**
   * The rename was left, keeping the name.
   */
  cancelRename(): void;
  /**
   * Opens the main menu (the board menu's last row).
   */
  mainMenu?(): void;
}

/**
 * What the island shows: the board shown, its place, and the state of its menu.
 */
export interface BoardIslandState {
  readonly board: {
    readonly id: string;
    readonly name: string;
    readonly project: string | null;
  };
  readonly vault: string | null;
  /**
   * An agent is working on the board shown.
   */
  readonly working: boolean;
  /**
   * The board is being renamed in its own place on the path.
   */
  readonly renaming: boolean;
  /**
   * The name being typed over was offered by the app (a new board's), not chosen by the person,
   * so the first paste goes to the board (#3922). Left out, it was chosen.
   */
  readonly nameOffered?: boolean;
  readonly menu: {
    readonly open: boolean;
    readonly items: readonly NuiMenuItem[];
    /**
     * The submenus to draw open, for a story (the Menu's `open` path).
     */
    readonly path?: string;
  };
  /**
   * Back to the board a board link opened this one from, or null.
   */
  readonly back: { readonly label: string; readonly onBack: () => void } | null;
  readonly actions: BoardIslandActions;
}

/**
 * The board the island's path names: its id, its name and its project's name.
 */
export type IslandBoard = BoardIslandState["board"];

/**
 * The island's state, given by the app, or null where there is no island (a board outside the
 * app's window, such as a story's).
 */
export const BoardIslandContext = createContext<BoardIslandState | null>(null);

/**
 * The board's project and vault, for the board menu's first rows.
 */
export interface PlaceOfBoard {
  readonly project: string | null;
  readonly vault: string | null;
}

/**
 * The values of the place rows and the main menu row, which no board menu row takes.
 */
const PLACE_PROJECT = "place.project";
const PLACE_VAULT = "place.vault";
const MAIN_MENU = "place.main-menu";

/**
 * The board menu's first rows (ADR-0416): the board's place, then Open project and Open vault
 * home, so the vault and the project the path does not both name are one press away. A part that
 * is not known gives no row.
 */
export function placeRows(place: PlaceOfBoard): NuiMenuItem[] {
  const rows: NuiMenuItem[] = [];
  const named = (value: string | null) => value !== null && value.trim() !== "";
  if (named(place.project)) {
    rows.push({
      label: translate("boardMenu.openProject", {
        project: place.project ?? "",
      }),
      value: PLACE_PROJECT,
      icon: "folder",
    });
  }
  if (named(place.vault)) {
    rows.push({
      label: translate("boardMenu.openVault", { vault: place.vault ?? "" }),
      value: PLACE_VAULT,
      icon: "house",
    });
  }
  return rows.length === 0 ? [] : [...rows, { type: "separator" }];
}

/**
 * The main menu at the board menu's end, until the navigation panel carries it. Its words are
 * read as the menu opens, in the language shown.
 */
function mainMenuRows(): NuiMenuItem[] {
  return [{ type: "separator" }, {
    label: translate("boardMenu.mainMenu"),
    value: MAIN_MENU,
    icon: "list",
  }];
}

/**
 * Runs a place row or the main menu row, answering whether `value` was one.
 */
export function placeChoice(
  value: string,
  actions: BoardIslandActions,
): boolean {
  if (value === PLACE_PROJECT) actions.go("project");
  else if (value === PLACE_VAULT) actions.go("vault");
  else if (value === MAIN_MENU) actions.mainMenu?.();
  else return false;
  actions.boardMenu(false);
  return true;
}

/**
 * A rename's committed name, trimmed, or empty for anything that is not text. Only the detail's
 * own `title` is read.
 */
export function renamedTo(detail: unknown): string {
  const title = check(text({ max: 2_000 }), ownField(detail, "title"));
  return title.ok ? title.value.trim() : "";
}

/**
 * The board menu's element: the app's rows in the kit's solid menu, which takes focus; each chosen
 * row read and handed to the app, and the menu's button focused again when it closes by a choice
 * or Escape. It is anchored under the menu button by its id.
 */
function boardMenuElement(
  state: BoardIslandState,
  label: string,
): ReactElement {
  const { actions } = state;
  return (
    <Nui.Menu
      id="board-island-menu-list"
      items={[
        ...placeRows({ project: state.board.project, vault: state.vault }),
        ...state.menu.items,
        ...(actions.mainMenu === undefined ? [] : mainMenuRows()),
      ]}
      label={label}
      anchor={BOARD_TITLE_IDS.menu}
      placement="bottom-start"
      autoFocus
      {...(state.menu.path === undefined || state.menu.path === ""
        ? {}
        : { open: state.menu.path })}
      onSelect={(value, detail) => {
        if (placeChoice(value, actions)) return;
        const choice = boardMenuChoice({ value, checked: detail.checked });
        if (choice !== null) actions.boardCommand(choice);
      }}
      onClose={(reason) => {
        if (reason === "select" || reason === "escape") {
          document.getElementById(BOARD_TITLE_IDS.menu)?.focus();
        }
        // It leaves over one beat before the island stops drawing it (menuExit.ts).
        holdMenuExit(
          document.getElementById("board-island-menu-list"),
          () => actions.boardMenu(false),
        );
      }}
    />
  );
}

/**
 * The island's inside: Back, the path and the board menu.
 */
export function BoardIslandBody(
  props: { readonly state: BoardIslandState },
): ReactNode {
  const { state } = props;
  const t = useTranslate();
  const { actions } = state;
  return (
    <BoardTitle
      vault={state.vault}
      project={state.board.project}
      board={state.board.name}
      back={state.back}
      working={state.working}
      renaming={state.renaming}
      nameOffered={state.nameOffered === true}
      boardMenuOpen={state.menu.open}
      boardMenu={state.menu.open ? boardMenuElement(state, t("boardMenu.label")) : null}
      onSwitch={() => actions.goTo()}
      onRename={() => actions.go("board")}
      onBoardMenu={(open) => actions.boardMenu(open)}
      onCommitRename={(name) => actions.commitRename(name)}
      onCancelRename={() => actions.cancelRename()}
    />
  );
}

/**
 * The island's box: the one island's material and size round the path and the menu.
 */
export function BoardIslandBox(
  props: { readonly state: BoardIslandState },
): ReactNode {
  return (
    <div
      className={ISLAND_CLASSES}
      onKeyDown={moveAcross}
      data-measure="board-island"
    >
      <BoardIslandBody state={props.state} />
    </div>
  );
}

/**
 * The board island at the canvas's top start corner. It draws nothing while the app gives no
 * state, and registers its rectangle with the board's insets so the context toolbar keeps clear.
 */
export function BoardIsland(
  props: {
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
  },
): ReactNode {
  const state = useContext(BoardIslandContext);
  const corner = useRef<HTMLDivElement>(null);
  useCanvasInset(
    props.insets,
    "board-island",
    "none",
    corner,
    props.surface,
    state !== null,
  );
  if (state === null) return null;
  return (
    <div
      ref={corner}
      className={`pointer-events-none absolute ${TOP_START_INSET_CLASSES} z-[var(--z-panel)] *:pointer-events-auto`}
      data-board-island=""
      data-region="board"
    >
      <BoardIslandBox state={state} />
    </div>
  );
}
