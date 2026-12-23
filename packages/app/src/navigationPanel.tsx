/**
 * @module
 * The navigation panel (ADR-0462): the surface the Notorious mark opens at the left of the window,
 * which is the Go to panel of ADR-0278 and the main menu's rows as one. From the top: the vault's
 * name (a press lists the vaults, Open in new window, Vault settings and Export vault), a search
 * field, Home, the boards opened lately, then New project and every project with its boards (a
 * right press, the menu key or its More button on a project opens its menu on Home), and at the
 * foot the plugins' rows, Recently deleted while a removal is kept, Settings and the Main menu. It is Home's one
 * sidebar (ADR-0565). Typing replaces the list
 * with ranked results across every board, project and vault; Enter or a press opens the row.
 * The list is a scroll window: only the rows in view are drawn, so a thousand projects cost a
 * screenful. Names are drawn as text in their own bidirectional isolates and cut with an ellipsis.
 *
 * The keyboard: Down from the search field goes to the first row; Up and Down, Home and End move
 * between rows; Right and Left open and close a project; Enter opens the row; Escape clears the
 * search, then closes an overlay or hands the keyboard back to the mark.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["navStore: search request, open"] --> PANEL["NavigationPanel"]
 *   SNAP["navSnapshot: tree, board, vaults"] --> ITEMS["panelItems or searchItems"]
 *   ITEMS --> WINDOW["visibleRange: rows in view"]
 *   WINDOW --> ROWS["SidebarItem rows"]
 *   ROWS -->|"press, Enter"| NAV["navActions.go, switch"]
 * ```
 */
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import type { NuiTone } from "@notorious/ui/kit";
import { useTranslate } from "./language.ts";
import { chooseVault, navActions, navSnapshot, showHomeWith } from "./navigation.ts";
import { vaultMenuEntries, type VaultMenuHandlers } from "./navigationVaultMenu.ts";
import { PluginVaultRows } from "./plugins/pluginAppViews.tsx";
import { DROP_PROJECT_ATTRIBUTE } from "./entryDrag.ts";
import { ENTRY_ATTRIBUTE } from "./entryContextMenu.ts";
import {
  isMenuKeyEcho,
  menuKeyDown,
  type MenuKeyState,
  menuKeyUp,
  NO_MENU_KEY,
} from "./menuKeyEcho.ts";
import { overlayTabTarget, panelKeyHandler } from "./navigationPanelKeys.ts";
import { vaultRows } from "./goPanelModel.ts";
import type { NotesSearch } from "./navigationNotes.ts";
import { useNotes } from "./navigationNotesHook.ts";
import { openNote } from "./navigationNoteOpen.ts";
import { type HomeIntent, useNavStore } from "./navStore.ts";
import type { AppSnapshot } from "./types.ts";
import {
  initiallyOpen,
  isChoosable,
  menuPointOf,
  type PanelHeading,
  type PanelItem,
  panelItems,
  scrollTopToShowRing,
  searchItems,
  stepActive,
  visibleRange,
} from "./navigationPanelModel.ts";
import { type MenuEntry, PopupMenu } from "./overlays.tsx";
import { NAVIGATION_PANEL_ID } from "./titleBar.tsx";
import { useAppStore } from "./store/appStore.ts";

/**
 * The height of one row in CSS pixels: `control-lg`, which the kit's sidebar item measures.
 */
const ROW_HEIGHT = 40;

/**
 * What a row does when it is chosen.
 */
function choose(item: PanelItem, toggle: (project: string) => void): void {
  switch (item.kind) {
    case "home":
      return navActions.go("vault");
    case "recent":
    case "board":
      return void navActions.switch("board", item.entry.id);
    case "project":
      toggle(item.entry.id);
      return void navActions.switch("project", item.entry.id);
    case "newProject":
      return navActions.newProject();
    case "hit":
      return void navActions.switch(item.hit.kind, item.hit.id);
    case "foundNote":
      return openNote(item.note);
    default:
      return;
  }
}

/**
 * The board a row stands for, or null for a row that is not a board.
 */
function boardOf(item: PanelItem): string | null {
  if (item.kind === "recent" || item.kind === "board") return item.entry.id;
  return item.kind === "hit" && item.hit.kind === "board" ? item.hit.id : null;
}

/**
 * Whether a row has a menu: a project, a recent or listed board, or a board found by search.
 */
