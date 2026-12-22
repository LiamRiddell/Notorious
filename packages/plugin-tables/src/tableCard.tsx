/**
 * @module
 * A table's card close up (#1250, ADR-0331): its title bar, then its rows as its view shows them,
 * sorted, filtered and grouped the same way for everyone. As a grid it has a row of column names,
 * each with its type's glyph, and a row per row, each cell as its type shows it: a number to the
 * right, a choice as a pill in its color, a link as its address. As cards it has a card per row,
 * its cover's place on top and its first fields under it. A cell whose text does not fit its
 * column's type (after a change of type) is shown as it is, dotted underneath, and says so. Every
 * text is plain text in its own direction, never markup, and nothing in it takes the pointer, so a
 * press reaches the board, which selects the table, and then the cell pressed (#1409). The selected
 * cell and its editor are drawn over the grid (cellLayer.tsx), outside the card's clip, so a
 * choice's list shows whole. A row is drawn again only when its cells or the columns changed, so
 * a cell typed into a table of a thousand rows draws one row. A row's cover (#1411) is the
 * picture the page decoded for it, drawn from its `blob:` address to fill the top of its card;
 * while it is read, or when it is not in this vault yet or cannot be shown, the place says so.
 *
 * A collapsed table (#1507, ADR-0189) is the kit's folded table header and nothing else: its
 * title, which is its own or else its first cell with text in it, the count of its rows on the
 * right, the chevron the scene answers, and the activity dot while someone else changed what it
 * holds since the person looked. Its rows, cells and selected cell are not drawn, and a peek of it
 * is this card drawn open, read only.
 */
import { PointedCellLayer, PointedTableRows } from "./pointedTable.tsx";
import {
  type CSSProperties,
  memo,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  cellFits,
  cellText,
  columnName,
  columnWidth,
  foldedRowCount,
  foldedTableTitle,
  rowCell,
  rowCover,
  shownRows,
  TABLE_BORDER_WIDTH,
  TABLE_CARD_FIELD_HEIGHT,
  TABLE_CARD_FIELDS,
  TABLE_CARD_GAP,
  TABLE_CARD_WIDTH,
  TABLE_COVER_HEIGHT,
  TABLE_GROUP_HEIGHT,
  TABLE_HEADER_HEIGHT,
  TABLE_ROW_HEIGHT,
  TABLE_TITLE_HEIGHT,
  tableCardHeight,
  type TableColumn,
  tableCovered,
  type TableData,
  tableLayout,
  tableOf,
  type TableRow,
} from "@notorious/model/blocks";
import { TABLE } from "./tableDefinition.ts";
import { Nui } from "@notorious/ui/kit";
import {
  type CardBodyProps,
  cardStyle,
  type SceneBlock,
  side,
  TableCellsContext,
  type TableCovers,
} from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";
import { CellLayer, CHOICE_TONES } from "./tableCellLayer.tsx";
import { DIRECTION_WORDS } from "./tableWords.ts";

/**
 * Nothing to listen to, for a card drawn where no board edits cells.
 */
function noListener(): () => void {
  return () => {};
}

/**
 * The kit icon a column's name shows its type with.
 */
const TYPE_ICONS: Readonly<Record<TableColumn["type"], string>> = Object.freeze({
  text: "type",
  number: "hash",
  date: "calendar",
  choice: "chevron-down",
  person: "user",
  link: "link",
});

/**
 * One line of text cut with an ellipsis where it does not fit.
 */
