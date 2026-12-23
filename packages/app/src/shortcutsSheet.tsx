/**
 * @module
 * The keyboard shortcuts sheet (#185): a panel docked at the bottom of the board, 280 pixels tall
 * or 55 percent of the board when that is more (#4001), and the board's width less 16, which leaves
 * the board above it free to pan and work on.
 * Tabs by category, a search across every tab, and a row per shortcut: what it does, where it
 * works, and its key caps as the person's keyboard writes them, filled once they have used it.
 * Nothing in it is written by hand but the gestures: it is the table `sheetRows` reads from the
 * key map the board runs. F1, Ctrl+? and ? open it; Escape clears a search that holds words and
 * then, like the same keys again or Close, shuts it, and the keyboard goes back where it was.
 * It slides in from its edge and leaves toward it (design specification 4.9), a row a person
 * rebound reads "Changed", an empty search says so with Clear search, and the last row links to
 * Settings, Keyboard (#1736, 4.20.3).
 */
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Nui } from "@notorious/ui/kit";
import { ignoreExpected } from "@notorious/validation/errors";
import type { KeyPlatform } from "@notorious/commands";
import { type CanvasInsets, riseAboveFoot } from "./canvasInsets.ts";
import { useCanvasInset } from "./canvasInsetHook.ts";
import { currentPlatform } from "./keyboard/keyPress.ts";
import {
  escapeStep,
  onLayout,
  type ReboundKeys,
  searchRows,
  type SheetRow,
  sheetRows,
  sheetTabs,
  type ShortcutCategory,
  type ShortcutContext,
} from "./keyboard/shortcutSheet.ts";
import { useUsedShortcuts } from "./keyboard/usedShortcuts.ts";
import { appTranslator, useTranslate } from "./language.ts";
import type { MessageId } from "./messages/english.ts";
import { PAGE_REGISTRY } from "./pageCommands/pageCommands.ts";
import { useFlyoutExit } from "./railFlyoutExit.ts";
import { useRowMotion } from "./rowMotionHook.ts";
import { clearSearch, SearchNoMatch } from "./searchNoMatch.tsx";
import { useAppStore } from "./store/appStore.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { WithMessages } from "./withMessages.tsx";

/**
 * How a context reads under a row's title.
 */
const CONTEXT_WORDS: Readonly<Record<ShortcutContext, MessageId>> = Object.freeze({
  board: "shortcuts.context.board",
  selection: "shortcuts.context.selection",
  editing: "shortcuts.context.editing",
});

/**
 * The longest search kept, in characters.
 */
const MAX_QUERY = 80;

/**
 * The physical keys and the characters they type on this keyboard, when the browser says; null
 * when it does not, and the sheet notes the keys are shown for a US keyboard.
 */
function useKeyboardLayout(): ReadonlyMap<string, string> | null {
  const [layout, setLayout] = useState<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    const keyboard = Reflect.get(navigator, "keyboard");
    const read = typeof keyboard === "object" && keyboard !== null
      ? Reflect.get(keyboard, "getLayoutMap")
      : undefined;
    if (typeof read !== "function") return;
    let live = true;
    Promise.resolve(Reflect.apply(read, keyboard, [])).then((map: unknown) => {
      if (!live || !(map instanceof Object) || typeof Reflect.get(map, "get") !== "function") {
        return;
      }
      const kept = new Map<string, string>();
      Reflect.apply(Reflect.get(map, "forEach"), map, [(value: unknown, code: unknown) => {
        if (typeof value === "string" && typeof code === "string") kept.set(code, value);
      }]);
      setLayout(kept);
    }, (error: unknown) => {
      // A page that may not read the layout is refused with a DOMException: keys for a US
      // keyboard.
      ignoreExpected(error, DOMException);
    });
    return () => {
      live = false;
    };
  }, []);
  return layout;
}

/**
 * One row: what it does and where, and its keys, filled once used and "Off" while single-key
 * shortcuts are off.
 */
export function ShortcutLine(
  props: {
    readonly row: SheetRow;
    readonly used: boolean;
    readonly singleKeys: boolean;
    readonly platform: KeyPlatform;
    readonly layout: ReadonlyMap<string, string> | null;
  },
): ReactNode {
  const { row } = props;
  const translate = useTranslate();
  // "On the board, with a selection": only the first place starts with a capital.
  const where = row.contexts.map((context, index) => {
    const words = translate(CONTEXT_WORDS[context]);
    return index === 0 ? words : words.toLocaleLowerCase(appTranslator.current.language);
  }).join(", ");
  return (
    <li
      className="flex min-w-0 items-center justify-between gap-[var(--space-3)] py-[var(--space-1)]"
      data-shortcut-row={row.id}
      data-used={props.used ? "true" : "false"}
    >
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-small" title={row.title}>{row.title}</span>
        <span className="truncate text-caption text-muted-foreground" title={where}>
          {where}
        </span>
      </span>
      <span className="flex shrink-0 flex-wrap items-center justify-end gap-[var(--space-2)]">
        {row.changed === true
          ? (
            <span className="text-caption text-muted-foreground" data-shortcut-changed="">
              {translate("shortcuts.changed")}
            </span>
          )
          : null}
        {row.keys.map((key) =>
          key.single && !props.singleKeys
            ? (
              <span key={key.label} className="text-muted-foreground">
                {translate("shortcuts.off")}
              </span>
            )
            : (
              <span
                key={key.label}
                className="rounded-md px-[var(--space-1)]"
                style={props.used ? { background: "var(--selection-soft)" } : undefined}
              >
                <Nui.Kbd
                  keys={onLayout(key.label, props.layout)}
                  platform={props.platform}
                  size="sm"
                />
              </span>
            )
        )}
      </span>
    </li>
  );
}