function hasMenu(item: PanelItem): boolean {
  return item.kind === "project" || boardOf(item) !== null;
}

/**
 * The tone prop of a project's icon, when the tree names one, and nothing otherwise: the kit's
 * optional props take no `undefined` under `exactOptionalPropertyTypes`.
 */
function toneProps(tone: string | null | undefined): { readonly tone?: NuiTone } {
  const known = NAV_TONES.find((name) => name === tone);
  return known === undefined ? {} : { tone: known };
}

/**
 * The tones the kit draws a project's icon in; a tree that names another leaves the icon plain.
 */
const NAV_TONES: readonly NuiTone[] = [
  "signal",
  "amber",
  "green",
  "blue",
  "violet",
  "pink",
  "red",
  "neutral",
];

/**
 * A heading's words.
 */
function headingWords(heading: PanelHeading, t: ReturnType<typeof useTranslate>): string {
  return t(`navPanel.${heading}`);
}

/**
 * The words of each line that says nothing is listed.
 */
const NONE_WORDS = {
  results: "navPanel.noResults",
  names: "navPanel.noNames",
  projects: "navPanel.noProjects",
  notesFailed: "navPanel.notesFailed",
  notesReading: "navPanel.notesReading",
} as const;

/**
 * One row of the list.
 */
function Row(
  props: {
    readonly item: PanelItem;
    readonly onChoose: (item: PanelItem) => void;
    /**
     * Opens the row's menu under its More button, or null for a row with no menu.
     */
    readonly onMenu: (() => void) | null;
  },
): ReactNode {
  const t = useTranslate();
  const { item } = props;
  const press = () => props.onChoose(item);
  // The More button of a row that has a menu: revealed on hover and focus, and always on show
  // where there is no hover; named for the row, so a screen reader tells the rows apart.
  const more = (name: string) => ({
    menu: props.onMenu ?? false,
    menuLabel: t("navPanel.moreActions", { name }),
  });
  const bdi = (name: string) => <bdi className="nui-nav-panel__name">{name}</bdi>;
  switch (item.kind) {
    case "home":
      return (
        <Nui.SidebarItem
          icon="house"
          label={t("navPanel.home")}
          active={item.current}
          kbd="Mod 1"
          onClick={press}
        />
      );
    case "heading":
      return <div className="nui-nav-panel__heading">{headingWords(item.heading, t)}</div>;
    case "recent":
    case "board":
      return (
        <Nui.SidebarItem
          icon={item.entry.icon ?? "board"}
          {...toneProps(item.entry.tone)}
          label={bdi(item.entry.name)}
          active={item.current}
          depth={item.kind === "board" ? item.depth : 0}
          {...more(item.entry.name)}
          onClick={press}
        />
      );
    case "project":
      return (
        <Nui.SidebarItem
          {...{ [ENTRY_ATTRIBUTE]: item.entry.id, [DROP_PROJECT_ATTRIBUTE]: item.entry.id }}
          icon={item.open ? "folder-open" : item.entry.icon ?? "folder"}
          {...toneProps(item.entry.tone)}
          label={bdi(item.entry.name)}
          count={item.count}
          active={item.current}
          {...more(item.entry.name)}
          onClick={press}
        />
      );
    case "newProject":
      return (
        <Nui.SidebarItem
          icon="folder-plus"
          label={t("navPanel.newProject")}
          onClick={press}
        />
      );
    case "hit":
      return (
        <Nui.SidebarItem
          icon={item.hit.kind === "board"
            ? "board"
            : item.hit.kind === "project"
            ? "folder"
            : "hard-drive"}
          label={bdi(item.hit.name)}
          trailing={item.hit.project === null ? undefined : item.hit.project}
          active={item.hit.current}
          disabled={item.hit.disabled}
          {...more(item.hit.name)}
          onClick={press}
        />
      );
    case "foundNote":
      return (
        <Nui.SidebarItem
          icon="file-text"
          // The whole line and its board, for a line the row cuts.
          title={`${item.note.text}\n${item.note.board.name}`}
          label={
            <span className="nui-nav-panel__note">
              {bdi(item.note.text)}
              <bdi className="nui-nav-panel__name nui-nav-panel__note-board">
                {item.note.board.name}
              </bdi>
            </span>
          }
          onClick={press}
        />
      );
    case "wait":
      // Two quiet bars where a note's lines will be, the row's own height: nothing moves when it lands.
      return (
        <div className="nui-nav-panel__wait" aria-hidden="true">
          <span className="nui-nav-panel__bar" />
          <span className="nui-nav-panel__bar" data-short="true" />
        </div>
      );
    case "none":
      return <p className="nui-nav-panel__empty">{t(NONE_WORDS[item.why])}</p>;
    case "more":
      return <p className="nui-nav-panel__empty">{t("navPanel.more", { count: item.count })}</p>;
  }
}

