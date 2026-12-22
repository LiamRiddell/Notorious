/**
 * @module
 * The find bar (#210): a glass bar at the top center of the board, 400 pixels wide and 8 below
 * the top, opened by Ctrl+F. It holds the field, the count ("3 of 12", "No results"), Previous and
 * Next, a filter for the kind of content to look in, Select all and Close. Typing lists the
 * matches at once; Enter or F3 goes to the next, Shift+Enter or Shift+F3 to the previous, Alt+Enter
 * selects them all, and Escape closes the bar and leaves the current match selected. Every button
 * runs a registered command, so nothing here is out of an agent's reach.
 *
 * Find and replace (#1252) is held back for the MVP (`search.findReplace`, ADR-0421): the chevron at the
 * start of the field, the second row with the replacement, Replace and Replace all, and Match case
 * and Whole word are not drawn while the three replace commands are not registered. `app.find.set`
 * still accepts `replacing` and `replacement`, which nothing draws. With the developer switch the
 * chevron, or Ctrl+H, shows the row, and Replace and Replace all run `board.text.replace`, one
 * change and one undo step.
 *
 * ```mermaid
 * flowchart LR
 *   FIELD["Field: typing"] -->|"app.find.set"| LIST["Matches in reading order"]
 *   FIELD -->|"Enter, Shift+Enter"| STEP["app.find.next, app.find.previous"]
 *   FIELD -->|"Alt+Enter"| ALL["app.find.select_all"]
 *   FIELD -->|"Escape"| CLOSE["app.find.close"]
 *   FILTER["Filter"] -->|"app.find.set"| LIST
 *   WITH["Held: Replace with field, Match case, Whole word"] -.->|"app.find.set"| LIST
 *   WITH -.->|"Enter"| ONE["app.find.replace"]
 *   WITH -.->|"Ctrl+Enter"| EVERY["app.find.replace_all"]
 * ```
 */
