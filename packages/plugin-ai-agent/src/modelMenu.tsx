/**
 * @module
 * The chat's model menu (agent chat step 12d, docs/features/agent-chat.md section 5.24, ADR-0548):
 * a non-modal menu over the composer that lists the models each provider offers, grouped by provider,
 * with the favorites and the models used last first and one search field that narrows all of them.
 * Choosing a model sets the model of the agent the chat runs on and never opens a form; the menu holds
 * only names, never a key and never an address.
 *
 * It is a combobox: the keyboard stays in the search field, which names the highlighted row, so a
 * person types to narrow, moves with Up and Down (Page Up and Page Down by a screenful, Ctrl Home and
 * Ctrl End to the ends), chooses with Enter, keeps a favorite with Ctrl D and closes with Escape,
 * which is the menu's before it is the chat's (ADR-0534). Only the rows in view are drawn, so a
 * menu of twenty providers of five hundred models costs the same as one of five. It enters and
 * leaves with the menu motion and, under reduced motion, is there or not.
 *
 * ```mermaid
 * flowchart TB
 *   MENU["ModelMenu: non-modal, over the composer"] --> SEARCH["search field: names the highlighted row"]
 *   MENU --> LIST["listbox: windowed rows, one menu-row each"]
 *   MENU --> FOOT["Manage providers"]
 *   SEARCH -->|"Up, Down, Enter, Ctrl D, Escape"| LIST
 * ```
 */
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { SIZE } from "@notorious/ui";
import { animateSurface } from "@notorious/ui/motion";
import { useTranslate } from "./aiAgentWords.ts";
import { pageIsRightToLeft } from "./chatLayerHooks.ts";
import {
  HeadRowView,
  ModelRowView,
  NoteRowView,
  type RowActions,
  RowControls,
  SkeletonRowView,
} from "./modelMenuRow.tsx";
import {
  firstActive,
  type MenuChoices,
  type MenuProvider,
  menuRows,
  moveActive,
  rowWindow,
} from "./modelMenuRows.ts";

/**
 * The rows drawn beyond those in view, so a fast scroll never shows a gap.
 */
const OVERSCAN = 4;

/**
 * The rows a Page Up or a Page Down moves by.
 */
const PAGE = 8;

/**
 * The most rows the list shows before it scrolls: a group longer than 12 rows scrolls inside the
 * menu (section 5.24).
 */
const MOST_VISIBLE_ROWS = 12;

/**
 * What the menu is given.
 */
export interface ModelMenuProps {
  readonly id: string;
  readonly providers: readonly MenuProvider[];
  readonly choices: MenuChoices;
  /**
   * The time now, in milliseconds, which "Last updated" is said against.
   */
  readonly now: number;
  /**
   * Whether the menu is on its way out: it runs its exit, then says it is gone.
   */
  readonly closing: boolean;
  readonly onGone: () => void;
  /**
   * Asks to close; `restoreFocus` gives the keyboard back to the chip.
   */
  readonly onClose: (restoreFocus: boolean) => void;
  readonly onPick: (provider: string, model: string) => void;
  readonly onFavorite: (provider: string, model: string, favorite: boolean) => void;
  readonly onRefresh: (provider: string) => void;
  readonly onManage: () => void;
  /**
   * The chip, which a press on is the chip's own and never closes the menu.
   */
  readonly outside: RefObject<HTMLElement | null>;
  /**
   * A calm line about the last choice (a model that went away), or none.
   */
  readonly notice?: string | null;
}

/**
 * The listbox's state: what is typed, the highlighted row and how far it is scrolled.
 */
function useListState(props: ModelMenuProps) {
  const translate = useTranslate();
  const [query, setQuery] = useState("");
  const shown = useDeferredValue(query);
  const rows = useMemo(
    () =>
      menuRows(
        props.providers,
        props.choices,
        shown,
        (section) =>
          translate(
            section === "favorites" ? "agentChat.model.favorites" : "agentChat.model.recents",
          ),
      ),
    [props.providers, props.choices, shown, translate],
  );
  const [active, setActive] = useState(() => firstActive(rows));
  const [scrollTop, setScrollTop] = useState(0);
  // The highlight follows the rows: the chosen model when the menu opens, the first match after a
  // search, and never a row that is gone.
  useEffect(() => {
    setActive((now) => rows[now]?.kind === "model" ? now : firstActive(rows));
  }, [rows]);
  // A new search starts at its first match, not at the row the last search left the highlight on.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setActive(firstActive(rows));
    setScrollTop(0);
  }, [shown]);
  return { translate, query, setQuery, shown, rows, active, setActive, scrollTop, setScrollTop };
}