/**
 * The scroll window over the rows: a spacer as tall as every row, with only the rows in view
 * placed in it.
 */
function List(
  props: {
    readonly onBoardMenu: (
      board: string,
      anchor: { readonly x: number; readonly y: number },
    ) => void;
    /**
     * A project row was asked for its menu (a right press): Home opens it at the point.
     */
    readonly onProjectMenu: (
      project: string,
      anchor: { readonly x: number; readonly y: number },
    ) => void;
    readonly items: readonly PanelItem[];
    readonly active: number;
    readonly onChoose: (item: PanelItem) => void;
    readonly onKeys: (event: KeyboardEvent<HTMLElement>) => void;
    /**
     * Whether a contextmenu event with this mouse button is the echo of the menu key (menuKeyEcho.ts).
     */
    readonly isKeyEcho: (button: number) => boolean;
    /**
     * A key was let go in the list: the menu key's release starts the echo window.
     */
    readonly onKeyRelease: (key: string) => void;
    readonly scrollTo: number | null;
  },
): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  // The window over the rows, in the spacer's own coordinates: the spacer sits `reach` px in from
  // the scroll box (the room the focus ring needs), so a scroll offset reads that much less.
  const [scroll, setScroll] = useState({ top: 0, height: 480 });
  // The room the list keeps around its rows for the focus ring, in px (its top padding, #3263). It
  // is read with the box's size, never on a scroll event, which would cost a style read each frame.
  const reach = useRef(0);
  useEffect(() => {
    const element = box.current;
    if (element === null) return;
    const measure = () => {
      const padding = Number.parseFloat(getComputedStyle(element).paddingTop);
      reach.current = Number.isFinite(padding) ? padding : 0;
      setScroll((now) => ({ ...now, height: element.clientHeight }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // The row the keyboard moved to is brought into the window, then given the keyboard.
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || props.scrollTo === null) return;
    element.scrollTop = scrollTopToShowRing(
      props.scrollTo,
      ROW_HEIGHT,
      reach.current,
      element.scrollTop,
      element.clientHeight,
    );
  }, [props.scrollTo]);
  // The menu a project or a board row opens, at a point: Home's for a project, the board menu for
  // a board. False for a row with no menu, so its right press is left to the browser.
  const openMenu = (item: PanelItem, at: { readonly x: number; readonly y: number }): boolean => {
    const board = boardOf(item);
    if (item.kind === "project") props.onProjectMenu(item.entry.id, at);
    else if (board !== null) props.onBoardMenu(board, at);
    return hasMenu(item);
  };
  // Where a row's More button is: the menu opens under the button's inline end edge, which is its
  // right edge in a left to right layout and its left edge in a mirrored one.
  const moreAnchor = (index: number) => {
    const row = box.current?.querySelector(`[data-row="${index}"]`);
    const button = row?.querySelector("button[aria-haspopup='menu']");
    const rect = (button ?? row)?.getBoundingClientRect();
    if (rect === undefined || row === null || row === undefined) return { x: 0, y: 0 };
    return menuPointOf(rect, getComputedStyle(row).direction === "rtl");
  };
  const range = visibleRange(props.items.length, ROW_HEIGHT, scroll.top, scroll.height);
  // One row in the list takes the tab key: the active row's, or the first row that can be chosen
  // before any is active, so the list is never out of the keyboard's reach; the others are reached
  // by the arrows. That row has two stops, in this order: its own button, then its More button.
  const tabbable = props.active >= 0 ? props.active : stepActive(props.items, -1, "down");
  useLayoutEffect(() => {
    const rows = box.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [];
    for (const row of rows) {
      const at = Number(row.getAttribute("data-row"));
      const stop = at === tabbable ? "0" : "-1";
      // Every button of the row, its own then its More button, follows the row's one place.
      for (const target of row.querySelectorAll<HTMLElement>("button, a")) {
        target.setAttribute("tabindex", stop);
      }
    }
  });
  return (
    <div
      ref={box}
      className="nui-nav-panel__list"
      role="tree"
      onScroll={(event) =>
        setScroll({
          top: Math.max(0, event.currentTarget.scrollTop - reach.current),
          height: scroll.height,
        })}
      onKeyDown={props.onKeys}
      onKeyUp={(event) => props.onKeyRelease(event.key)}
    >
      <div style={{ height: props.items.length * ROW_HEIGHT, position: "relative" }}>
        {props.items.slice(range.start, range.end).map((item, offset) => {
          const index = range.start + offset;
          return (
            <div
              key={item.key}
              data-row={index}
              className="nui-nav-panel__row"
              role={item.kind === "heading" || item.kind === "wait" ? "presentation" : "treeitem"}
              aria-expanded={item.kind === "project" ? item.open : undefined}
              aria-level={item.kind === "heading" || item.kind === "wait"
                ? undefined
                : item.kind === "board"
                ? item.depth + 1
                : 1}
              style={{ top: index * ROW_HEIGHT }}
              onContextMenu={(event) => {
                // The menu key already asked for this menu; the browser's own contextmenu event
                // that follows it must not ask again. A mouse right press is never skipped.
                if (hasMenu(item) && props.isKeyEcho(event.button)) {
                  return void event.preventDefault();
                }
                if (openMenu(item, { x: event.clientX, y: event.clientY })) event.preventDefault();
              }}
            >
              <Row
                item={item}
                onChoose={props.onChoose}
                onMenu={hasMenu(item) ? () => openMenu(item, moreAnchor(index)) : null}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The vault's name at the head: a press lists the vaults, each chosen to show it in this window.
 */
function VaultHead(
  props: { readonly name: string; readonly rows: readonly MenuEntry[] },
): ReactNode {
  const t = useTranslate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <div className="nui-nav-panel__head">
      <Nui.SidebarItem
        id="navigation-vault"
        icon="hard-drive"
        label={<bdi className="nui-nav-panel__name">{props.name}</bdi>}
        // With no vault yet (or one with no name) the button still has a name a screen reader says.
        aria-label={props.name.trim() === "" ? t("navPanel.vaults") : undefined}
        popup
        expanded={anchor !== null}
        onClick={(event) => setAnchor(anchor === null ? event.currentTarget : null)}
      />
      {anchor === null ? null : (
        <PopupMenu
          at={{ x: 0, y: 0 }}
          anchor={anchor}
          placement="bottom-start"
          label={t("navPanel.vaults")}
          entries={props.rows}
          onClose={() => setAnchor(null)}
        />
      )}
    </div>
  );
}

/**
 * What the app gives the panel.
 */
export interface NavigationPanelProps {
  /**
   * `docked` pushes the board; `overlay` is over it and closes after a choice.
   */
  readonly mode: "docked" | "overlay";
  readonly onClose: () => void;
  /**
   * A board row was asked for its menu (a right press): opens the board card's menu there.
   */
  readonly onBoardMenu: (board: string, anchor: { readonly x: number; readonly y: number }) => void;
  /**
   * The Main menu row was pressed, with the row to open the menu beside.
   */
  readonly onMainMenu: (anchor: HTMLElement) => void;
  /**
   * Asks the core for the notes matching a search, on any board of the vault. Without it the
   * panel searches names only, and its words say so.
   */
  readonly searchNotes?: NotesSearch;
}

/**
 * The search field's input, found by the id the kit gives it.
 */
function searchField(): HTMLInputElement | null {
  const field = document.getElementById("navigation-search");
  return field instanceof HTMLInputElement ? field : null;
}

/**
 * The panel's search state: the text, and the request a Go to makes to start it.
 */
function useSearchRequest() {
  const request = useNavStore((state) => state.panel);
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (request === null) return;
    setQuery(request.query);
    useNavStore.getState().closePanel();
    // The field is drawn when the panel is: the keyboard goes to it one frame later.
    requestAnimationFrame(() => {
      searchField()?.focus();
      searchField()?.select();
    });
  }, [request]);
  return [query, setQuery] as const;
}

/**
 * What the vault menu's rows do. The row that asks Home for the Export vault dialog leaves the
 * panel through `askHome`, which closes the overlay in a narrow window.
 */
function vaultHandlers(askHome: (intent: HomeIntent) => void): VaultMenuHandlers {
  return {
    show: (id) => void navActions.switch("vault", id),
    openVault: chooseVault,
    openInWindow: (id) => void navActions.newWindow(id),
    settings: () => useAppStore.getState().openSettings("vault"),
    exportVault: () => askHome({ exportVault: true }),
  };
}

/**
 * The search field: Down goes to the first row, Enter opens it; typing is cut to 200 letters.
 */
function SearchField(
  props: {
    readonly query: string;
    /**
     * Whether the search reads notes too, which the field's words say.
     */
    readonly withNotes: boolean;
    readonly onQuery: (query: string) => void;
    readonly onFirst: () => void;
    readonly onEnter: () => void;
  },
): ReactNode {
  const t = useTranslate();
  return (
    <div className="nui-nav-panel__search">
      <Nui.Input
        id="navigation-search"
        type="search"
        icon="search"
        value={props.query}
        placeholder={t(props.withNotes ? "navPanel.searchNotes" : "navPanel.search")}
        aria-label={t(props.withNotes ? "navPanel.searchNotes" : "navPanel.search")}
        aria-keyshortcuts="Control+O"
        onChange={(event) => props.onQuery(event.target.value.slice(0, 200))}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            props.onFirst();
          } else if (event.key === "Enter") props.onEnter();
        }}
      />
    </div>
  );
}

/**
 * The foot: the plugins' rows, Recently deleted while a removal is kept (above Settings), Settings
 * and the Main menu.
 */
function Foot(
  props: {
    readonly app: AppSnapshot | null;
    readonly removedCount: number;
    readonly onDeleted: () => void;
    readonly onMainMenu: (anchor: HTMLElement) => void;
  },
): ReactNode {
  const t = useTranslate();
  const { app } = props;
  return (
    <div className="nui-nav-panel__foot">
      {app === null
        ? null
        : <PluginVaultRows app={app} open={() => useAppStore.getState().openSettings("storage")} />}
      {props.removedCount > 0
        ? (
          <Nui.SidebarItem
            icon="trash"
            label={t("navPanel.recentlyDeleted")}
            count={props.removedCount}
            onClick={props.onDeleted}
          />
        )
        : null}
      <Nui.SidebarItem
        icon="settings"
        label={t("navPanel.settings")}
        kbd="Mod ,"
        onClick={() => useAppStore.getState().openSettings("general")}
      />
      <Nui.SidebarItem
        id="navigation-main-menu"
        icon="list"
        label={t("navPanel.mainMenu")}
        popup
        onClick={(event) => props.onMainMenu(event.currentTarget)}
      />
    </div>
  );
}

/**
 * The selector of what Tab stops on inside the panel: a control that is not disabled or taken out
 * of the order, as the list's roving stop leaves only one row in it.
 */
const PANEL_STOPS =
  "button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex='-1'])";

/**
 * What Tab stops on inside `panel`, in the page's order, leaving out what is not drawn.
 */
export function panelStops(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>(PANEL_STOPS)].filter((stop) =>
    stop.getClientRects().length > 0
  );
}

