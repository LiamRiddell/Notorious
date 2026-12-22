/**
 * @module
 * The context toolbar (#178, #179, ADR-0076): one per board, in the chrome over the canvas, the
 * kit's ContextToolbar, 48 high as the reference whiteboard's bar is, holding the sections the
 * selected kinds offer (composed in blocks/selectionToolbar.ts, so this file names no kind) in the
 * reference whiteboard's groups split by gray rules that run the bar's full height, then More,
 * which opens the selection's menu with any sections that did not fit at its top. Its cells are
 * drawn in toolbarCells.tsx; a style item's popup (the style popover, or a menu of typefaces, sizes
 * or alignments) hangs under its cell in the kit bar's popup, which closes on Escape (giving the
 * keyboard back to the cell), on a press outside the bar, or on a second press of the cell. React
 * draws the bar only when what it shows or does changes (composedToolbar.ts), never when a block
 * moves or text is typed; where it sits and whether it shows is written straight to its element by
 * `ContextToolbarPresenter`, so a pan or a zoom draws nothing here. A press on the bar never
 * reaches the canvas, never ends an edit (`data-edit-keep`) and never takes the keyboard, so an
 * edit keeps its caret and the arrows keep nudging the selection; the wheel over it moves the board
 * as over the canvas. It never takes focus when it appears. From the keyboard it is one Tab stop:
 * Left and Right move along it, Home and End go to its ends, and Escape gives the keyboard back to
 * the board (toolbarKeys.ts).
 *
 * ```mermaid
 * flowchart LR
 *   INSTANCES["KindInstances version"] --> STORE["ComposedToolbar: same sections, same array"]
 *   EDITS["Edit open?"] --> STORE
 *   STORE --> BAR["Nui.ContextToolbar: groups, rules, cells"]
 *   BAR -->|"element, size"| PRESENTER["ContextToolbarPresenter"]
 *   SCENE["Scene: selectionFrame, gesture, camera"] --> PRESENTER
 *   PRESENTER -->|"transform, visibility"| ELEMENT["The bar's element"]
 *   BAR -->|"press: command or edit"| RUN["Board controller"]
 *   BAR -->|"style cell"| POPUP["Style popover or menu: board.block.style"]
 *   BAR -->|"text color, highlight"| PALETTE["Palette: app.text.color, board.blocks.format"]
 * ```
 */
import type { BoardMessage } from "./boardMessage.ts";
import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Point, Rect } from "@notorious/canvas";
import type { Reactor } from "@notorious/protocol";
import { SELECTION_TOOLS } from "@notorious/ui";
import { Nui, type NuiMenuItem } from "@notorious/ui/kit";
import type { KindInstances } from "./blocks/kindInstances.ts";
import { holdMenuExit } from "./menuExit.ts";
import {
  type ComposedSection,
  fitSections,
  foldedRows,
  groupRuns,
  type HeldNotice,
  type MarkColorTarget,
  type StyleTarget,
  type TagTarget,
} from "./blocks/selectionToolbar.ts";
import type {
  ActionTarget,
  ControlChoice,
  MenuLibrary,
  MenuRow,
  PopoverView,
} from "./blocks/shared/contract.ts";
import type { ContextToolbarPresenter } from "./contextToolbarPresenter.ts";
import { placePopover } from "./toolbarPopover.ts";
import { useToolbarKeys } from "./toolbarKeys.ts";
import { SectionBoundary, sectionFailed } from "./blocks/sectionBoundary.tsx";
import {
  type AgentsWatch,
  type CellWatch,
  ComposedToolbar,
  type EditWatch,
} from "./composedToolbar.ts";
import { type ConnectorOffers, SelectionToolbarSource } from "./connectorOffers.ts";
import { ChoiceGrid } from "./choiceGrid.tsx";
import { TileChoices } from "./tileChoices.tsx";
import { StylePanel, type StylePorts } from "./stylePanel.tsx";
import { StyleSessions } from "./styleSession.ts";
import { MarkColorPanel } from "./markColorPanel.tsx";
import {
  type CellTools,
  choicePopupId,
  choicesOf,
  controlCell,
  markColorPopupId,
  moreCell,
  popoverPopupId,
  popupId,
  tagsPopupId,
} from "./toolbarCells.tsx";
import { translate } from "./language.ts";
import { currentPlatform } from "./keyboard/keyPress.ts";
import { PluginTagsPanel } from "./plugins/pluginToolbarPanels.tsx";
import { ToolbarLibrary } from "./toolbarLibrary.tsx";