const ONE_LINE: CSSProperties = Object.freeze({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

/**
 * A choice cell's pill in its choice's color.
 */
function ChoicePill(props: { readonly column: TableColumn; readonly value: string }): ReactNode {
  const choice = (props.column.choices ?? []).find((each) => each.id === props.value);
  if (choice === undefined) return null;
  const tone = CHOICE_TONES[choice.color ?? "gray"];
  return (
    <span
      data-table-choice={choice.color ?? "gray"}
      dir="auto"
      style={{
        ...ONE_LINE,
        display: "inline-block",
        maxWidth: "100%",
        padding: "1px 8px",
        borderRadius: 999,
        background: `var(--tone-${tone}-bg)`,
        border: `1px solid var(--tone-${tone}-border)`,
        color: `var(--tone-${tone}-fg)`,
        fontSize: 12,
        lineHeight: "18px",
      }}
    >
      {choice.name}
    </span>
  );
}

/**
 * One cell as its type shows it.
 */
function Cell(props: { readonly column: TableColumn; readonly value: string }): ReactNode {
  const { column, value } = props;
  if (value === "") return null;
  if (!cellFits(column, value)) {
    return (
      <span
        data-table-misfit=""
        dir="auto"
        title={translate("table.misfit")}
        style={{
          ...ONE_LINE,
          textDecoration: "underline dotted",
          color: "var(--muted-foreground)",
        }}
      >
        {value}
      </span>
    );
  }
  if (column.type === "choice") return <ChoicePill column={column} value={value} />;
  return (
    <span dir="auto" style={{ ...ONE_LINE, display: "block" }}>
      {cellText(column, value)}
    </span>
  );
}

/**
 * The row of column names, each with its type's glyph, and an arrow beside the name of the column
 * the rows are sorted by (#1410), pointing the way they go.
 */
function HeaderRow(props: { readonly table: TableData }): ReactNode {
  const sort = props.table.view?.sort;
  return (
    <div
      data-table-header=""
      style={{
        display: "flex",
        height: TABLE_HEADER_HEIGHT,
        borderBottom: "1px solid var(--border)",
        background: "var(--muted)",
        color: "var(--muted-foreground)",
        fontSize: 12,
        fontWeight: 600,
      }}
    >
      {props.table.columns.map((column, at) => (
        <div
          key={column.id}
          data-table-column={column.id}
          style={{
            ...ONE_LINE,
            flex: `0 0 ${columnWidth(column)}px`,
            padding: "0 10px",
            lineHeight: `${TABLE_HEADER_HEIGHT}px`,
            borderInlineEnd: "1px solid var(--border)",
          }}
        >
          <span
            aria-hidden="true"
            style={{ display: "inline-flex", verticalAlign: "middle", marginInlineEnd: 6 }}
          >
            <Nui.Icon name={TYPE_ICONS[column.type]} size="sm" />
          </span>
          <span dir="auto">{columnName(column, at)}</span>
          {sort?.column === column.id
            ? (
              <span
                data-table-sorted={sort.direction}
                aria-label={translate(DIRECTION_WORDS[sort.direction])}
                style={{ display: "inline-flex", verticalAlign: "middle", marginInlineStart: 4 }}
              >
                <Nui.Icon
                  name={sort.direction === "ascending" ? "arrow-up" : "arrow-down"}
                  size="sm"
                />
              </span>
            )
            : null}
        </div>
      ))}
    </div>
  );
}

/**
 * Whether two rows hold the same id and the same cells: a row drawn again only when they differ.
 */
export function sameRowCells(one: TableRow, other: TableRow): boolean {
  if (one === other) return true;
  if (one.id !== other.id) return false;
  const keys = Object.keys(one.cells);
  if (keys.length !== Object.keys(other.cells).length) return false;
  return keys.every((key) =>
    Object.hasOwn(other.cells, key) && one.cells[key] === other.cells[key]
  );
}

/**
 * Whether two lists of columns draw the same: the same ids, names, types, widths and choices.
 */
export function sameColumns(one: readonly TableColumn[], other: readonly TableColumn[]): boolean {
  if (one === other) return true;
  if (one.length !== other.length) return false;
  return one.every((column, at) => {
    const twin = other[at];
    return twin !== undefined && column.id === twin.id && column.name === twin.name &&
      column.type === twin.type && column.width === twin.width &&
      JSON.stringify(column.choices ?? []) === JSON.stringify(twin.choices ?? []);
  });
}

/**
 * One row of the grid, drawn again only when its cells or the columns changed.
 */
const GridRow = memo(
  function GridRow(
    props: { readonly columns: readonly TableColumn[]; readonly row: TableRow },
  ): ReactNode {
    return <GridCells columns={props.columns} row={props.row} />;
  },
  (previous, next) => previous.columns === next.columns && sameRowCells(previous.row, next.row),
);

/**
 * A row's cells.
 */
function GridCells(
  props: { readonly columns: readonly TableColumn[]; readonly row: TableRow },
): ReactNode {
  return (
    <div
      data-table-row={props.row.id}
      style={{ display: "flex", height: TABLE_ROW_HEIGHT, borderBottom: "1px solid var(--border)" }}
    >
      {props.columns.map((column) => (
        <div
          key={column.id}
          style={{
            flex: `0 0 ${columnWidth(column)}px`,
            minWidth: 0,
            padding: "0 10px",
            display: "flex",
            alignItems: "center",
            justifyContent: column.type === "number" ? "flex-end" : "flex-start",
            borderInlineEnd: "1px solid var(--border)",
            fontVariantNumeric: column.type === "number" ? "tabular-nums" : undefined,
          }}
        >
          <Cell column={column} value={rowCell(props.row, column.id)} />
        </div>
      ))}
    </div>
  );
}

/**
 * A group's heading: the value its rows share, or that their cell is empty, and how many.
 */
function GroupHeading(
  props: { readonly label: string; readonly count: number; readonly empty: boolean },
): ReactNode {
  return (
    <div
      data-table-group=""
      dir="auto"
      style={{
        ...ONE_LINE,
        height: TABLE_GROUP_HEIGHT,
        lineHeight: `${TABLE_GROUP_HEIGHT}px`,
        padding: "0 10px",
        fontSize: 12,
        fontWeight: 600,
        color: "var(--muted-foreground)",
      }}
    >
      {props.empty ? translate("table.noValue") : props.label} ({props.count})
    </div>
  );
}

/**
 * What a cover's place says while its picture is not shown, by where the picture stands.
 */
const COVER_WORDS = Object.freeze(
  {
    loading: "table.coverLoading",
    missing: "table.coverMissing",
    failed: "table.coverFailed",
  } as const,
);

/**
 * A row's cover: its picture filling the top of its card once decoded, else its place in the
 * muted fill, saying why while the picture is on its way or cannot be shown. A row with no cover
 * in a table where another has one keeps the place empty, so the cards line up.
 */
function Cover(
  props: { readonly row: TableRow; readonly covers: TableCovers | undefined },
): ReactNode {
  const cover = rowCover(props.row);
  const look = cover === undefined ? undefined : props.covers?.get(cover.asset);
  const state = cover === undefined ? "none" : look?.state ?? "loading";
  const box: CSSProperties = { height: TABLE_COVER_HEIGHT, background: "var(--muted)" };
  if (look?.state === "ready" && look.url !== null) {
    return (
      <img
        data-table-cover="ready"
        src={look.url}
        alt={cover?.name ?? ""}
        decoding="async"
        draggable={false}
        style={{ ...box, display: "block", width: "100%", objectFit: "cover" }}
      />
    );
  }
  return (
    <div
      data-table-cover={state}
      aria-label={cover?.name}
      style={{
        ...box,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: 12,
        color: "var(--muted-foreground)",
      }}
    >
      {state === "none" || state === "ready" ? null : translate(COVER_WORDS[state])}
    </div>
  );
}

/**
 * What a row's card is drawn from.
 */
interface RowCardProps {
  readonly columns: readonly TableColumn[];
  readonly row: TableRow;
  readonly covered: boolean;
  readonly height: number;
  readonly covers: TableCovers | undefined;
}

/**
 * Whether two cards show the same cover: the same picture file, named the same, with the same
 * look known to the page.
 */
function sameCoverShown(one: RowCardProps, other: RowCardProps): boolean {
  const cover = rowCover(one.row);
  const twin = rowCover(other.row);
  if (cover === undefined || twin === undefined) return cover === twin;
  return cover.asset === twin.asset && cover.name === twin.name &&
    one.covers?.get(cover.asset) === other.covers?.get(cover.asset);
}

/**
 * One row's card: its cover's place, then its first fields, the first as its title. It is as
 * tall as the canvas draws it (`tableCardHeight`), so a drop or a cover lands where it shows. A
 * card is drawn again only when its cells, its cover or the columns changed, and the browser
 * lays out and paints it only while it is on screen (`content-visibility`), so a cell typed into
 * a table of a thousand rows draws one card (#1428).
 */
const RowCard = memo(
  function RowCard(props: RowCardProps): ReactNode {
    const fields = props.columns.slice(0, TABLE_CARD_FIELDS);
    return (
      <div
        data-table-row-card={props.row.id}
        style={{
          width: TABLE_CARD_WIDTH,
          height: props.height,
          boxSizing: "border-box",
          border: "1px solid var(--border)",
          borderRadius: 8,
          overflow: "hidden",
          background: "var(--card)",
          contentVisibility: "auto",
          containIntrinsicSize: `${TABLE_CARD_WIDTH}px ${props.height}px`,
        }}
      >
        {props.covered ? <Cover row={props.row} covers={props.covers} /> : null}
        {fields.map((column, at) => (
          <div
            key={column.id}
            style={{
              height: TABLE_CARD_FIELD_HEIGHT,
              padding: "0 10px",
              display: "flex",
              alignItems: "center",
              fontWeight: at === 0 ? 600 : 400,
              fontSize: at === 0 ? 14 : 12,
            }}
          >
            <Cell column={column} value={rowCell(props.row, column.id)} />
          </div>
        ))}
      </div>
    );
  },
  (previous, next) =>
    previous.columns === next.columns && previous.covered === next.covered &&
    previous.height === next.height && sameRowCells(previous.row, next.row) &&
    sameCoverShown(previous, next),
);

/**
 * A row's card drawn as its outline alone, with its cover's place when the cards have covers:
 * what a held table shows of its cards where the board is too far out to read a field (#1428).
 */
const FarCard = memo(
  function FarCard(
    props: { readonly row: TableRow; readonly covered: boolean; readonly height: number },
  ): ReactNode {
    return (
      <div
        data-table-row-card={props.row.id}
        style={{
          width: TABLE_CARD_WIDTH,
          height: props.height,
          boxSizing: "border-box",
          border: "1px solid var(--border)",
          borderRadius: 8,
          overflow: "hidden",
          background: "var(--card)",
        }}
      >
        {props.covered
          ? <div style={{ height: TABLE_COVER_HEIGHT, background: "var(--muted)" }} />
          : null}
      </div>
    );
  },
  // An outline holds no cell, so a typed cell draws none of them.
  (previous, next) =>
    previous.row.id === next.row.id && previous.covered === next.covered &&
    previous.height === next.height,
);

/**
 * The rows as cards, side by side, in their groups, each group's last line followed by a gap, as
 * the canvas lays them out (`cardPlaces`): the first card starts a gap inside the table's outer
 * edge, its border counted, so a card is where the places say it is. A held table drawn from far
 * out (`far`) draws its cards' outlines alone.
 */
function CardsBody(
  props: {
    readonly table: TableData;
    readonly covers: TableCovers | undefined;
    readonly far: boolean;
  },
): ReactNode {
  const shown = shownRows(props.table);
  const columns = useSteadyColumns(props.table.columns);
  const covered = tableCovered(props.table);
  const height = tableCardHeight(props.table);
  const inset = TABLE_CARD_GAP - TABLE_BORDER_WIDTH;
  return (
    <div style={{ padding: `${inset}px ${inset}px 0` }}>
      {shown.groups.map((group) => (
        <div key={group.value} style={{ paddingBottom: TABLE_CARD_GAP }}>
          {shown.grouped
            ? (
              <GroupHeading
                label={group.label}
                count={group.rows.length}
                empty={group.value === ""}
              />
            )
            : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: TABLE_CARD_GAP }}>
            {group.rows.map((row) =>
              props.far
                ? <FarCard key={row.id} row={row} covered={covered} height={height} />
                : (
                  <RowCard
                    key={row.id}
                    columns={columns}
                    row={row}
                    covered={covered}
                    height={height}
                    covers={props.covers}
                  />
                )
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The table's columns, the same list as last time while they draw the same, so the rows that did
 * not change are not drawn again.
 */
function useSteadyColumns(columns: readonly TableColumn[]): readonly TableColumn[] {
  const kept = useRef(columns);
  if (!sameColumns(kept.current, columns)) kept.current = columns;
  return kept.current;
}

/**
 * How many rows the grid draws together: a run far from the screen holds only its height, so a
 * table of a thousand rows costs a keystroke, a change and its first drawing the rows near the
 * screen, never all of them (#1409).
 */
export const ROW_RUN = 20;

/**
 * How many runs are drawn before the page says which are near the screen: a table of up to
 * sixty rows is drawn whole at once, as a picture of the card or a test reads it.
 */
export const FIRST_RUNS = 3;

/**
 * How far past the screen a run is drawn, so rows are there before a pan brings them in.
 */
const RUN_MARGIN = "50%";

/**
 * Rows cut into runs of ROW_RUN, in order.
 */
export function rowRuns<Row>(rows: readonly Row[]): Row[][] {
  const runs: Row[][] = [];
  for (let at = 0; at < rows.length; at += ROW_RUN) runs.push(rows.slice(at, at + ROW_RUN));
  return runs;
}

/**
 * Whether a run is near the screen, as an IntersectionObserver says once the run is on the page;
 * before that, the first FIRST_RUNS runs are. A page with no observer draws every run.
 */
function useNearScreen(element: RefObject<HTMLDivElement | null>, index: number): boolean {
  const [near, setNear] = useState(index < FIRST_RUNS);
  useEffect(() => {
    const box = element.current;
    if (box === null || typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1);
        if (last !== undefined) setNear(last.isIntersecting);
      },
      { rootMargin: RUN_MARGIN },
    );
    observer.observe(box);
    return () => observer.disconnect();
  }, [element, index]);
  return near;
}

/**
 * One run of rows, drawn while it is near the screen and held at its height otherwise; laid out
 * and painted by the browser only while it is on screen (`content-visibility`).
 */
function RowRunBody(
  props: {
    readonly columns: readonly TableColumn[];
    readonly rows: readonly TableRow[];
    readonly index: number;
  },
): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const near = useNearScreen(box, props.index);
  const height = props.rows.length * TABLE_ROW_HEIGHT;
  return (
    <div
      ref={box}
      data-table-run={near ? "drawn" : "held"}
      style={{
        height,
        contentVisibility: "auto",
        containIntrinsicHeight: `auto ${height}px`,
      }}
    >
      {near
        ? props.rows.map((row) => <GridRow key={row.id} columns={props.columns} row={row} />)
        : null}
    </div>
  );
}

/**
 * A run drawn again only when its place, the columns or one of its rows' cells changed, so a cell
 * typed into a table of a thousand rows draws one run.
 */
const RowRun = memo(
  RowRunBody,
  (previous, next) =>
    previous.index === next.index && previous.columns === next.columns &&
    previous.rows.length === next.rows.length &&
    previous.rows.every((row, at) => {
      const twin = next.rows[at];
      return twin !== undefined && sameRowCells(row, twin);
    }),
);

/**
 * Where each group's runs start among all the grid's runs, counted across the groups: only the
 * first FIRST_RUNS runs of the whole grid are drawn before the page says which are near the
 * screen, so a table grouped into many groups draws as few rows at once as one in a single group
 * (#1410).
 */
export function groupRunStarts(groups: readonly { readonly rows: readonly unknown[] }[]): number[] {
  const starts: number[] = [];
  let runs = 0;
  for (const group of groups) {
    starts.push(runs);
    runs += Math.ceil(group.rows.length / ROW_RUN);
  }
  return starts;
}

/**
 * The rows as a grid under the row of names, in their groups, or, with the board zoomed out past
 * where cards are drawn, the grid's lines alone (`far`).
 */
function GridBody(props: { readonly table: TableData; readonly far: boolean }): ReactNode {
  const shown = shownRows(props.table);
  const columns = useSteadyColumns(props.table.columns);
  const firsts = groupRunStarts(shown.groups);
  return (
    <div>
      <HeaderRow table={props.table} />
      {shown.groups.map((group, place) => (
        <div key={group.value}>
          {shown.grouped
            ? (
              <GroupHeading
                label={group.label}
                count={group.rows.length}
                empty={group.value === ""}
              />
            )
            : null}
          {props.far
            ? <FarRows columns={columns} count={group.rows.length} />
            : rowRuns(group.rows).map((run, at) => (
              <RowRun
                key={run[0]?.id ?? ""}
                columns={columns}
                rows={run}
                index={(firsts[place] ?? 0) + at}
              />
            ))}
        </div>
      ))}
      {shown.hidden > 0
        ? (
          <div
            data-table-hidden={shown.hidden}
            style={{ padding: "6px 10px", fontSize: 12, color: "var(--muted-foreground)" }}
          >
            {translate("table.hidden", { count: shown.hidden })}
          </div>
        )
        : null}
    </div>
  );
}

/**
 * `count` rows drawn as the grid's lines alone, a line under each row and one after each column,
 * in a handful of elements however many rows there are: what a held table shows of its rows
 * where the board is too far out to read a cell (#1409).
 */
function FarRows(
  props: { readonly columns: readonly TableColumn[]; readonly count: number },
): ReactNode {
  let left = 0;
  const lines = props.columns.map((column) => {
    left += columnWidth(column);
    return left;
  });
  return (
    <div
      data-table-far-rows={props.count}
      style={{
        position: "relative",
        height: props.count * TABLE_ROW_HEIGHT,
        backgroundImage:
          `repeating-linear-gradient(to bottom, transparent 0 ${TABLE_ROW_HEIGHT - 1}px, ` +
          `var(--border) ${TABLE_ROW_HEIGHT - 1}px ${TABLE_ROW_HEIGHT}px)`,
      }}
    >
      {lines.map((at) => (
        <div
          key={at}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: at - 1,
            width: 1,
            background: "var(--border)",
          }}
        />
      ))}
    </div>
  );
}

/**
 * A collapsed table: the kit's folded header, with the table's title (its own, else its first cell
 * with text in it), the count of every row it holds, and the activity dot when `activity`. The
 * kit draws the chevron; the scene answers a press on it, since the card layer takes no pointer.
 */
function FoldedTable(
  props: { readonly block: SceneBlock; readonly table: TableData; readonly activity: boolean },
): ReactNode {
  const { block, table } = props;
  const title = useMemo(() => foldedTableTitle(block.title, table), [block.title, table]);
  const count = foldedRowCount(table);
  return (
    <Nui.TableBlock
      title={title}
      width={side(block.w)}
      style={cardStyle(TABLE, block.style)}
      collapsed
      onToggle={() => {}}
      summary={translate("table.rowCount", { count })}
      {...(props.activity ? { activity: true } : {})}
    />
  );
}

/**
 * A table drawn as its card, with its selected cell and that cell's editor over it; a collapsed
 * one is its folded header alone, `activity` marking it when someone else changed what it holds.
 */
export function TableView(
  props: { readonly block: SceneBlock; readonly activity?: boolean },
): ReactNode {
  const { block } = props;
  const table = tableOf(block);
  return (
    <div data-table-frame={block.id} style={{ position: "relative", width: side(block.w) }}>
      {block.collapsed
        ? <FoldedTable block={block} table={table} activity={props.activity === true} />
        : (
          <>
            <TableCard block={block} table={table} />
            {block.content === undefined
              ? <CellLayer block={block} table={table} />
              : <PointedCellLayer block={block} />}
          </>
        )}
    </div>
  );
}

/**
 * The card itself, read only: nothing in it takes the pointer or the keyboard.
 */
function TableCard(props: { readonly block: SceneBlock; readonly table: TableData }): ReactNode {
  const { block, table } = props;
  const cells = useContext(TableCellsContext);
  const drawsFar = () => cells?.drawsFar(block.id) ?? false;
  const far = useSyncExternalStore(cells?.subscribe ?? noListener, drawsFar, drawsFar);
  const title = block.title.trim();
  const style = cardStyle(TABLE, block.style);
  return (
    <div
      inert
      data-table-card={block.id}
      data-table-layout={tableLayout(table)}
      aria-label={title === "" ? translate("table.untitled") : title}
      style={{
        // The kit's card color unless a fill was chosen, as the canvas draws the table (#1597).
        background: "var(--card)",
        ...style,
        width: side(block.w),
        minHeight: side(block.h),
        boxSizing: "border-box",
        overflow: "hidden",
        borderRadius: "var(--card-radius-board)",
        border: `${TABLE_BORDER_WIDTH}px solid var(--border)`,
        color: "var(--card-foreground)",
        font: "14px/1.4 var(--font-sans, sans-serif)",
        pointerEvents: "none",
      }}
    >
      <div
        dir="auto"
        style={{
          ...ONE_LINE,
          height: TABLE_TITLE_HEIGHT,
          lineHeight: `${TABLE_TITLE_HEIGHT}px`,
          padding: "0 14px",
          fontWeight: 600,
          fontSize: 15,
          borderBottom: "1px solid var(--border)",
          color: title === "" ? "var(--subtle-foreground)" : undefined,
        }}
      >
        {title === "" ? translate("table.untitled") : title}
      </div>
      {table.columns.length === 0 && block.content === undefined
        ? (
          <div style={{ padding: 14, color: "var(--muted-foreground)" }}>
            {translate("table.noColumns")}
          </div>
        )
        : block.content !== undefined
        ? (
          // A table pointing at its dataset draws its rows' skeleton until they arrive (#1670).
          <PointedTableRows
            block={block}
            height={side(block.h) - TABLE_TITLE_HEIGHT}
            grid={(rows) => <GridBody table={rows} far={far} />}
          />
        )
        : tableLayout(table) === "cards"
        ? <CardsBody table={table} covers={block.covers} far={far} />
        : <GridBody table={table} far={far} />}
    </div>
  );
}

/**
 * The table's read-only card.
 */
export const TableBody = memo(function TableBody(props: CardBodyProps): ReactNode {
  return <TableView block={props.block} activity={props.activity === true} />;
});
