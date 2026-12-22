/**
 * @module
 * A menu control's choices as a grid of their glyphs (#90), as the reference whiteboard's cap
 * pickers lay them out: four to a row, each a radio item named for a screen reader and shown in its
 * tooltip, the one the selection has checked. The arrows move the keyboard through it, wrapping,
 * Home and End go to the first and last, Enter or Space chooses, and Escape closes it, the keyboard
 * going back to its cell.
 *
 * Choices that are emoji (the reaction picker, #232) are drawn as the emoji, six to a row, with a
 * search field above: until something is typed only the first QUICK_CHOICES show, as a short row;
 * typing shows every choice whose name holds the words.
 *
 * ```mermaid
 * flowchart LR
 *   ROWS["Choice rows with glyphs"] --> GRID["Four to a row"]
 *   GRID -->|"arrows, Home, End"| FOCUS["The keyboard moves"]
 *   GRID -->|"click, Enter, Space"| CHOOSE["onChoose: the row's command, once"]
 *   GRID -->|"Escape"| CLOSE["onClose"]
 * ```
 */
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { swatchFill } from "@notorious/ui/colors";
import type { MenuRow } from "./blocks/shared/contract.ts";
import { inSlice } from "./inSlice.tsx";
import { useTranslate } from "./language.ts";

/**
 * How many choices a row of the grid holds.
 */
export const GRID_COLUMNS = 4;

/**
 * How many emoji choices a row holds, and how many show before anything is searched for: one row.
 */
export const EMOJI_COLUMNS = 6;
export const QUICK_CHOICES = EMOJI_COLUMNS;

/**
 * The longest search typed, in characters.
 */
export const MAX_SEARCH = 60;

/**
 * The most columns a grid is drawn with.
 */
const MAX_COLUMNS = 12;

/**
 * A choice's tile: `control-lg` square, its icon, emoji or swatch centered.
 */
const TILE: CSSProperties = {
  width: "var(--control-lg)",
  height: "var(--control-lg)",
  display: "grid",
  placeItems: "center",
};

/**
 * An emoji in a tile, drawn as large as a tile's icon (`icon-xl`), as a color's swatch is.
 */
const EMOJI: CSSProperties = { fontSize: "var(--icon-xl)", lineHeight: 1 };

/**
 * The grid's columns as CSS writes them: `columns` tiles of `control-lg` each. A count that is
 * not a whole number from 1 to 12 draws the default of `GRID_COLUMNS`.
 */
export function gridColumns(columns: number): string {
  const count = Number.isInteger(columns) && columns >= 1 && columns <= MAX_COLUMNS
    ? columns
    : GRID_COLUMNS;
  return `repeat(${count}, var(--control-lg))`;
}

/**
 * The choices to draw: for emoji choices, the short row until a search is typed and then those
 * whose name holds the words (ignoring case); every choice otherwise. A search matches names as
 * text, never as a pattern.
 */
export function shownChoices(rows: readonly MenuRow[], query: string): readonly MenuRow[] {
  if (!rows.some((row) => row.emoji !== undefined)) return rows;
  const words = query.trim().toLowerCase();
  if (words === "") return rows.slice(0, QUICK_CHOICES);
  return rows.filter((row) => row.label.toLowerCase().includes(words));
}

/**
 * What the grid is given.
 */
export interface ChoiceGridProps {
  readonly label: string;
  readonly rows: readonly MenuRow[];
  /**
   * Whether the keyboard moves into the grid when it opens, onto the choice checked or the first.
   */
  readonly autoFocus: boolean;
  onChoose(row: MenuRow): void;
  onClose(): void;
}

/**
 * Where the keyboard goes from choice `at` of `count` for `key`, or null for a key the grid does
 * not take. Left and right step one, up and down a row, each wrapping round the grid.
 */