export type { CellWatch, EditWatch } from "./composedToolbar.ts";

/**
 * What the toolbar is given.
 */
export interface ContextToolbarProps {
  readonly instances: KindInstances;
  /**
   * The selected connectors' sections (#62), offered beside the kinds'; none when left out.
   */
  readonly connectors?: ConnectorOffers;
  readonly presenter: ContextToolbarPresenter;
  /**
   * The board's edit lifecycle, or null before the board is open.
   */
  readonly edits: EditWatch | null;
  lockedBy(id: string): string | undefined;
  /**
   * Who the viewer is on this board, which marks their own reactions (#232, ADR-0184); null while
   * the board has not said.
   */
  self?(): Reactor | null;
  /**
   * Whether an agent or a model is set up (#107), which is when Ask an agent shows; the item is
   * absent while this is left out.
   */
  readonly agents?: AgentsWatch;
  /**
   * The cell selected inside a table (#1410), whose sections show while one is held; none when
   * left out.
   */
  readonly cells?: CellWatch;
  /**
   * Runs what a control does: its command once per input as one change, or an edit.
   */
  run(does: ActionTarget): void;
  /**
   * Opens the selection's menu at a point in the window, with `folded` above its own rows.
   */
  more(at: Point, folded: readonly MenuRow[]): void;
  /**
   * Lets the wheel and a middle drag over the bar move the board; answers the stop.
   */
  listenToSurface?(element: HTMLElement): () => void;
  /**
   * Whether the menu More opened is open now, which More says to assistive technology.
   */
  readonly menuOpen?: boolean;
  /**
   * Gives the keyboard back to the board, for Escape on the bar.
   */
  focusBoard?(): void;
  /**
   * What a style item's popover may do: preview, set, and read recent colors. Without it the
   * style items run their More rows only.
   */
  readonly styles?: StylePorts;
  /**
   * Says a short message on the board, for a press that skipped blocks someone else holds (#83).
   */
  say?(message: BoardMessage): void;
}

/**
 * The attribute the rail also carries: a toggle that is on is drawn on the selection's soft blue.
 */
const SELECTION_BLUE: Readonly<Record<string, string>> = Object.freeze({ [SELECTION_TOOLS]: "" });

/**
 * Nothing to do: a board that gives no way back to it from the bar.
 */
const STAY = (): void => {};

/**
 * The bar's cells: each run of one group's sections, a full-height rule between runs, then More.
 */
function barCells(
  shown: readonly ComposedSection[],
  tools: CellTools,
  more: ReactNode,
): ReactNode[] {
  const cells: ReactNode[] = [];
  for (const run of groupRuns(shown)) {
    for (const section of run) cells.push(sectionCells(section, tools));
    cells.push(<Rule key={`rule.${run[0]?.id ?? ""}`} />);
  }
  cells.push(more);
  return cells;
}

/**
 * One section's cells inside its own boundary (#95): a section whose cells throw, here or while
 * they draw, is left off the bar and the rest keep working.
 */
function sectionCells(section: ComposedSection, tools: CellTools): ReactNode {
  let cells: ReactNode[];
  try {
    cells = section.controls.map((entry) => controlCell(section, entry, tools));
  } catch (thrown) {
    sectionFailed(section.id, thrown);
    return null;
  }
  return (
    <SectionBoundary key={`section.${section.id}`} id={section.id} section={section}>
      {cells}
    </SectionBoundary>
  );
}

/**
 * Who holds the selected blocks, at the bar's start (#83): "Held by Ada", or "1 of 3 held by Ada"
 * when the controls act on the rest. Read by assistive technology as it changes.
 */
