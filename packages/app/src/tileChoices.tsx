/**
 * @module
 * Align's popover (#1737, design specification 4.21): an island of glyph tiles, two rows of four as
 * the reference whiteboard lays them out (start, center, end, distribute across; top, middle,
 * bottom, distribute down), then a rule and the choices that are `listed` as labeled rows (Tidy up,
 * Match width, height and size, Remove overlaps). The island is `radius-island` with `space-1`
 * padding and a
 * `space-0-5` gap; each tile is `control-lg` 40 at `radius-island-item` with an `icon-md` glyph;
 * each row is `control-md` 36. A choice the selection cannot take (distribute with fewer than
 * three blocks) stays in its place, dimmed, its reason in its tooltip and read with its name, and
 * a press on it does nothing. The arrows move through the tiles and on into the rows, Home and End
 * go to the first and last, Enter or Space chooses, and Escape closes it, the keyboard going back
 * to its cell.
 *
 * ```mermaid
 * flowchart TB
 *   ROWS["Menu rows"] --> SPLIT{"listed?"}
 *   SPLIT -->|"no"| TILES["Tiles, four to a row"]
 *   SPLIT -->|"yes"| LIST["A rule, then labeled rows"]
 *   TILES & LIST -->|"click, Enter, Space"| CHOOSE["onChoose: one command"]
 *   TILES & LIST -->|"Escape"| CLOSE["onClose"]
 * ```
 */
import { type CSSProperties, type ReactNode, useEffect, useRef } from "react";
import { Nui } from "@notorious/ui/kit";
import type { MenuRow } from "./blocks/shared/contract.ts";
import { type ChoiceGridProps, GRID_COLUMNS, gridColumns } from "./choiceGrid.tsx";

/**
 * The island: `radius-island`, `space-1` padding, its parts `space-0-5` apart.
 */
const ISLAND: CSSProperties = {
  padding: "var(--space-1)",
  borderRadius: "var(--radius-island)",
  display: "flex",
  flexDirection: "column",
  gap: "var(--space-0-5)",
  width: "max-content",
};

/**
 * A tile: `control-lg` square at `radius-island-item`, its glyph centered.
 */
const TILE: CSSProperties = {
  width: "var(--control-lg)",
  height: "var(--control-lg)",
  borderRadius: "var(--radius-island-item)",
  display: "grid",
  placeItems: "center",
};

/**
 * A labeled row: `control-md` high, the island's width, its glyph then its words.
 */
const ROW: CSSProperties = {
  height: "var(--control-md)",
  borderRadius: "var(--radius-island-item)",
  display: "flex",
  alignItems: "center",
  gap: "var(--space-2)",
  paddingInline: "var(--space-2)",
  width: "100%",
};

/**
 * Where the keyboard goes from item `at` among `tiles` tiles then `rows` rows for `key`, or null
 * for a key it does not take. Across a tile row Left and Right step one, wrapping; Down and Up
 * move a tile row, Down from the last into the first row and Up from the first to the last row,
 * wrapping round the tiles when there are no rows; in the rows Down and Up step one, wrapping to the tiles. Home and End go to the first
 * and the last item.
 */
export function tileStep(
  key: string,
  at: number,
  tiles: number,
  rows: number,
  columns = GRID_COLUMNS,
): number | null {
  const count = tiles + rows;
  if (count <= 0 || !Number.isInteger(at) || at < 0 || at >= count) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (at >= tiles) return rowStep(key, at, tiles, count);
  const wrap = (index: number) => ((index % tiles) + tiles) % tiles;
  switch (key) {
    case "ArrowRight":
      return wrap(at + 1);
    case "ArrowLeft":
      return wrap(at - 1);
    case "ArrowDown":
      if (at + columns < tiles) return at + columns;
      return rows > 0 ? tiles : wrap(at + columns);
    case "ArrowUp":
      if (at - columns >= 0) return at - columns;
      return rows > 0 ? count - 1 : wrap(at - columns);
    default:
      return null;
  }
}

/**
 * The step from row `at` (an index after the tiles) for `key`: Down and Up one row, Down from the
 * last going round to the first tile and Up from the first to the last tile.
 */