import {
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { FIND_FILTERS, type FindFilter } from "@notorious/commands";
import { commandIsShown } from "./blocks/pluginRows.ts";
import type { FindView } from "./boardFind.ts";
import { canReplaceIn, replaceMessage } from "./boardReplace.ts";
import type { CanvasInsets } from "./canvasInsets.ts";
import { useCanvasInset } from "./canvasInsetHook.ts";
import { translate, useTranslate } from "./language.ts";
import { focusBoard } from "./boardFocus.ts";
import { holdsKeyboard } from "./findFocus.ts";
import { useLeaving } from "./menuExit.ts";
import { useBoardStore } from "./store/boardStore.ts";
import type { PageCall } from "./toolSlots.ts";

/**
 * What the bar says about the matches: how many, and which one is current.
 */
export function findCount(view: FindView): string {
  if (view.query === "") return "";
  const count = view.matches.length;
  if (count === 0) return translate(view.searching ? "fnd.searching" : "fnd.noResults");
  const more = view.total > count ? "yes" : "no";
  if (view.current === null) return translate("fnd.results", { count, more });
  return translate("fnd.position", { current: view.current + 1, count, more });
}

/**
 * The note under the field when the current match is inside a frame that hides its contents, the
 * index is still reading the vault, or an encrypted vault's saved index is off; empty otherwise.
 */
export function findNote(view: FindView): string {
  const current = view.current === null ? undefined : view.matches[view.current];
  if (current?.hidden === true) return translate("fnd.hiddenFrame");
  if (view.indexing) return translate("fnd.indexing");
  return view.savedIndexOff ? translate("fnd.savedIndexOff") : "";
}

/**
 * What the bar sends `app.find.set` besides the words and the filter.
 */
interface SetInput {
  readonly replacement: string;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly replacing: boolean;
}

/**
 * The keys of the field: Enter steps on, Shift+Enter back, Alt+Enter selects every match and
 * Escape closes. A press the shortcut dispatcher already took (Alt+Enter) is not run twice, and
 * one that ends an input method's composition is the input method's.
 */
export function fieldKey(
  event:
    & Pick<
      KeyboardEvent,
      "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey" | "defaultPrevented"
    >
    & {
      readonly nativeEvent: Pick<globalThis.KeyboardEvent, "isComposing">;
    },
): PageCall | null {
  if (event.defaultPrevented || event.nativeEvent.isComposing) return null;
  if (event.ctrlKey || event.metaKey) return null;
  if (event.key === "Escape") return { command: "app.find.close", input: {} };
  if (event.key !== "Enter") return null;
  if (event.altKey) return { command: "app.find.select_all", input: {} };
  return { command: event.shiftKey ? "app.find.previous" : "app.find.next", input: {} };
}

/**
 * The keys of the replace field: Enter replaces the first occurrence in the current match,
 * Ctrl+Enter every occurrence, and Escape closes the bar. A press the shortcut dispatcher already
 * took is not run twice, and one that ends an input method's composition is the input method's.
 */
export function replaceKey(
  event:
    & Pick<
      KeyboardEvent,
      "key" | "shiftKey" | "altKey" | "ctrlKey" | "metaKey" | "defaultPrevented"
    >
    & {
      readonly nativeEvent: Pick<globalThis.KeyboardEvent, "isComposing">;
    },
): PageCall | null {
  if (event.defaultPrevented || event.nativeEvent.isComposing) return null;
  if (event.key === "Escape") return { command: "app.find.close", input: {} };
  if (event.key !== "Enter" || event.altKey || event.shiftKey) return null;
  if (event.ctrlKey || event.metaKey) return { command: "app.find.replace_all", input: {} };
  return { command: "app.find.replace", input: {} };
}

/**
 * What the bar says under the buttons about the last replace: how much changed and which blocks
 * were left alone and why; empty before one.
 */
export function replaceOutcome(view: FindView): string {
  return view.outcome === null ? "" : replaceMessage(view.outcome);
}

/**
 * The bar's island: the kit's FindBar (`nui-find-bar`), so it takes the one floating material,
 * `radius-island` 16, `island-padding` 4, at least `island-size` 48 tall, and its field the kit's
 * `island-control` 40 at `radius-island-item` with the one outer focus ring (ADR-0419 V67, #2063).
 * The kit's bar is one row; the replace row and the options stack under it, which the layout
 * utilities set over the kit's row (ADR-0443).
 */
export const FIND_ISLAND = "nui-find-bar flex-col items-stretch gap-[var(--space-1)]";

/**
 * A row under the field: the replace row and the options, inset `space-1` more than the field so
 * their words do not touch the island's edge.
 */
export const FIND_ROW = "flex items-center gap-[var(--space-1)] px-[var(--space-1)]";

/**
 * The bar, while the board store says it is open.
 */
export function FindBar(
  props: {
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const view = useBoardStore((state) => state.find);
  // The bar leaves upward over one beat before it is taken away (design 4.3.5); with reduced motion
  // it goes at once.
  const held = useLeaving(view);
  // The bar was closed with the keyboard in it (Escape, or its Close button): the keyboard goes
  // back to the board now, before the bar's field is disabled for its leaving beat, and never to
  // nothing.
  const closed = view === null;
  useLayoutEffect(() => {
    if (!closed) return;
    const bar = document.querySelector(".nui-find-bar");
    if (holdsKeyboard(bar, document.activeElement)) focusBoard();
  }, [closed]);
  return held.shown === null
    ? null
    : <OpenBar view={held.shown} leaving={held.leaving} {...props} />;
}

/**
 * The open bar.
 */
export function OpenBar(
  props: {
    readonly view: FindView;
    /**
     * Whether the bar is leaving: it takes no press or key while it goes.
     */
    readonly leaving: boolean;
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const { view, run } = props;
  const translate = useTranslate();
  const panel = useRef<HTMLElement>(null);
  const [text, setText] = useState(view.query);
  const [replacement, setReplacement] = useState(view.replacement);
  useCanvasInset(props.insets, "find", "top", panel, props.surface);
  // Opening the bar, or pressing its key again, takes the keyboard to the field with the query
  // selected, so typing replaces it.
  useEffect(() => {
    const field = panel.current?.querySelector("input");
    setText(view.query);
    setReplacement(view.replacement);
    field?.focus({ preventScroll: true });
    field?.select();
  }, [view.opened]);
  // Every change to the bar sends the whole of what it shows, so the page's copy never drifts.
  const setQuery = (query: string, type: FindFilter, more: Partial<SetInput> = {}) =>
    run({
      command: "app.find.set",
      input: {
        query,
        type,
        replacement: view.replacement,
        matchCase: view.matchCase,
        wholeWord: view.wholeWord,
        replacing: view.replacing,
        ...more,
      },
    });
  // Find and replace is held back for the MVP (ADR-0421): no chevron, no replace row, no options.
  const replaceOn = commandIsShown("app.find.replace");
  const replacing = view.replacing && replaceOn;
  const empty = view.matches.length === 0;
  const note = findNote(view);
  const mayReplace = canReplaceIn(view.filter) && view.query.trim() !== "" && !view.replacingNow;
  return (
    <section
      ref={panel}
      role="search"
      aria-label={translate("fnd.find")}
      data-find-bar=""
      {...(props.leaving ? { "data-find-leaving": "", inert: true } : {})}
      className="absolute top-[var(--space-2)] left-1/2 z-[var(--z-panel)] w-[var(--find-bar-width)] max-w-[calc(100%-2*var(--space-2))] -translate-x-1/2"
    >
      <div className={FIND_ISLAND} data-measure="find-bar">
        <div className="flex items-center gap-[var(--space-1)]">
          {replaceOn && (
            <Nui.Button
              variant="ghost"
              size="icon"
              icon={view.replacing ? "chevron-down" : "chevron-right"}
              label={translate(view.replacing ? "fnd.hideReplace" : "fnd.showReplace")}
              aria-expanded={view.replacing}
              data-find-replace-toggle=""
              className="nui-find-bar__button"
              onClick={() => setQuery(text, view.filter, { replacing: !view.replacing })}
            />
          )}
          <span className="nui-find-bar__field min-w-0 flex-1">
            <Nui.Icon name="search" size="md" className="nui-find-bar__icon" />
            <input
              type="search"
              className="nui-find-bar__input text-body"
              placeholder={translate("fnd.find")}
              aria-label={translate("fnd.find")}
              value={text}
              maxLength={256}
              autoComplete="off"
              spellCheck={false}
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                setText(event.currentTarget.value);
                setQuery(event.currentTarget.value, view.filter);
              }}
              onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                const call = fieldKey(event);
                if (call === null) return;
                event.preventDefault();
                run(call);
              }}
            />
          </span>
          <span
            role="status"
            aria-live="polite"
            data-find-count=""
            className="nui-find-bar__count min-w-[var(--find-count-width)] text-end text-caption"
          >
            {findCount(view)}
          </span>
          <Nui.ToolbarSeparator orientation="vertical" className="nui-find-bar__rule" />
          <Nui.Button
            variant="ghost"
            size="icon"
            icon="chevron-up"
            label={translate("fnd.previous")}
            disabled={empty}
            className="nui-find-bar__button"
            onClick={() => run({ command: "app.find.previous", input: {} })}
          />
          <Nui.Button
            variant="ghost"
            size="icon"
            icon="chevron-down"
            label={translate("fnd.next")}
            disabled={empty}
            className="nui-find-bar__button"
            onClick={() => run({ command: "app.find.next", input: {} })}
          />
          <Nui.Button
            variant="ghost"
            size="icon"
            icon="x"
            label={translate("fnd.close")}
            className="nui-find-bar__button"
            onClick={() => run({ command: "app.find.close", input: {} })}
          />
        </div>
        {replacing && (
          <div className={FIND_ROW} data-find-replace-row="">
            <Nui.Input
              type="text"
              size="sm"
              placeholder={translate("fnd.replaceWith")}
              aria-label={translate("fnd.replaceWith")}
              value={replacement}
              maxLength={10_000}
              autoComplete="off"
              className="min-w-0 flex-1"
              onChange={(event: ChangeEvent<HTMLInputElement>) => {
                setReplacement(event.currentTarget.value);
                setQuery(text, view.filter, { replacement: event.currentTarget.value });
              }}
              onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                const call = replaceKey(event);
                if (call === null) return;
                event.preventDefault();
                run(call);
              }}
            />
            <Nui.Button
              variant="outline"
              size="sm"
              label={translate("fnd.replace")}
              disabled={!mayReplace}
              onClick={() => run({ command: "app.find.replace", input: {} })}
            >
              {translate("fnd.replace")}
            </Nui.Button>
            <Nui.Button
              variant="default"
              size="sm"
              label={translate("fnd.replaceAll")}
              disabled={!mayReplace}
              loading={view.replacingNow}
              onClick={() => run({ command: "app.find.replace_all", input: {} })}
            >
              {translate("fnd.replaceAll")}
            </Nui.Button>
          </div>
        )}
        <div className={`${FIND_ROW} flex-wrap gap-x-[var(--space-2)] gap-y-[var(--space-1)]`}>
          <FilterSelect
            value={view.filter}
            onChange={(filter) => setQuery(text, filter)}
          />
          {replacing && (
            <>
              <Nui.Checkbox
                label={translate("fnd.matchCase")}
                checked={view.matchCase}
                onCheckedChange={(matchCase: boolean) => setQuery(text, view.filter, { matchCase })}
              />
              <Nui.Checkbox
                label={translate("fnd.wholeWord")}
                checked={view.wholeWord}
                onCheckedChange={(wholeWord: boolean) => setQuery(text, view.filter, { wholeWord })}
              />
            </>
          )}
          <span
            data-find-note=""
            className="min-w-0 flex-1 truncate text-caption text-muted-foreground"
          >
            {note}
          </span>
          <Nui.Button
            variant="ghost"
            size="sm"
            label={translate("fnd.selectAll")}
            disabled={empty}
            onClick={() => run({ command: "app.find.select_all", input: {} })}
          >
            {translate("fnd.selectAll")}
          </Nui.Button>
        </div>
        {view.outcome !== null && (
          <p
            role="status"
            aria-live="polite"
            data-find-outcome=""
            className="px-[var(--space-2)] pb-[var(--space-1)] text-caption text-muted-foreground"
          >
            {replaceOutcome(view)}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * The classes of the filter: the kit's field look on a real select, so the keyboard and a screen
 * reader work as they do for any select.
 */
const SELECT = "nui-focus h-[calc(var(--space-unit)*8)] rounded-md border border-border " +
  "bg-card px-[var(--space-2)] text-body text-card-foreground";

/**
 * The filter: All content, then a family of content each.
 */
function FilterSelect(
  props: { readonly value: FindFilter; readonly onChange: (filter: FindFilter) => void },
): ReactNode {
  return (
    <select
      aria-label={translate("fnd.lookIn")}
      data-find-filter=""
      className={SELECT}
      value={props.value}
      onChange={(event) => {
        const chosen = FIND_FILTERS.find((filter) => filter === event.currentTarget.value);
        if (chosen !== undefined) props.onChange(chosen);
      }}
    >
      {FIND_FILTERS.map((filter) => (
        <option key={filter} value={filter}>{translate("find.filter", { filter })}</option>
      ))}
    </select>
  );
}