/**
 * The model menu.
 */
export function ModelMenu(props: ModelMenuProps): ReactNode {
  const state = useListState(props);
  const { translate, rows, active } = state;
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const listId = useId();
  useSurface(box, field, props);
  useAwayPress(box, props);
  const rowHeight = SIZE["menu-row"];
  const high = viewport.current?.clientHeight || rowHeight * MOST_VISIBLE_ROWS;
  const range = rowWindow(state.scrollTop, high, rowHeight, rows.length, OVERSCAN);
  // The position of each model among the models, for a screen reader, made once for the rows.
  const ordinals = useMemo(() => {
    let count = 0;
    return rows.map((row) => row.kind === "model" ? ++count : 0);
  }, [rows]);
  const total = ordinals.reduce((most, one) => Math.max(most, one), 0);
  // The models the providers list, once each: the favorites and recent rows repeat some of them.
  const listed = rows.filter((row) => row.kind === "model" && row.section === "provider").length;
  const visible = rows.slice(range.start, range.end).map((row, offset) => ({
    row,
    index: range.start + offset,
  }));
  const actions: RowActions = {
    onPick: props.onPick,
    onFavorite: props.onFavorite,
    onRefresh: props.onRefresh,
    onHover: (index) => state.setActive(index),
  };
  const move = (delta: number) => {
    const next = moveActive(rows, active, delta);
    state.setActive(next);
    keepInView(viewport.current, next, rowHeight);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) =>
    handleKey(event, {
      rows,
      active,
      move,
      props,
      field: field.current,
      settled: state.query === state.shown,
    });
  const optionId = (index: number) => `${listId}-${index}`;
  return (
    <div
      ref={box}
      id={props.id}
      role="dialog"
      aria-modal="false"
      aria-label={translate("agentChat.model.choose")}
      data-model-menu=""
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        // The keyboard left the menu for somewhere else (Tab past the end): it closes, and the keyboard
        // stays where it went. A press elsewhere is handled by its own listener.
        const next = event.relatedTarget;
        if (!(next instanceof Node) || box.current?.contains(next)) return;
        if (!props.outside.current?.contains(next)) props.onClose(false);
      }}
      className="absolute bottom-full z-[var(--z-float)] flex flex-col overflow-hidden border-[length:var(--stroke-hairline)] border-solid border-border bg-popover text-popover-foreground shadow-float-raised outline-none"
      style={{
        insetInlineStart: 0,
        marginBottom: "var(--space-2)",
        width: "var(--menu-width)",
        maxWidth: "100%",
        padding: "var(--menu-padding)",
        gap: "var(--space-1)",
        borderRadius: "var(--radius-menu)",
      }}
    >
      <SearchField
        field={field}
        value={state.query}
        listId={listId}
        activeId={active >= range.start && active < range.end ? optionId(active) : undefined}
        label={translate("agentChat.model.search")}
        onChange={state.setQuery}
      />
      <div
        ref={viewport}
        data-model-viewport=""
        onScroll={(event) => state.setScrollTop(event.currentTarget.scrollTop)}
        style={{
          position: "relative",
          overflowY: "auto",
          maxHeight: `calc(var(--menu-row) * ${MOST_VISIBLE_ROWS})`,
          height: `calc(var(--menu-row) * ${Math.min(rows.length, MOST_VISIBLE_ROWS)})`,
        }}
      >
        <div style={{ height: `calc(var(--menu-row) * ${rows.length})`, position: "relative" }}>
          <div
            id={listId}
            // A listbox holds options; while there are none (lists still being read) it is a group.
            role={total > 0 ? "listbox" : "group"}
            aria-label={translate("agentChat.model.menu")}
            data-model-list=""
            style={{ position: "absolute", inset: 0 }}
          >
            {visible.map(({ row, index }) => (
              <RowView
                key={row.key}
                row={row}
                index={index}
                active={index === active}
                position={ordinals[index] ?? 0}
                total={total}
                optionId={optionId(index)}
                now={props.now}
                actions={actions}
              />
            ))}
          </div>
          {/* The buttons are drawn over the list, never inside it: a listbox holds options only. */}
          <div
            data-model-controls=""
            style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
          >
            {visible.map(({ row, index }) => (
              <RowControls
                key={row.key}
                row={row}
                index={index}
                translate={translate}
                actions={actions}
              />
            ))}
          </div>
        </div>
      </div>
      {rows.length === 0 || (state.shown !== "" && total === 0)
        ? <EmptyLine text={translate("agentChat.model.noMatch")} />
        : (
          <CountLine
            text={listed === 0 ? "" : translate("agentChat.model.count", { count: listed })}
          />
        )}
      <Footer onManage={props.onManage} />
      <span role="status" className="sr-only" data-model-live="">
        {props.notice ?? translate("agentChat.model.count", { count: total })}
      </span>
      {props.notice === null || props.notice === undefined ? null : <Notice text={props.notice} />}
    </div>
  );
}