/**
 * The rows the sheet shows: a tab's, or, while searching, every match across the tabs.
 */
function shownRows(
  rows: readonly SheetRow[],
  tab: ShortcutCategory,
  query: string,
): readonly SheetRow[] {
  return query.trim() === "" ? rows.filter((row) => row.category === tab) : searchRows(rows, query);
}

/**
 * The sheet's header: its title, the search and Close.
 */
function SheetHeader(
  props: {
    readonly query: string;
    readonly onQuery: (query: string) => void;
    readonly onClose: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  return (
    <div className="flex items-center gap-[var(--space-3)]">
      <h2 className="flex-1 text-body-medium">
        {translate("shortcuts.title")}
      </h2>
      <div className="w-[var(--menu-width)]">
        <Nui.Input
          type="search"
          size="sm"
          icon="search"
          placeholder={translate("shortcuts.search")}
          aria-label={translate("shortcuts.search")}
          value={props.query}
          maxLength={MAX_QUERY}
          onChange={(event) => props.onQuery(event.target.value.slice(0, MAX_QUERY))}
        />
      </div>
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon="x"
        label={translate("shortcuts.close")}
        onClick={props.onClose}
      />
    </div>
  );
}

/**
 * The sheet, while the board store says it is open and for the beat it leaves in.
 */
export function ShortcutsSheet(
  props: {
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    /**
     * The platform the keys are written for; this computer's when absent.
     */
    readonly platform?: KeyPlatform;
    /**
     * The keys the person rebound, by row id; none when absent. A row listed here shows them and
     * is marked "Changed".
     */
    readonly rebound?: ReboundKeys;
  },
): ReactNode {
  const open = useBoardStore((state) => state.shortcutsOpen);
  // The store closes at once; the sheet stays drawn, marked closing, while it slides away.
  const drawn = useFlyoutExit<true>(open ? true : null);
  return drawn.flyout === null ? null : (
    <WithMessages slice="shortcuts">
      <OpenSheet
        insets={props.insets}
        surface={props.surface}
        platform={props.platform ?? currentPlatform()}
        closing={drawn.closing}
        {...(props.rebound === undefined ? {} : { rebound: props.rebound })}
      />
    </WithMessages>
  );
}

/**
 * Gives the keyboard back to the part that had it before the sheet opened, once.
 */
function giveBack(before: { current: Element | null }): void {
  const element = before.current;
  before.current = null;
  if (element instanceof HTMLElement && element.isConnected) {
    element.focus({ preventScroll: true });
  }
}

/**
 * The keyboard goes to the sheet's search as it opens (or opens again while it leaves) and back
 * where it was the moment it starts to leave, not after its slide.
 */
function useSheetFocus(panel: RefObject<HTMLElement | null>, closing: boolean): void {
  const before = useRef<Element | null>(null);
  useEffect(() => {
    if (closing) {
      giveBack(before);
      return;
    }
    before.current = document.activeElement;
    panel.current?.querySelector<HTMLElement>("input")?.focus({ preventScroll: true });
  }, [closing, panel]);
  // A sheet taken off the page while it still holds the keyboard gives it back too.
  useEffect(() => () => giveBack(before), []);
}

/**
 * Every row the key map holds, made again when a plugin's commands join, leave or turn off, so a
 * binding a plugin that is off owns is absent (4.20.3), and when the platform or
 * the person's own keys change.
 */
function useSheetRows(
  platform: KeyPlatform,
  rebound: ReboundKeys | undefined,
): readonly SheetRow[] {
  const [version, setVersion] = useState(0);
  // The key map rebuilds on the registry's change first, so the rows read it already current.
  useEffect(() => PAGE_REGISTRY.onChange(() => setVersion((each) => each + 1)), []);
  return useMemo(
    () =>
      sheetRows(undefined, platform, undefined, {
        ...(rebound === undefined ? {} : { rebound }),
      }),
    [platform, rebound, version],
  );
}

/**
 * The key a row is moved by while results change.
 */
function rowKey(row: SheetRow): string {
  return row.id;
}

/**
 * How far the sheet rests above the canvas's foot so it clears the chat's ask bar, which the chat
 * registers as a part along the foot: the bar's rise and the gap `space-2`, or just the gap with
 * no bar there (#4001). Drawn again when the bar moves.
 */
function useClearOfAskBar(
  insets: CanvasInsets | null,
  surface: RefObject<HTMLDivElement | null>,
): string {
  const bar = useSyncExternalStore(
    (listener) => insets?.subscribe(listener) ?? (() => {}),
    () => insets?.get("chat"),
    () => undefined,
  );
  const rise = riseAboveFoot(surface.current?.getBoundingClientRect().height ?? 0, bar);
  return rise > 0 ? `calc(var(--space-2) * 2 + ${rise}px)` : "var(--space-2)";
}

/**
 * The sheet's last row: the way to change a key, which is Settings, Keyboard.
 */
function SettingsRow(props: { readonly note: boolean; readonly onOpen: () => void }): ReactNode {
  const translate = useTranslate();
  return (
    <div
      className="flex items-center justify-between gap-[var(--space-3)]"
      data-shortcuts-settings-row=""
    >
      {props.note
        ? (
          <p className="m-0 text-caption text-muted-foreground">
            {translate("shortcuts.usKeyboard")}
          </p>
        )
        : <span />}
      <Nui.Button variant="link" size="sm" onClick={props.onOpen}>
        {translate("shortcuts.settings")}
      </Nui.Button>
    </div>
  );
}

/**
 * The open sheet: it takes the keyboard when it opens and hands it back when it closes.
 */
function OpenSheet(
  props: {
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly platform: KeyPlatform;
    readonly closing: boolean;
    readonly rebound?: ReboundKeys;
  },
): ReactNode {
  const translate = useTranslate();
  const platform = props.platform;
  const rows = useSheetRows(platform, props.rebound);
  const tabs = useMemo(() => sheetTabs(rows), [rows]);
  const [tab, setTab] = useState<ShortcutCategory>(tabs[0] ?? "Tools");
  const [query, setQuery] = useState("");
  const used = useUsedShortcuts((state) => state.used);
  const singleKeys = useAppStore((state) => state.app?.preferences?.singleKeys !== "off");
  const layout = useKeyboardLayout();
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useCanvasInset(props.insets, "shortcuts", "bottom", panel, props.surface);
  const bottom = useClearOfAskBar(props.insets, props.surface);
  useSheetFocus(panel, props.closing);
  const shown = useMemo(() => shownRows(rows, tab, query), [rows, tab, query]);
  // Results that change as the person types fade and glide as the panels' rows do (4.8).
  useRowMotion(list, shown, rowKey, "data-shortcut-row");
  const close = () => useBoardStore.getState().setShortcutsOpen(false);
  const openSettings = () => {
    close();
    useAppStore.getState().openSettings("keyboard");
  };
  // Escape clears a search that holds words, then closes; so does the key that opened it
  // (Ctrl+?), which the board leaves to the sheet.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const primary = event.ctrlKey || event.metaKey;
    const toggle = primary && (event.key === "?" || (event.shiftKey && event.code === "Slash"));
    const step = toggle ? "close" : escapeStep(event.key, query, event.nativeEvent.isComposing);
    if (step === "none") return;
    event.preventDefault();
    event.stopPropagation();
    if (step === "clear") clearSearch(panel.current, setQuery);
    else close();
  };
  return (
    <section
      ref={panel}
      aria-label={translate("shortcuts.title")}
      data-shortcuts-sheet=""
      {...(props.closing ? { "data-closing": "" } : {})}
      className="absolute inset-x-[var(--space-2)] z-[var(--z-panel)] flex h-[max(var(--shortcuts-sheet-height),55%)] max-h-full flex-col"
      style={{ bottom }}
      onKeyDown={onKeyDown}
    >
      <Nui.Surface
        variant="popover"
        padding="4"
        className="flex h-full flex-col gap-[var(--space-2)]"
      >
        <SheetHeader query={query} onQuery={setQuery} onClose={close} />
        <Nui.Tabs
          items={tabs}
          value={tab}
          onValueChange={(value) => {
            const next = tabs.find((each) => each === value);
            if (next !== undefined) setTab(next);
          }}
          label={translate("shortcuts.categories")}
          platform={platform === "macos" ? "macos" : "windows"}
        />
        {shown.length === 0
          ? (
            <SearchNoMatch
              title={translate("shortcuts.noMatch")}
              description={translate("shortcuts.noMatchBody")}
              clear={translate("shortcuts.clearSearch")}
              onClear={() => clearSearch(panel.current, setQuery)}
              mark="shortcuts"
            />
          )
          : (
            <ul
              ref={list}
              className="grid min-h-0 flex-1 gap-x-[var(--space-6)] overflow-y-auto"
              style={{
                gridTemplateColumns: "repeat(auto-fill, minmax(var(--shortcut-column-width), 1fr))",
              }}
              // The list scrolls, so it takes the keyboard to scroll it.
              tabIndex={0}
              aria-label={translate("shortcuts.list")}
            >
              {shown.map((row) => (
                <ShortcutLine
                  key={row.id}
                  row={row}
                  used={used.has(row.id)}
                  singleKeys={singleKeys}
                  platform={platform}
                  layout={layout}
                />
              ))}
            </ul>
          )}
        <SettingsRow note={layout === null} onOpen={openSettings} />
      </Nui.Surface>
    </section>
  );
}