function HeldReadout(props: { readonly text: string }): ReactNode {
  return (
    <span
      role="status"
      data-held-readout=""
      className="text-caption text-muted-foreground flex items-center whitespace-nowrap px-[var(--space-2)]"
    >
      {props.text}
    </span>
  );
}

/**
 * A press, or a style chosen, over a selection part of which someone else holds: it acts on the
 * rest (the composition left the held blocks out) and says what it skipped and why (#83).
 */
function useSkipping(
  readout: HeldNotice | null,
  say: ((message: BoardMessage) => void) | undefined,
  run: (does: ActionTarget) => void,
  styles: StylePorts | undefined,
): { run(does: ActionTarget): void; readonly ports: StylePorts | undefined } {
  return useMemo(() => {
    // Only a selection held in part skips anything; one held whole is dimmed instead.
    const tell = () => {
      if (readout !== null && !readout.whole) {
        say?.(translate("ctb.skipped", { what: readout.text }));
      }
    };
    return {
      run: (does: ActionTarget) => {
        run(does);
        tell();
      },
      ports: styles === undefined ? undefined : {
        previewStyle: (ids, patch) => styles.previewStyle(ids, patch),
        recentColors: () => styles.recentColors(),
        blocks: (ids) => styles.blocks?.(ids) ?? [],
        brand: styles.brand,
        ...(styles.forgetColor === undefined
          ? {}
          : { forgetColor: (color: string) => styles.forgetColor?.(color) }),
        ...(styles.keepColor === undefined
          ? {}
          : { keepColor: (color: string) => styles.keepColor?.(color) }),
        ...(styles.eyedropper === undefined ? {} : {
          eyedropper: (ids: readonly string[], field: "fill" | "border" | "textColor") =>
            styles.eyedropper?.(ids, field),
        }),
        ...(styles.subscribeColors === undefined ? {} : {
          subscribeColors: (listener: () => void) =>
            styles.subscribeColors?.(listener) ?? (() => {}),
        }),
        restyle: (ids, patch) => {
          styles.restyle(ids, patch);
          tell();
        },
        tags: () => styles.tags?.() ?? [],
        runTags: (command, input) => {
          styles.runTags?.(command, input);
          tell();
        },
      },
    };
  }, [readout, say, run, styles]);
}

/**
 * The kit's rule between groups: gray, 1 wide, the bar's full height, edge to edge.
 */
function Rule(): ReactNode {
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      className="nui-context-toolbar__rule"
    />
  );
}

/**
 * Hands the bar's element and drawn size to the presenter for as long as it is on screen.
 */
function usePresenterElement(
  presenter: ContextToolbarPresenter,
  listenToSurface: ((element: HTMLElement) => () => void) | undefined,
): React.RefObject<HTMLDivElement | null> {
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = element.current;
    presenter.attach(bar);
    if (bar === null) return;
    // The drawn size reaches the presenter from a ResizeObserver, so placing it reads no layout.
    // The popup hangs outside the bar's box (it is placed absolutely), so it never sizes the bar.
    const observer = new ResizeObserver(([entry]) => {
      const box = entry?.borderBoxSize?.[0];
      if (box !== undefined) presenter.sized(box.inlineSize, box.blockSize);
    });
    observer.observe(bar);
    const stopSurface = listenToSurface?.(bar) ?? (() => {});
    return () => {
      observer.disconnect();
      stopSurface();
      presenter.attach(null);
    };
  }, [presenter, listenToSurface]);
  return element;
}

/**
 * Whether an event started inside the bar's open popup, whose presses and keys are its own.
 */
function inPopup(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-toolbar-popup]") !== null;
}

/**
 * The open popup, by its cell's id, and whether it was opened from the keyboard; a press outside
 * the bar closes it.
 */