export function gridStep(
  key: string,
  at: number,
  count: number,
  columns = GRID_COLUMNS,
): number | null {
  if (count <= 0) return null;
  const wrap = (index: number) => ((index % count) + count) % count;
  switch (key) {
    case "ArrowRight":
      return wrap(at + 1);
    case "ArrowLeft":
      return wrap(at - 1);
    case "ArrowDown":
      return wrap(at + columns);
    case "ArrowUp":
      return wrap(at - columns);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/**
 * The grid of choices. An emoji picker has words of its own to wait for; the other grids have
 * none.
 */
export function ChoiceGrid(props: ChoiceGridProps): ReactNode {
  return props.rows.some((row) => row.emoji !== undefined)
    ? <EmojiChoices {...props} />
    : <Choices {...props} />;
}

/**
 * The grid of emoji, drawn once the words of its search have arrived.
 */
const EmojiChoices = inSlice("fields", Choices);

/**
 * The grid, once the words it says are in.
 */
function Choices(props: ChoiceGridProps): ReactNode {
  const translate = useTranslate();
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const emoji = props.rows.some((row) => row.emoji !== undefined);
  const columns = emoji ? EMOJI_COLUMNS : GRID_COLUMNS;
  const rows = shownChoices(props.rows, query);
  const checked = Math.max(0, rows.findIndex((row) => row.checked === true));
  // Opened from the keyboard, the keyboard goes onto the choice the selection has, or onto the
  // search of an emoji picker.
  useEffect(() => {
    if (!props.autoFocus) return;
    const frame = requestAnimationFrame(() => {
      const target = emoji
        ? root.current?.querySelector<HTMLElement>("input")
        : root.current?.querySelectorAll<HTMLElement>("[data-choice]")[checked];
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [props.autoFocus, checked, emoji]);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      props.onClose();
      return;
    }
    const items = [...(root.current?.querySelectorAll<HTMLElement>("[data-choice]") ?? [])];
    const at = items.findIndex((item) => item === event.target);
    // From the search, Down goes to the first choice; the arrows otherwise belong to the field.
    if (at < 0 && event.target instanceof HTMLInputElement) {
      if (event.key !== "ArrowDown") return;
      event.preventDefault();
      event.stopPropagation();
      items[0]?.focus();
      return;
    }
    const next = gridStep(event.key, at < 0 ? checked : at, items.length, columns);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus();
  };
  return (
    <div
      ref={root}
      role="menu"
      aria-label={props.label}
      className="nui-style-popover"
      data-choice-grid=""
      onKeyDown={onKeyDown}
    >
      {emoji
        ? (
          <div style={{ marginBottom: "var(--space-2)" }}>
            <Nui.Input
              type="search"
              size="sm"
              icon="search"
              placeholder={translate("fields.emoji.search")}
              aria-label={translate("fields.emoji.search")}
              value={query}
              maxLength={MAX_SEARCH}
              onChange={(event) => setQuery(event.target.value.slice(0, MAX_SEARCH))}
            />
          </div>
        )
        : null}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: gridColumns(columns),
          gap: "var(--space-1)",
        }}
      >
        {rows.map((row, index) => (
          <button
            key={row.id}
            type="button"
            role="menuitemradio"
            aria-checked={row.checked === true}
            aria-label={row.label}
            data-tip={row.label}
            tabIndex={index === checked ? 0 : -1}
            disabled={row.disabled !== undefined}
            className="nui-toolbar-button nui-focus nui-hit"
            data-slot="toolbar-button"
            data-choice={row.id}
            data-state={row.checked === true ? "active" : "inactive"}
            style={TILE}
            onClick={() => props.onChoose(row)}
          >
            {row.emoji !== undefined
              ? <span aria-hidden="true" style={EMOJI}>{row.emoji}</span>
              : row.swatch !== undefined
              ? <ChoiceSwatch color={row.swatch} />
              : row.icon === undefined
              ? row.label
              : <Nui.Icon name={row.icon} size="xl" />}
          </button>
        ))}
        {emoji && rows.length === 0
          ? (
            <span className="text-caption" style={{ gridColumn: "1 / -1" }}>
              {translate("fields.emoji.none")}
            </span>
          )
          : null}
      </div>
    </div>
  );
}

/**
 * A choice drawn as its color (#108): a round `swatch-lg` swatch ringed so a pale color shows on
 * the panel, the theme's text color for `auto`. Its `data-swatch` gives it the kit's swatch hover
 * and press scale (design philosophy, "Chrome geometry").
 */
function ChoiceSwatch(props: { readonly color: string }) {
  const fill = props.color === "auto" ? "var(--foreground)" : swatchFill(props.color);
  return (
    <span
      aria-hidden="true"
      data-swatch={props.color}
      style={{
        width: "var(--swatch-lg)",
        height: "var(--swatch-lg)",
        borderRadius: "var(--radius-full)",
        background: fill,
        boxShadow: "inset 0 0 0 1px var(--border-strong)",
      }}
    />
  );
}
