/**
 * @module
 * The command palette (#493): Ctrl+K, or the title bar's Search button, opens a panel at the
 * top center of the window, over whatever is showing. A field takes the keyboard; below it every
 * command that can run now is listed with its keys, narrowing as words are typed. Up and Down move
 * through the list (wrapping), Enter runs the one chosen, Escape or a press outside closes it, and
 * the keyboard goes back to where it was. It is drawn with the kit's CommandPalette parts
 * (#1211): `palette-width` 640, a 48 search row, and one-line rows 40 high padded 12, each
 * holding the title, what the command does as a muted hint, and the keys. The rows and the
 * search are `commandPalette.ts`; the commands come from the screen that is showing (a board's
 * page commands, or Settings off a board).
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Ctrl+K, Search button"] --> OPEN["commandBar in the app store"]
 *   OPEN --> VIEW["Palette: field and list"]
 *   VIEW -->|"Enter, a press"| RUN["PaletteSource.run, palette closes"]
 *   VIEW -->|"Escape, press outside"| CLOSE["Closes, focus returns"]
 * ```
 */
import {
  type ChangeEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Nui } from "@notorious/ui/kit";
import {
  chosenAt,
  MAX_PALETTE_QUERY,
  narrowRows,
  type PaletteRow,
  type PaletteSource,
  stepRow,
} from "./commandPalette.ts";
import { focusBoard, focusFirstRegion } from "./boardFocus.ts";
import { useTranslate } from "./language.ts";
import { clearSearch, SearchNoMatch } from "./searchNoMatch.tsx";
import { useResultGlide } from "./resultGlide.ts";
import { useAppStore } from "./store/appStore.ts";
import { WithMessages } from "./withMessages.tsx";
import { holdMenuExit } from "./menuExit.ts";

/**
 * What a key in the field does to the palette: a step through the list, a run of the chosen
 * command, or a close.
 */
export type PaletteKeyAction = "next" | "previous" | "run" | "close";

/**
 * What a key in the field asks of the palette, or null for a key that is the field's own (typing,
 * the caret) or one that an input method's composition owns.
 */
export function paletteKey(
  event: {
    readonly key: string;
    readonly isComposing: boolean;
    readonly defaultPrevented: boolean;
  },
): PaletteKeyAction | null {
  if (event.isComposing || event.defaultPrevented) return null;
  switch (event.key) {
    case "ArrowDown":
      return "next";
    case "ArrowUp":
      return "previous";
    case "Enter":
      return "run";
    case "Escape":
    case "Esc":
      return "close";
    default:
      return null;
  }
}

/**
 * What the palette can hand the keyboard back to: a part that may still be in the page.
 */
export interface KeyboardOpener {
  readonly isConnected: boolean;
  focus(options?: FocusOptions): void;
}

/**
 * Gives the keyboard back as the palette closes, only when nothing has it: a command the palette
 * ran may have put it in a field (Find, a comment, a link) in the beat the palette took to leave,
 * and that is not taken from it. Then to the part that had it when the palette opened when that
 * part is still there and takes it, else to the first of `fallbacks` that can (the board, then the
 * first region of a window with no board), so a press never lands on the page's body: the opener
 * was removed, hidden or inert, as a menu item that closed on activation is, or nothing had the
 * keyboard to begin with.
 *
 * @param opener What had the keyboard as the palette opened, or null.
 * @param active Reads what has the keyboard now, null for the page's body.
 * @param fallbacks Where the keyboard goes when the opener cannot have it, each true when it did.
 */
export function giveKeyboardBack(
  opener: KeyboardOpener | null,
  active: () => unknown,
  fallbacks: readonly (() => boolean)[],
): void {
  if (active() !== null) return;
  if (opener !== null && opener.isConnected) {
    opener.focus({ preventScroll: true });
    if (active() === opener) return;
  }
  for (const give of fallbacks) if (give()) return;
}

/**
 * The palette, while the app store says it is open. `source` says which commands it lists.
 */
export function CommandPalette(props: { readonly source: PaletteSource }): ReactNode {
  const open = useAppStore((state) => state.commandBar);
  return open
    ? (
      <WithMessages slice="palette">
        <PaletteDialog source={props.source} />
      </WithMessages>
    )
    : null;
}

/**
 * The open palette: the dialog with its field and its list.
 */