function rowStep(key: string, at: number, tiles: number, count: number): number | null {
  if (key === "ArrowDown") return at + 1 < count ? at + 1 : 0;
  if (key === "ArrowUp") return at - 1 >= tiles ? at - 1 : Math.max(0, tiles - 1);
  return null;
}

/**
 * The popover.
 */
export function TileChoices(props: ChoiceGridProps): ReactNode {
  const root = useRef<HTMLDivElement>(null);
  const tiles = props.rows.filter((row) => row.listed !== true);
  const listed = props.rows.filter((row) => row.listed === true);
  // Opened from the keyboard, the keyboard goes onto the first tile.
  useEffect(() => {
    if (!props.autoFocus) return;
    const frame = requestAnimationFrame(() => {
      root.current?.querySelector<HTMLElement>("[data-choice]")?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [props.autoFocus]);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      props.onClose();
      return;
    }
    const items = [...(root.current?.querySelectorAll<HTMLElement>("[data-choice]") ?? [])];
    const at = items.findIndex((item) => item === event.target);
    const next = tileStep(event.key, at < 0 ? 0 : at, tiles.length, listed.length);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    items[next]?.focus();
  };
  // A choice the selection cannot take does nothing when pressed; its reason is in its tooltip.
  const choose = (row: MenuRow) => {
    if (row.disabled === undefined) props.onChoose(row);
  };
  return (
    <div
      ref={root}
      role="menu"
      aria-label={props.label}
      className="nui-style-popover"
      data-choice-tiles=""
      data-elevation="raised"
      style={ISLAND}
      onKeyDown={onKeyDown}
    >
      <div
        role="group"
        style={{
          display: "grid",
          gridTemplateColumns: gridColumns(GRID_COLUMNS),
          gap: "var(--space-0-5)",
        }}
      >
        {tiles.map((row, index) => (
          <ChoiceButton key={row.id} row={row} first={index === 0} onChoose={choose} />
        ))}
      </div>
      {listed.length === 0 ? null : (
        <>
          <div
            role="separator"
            data-tiles-rule=""
            style={{ borderTop: "1px solid var(--border)" }}
          />
          <div
            role="group"
            style={{ display: "flex", flexDirection: "column", gap: "var(--space-0-5)" }}
          >
            {listed.map((row) => (
              <ChoiceButton key={row.id} row={row} first={false} listed onChoose={choose} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * A row's keys as `aria-keyshortcuts` writes them: the keys joined by plus signs ("Alt+Shift+H"),
 * since a space separates alternative shortcuts there, so "Alt A" would announce Alt and A as two
 * shortcuts of their own. The row shows its keys written with spaces, as its key caps do.
 */
export function ariaKeys(keys: string | undefined): string | undefined {
  if (typeof keys !== "string") return undefined;
  const joined = keys.trim().split(/\s+/).filter((part) => part !== "").join("+");
  return joined === "" ? undefined : joined;
}

/**
 * One choice: a tile of its glyph, or a row of its glyph and words, dimmed with its reason when
 * the selection cannot take it.
 */
function ChoiceButton(props: {
  readonly row: MenuRow;
  readonly first: boolean;
  readonly listed?: boolean;
  onChoose(row: MenuRow): void;
}): ReactNode {
  const { row } = props;
  const off = row.disabled !== undefined;
  return (
    <button
      type="button"
      role="menuitem"
      aria-label={row.label}
      aria-disabled={off ? "true" : undefined}
      aria-description={off ? row.disabled : undefined}
      aria-keyshortcuts={ariaKeys(row.kbd)}
      data-tip={row.label}
      data-tip-note={row.disabled}
      tabIndex={props.first ? 0 : -1}
      className="nui-toolbar-button nui-focus nui-hit"
      data-slot="toolbar-button"
      data-choice={row.id}
      data-disabled={off ? "" : undefined}
      style={{
        ...(props.listed === true ? ROW : TILE),
        ...(off ? { opacity: "var(--opacity-disabled)", cursor: "default" } : {}),
      }}
      onClick={() => props.onChoose(row)}
    >
      {row.icon === undefined ? null : <Nui.Icon name={row.icon} size="md" />}
      {props.listed === true ? <span className="text-body">{row.label}</span> : null}
    </button>
  );
}