/**
 * One row, by its kind.
 */
function RowView(
  props: {
    readonly row: ReturnType<typeof menuRows>[number];
    readonly index: number;
    readonly active: boolean;
    readonly position: number;
    readonly total: number;
    readonly optionId: string;
    readonly now: number;
    readonly actions: RowActions;
  },
): ReactNode {
  const translate = useTranslate();
  const { row, index } = props;
  if (row.kind === "head") {
    return (
      <HeadRowView
        row={row}
        index={index}
        now={props.now}
        translate={translate}
        actions={props.actions}
      />
    );
  }
  if (row.kind === "note") return <NoteRowView row={row} index={index} translate={translate} />;
  if (row.kind === "skeleton") return <SkeletonRowView index={index} />;
  return (
    <ModelRowView
      row={row}
      index={index}
      active={props.active}
      position={props.position}
      total={props.total}
      optionId={props.optionId}
      translate={translate}
      actions={props.actions}
    />
  );
}

/**
 * The search field: the combobox's input. It names the highlighted row, so the keyboard never leaves it.
 */
function SearchField(
  props: {
    readonly field: RefObject<HTMLInputElement | null>;
    readonly value: string;
    readonly listId: string;
    readonly activeId: string | undefined;
    readonly label: string;
    readonly onChange: (value: string) => void;
  },
): ReactNode {
  return (
    <label
      className="flex items-center text-popover-foreground focus-within:ring-[length:var(--focus-ring-width)] focus-within:ring-selection"
      style={{
        gap: "var(--space-2)",
        height: "var(--control-sm)",
        padding: "0 var(--row-padding-x)",
        borderRadius: "var(--radius-menu-row)",
        background: "var(--muted)",
      }}
    >
      <Nui.Icon name="search" size="md" style={{ color: "var(--muted-foreground)" }} />
      <input
        ref={props.field}
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={props.listId}
        aria-activedescendant={props.activeId}
        aria-autocomplete="list"
        aria-label={props.label}
        aria-keyshortcuts="Control+D"
        placeholder={props.label}
        spellCheck={false}
        autoComplete="off"
        maxLength={200}
        value={props.value}
        data-model-search=""
        onChange={(event) => props.onChange(event.target.value)}
        className="min-w-0 flex-1 border-0 bg-transparent p-0 text-foreground outline-none placeholder:text-subtle-foreground"
        style={{ font: "inherit", fontSize: "var(--text-small-size)" }}
      />
    </label>
  );
}

/**
 * The line a search with nothing in it says.
 */
function EmptyLine(props: { readonly text: string }): ReactNode {
  return (
    <p
      data-model-empty=""
      className="m-0 text-muted-foreground"
      style={{
        padding: "0 var(--row-padding-x)",
        fontSize: "var(--text-small-size)",
        lineHeight: "var(--text-small-line)",
      }}
    >
      {props.text}
    </p>
  );
}

/**
 * How many models the list holds, said where the eye is, so a list longer than the rows in view
 * does not read as the whole list; nothing while there are none. The same words are said once to a
 * screen reader by the live region, so this line is hidden from it.
 */
function CountLine(props: { readonly text: string }): ReactNode {
  if (props.text === "") return null;
  return (
    <p
      data-model-count=""
      aria-hidden="true"
      className="m-0 text-muted-foreground"
      style={{
        padding: "0 var(--row-padding-x)",
        fontSize: "var(--text-caption-size)",
        lineHeight: "var(--text-caption-line)",
      }}
    >
      {props.text}
    </p>
  );
}

/**
 * The calm line about a choice that did not take (a model that went away).
 */
function Notice(props: { readonly text: string }): ReactNode {
  return (
    <p
      data-model-notice=""
      aria-hidden="true"
      className="m-0 text-muted-foreground"
      style={{
        padding: "0 var(--row-padding-x)",
        fontSize: "var(--text-caption-size)",
        lineHeight: "var(--text-caption-line)",
      }}
    >
      {props.text}
    </p>
  );
}

/**
 * The foot: a separator and Manage providers, which opens Settings, Agents.
 */