/**
 * Keeps the keyboard in the overlay while it is open (#3924): on opening it goes to the panel itself
 * (never a control, so no ring is drawn for a press of the mouse), and Tab then wraps from the last
 * stop to the first and Shift+Tab from the first (or the panel) to the last, since the board behind
 * is not reachable. A docked panel is part of the page and keeps the keyboard where it is.
 */
function useOverlayFocus(
  panel: { readonly current: HTMLElement | null },
  mode: NavigationPanelProps["mode"],
): (event: KeyboardEvent<HTMLElement>) => void {
  useEffect(() => {
    if (mode === "overlay") panel.current?.focus({ preventScroll: true });
  }, [panel, mode]);
  return (event) => {
    const element = panel.current;
    if (mode !== "overlay" || element === null || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const stops = panelStops(element);
    const at = event.target instanceof HTMLElement ? stops.indexOf(event.target) : -1;
    // A target that is neither a stop nor the panel (a row inside the list that is not its stop) is
    // left to the browser.
    if (at < 0 && event.target !== element) return;
    const to = overlayTabTarget(event.key, event.shiftKey, at, stops.length);
    const stop = to === null ? undefined : stops[to];
    if (stop === undefined) return;
    event.preventDefault();
    stop.focus();
  };
}

/**
 * The navigation panel.
 */
export function NavigationPanel(props: NavigationPanelProps): ReactNode {
  const t = useTranslate();
  const app = useAppStore((state) => state.app);
  const board = useAppStore((state) => state.board);
  const recent = useNavStore((state) => state.recent);
  const exportable = useNavStore((state) => state.exportable);
  const [query, setQuery] = useSearchRequest();
  const snapshot = useMemo(() => navSnapshot(), [app, board]);
  const [open, setOpen] = useState<ReadonlySet<string>>(() =>
    snapshot === null ? new Set() : initiallyOpen(snapshot)
  );
  const [active, setActive] = useState(-1);
  const [scrollTo, setScrollTo] = useState<number | null>(null);
  const notes = useNotes(query, props.searchNotes);
  const items = useMemo(() => {
    if (snapshot === null) return [];
    return query.trim() === ""
      ? panelItems(snapshot, recent, open)
      : searchItems(query, snapshot, recent, notes);
  }, [snapshot, recent, open, query, notes]);
  const toggle = (project: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (next.has(project)) next.delete(project);
      else next.add(project);
      return next;
    });
  // In the overlay (a narrow window) what leaves the panel for Home closes the overlay too.
  const settle = () => {
    if (props.mode === "overlay") props.onClose();
  };
  // What leaves the panel to ask Home for something, then closes the overlay.
  const askHome = (intent: HomeIntent) => {
    showHomeWith(intent);
    settle();
  };
  const menuKey = useRef<MenuKeyState>(NO_MENU_KEY);
  const panel = useRef<HTMLElement>(null);
  const holdKeyboard = useOverlayFocus(panel, props.mode);
  const onChoose = (item: PanelItem) => {
    choose(item, (project) => setOpen((now) => new Set(now).add(project)));
    if (props.mode === "overlay" && isChoosable(item)) props.onClose();
  };
  const move = (to: number) => {
    setActive(to);
    setScrollTo(to);
    // The row is drawn once the window reaches it; the keyboard follows it there.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-row="${to}"] :is(button, a)`)?.focus()
    );
  };
  const onKeys = panelKeyHandler({
    items,
    active,
    move,
    toggle,
    askProjectMenu: (project, at) => {
      menuKey.current = menuKeyDown(performance.now());
      askHome({ project, menuAt: at });
    },
  });
  // Recently deleted sits at the foot, above Settings, while this device keeps a removal.
  const removedCount = snapshot?.removed ?? 0;
  const vaultEntries = vaultMenuEntries(
    snapshot === null ? [] : vaultRows(snapshot),
    app?.windows?.canOpen === true,
    exportable,
    vaultHandlers(askHome),
  );
  return (
    <aside
      ref={panel}
      id={NAVIGATION_PANEL_ID}
      className="nui-nav-panel"
      data-mode={props.mode}
      aria-label={t("navPanel.label")}
      // The overlay takes the keyboard when it opens (#3924); Tab then stays in it.
      tabIndex={props.mode === "overlay" ? -1 : undefined}
      onKeyDown={(event) => {
        holdKeyboard(event);
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        if (query !== "") {
          setQuery("");
          searchField()?.focus();
        } else {
          if (props.mode === "overlay") props.onClose();
          document.getElementById("titlebar-menu")?.focus();
        }
      }}
    >
      <VaultHead name={snapshot?.vault?.name ?? ""} rows={vaultEntries} />
      <SearchField
        query={query}
        withNotes={props.searchNotes !== undefined}
        onQuery={setQuery}
        onFirst={() => {
          const first = stepActive(items, -1, "down");
          if (first >= 0) move(first);
        }}
        onEnter={() => {
          const item = items[stepActive(items, -1, "down")];
          if (item !== undefined && query.trim() !== "") onChoose(item);
        }}
      />
      <List
        onBoardMenu={props.onBoardMenu}
        onProjectMenu={(project, at) => askHome({ project, menuAt: at })}
        isKeyEcho={(button) => isMenuKeyEcho(menuKey.current, performance.now(), { button })}
        onKeyRelease={(key) => {
          if (key === "ContextMenu" || key === "F10") {
            menuKey.current = menuKeyUp(performance.now());
          }
        }}
        items={items}
        active={active}
        scrollTo={scrollTo}
        onChoose={(item) => {
          setActive(items.indexOf(item));
          onChoose(item);
        }}
        onKeys={onKeys}
      />
      <Foot
        app={app}
        removedCount={removedCount}
        onDeleted={() => askHome({ deleted: true })}
        onMainMenu={props.onMainMenu}
      />
    </aside>
  );
}