function useOpenPopup(
  element: React.RefObject<HTMLDivElement | null>,
): {
  readonly open: string | null;
  readonly keyboard: boolean;
  toggle(id: string, keyboard: boolean): void;
  show(id: string): void;
  close(): void;
} {
  const [state, setState] = useState<{ open: string | null; keyboard: boolean }>({
    open: null,
    keyboard: false,
  });
  const current = useRef<string | null>(null);
  useEffect(() => {
    current.current = state.open;
  }, [state.open]);
  // The open popup leaves over one beat first (menuExit.ts); the beat closes only the popup it
  // was for, so one opened from another cell meanwhile stays.
  const close = useCallback(() => {
    const was = current.current;
    const drawn = element.current?.querySelector("[data-toolbar-popup]");
    holdMenuExit(drawn instanceof HTMLElement ? drawn : null, () => {
      setState((now) => now.open === was ? { open: null, keyboard: false } : now);
    });
  }, [element]);
  const toggle = useCallback((id: string, keyboard: boolean) => {
    setState((now) => now.open === id ? { open: null, keyboard: false } : { open: id, keyboard });
  }, []);
  const show = useCallback((id: string) => setState({ open: id, keyboard: false }), []);
  useEffect(() => {
    if (state.open === null) return;
    const outside = (event: PointerEvent) => {
      const bar = element.current;
      if (bar !== null && event.target instanceof Node && !bar.contains(event.target)) close();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [state.open, element, close]);
  return { ...state, toggle, show, close };
}

/**
 * A popup closing with the keyboard in it (a choice made with Enter, Escape, Tab) gives the
 * keyboard back to the cell that opened it, as a menu button does; one closed by a press
 * elsewhere leaves it where the press put it. One opened with the pointer during an edit gives
 * it back to the text instead (`backToEdit`).
 */
function giveKeyboardToCell(bar: HTMLElement | null, open: string | null): void {
  if (bar === null || open === null || !inPopup(bar.ownerDocument.activeElement)) return;
  const cell = bar.querySelector(`[data-item="${CSS.escape(open)}"]`);
  if (cell instanceof HTMLElement) cell.focus();
}

/**
 * After a popup opened with the pointer closes during an edit (a size chosen, typed into the
 * size box), the keyboard goes back to the text with its selection as it was, so typing goes on
 * (#203). False when no edit is open, or the popup was opened from the keyboard and its cell
 * takes the keyboard back.
 */
function backToEdit(edits: EditWatch | null, keyboard: boolean): boolean {
  if (keyboard || edits === null || edits.phase !== "editing") return false;
  return edits.refocus?.() ?? false;
}

/**
 * What an open popup shows: a style item's popover or menu, a menu control's choices, or a menu
 * shown as a library (the shape's type, #1029).
 */
type OpenPopup =
  | { readonly popover: PopoverView; readonly label: string }
  | { readonly target: StyleTarget; readonly label: string }
  | { readonly color: MarkColorTarget; readonly label: string }
  | { readonly tags: TagTarget; readonly label: string }
  | {
    readonly library: MenuLibrary;
    readonly choices: readonly ControlChoice[];
    readonly rows: readonly MenuRow[];
    readonly label: string;
  }
  | {
    readonly rows: readonly MenuRow[];
    readonly label: string;
    /**
     * Whether the rows are actions (Align's), drawn with their glyphs, rather than one choice of
     * several (a frame's format), drawn as radio rows.
     */
    readonly actions: boolean;
    /**
     * Whether a choice's rows are drawn with their glyphs too (a shape's outlines, #92).
     */
    readonly glyphs: boolean;
    /**
     * Whether the rows are a grid of their glyphs (a line's caps, #90).
     */
    readonly grid: boolean;
    /**
     * Whether the grid is Align's island of glyphs over labeled rows (#1737).
     */
    readonly tiles: boolean;
  };

/**
 * What the cell whose popup is open shows, or undefined.
 */
function openTarget(
  shown: readonly ComposedSection[],
  open: string | null,
): OpenPopup | undefined {
  if (open === null) return undefined;
  for (const section of shown) {
    for (const entry of section.controls) {
      const color = entry.markColor;
      if (color !== undefined && markColorPopupId(section, entry) === open) {
        return { color, label: entry.control.label };
      }
      const rows = choicesOf(entry);
      if (rows !== undefined && choicePopupId(section, entry) === open) {
        const action = entry.control.action;
        if ("choices" in action && action.library !== undefined) {
          const { library, choices } = action;
          return { library, choices, rows, label: entry.control.label };
        }
        const actions = "choices" in action && action.shows === "icon";
        const glyphs = "choices" in action && action.shows === "chosen";
        const tiles = "choices" in action && action.shows === "tiles";
        const grid = tiles || ("choices" in action && action.shows === "grid");
        return { rows, label: entry.control.label, actions, glyphs, grid, tiles };
      }
      const target = entry.panel;
      if (target !== undefined && popupId(target) === open) {
        return { target, label: entry.control.label };
      }
      if (entry.tags !== undefined && tagsPopupId(section, entry) === open) {
        return { tags: entry.tags, label: entry.control.label };
      }
      if (entry.popover !== undefined && popoverPopupId(section, entry) === open) {
        return { popover: entry.popover, label: entry.control.label };
      }
    }
  }
  return undefined;
}

/**
 * A menu control's rows as the kit's Menu draws them: actions with their glyphs, or one choice of
 * several as radio rows; a row holding rows is a submenu of them (a layout engine's directions,
 * #1264); a row a key also runs shows the key at its end (Align's Alt keys, #1307).
 */
function menuItems(
  rows: readonly MenuRow[],
  drawn: { readonly actions: boolean; readonly glyphs: boolean },
): NuiMenuItem[] {
  return rows.map((row): NuiMenuItem => ({
    ...(drawn.actions
      ? { type: "item", icon: row.icon ?? false }
      : { type: "radio", checked: row.checked === true }),
    ...(drawn.glyphs ? { icon: row.icon ?? false } : {}),
    ...("items" in row.does ? { type: "submenu", items: menuItems(row.does.items, drawn) } : {}),
    label: row.label,
    value: row.id,
    ...(row.kbd === undefined ? {} : { kbd: row.kbd }),
    ...(row.disabled === undefined ? {} : { disabled: true, description: row.disabled }),
  }));
}

/**
 * The row of `rows`, or of their submenus, whose id is `value`.
 */
function rowNamed(rows: readonly MenuRow[], value: string): MenuRow | undefined {
  for (const row of rows) {
    if (row.id === value) return row;
    const found = "items" in row.does ? rowNamed(row.does.items, value) : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The width of a menu whose rows show keys, in pixels.
 */
const MENU_WITH_KEYS_WIDTH = 340;

/**
 * How wide a menu control's menu is: wide enough for its longest row beside a key (Distribute
 * horizontally and Alt Shift H, #1307), for rows with glyphs, or for plain choices.
 */
function menuWidth(opened: {
  readonly rows: readonly MenuRow[];
  readonly actions: boolean;
  readonly glyphs: boolean;
}): number {
  if (opened.rows.some((row) => row.kbd !== undefined)) return MENU_WITH_KEYS_WIDTH;
  return opened.actions || opened.glyphs ? 240 : 180;
}

/**
 * What an open popup draws: the style panel, a library of a menu control's choices (#1029), or the
 * kit's Menu of them, each running its command; nothing for a style item when the bar has no
 * style popovers.
 */
function popupBody(
  opened: OpenPopup,
  props: {
    readonly styles: StylePorts | undefined;
    readonly keyboard: boolean;
    readonly sessions?: StyleSessions;
    run(does: ActionTarget): void;
    close(): void;
  },
): ReactNode {
  if ("popover" in opened) {
    return opened.popover.draw({
      label: opened.label,
      keyboard: props.keyboard,
      run: props.run,
      onClose: props.close,
    });
  }
  if ("color" in opened) {
    return (
      <MarkColorPanel
        target={opened.color}
        label={opened.label}
        ports={props.styles}
        keyboard={props.keyboard}
        run={props.run}
        onClose={props.close}
      />
    );
  }
  if ("library" in opened) {
    return (
      <ToolbarLibrary
        label={opened.label}
        library={opened.library}
        choices={opened.choices}
        rows={opened.rows}
        autoFocus={props.keyboard}
        onChoose={(row) => {
          props.run(row.does);
          props.close();
        }}
        onClose={() => props.close()}
      />
    );
  }
  if ("rows" in opened && opened.tiles) {
    return (
      <TileChoices
        label={opened.label}
        rows={opened.rows}
        autoFocus={props.keyboard}
        onChoose={(row) => {
          props.run(row.does);
          props.close();
        }}
        onClose={() => props.close()}
      />
    );
  }
  if ("rows" in opened && opened.grid) {
    return (
      <ChoiceGrid
        label={opened.label}
        rows={opened.rows}
        autoFocus={props.keyboard}
        onChoose={(row) => {
          props.run(row.does);
          props.close();
        }}
        onClose={() => props.close()}
      />
    );
  }
  if ("rows" in opened) {
    return (
      <Nui.Menu
        label={opened.label}
        items={menuItems(opened.rows, opened)}
        width={menuWidth(opened)}
        platform={currentPlatform()}
        autoFocus={props.keyboard}
        onSelect={(value) => {
          const row = rowNamed(opened.rows, value);
          if (row !== undefined && row.disabled === undefined) props.run(row.does);
        }}
        onClose={() => props.close()}
      />
    );
  }
  if (props.styles === undefined) return null;
  if ("tags" in opened) {
    return (
      <PluginTagsPanel
        target={opened.tags}
        label={opened.label}
        ports={props.styles}
        keyboard={props.keyboard}
        onClose={props.close}
      />
    );
  }
  return (
    <StylePanel
      target={opened.target}
      label={opened.label}
      ports={props.styles}
      keyboard={props.keyboard}
      sessions={props.sessions}
      onClose={props.close}
    />
  );
}

/**
 * The context toolbar over the canvas.
 */
export const ContextToolbar = memo(function ContextToolbar(props: ContextToolbarProps): ReactNode {
  const { instances, presenter, edits, connectors } = props;
  // Composed once per change of the instances, the selected connectors or the edit, outside
  // React, and the same array while the bar would show and do the same: a move or a keystroke
  // draws nothing here.
  const composed = useMemo(
    () =>
      new ComposedToolbar(
        connectors === undefined ? instances : new SelectionToolbarSource(instances, connectors),
        edits,
        props.lockedBy,
        props.self,
        props.agents ?? null,
        props.cells ?? null,
      ),
    [instances, connectors, edits, props.lockedBy, props.self, props.agents, props.cells],
  );
  const sections = useSyncExternalStore(composed.subscribe, composed.sections, composed.sections);
  const room = useSyncExternalStore(presenter.subscribeRoom, presenter.room, presenter.room);
  // The bar is held to its room and to its kind's width cap, the rest folded into More (#1794).
  const { shown, folded } = useMemo(
    () => {
      const cap = composed.widthCap();
      return fitSections(sections, Number.isFinite(room) ? Math.min(room, cap) : cap);
    },
    [sections, room, composed],
  );
  const element = usePresenterElement(presenter, props.listenToSurface);
  useEffect(() => presenter.resized(), [presenter]);
  const keys = useToolbarKeys(element, "horizontal", props.focusBoard ?? STAY);
  const popup = useOpenPopup(element);
  const { run, more, styles } = props;
  // A popup whose cell the selection no longer offers is closed: nothing draws it.
  const opened = openTarget(shown, popup.open);
  // The open style popover's session, set as one change as the popover closes (#1708).
  const sessions = useMemo(() => new StyleSessions(), []);
  const closePopup = () => {
    // A session that set something leaves its preview for the board's answer to replace.
    const set = sessions.end();
    if (!set && opened !== undefined && "target" in opened) {
      styles?.previewStyle(opened.target.ids, null);
    }
    if (!backToEdit(edits, popup.keyboard)) giveKeyboardToCell(element.current, popup.open);
    popup.close();
  };
  useDismissal(presenter, opened, styles, popup.close, sessions);
  useEffect(() => presenter.subscribeRequests(popup.show), [presenter, popup.show]);
  const readout = useSyncExternalStore(composed.subscribe, composed.readout, composed.readout);
  const name = useSyncExternalStore(composed.subscribe, composed.name, composed.name);
  // A header that is its block's toolbar holds More too, so the bar is not drawn (the reference whiteboard's link card).
  const headerHolds = useSyncExternalStore(
    composed.subscribe,
    composed.headerHolds,
    composed.headerHolds,
  );
  const skipping = useSkipping(readout, props.say, run, styles);
  const tools: CellTools = {
    open: opened === undefined ? null : popup.open,
    toggle: popup.toggle,
    run: skipping.run,
    ports: skipping.ports,
  };
  const body = opened === undefined
    ? null
    : popupBody(opened, { styles, keyboard: popup.keyboard, sessions, run, close: closePopup });
  const moreButton = moreCell(props.menuOpen === true, (cell) => {
    const box = cell.getBoundingClientRect();
    const bar = element.current?.getBoundingClientRect();
    more({ x: box.left, y: (bar?.bottom ?? box.bottom) + 4 }, foldedRows(folded));
  });
  return (
    <div
      ref={element}
      data-context-toolbar=""
      data-region="toolbar"
      data-edit-keep=""
      data-visible="false"
      {...(headerHolds ? { "data-header-holds": "" } : {})}
      style={headerHolds ? HELD_BY_HEADER_STYLE : CONTAINER_STYLE}
      {...SELECTION_BLUE}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (inPopup(event.target)) return;
        // Escape on the bar while a popup it opened with the pointer is open closes the popup and
        // keeps the keyboard on its cell (#70); a second Escape goes back to the board.
        if (event.key === "Escape" && body !== null) {
          event.preventDefault();
          event.stopPropagation();
          closePopup();
          return;
        }
        keys.onKeyDown(event);
      }}
      onFocus={(event) => {
        if (!inPopup(event.target)) keys.onFocus(event);
      }}
      onBlur={keys.onBlur}
      onMouseDown={(event) => {
        if (!inPopup(event.target)) keys.onMouseDown(event);
      }}
    >
      <Nui.ContextToolbar
        label={name}
        {...(opened === undefined ? {} : { openId: popup.open ?? "" })}
        menu={body === null ? null : (
          // Keyed by its cell, so a popup opened while another was open is drawn anew and, opened
          // from the keyboard, takes the keyboard as the first one did (#1244).
          <PopupScope
            key={popup.open ?? ""}
            presenter={presenter}
            cell={popup.open}
            keyboard={popup.keyboard}
          >
            {body}
          </PopupScope>
        )}
        onAction={(_id, value) => {
          if (value === "close") closePopup();
        }}
      >
        {readout === null ? null : <HeldReadout text={readout.text} />}
        {barCells(shown, tools, moreButton)}
      </Nui.ContextToolbar>
    </div>
  );
});

/**
 * Closes the open popup when the board says so (#70): a gesture starts on it, or other blocks
 * are selected (or none). A style shown ahead of the core is taken back; the keyboard stays where
 * the board put it.
 */
function useDismissal(
  presenter: ContextToolbarPresenter,
  opened: OpenPopup | undefined,
  styles: StylePorts | undefined,
  close: () => void,
  sessions: StyleSessions,
): void {
  const now = useRef<{ opened: OpenPopup | undefined; styles: StylePorts | undefined }>({
    opened,
    styles,
  });
  now.current = { opened, styles };
  useEffect(() =>
    presenter.subscribeDismiss(() => {
      const { opened: open, styles: ports } = now.current;
      if (open === undefined) return;
      const set = sessions.end();
      if (!set && "target" in open) ports?.previewStyle(open.target.ids, null);
      close();
    }), [presenter, close, sessions]);
}

/**
 * The rectangle of an element on the canvas, from its rectangle in the window.
 */
function onCanvas(box: DOMRect, origin: Point): Rect {
  return { x: box.left - origin.x, y: box.top - origin.y, w: box.width, h: box.height };
}

/**
 * The least height a popup drawn `height` tall can be held to (#1320): its height less what each
 * part marked `data-popup-scroll` gives up when held down to its own `min-height` (the style
 * popover's colors keep two rows); undefined when it has no such part, so it is held to any
 * height and scrolls.
 */
function popupLeastHeight(element: HTMLElement, height: number): number | undefined {
  const parts = element.querySelectorAll<HTMLElement>("[data-popup-scroll]");
  if (parts.length === 0) return undefined;
  let gives = 0;
  for (const part of parts) {
    const floor = Number.parseFloat(getComputedStyle(part).minHeight);
    const drawn = part.getBoundingClientRect().height;
    gives += Math.max(0, drawn - (Number.isFinite(floor) ? floor : 0));
  }
  return Math.max(0, height - gives);
}

/**
 * Moves the open popup from where the kit hung it to where it goes (toolbarPopover.ts): beside
 * its cell, away from the selection, inside the safe area, no taller than its room, and slid over
 * the bar when its room is short of the least height it names; placed again when its content or
 * the bar moves.
 */
function usePopoverPlace(
  scope: React.RefObject<HTMLDivElement | null>,
  presenter: ContextToolbarPresenter,
  cell: string | null,
): void {
  useLayoutEffect(() => {
    const element = scope.current;
    if (element === null) return;
    const place = () => {
      const frame = presenter.popupFrame();
      const bar = element.closest("[data-context-toolbar]");
      const opener = cell === null ? null : bar?.querySelector(`[data-item="${CSS.escape(cell)}"]`);
      if (frame === null || !(opener instanceof HTMLElement)) return;
      // Measured where the kit hung it, with nothing of ours applied.
      element.style.translate = "";
      element.style.maxHeight = "";
      const box = onCanvas(element.getBoundingClientRect(), frame.origin);
      const placement = placePopover(
        onCanvas(opener.getBoundingClientRect(), frame.origin),
        frame.bar,
        { width: box.w, height: box.h, least: popupLeastHeight(element, box.h) },
        frame.safe,
        frame.side,
      );
      if (placement === null) return;
      element.style.maxHeight = `${placement.maxHeight}px`;
      element.style.translate = `${placement.x - box.x}px ${placement.y - box.y}px`;
      element.setAttribute("data-popup-side", placement.side);
    };
    place();
    // The content growing (a hex field opening) and the bar placed again both move it.
    const observer = new ResizeObserver(() => place());
    observer.observe(element);
    const stopPlaced = presenter.subscribePlaced(place);
    return () => {
      observer.disconnect();
      stopPlaced();
    };
  }, [scope, presenter, cell]);
}

/**
 * The open popup's own ground: the wheel over it scrolls it (the swatches) rather than moving the
 * board, as the bar's wheel does, and a press in it is marked as the popup's. It is placed by
 * `usePopoverPlace` and scrolls when taller than its room. It does not shrink to the kit's own
 * cap on the popup (the window's room on the side the kit hung it): its height is the room
 * `placePopover` gives it, which can be more when it is slid over the bar (#1320), and with no
 * cap while it is measured, so its whole height is measured.
 */
function PopupScope(
  props: {
    readonly presenter: ContextToolbarPresenter;
    readonly cell: string | null;
    readonly keyboard: boolean;
    readonly children: ReactNode;
  },
): ReactNode {
  const scope = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = scope.current;
    if (element === null) return;
    // A listener on the element itself stops the wheel before the bar's own listener hears it.
    const keep = (event: Event) => event.stopPropagation();
    element.addEventListener("wheel", keep, { passive: true });
    return () => element.removeEventListener("wheel", keep);
  }, []);
  usePopoverPlace(scope, props.presenter, props.cell);
  return (
    <div
      ref={scope}
      data-toolbar-popup=""
      data-opened-by={props.keyboard ? "keyboard" : "pointer"}
      className="flex min-h-0 shrink-0 flex-col overflow-auto"
    >
      {props.children}
    </div>
  );
}

/**
 * Where the bar's element starts: at the canvas's top left, above the cards, hidden until the
 * presenter moves it into place.
 */
const CONTAINER_STYLE: React.CSSProperties = Object.freeze({
  position: "absolute",
  left: 0,
  top: 0,
  zIndex: "var(--z-panel)",
  visibility: "hidden",
  willChange: "transform",
});

/**
 * The bar's element while the selection's header is its toolbar (a link card's, as the reference
 * whiteboard's widget header): not drawn, whatever the presenter shows, so no bar of More alone
 * appears.
 */
const HELD_BY_HEADER_STYLE: React.CSSProperties = Object.freeze({
  ...CONTAINER_STYLE,
  display: "none",
});