export function PaletteDialog(props: { readonly source: PaletteSource }): ReactNode {
  const { source } = props;
  const translate = useTranslate();
  const [query, setQuery] = useState("");
  // The choice is kept by the row's name, so rows that arrive later or words that narrow the list
  // never move it to another command under the person's finger; none named is the first.
  const [chosenName, setChosenName] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  // What had the keyboard as the palette began, read as it first renders: the field takes the
  // keyboard as it mounts (autoFocus), so reading it in an effect would name the field itself.
  const before = useRef<Element | null>(
    typeof document === "undefined" ? null : document.activeElement,
  );
  // Every row that can run now, read once as the palette opens, and the rows that arrive after it.
  const first = useMemo(() => source.rows(), [source]);
  const [later, setLater] = useState<readonly PaletteRow[]>([]);
  // The rows that arrive after are read once for this opening of the palette, by the source it
  // opened with: a source made again meanwhile (the board's commands changed) does not read the
  // vault a second time, and a read that fails is the watchdog's.
  const opened = useRef(source);
  useEffect(() => {
    let current = true;
    opened.current.later?.().then((more) => {
      if (current) setLater(more);
    }, (error: unknown) => reportError(error));
    return () => {
      current = false;
    };
  }, []);
  const all = useMemo(() => [...first, ...later], [first, later]);
  const rows = useMemo(() => narrowRows(all, query), [all, query]);
  const at = chosenAt(rows, chosenName);
  // The detail line holds the words of every listed row that has any, stacked in one cell with the
  // chosen row's showing, so the card is as tall as the tallest of them whichever row is chosen and
  // never moves as the choice goes from a command to a recipe or between recipes; with none listed
  // it is not drawn and the card is as it always was.
  const detailed = rows.filter((row) => row.detail !== undefined);
  const setAt = (place: number) => setChosenName(rows[place]?.name ?? null);
  const backdrop = useRef<HTMLDivElement>(null);
  // The palette and its scrim leave over one beat before the store closes them (menuExit.ts).
  const close = () =>
    holdMenuExit(backdrop.current, () => useAppStore.getState().setCommandBar(false));
  useEffect(() => {
    // The keyboard goes where it was when the palette closes, whichever way it closes.
    return () => {
      const back = before.current;
      const opener = back instanceof HTMLElement && back !== document.body ? back : null;
      const active = () => document.activeElement === document.body ? null : document.activeElement;
      // A board stop that is hidden or inert says it was given the keyboard and was not: the next
      // fallback is tried then.
      const board = () => focusBoard(document) && active() !== null;
      giveKeyboardBack(opener, active, [board, () => focusFirstRegion()]);
    };
  }, []);
  useEffect(() => {
    list.current?.querySelector("[aria-selected='true']")?.scrollIntoView?.({ block: "nearest" });
  }, [at, rows]);
  const choose = (row: PaletteRow | undefined) => {
    if (row === undefined) return;
    close();
    // Run once the palette has gone and the keyboard is back, so the command sees the screen as
    // the person left it.
    queueMicrotask(() => source.run(row.name));
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    const action = paletteKey({
      key: event.key,
      isComposing: event.nativeEvent.isComposing,
      defaultPrevented: event.defaultPrevented,
    });
    if (action === null) return;
    event.preventDefault();
    if (action === "close") close();
    else if (action === "run") choose(rows[at]);
    else setAt(stepRow(at, action === "next" ? 1 : -1, rows.length));
  };
  // The kit's CommandPalette parts (#1211): palette-width (640, never wider than the window), a
  // control-xl search row and control-lg rows padded row-padding-x. The kit's component draws a
  // picture of a palette, with its own English words and no handlers, so the app draws the same
  // parts with its own field, words and keys.
  return (
    <div
      ref={backdrop}
      className="nui-overlay-backdrop"
      data-command-palette-backdrop=""
      onMouseDown={(event) => {
        if (pressedOutside(event.target, event.currentTarget)) close();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={translate("palette.title")}
        data-command-palette=""
        data-slot="command-palette"
        data-state="open"
        className="nui-command-palette nui-overlay-card"
      >
        <div className="nui-command-palette__search">
          <Nui.Icon name="search" size="lg" className="nui-command-palette__search-icon" />
          <input
            type="text"
            role="combobox"
            className="nui-command-palette__input text-body"
            placeholder={translate("palette.placeholder")}
            aria-label={translate("palette.search")}
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={PALETTE_LIST}
            aria-activedescendant={rows[at] === undefined ? undefined : optionId(rows[at].name)}
            value={query}
            maxLength={MAX_PALETTE_QUERY}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              setQuery(event.currentTarget.value);
              setChosenName(null);
            }}
            onKeyDown={onKey}
          />
          <Nui.Kbd size="sm" className="nui-command-palette__esc">
            {translate("palette.keyEscape")}
          </Nui.Kbd>
        </div>
        {/* A new kind of result (commands for nothing typed, matches once typed) cross fades. */}
        <div
          className="contents"
          data-overlay-results={query.trim() === "" ? "all" : "found"}
          key={query.trim() === "" ? "all" : "found"}
        >
          <PaletteList
            rows={rows}
            at={at}
            listRef={list}
            setAt={setAt}
            choose={choose}
            clear={() => clearSearch(backdrop.current, setQuery)}
          />
        </div>
        {
          /* The chosen row's words whole: its hint is one clipped line. The option names them to a
            screen reader already (aria-describedby), so this draws what the option says. */
        }
        {detailed.length === 0 ? null : (
          <div
            className="nui-command-palette__detail text-caption"
            data-palette-detail=""
            aria-hidden="true"
          >
            {detailed.map((row) => (
              <span
                key={row.name}
                className="nui-command-palette__detail-words"
                data-chosen={row.name === rows[at]?.name ? "true" : undefined}
              >
                {row.detail}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The id of the palette's listbox, which its field controls.
 */
const PALETTE_LIST = "command-palette-list";

/**
 * The element id of the row that runs `name`, which the field names as its active option.
 */
export function optionId(name: string): string {
  return `palette-${name}`;
}

/**
 * Whether a press on the backdrop landed outside the palette: on the backdrop itself, not on
 * anything drawn over it.
 */
export function pressedOutside(target: EventTarget | null, backdrop: EventTarget): boolean {
  return target !== null && target === backdrop;
}

/**
 * The list of rows, or the line that says there are none.
 */
function PaletteList(
  props: {
    readonly rows: readonly PaletteRow[];
    readonly at: number;
    readonly listRef: RefObject<HTMLUListElement | null>;
    readonly setAt: (at: number) => void;
    readonly choose: (row: PaletteRow) => void;
    readonly clear: () => void;
  },
): ReactNode {
  const { rows, at } = props;
  const translate = useTranslate();
  // Rows that stay glide and new rows fade in as the person types (§4.8).
  useResultGlide(props.listRef, "[data-command]");
  // The listbox stays while nothing matches, so the field always controls an element that is
  // there; the line that says so sits under it.
  return (
    <>
      <ul
        ref={props.listRef}
        id={PALETTE_LIST}
        role="listbox"
        aria-label={translate("palette.commands")}
        data-empty={rows.length === 0 ? "true" : undefined}
        className="nui-command-palette__list m-0 list-none"
      >
        {rows.map((row, index) => (
          <PaletteOption
            key={row.name}
            row={row}
            chosen={index === at}
            point={() => index !== at && props.setAt(index)}
            choose={() => props.choose(row)}
          />
        ))}
      </ul>
      {rows.length === 0
        ? (
          <div role="status" data-command-palette-empty="">
            <SearchNoMatch
              title={translate("palette.noMatch")}
              description={translate("palette.empty")}
              clear={translate("palette.clear")}
              onClear={props.clear}
            />
          </div>
        )
        : null}
    </>
  );
}

/**
 * One row: a kit palette result, one line 40 high (`control-lg`) padded `row-padding-x`, with the
 * title, what the command does as the muted hint (cut to fit, whole in its tooltip and read as
 * the option's description) and its keys. The option is named by its title and keys, so the hint
 * is read once.
 */
function PaletteOption(
  props: {
    readonly row: PaletteRow;
    readonly chosen: boolean;
    readonly point: () => void;
    readonly choose: () => void;
  },
): ReactNode {
  const { row } = props;
  const id = optionId(row.name);
  const help = row.help === "" ? null : row.help;
  return (
    <li
      id={id}
      role="option"
      aria-selected={props.chosen}
      aria-labelledby={[`${id}-title`, ...row.keys.map((_, index) => `${id}-key-${index}`)].join(
        " ",
      )}
      aria-describedby={help === null ? undefined : `${id}-help`}
      data-active={props.chosen ? "true" : undefined}
      data-command={row.name}
      className="nui-command-palette__item"
      onMouseMove={props.point}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.choose}
    >
      <span id={`${id}-title`} className="nui-command-palette__label text-body-medium">
        {row.title}
      </span>
      {help === null
        ? null
        : (
          <span id={`${id}-help`} className="nui-command-palette__hint text-caption" title={help}>
            {help}
          </span>
        )}
      {row.keys.map((keys, index) => (
        <Nui.Kbd
          key={keys}
          id={`${id}-key-${index}`}
          size="sm"
          className="nui-command-palette__kbd"
        >
          {keys}
        </Nui.Kbd>
      ))}
    </li>
  );
}