function Footer(props: { readonly onManage: () => void }): ReactNode {
  const translate = useTranslate();
  return (
    <>
      <Nui.Separator />
      <Nui.Button
        variant="ghost"
        size="sm"
        icon="settings"
        data-model-manage=""
        onClick={props.onManage}
      >
        {translate("agentChat.model.manage")}
      </Nui.Button>
    </>
  );
}

/**
 * Moves the list's scroll so the row at `index` is in view.
 */
function keepInView(list: HTMLElement | null, index: number, rowHeight: number): void {
  if (list === null || index < 0) return;
  const top = index * rowHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (top + rowHeight > list.scrollTop + list.clientHeight) {
    list.scrollTop = top + rowHeight - list.clientHeight;
  }
}

/**
 * Whether Ctrl is held with no other modifier, so Ctrl Shift D and the like are not the menu's.
 */
function isExactlyControl(event: KeyboardEvent<HTMLElement>): boolean {
  return event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey;
}

/**
 * What a key press in the menu needs.
 */
interface KeyContext {
  readonly rows: ReturnType<typeof menuRows>;
  readonly active: number;
  readonly move: (delta: number) => void;
  readonly props: ModelMenuProps;
  readonly field: HTMLInputElement | null;
  /**
   * Whether the rows are for what is typed now: the list follows the field a beat behind, so a
   * choice made in that beat would pick from the rows before the last key.
   */
  readonly settled: boolean;
}

/**
 * The menu's keys: Escape closes it before it leaves the chat, Up, Down, Page Up and Page Down move
 * the highlight, Ctrl Home and Ctrl End go to the ends, Enter chooses and Ctrl D (and no other chord
 * with D) keeps a favorite. Escape is the menu's wherever the keyboard is in it; every other key is
 * the search field's alone, so Enter on Manage providers or on a Refresh button is that button's
 * own and never chooses the highlighted model. Other keys are the field's, so typing narrows.
 */
function handleKey(event: KeyboardEvent<HTMLElement>, context: KeyContext): void {
  if (event.nativeEvent.isComposing) return;
  const { rows, active, props } = context;
  const row = rows[active];
  const handled = (): void => {
    event.preventDefault();
    event.stopPropagation();
  };
  if (event.key === "Escape") {
    handled();
    props.onClose(true);
    return;
  }
  if (event.target !== context.field) return;
  switch (event.key) {
    case "ArrowDown":
      handled();
      context.move(1);
      return;
    case "ArrowUp":
      handled();
      context.move(-1);
      return;
    case "PageDown":
      handled();
      context.move(PAGE);
      return;
    case "PageUp":
      handled();
      context.move(-PAGE);
      return;
    case "Home":
    case "End":
      if (!isExactlyControl(event)) return;
      handled();
      context.move(event.key === "Home" ? -Infinity : Infinity);
      return;
    case "Enter":
      handled();
      if (context.settled && row?.kind === "model") props.onPick(row.provider, row.model);
      return;
    default:
      if (isExactlyControl(event) && event.key.toLowerCase() === "d" && row?.kind === "model") {
        handled();
        props.onFavorite(row.provider, row.model, !row.favorite);
      }
  }
}

/**
 * The menu's life as a surface: the search field takes the keyboard when it opens, it enters with
 * the menu motion, and it leaves with the exit before it says it is gone.
 */
function useSurface(
  box: RefObject<HTMLDivElement | null>,
  field: RefObject<HTMLInputElement | null>,
  props: ModelMenuProps,
): void {
  useLayoutEffect(() => {
    if (box.current === null) return;
    field.current?.focus({ preventScroll: true });
    void animateSurface(box.current, "menu.enter", {
      origin: pageIsRightToLeft() ? "bottom right" : "bottom left",
    });
  }, []);
  const wasClosing = useRef(false);
  useEffect(() => {
    if (box.current === null) return;
    if (props.closing) {
      wasClosing.current = true;
      void animateSurface(box.current, "menu.exit").then(props.onGone);
    } else if (wasClosing.current) {
      wasClosing.current = false;
      void animateSurface(box.current, "menu.enter");
    }
  }, [props.closing]);
}

/**
 * A press away from the menu and its chip closes it, leaving the keyboard where the press went.
 */
function useAwayPress(box: RefObject<HTMLDivElement | null>, props: ModelMenuProps): void {
  useEffect(() => {
    const away = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (box.current?.contains(target) || props.outside.current?.contains(target)) return;
      props.onClose(false);
    };
    globalThis.addEventListener("pointerdown", away, true);
    return () => globalThis.removeEventListener("pointerdown", away, true);
  }, [props.onClose, props.outside]);
}
