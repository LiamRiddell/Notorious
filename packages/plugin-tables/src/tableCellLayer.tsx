/**
 * @module
 * The selected cell of a table and its editor, drawn on the table's card where the cell sits
 * (#1409, ADR-0331): an outline in the selection blue, and while it is edited, an editor fitting
 * its column's type over it, in the card's own units, so it is where the cell is at every zoom.
 *
 * - **Text**: a field that wraps and grows down with its lines; Alt+Enter adds a line.
 * - **Number**: a field aligned right in the digits' even widths, that brings up a keypad.
 * - **Date**: a field showing `YYYY-MM-DD`; Ctrl+; types today.
 * - **Choice**: a field that narrows the column's choices, listed under it in their colors; the
 *   arrows pick one, Enter, Tab or a click keeps it, and No value empties the cell.
 * - **Person**: a field offering the names the column already holds.
 * - **Link**: a field for a web or email address.
 *
 * The fields hold their own text, so a keystroke draws nothing but the field: the table's card is
 * not drawn again until the board's change comes back. Text that does not read as the column's
 * type yet says what the column takes under the field.
 */
import {
  type CompositionEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  cardHeldBoxes,
  cardShowsColumn,
  type CellBox,
  cellBox,
  type CellStep,
  columnName,
  rowCell,
  TABLE_BORDER_WIDTH,
  TABLE_CARD_FIELD_HEIGHT,
  type TableBox,
  type TableChoice,
  type TableColumn,
  type TableData,
  tableLayout,
} from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas/plugin";
import {
  type CellEditing,
  type CellSource,
  type HeldCell,
  TableCellsContext,
} from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";
import { cellPlace } from "./cellReading.ts";
import { columnTakes } from "./cellWords.ts";

/**
 * The kit tone each choice color is drawn in, as the card draws a choice's pill.
 */
export const CHOICE_TONES: Readonly<Record<NonNullable<TableChoice["color"]>, string>> = Object
  .freeze({
    gray: "neutral",
    red: "red",
    orange: "signal",
    yellow: "amber",
    green: "green",
    blue: "blue",
    purple: "violet",
    pink: "pink",
  });

/**
 * The height of each row of a choice cell's list, in board units.
 */
const CHOICE_ROW_HEIGHT = 30;

/**
 * The most names a person cell's editor offers.
 */
const MAX_OFFERED_NAMES = 50;

/**
 * Nothing to listen to, for a card drawn where no board edits cells.
 */
function noListener(): () => void {
  return () => {};
}

/**
 * No cell held.
 */
function noCell(): HeldCell | null {
  return null;
}

/**
 * The selected cell of table `block`, and its editor while it is edited; nothing while none of
 * its cells is held. In the cards layout the held row's card is outlined and its held field marked.
 */
export function CellLayer(
  props: { readonly block: SceneBlock; readonly table: TableData },
): ReactNode {
  const cells = useContext(TableCellsContext);
  const held = useSyncExternalStore(
    cells?.subscribe ?? noListener,
    cells?.current ?? noCell,
    cells?.current ?? noCell,
  );
  if (cells === null || held === null || held.table !== props.block.id) return null;
  const at = props.table.columns.findIndex((column) => column.id === held.cell.column);
  const column = props.table.columns[at];
  if (column === undefined) return null;
  const place = cellPlace(props.table, held.cell);
  const shared = {
    cells,
    held,
    column,
    name: columnName(column, at),
    label: translate("table.cellLabel", place),
    table: props.table,
    status: translate("table.cellSelected", place),
  };
  if (tableLayout(props.table) === "cards") {
    const boxes = cardHeldBoxes(props.table, props.block.w, held.cell);
    return boxes === null ? null : <HeldCard {...shared} boxes={boxes} />;
  }
  const box = cellBox(props.table, held.cell);
  return box === null ? null : <HeldGridCell {...shared} box={box} />;
}

/**
 * What the held cell's drawing is given, in either layout.
 */
interface HeldProps {
  readonly cells: CellSource;
  readonly held: HeldCell;
  readonly column: TableColumn;
  readonly name: string;
  readonly label: string;
  readonly table: TableData;
  /**
   * What is said to a screen reader when the cell is selected.
   */
  readonly status: string;
}

/**
 * Says the held cell to a screen reader, out of sight.
 */
function CellStatus(props: { readonly text: string }): ReactNode {
  return (
    <span
      role="status"
      aria-live="polite"
      style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 }}
    >
      {props.text}
    </span>
  );
}

/**
 * The held cell of a grid: an outline on the cell, or its editor over it.
 */
function HeldGridCell(props: HeldProps & { readonly box: CellBox }): ReactNode {
  const { held } = props;
  return (
    <div
      data-table-cells=""
      data-table-cell-row={held.cell.row}
      data-table-cell-column={held.cell.column}
      style={placed(props.box)}
    >
      <CellStatus text={props.status} />
      {held.editing === null ? <CellOutline /> : (
        <CellEditor
          key={held.editing.session}
          cells={props.cells}
          editing={held.editing}
          column={props.column}
          name={props.name}
          label={props.label}
          table={props.table}
          box={props.box}
        />
      )}
    </div>
  );
}

/**
 * Where a held card sits on the table's card, outer corner to outer corner: the card's own box.
 */
function cardPlaced(box: TableBox): CSSProperties {
  return {
    position: "absolute",
    left: box.x,
    top: box.y,
    width: box.w,
    height: box.h,
    boxSizing: "border-box",
    pointerEvents: "none",
  };
}

/**
 * The held row of the cards layout (#1428): its card outlined as a held cell is, the held field's
 * line marked, and, while it is edited, the field's editor over that line. A column past the
 * card's first few has no line on the card: its editor opens just under the card, naming its
 * column above it.
 */
function HeldCard(
  props: HeldProps & { readonly boxes: { readonly card: TableBox; readonly field: TableBox } },
): ReactNode {
  const { held, boxes } = props;
  const past = !cardShowsColumn(props.table, held.cell.column);
  const fieldBox: CellBox = { x: 0, y: 0, w: boxes.field.w, h: boxes.field.h };
  return (
    <div
      data-table-cells=""
      data-table-cell-layout="cards"
      data-table-cell-row={held.cell.row}
      data-table-cell-column={held.cell.column}
      style={cardPlaced(boxes.card)}
    >
      <CellStatus text={props.status} />
      <CellOutline rounded />
      <div
        data-table-card-field=""
        style={{
          position: "absolute",
          left: 0,
          top: boxes.field.y - boxes.card.y,
          width: boxes.field.w,
          minHeight: boxes.field.h,
          pointerEvents: "none",
        }}
      >
        {held.editing === null ? (past ? null : <FieldMark />) : (
          <>
            {past ? <FieldCaption text={props.name} /> : null}
            <CellEditor
              key={held.editing.session}
              cells={props.cells}
              editing={held.editing}
              column={props.column}
              name={props.name}
              label={props.label}
              table={props.table}
              box={fieldBox}
            />
          </>
        )}
      </div>
    </div>
  );
}

/**
 * The held field's line on a card, marked in a faint selection tint over its text, which stays readable.
 */
function FieldMark(): ReactNode {
  return (
    <div
      data-table-card-field-mark=""
      style={{
        height: TABLE_CARD_FIELD_HEIGHT,
        background: "color-mix(in srgb, var(--selection) 14%, transparent)",
      }}
    />
  );
}

/**
 * The name of the column a field past the card's first few holds, over its editor.
 */
function FieldCaption(props: { readonly text: string }): ReactNode {
  return (
    <div
      data-table-card-caption=""
      dir="auto"
      style={{
        position: "absolute",
        bottom: "100%",
        left: 10,
        maxWidth: "90%",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        font: "600 10px/12px var(--font-sans, sans-serif)",
        color: "var(--muted-foreground)",
      }}
    >
      {props.text}
    </div>
  );
}

/**
 * Where the selected cell sits on the card, inside its border.
 */
function placed(box: CellBox): CSSProperties {
  return {
    position: "absolute",
    left: box.x + TABLE_BORDER_WIDTH,
    top: box.y + TABLE_BORDER_WIDTH,
    width: box.w,
    minHeight: box.h,
    boxSizing: "border-box",
    pointerEvents: "none",
  };
}

/**
 * The selected cell's outline, in the selection blue.
 */
function CellOutline(props: { readonly rounded?: boolean }): ReactNode {
  return (
    <div
      data-table-cell-outline=""
      style={{
        position: "absolute",
        inset: 0,
        border: "2px solid var(--selection)",
        borderRadius: props.rounded === true ? 8 : 2,
        boxShadow: "0 0 0 2px var(--selection-tint)",
      }}
    />
  );
}

/**
 * What every cell editor is given.
 */
interface EditorProps {
  readonly cells: CellSource;
  readonly editing: CellEditing;
  readonly column: TableColumn;
  readonly name: string;
  readonly label: string;
  readonly table: TableData;
  readonly box: CellBox;
}

/**
 * The editor of the cell's column type.
 */
function CellEditor(props: EditorProps): ReactNode {
  const surface = useRef<HTMLDivElement>(null);
  return (
    <div
      ref={surface}
      data-table-cell-editor={props.column.type}
      style={{ position: "relative", pointerEvents: "auto", minHeight: props.box.h }}
    >
      {props.column.type === "choice"
        ? <ChoiceEditor {...props} surface={surface} />
        : <FieldEditor {...props} surface={surface} />}
      {props.editing.waiting ? <CellNote text={columnTakes(props.column, props.name)} /> : null}
    </div>
  );
}

/**
 * What a column takes, under its editor while the text typed does not read as its type yet.
 */
function CellNote(props: { readonly text: string }): ReactNode {
  return (
    <div
      role="status"
      data-table-cell-note=""
      style={{
        position: "absolute",
        top: "100%",
        left: 0,
        marginTop: 4,
        padding: "4px 8px",
        borderRadius: 6,
        whiteSpace: "nowrap",
        background: "var(--popover)",
        color: "var(--popover-foreground)",
        border: "1px solid var(--border)",
        boxShadow: "var(--shadow-float)",
        font: "12px/18px var(--font-sans, sans-serif)",
      }}
    >
      {props.text}
    </div>
  );
}

/**
 * The look every editor field shares: the cell's own type and room, over the cell, edged in the
 * selection blue.
 */
function fieldLook(column: TableColumn, box: CellBox): CSSProperties {
  return {
    display: "block",
    width: box.w,
    minHeight: box.h,
    boxSizing: "border-box",
    margin: 0,
    padding: "8px 10px",
    border: "2px solid var(--selection)",
    borderRadius: 2,
    outline: "none",
    background: "var(--card)",
    color: "var(--card-foreground)",
    font: "14px/18px var(--font-sans, sans-serif)",
    textAlign: column.type === "number" ? "right" : "start",
    fontVariantNumeric: column.type === "number" ? "tabular-nums" : undefined,
    boxShadow: "var(--shadow-float)",
  };
}

/**
 * What the field asks of the keyboard on a touch screen, by type.
 */
const INPUT_MODES: Readonly<Record<TableColumn["type"], "text" | "decimal" | "url">> = Object
  .freeze({
    text: "text",
    number: "decimal",
    date: "text",
    choice: "text",
    person: "text",
    link: "url",
  });

/**
 * The editor of a text, number, date, person or link cell: one field holding its own text, told
 * to the cells as it changes.
 */
function FieldEditor(
  props: EditorProps & { readonly surface: RefObject<HTMLDivElement | null> },
): ReactNode {
  const { cells, editing, column } = props;
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useFieldPlaced(cells, editing, field, props.surface);
  const names = useMemo(
    () => column.type === "person" ? namesIn(props.table, column) : [],
    [column, props.table],
  );
  const listId = `table-names-${editing.session}`;
  const common = {
    "aria-label": props.label,
    "data-edit-field": "",
    defaultValue: editing.text,
    spellCheck: column.type === "text",
    inputMode: INPUT_MODES[column.type],
    style: fieldLook(column, props.box),
    onInput: (event: FormEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      told(cells, editing.session, event.currentTarget),
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      fieldKey(cells, editing.session, column, event),
    onCompositionStart: () => cells.composing(editing.session, true),
    onCompositionEnd: (event: CompositionEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      told(cells, editing.session, event.currentTarget);
      cells.composing(editing.session, false);
    },
  };
  if (column.type === "text") {
    return (
      <textarea
        ref={field}
        rows={fieldLines(editing.text, props.box.w)}
        {...common}
        onInput={(event) => {
          const element = event.currentTarget;
          told(cells, editing.session, element);
          const lines = fieldLines(element.value, props.box.w);
          if (element.rows !== lines) element.rows = lines;
        }}
        style={{ ...common.style, ...GROWS }}
      />
    );
  }
  return (
    <>
      <input
        ref={field}
        type="text"
        {...common}
        {...(column.type === "date" ? { placeholder: translate("table.datePlaceholder") } : {})}
        {...(column.type === "link" ? { placeholder: translate("table.linkPlaceholder") } : {})}
        {...(names.length > 0 ? { list: listId } : {})}
      />
      {names.length > 0
        ? <datalist id={listId}>{names.map((name) => <option key={name} value={name} />)}</datalist>
        : null}
    </>
  );
}

/**
 * A text cell's field wraps its lines and scrolls past the lines it is given.
 */
const GROWS: CSSProperties = Object.freeze({
  resize: "none",
  overflowWrap: "anywhere",
  whiteSpace: "pre-wrap",
  overflowY: "auto",
});

/**
 * The most lines a text cell's field grows to before it scrolls.
 */
export const MAX_FIELD_LINES = 8;

/**
 * How many lines a text cell's field `width` board units wide shows for `text`: a line for each
 * line break and for each run of about as many characters as fit across it, from 1 to
 * MAX_FIELD_LINES. Worked out from the text alone, so a keystroke never waits on the page's
 * layout to size the field.
 */
export function fieldLines(text: string, width: number): number {
  // A width that is not a number fits a line on each line.
  const across = Number.isFinite(width)
    ? Math.max(1, Math.floor((width - 24) / 7.5))
    : Number.POSITIVE_INFINITY;
  let lines = 0;
  for (const line of text.split("\n")) lines += Math.max(1, Math.ceil(line.length / across));
  return Math.max(1, Math.min(MAX_FIELD_LINES, lines));
}

/**
 * The names a person column's cells hold, each once, in the order the rows hold them.
 */
function namesIn(table: TableData, column: TableColumn): string[] {
  const names = new Set<string>();
  for (const row of table.rows) {
    const name = rowCell(row, column.id);
    if (name !== "") names.add(name);
    if (names.size >= MAX_OFFERED_NAMES) break;
  }
  return [...names];
}

/**
 * Tells the cells what a field holds now; a change they refuse (too long, a broken character)
 * is taken back out of the field.
 */
function told(
  cells: CellSource,
  session: string,
  field: HTMLInputElement | HTMLTextAreaElement,
): void {
  if (cells.typed(session, field.value)) return;
  const shown = cells.shown(session);
  if (shown === null) return;
  const caret = Math.min(field.selectionStart ?? shown.length, shown.length);
  field.value = shown;
  field.setSelectionRange(caret, caret);
}

/**
 * A key in a field: what a spreadsheet's editor does with it, or the field's own.
 */
function fieldKey(
  cells: CellSource,
  session: string,
  column: TableColumn,
  event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
): void {
  const field = event.currentTarget;
  const done = cells.fieldKey(session, event.nativeEvent, column.type);
  if (done === null) return;
  event.preventDefault();
  event.stopPropagation();
  if (done.kind === "insert") {
    field.setRangeText(done.text, field.selectionStart ?? 0, field.selectionEnd ?? 0, "end");
    told(cells, session, field);
  }
}

/**
 * Puts the keyboard in a field as it mounts, its caret where the edit asks (at the end, or the
 * text selected), and tells the cells where the field and its surface are.
 */
function useFieldPlaced(
  cells: CellSource,
  editing: CellEditing,
  field: RefObject<HTMLInputElement | HTMLTextAreaElement | null>,
  surface: RefObject<HTMLDivElement | null>,
): void {
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null) return;
    cells.attach(editing.session, element, surface.current);
    element.focus({ preventScroll: true });
    const end = element.value.length;
    if (editing.entry === "select-all") element.setSelectionRange(0, end);
    else element.setSelectionRange(end, end);
    // A key typed to open the edit is the field's text: it is sent as typed.
    if (editing.entry === "replace") told(cells, editing.session, element);
    return () => cells.attach(editing.session, null, null);
  }, [cells, editing.session]);
}

/**
 * The options a choice cell's list shows for `filter`: No value first while nothing narrows it,
 * then each choice whose name holds the filter, in the column's order.
 */
export function choiceOptions(
  column: TableColumn,
  filter: string,
  narrowed: boolean,
): readonly { readonly id: string; readonly choice: TableChoice | null }[] {
  const wanted = narrowed ? filter.trim().toLowerCase() : "";
  const choices = (column.choices ?? []).filter((choice) =>
    choice.name.toLowerCase().includes(wanted)
  ).map((choice) => ({ id: choice.id, choice }));
  return wanted === "" ? [{ id: "", choice: null }, ...choices] : choices;
}

/**
 * The editor of a choice cell: a field that narrows the column's choices, listed under it.
 */
function ChoiceEditor(
  props: EditorProps & { readonly surface: RefObject<HTMLDivElement | null> },
): ReactNode {
  const { cells, editing, column } = props;
  const field = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState(editing.text);
  const narrowed = filter !== editing.text || editing.entry === "replace";
  const options = choiceOptions(column, filter, narrowed);
  const current = options.findIndex((option) => option.id !== "" && option.choice?.name === filter);
  const [highlight, setHighlight] = useState(Math.max(0, current));
  const shown = Math.min(highlight, Math.max(0, options.length - 1));
  useFieldPlaced(cells, editing, field, props.surface);
  const pick = (index: number, step?: CellStep) => {
    const option = options[index];
    if (option !== undefined) cells.choose(editing.session, option.id, step);
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    const moved = choiceKey(event.key, event.shiftKey, shown, options.length);
    if (moved !== null) {
      event.preventDefault();
      event.stopPropagation();
      if (moved.kind === "highlight") setHighlight(moved.index);
      else if (options.length > 0) pick(shown, moved.step);
      return;
    }
    // Escape puts the cell back; the field keeps every other key, its text a filter.
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    cells.fieldKey(editing.session, event.nativeEvent, column.type);
  };
  return (
    <>
      <input
        ref={field}
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls={`table-choices-${editing.session}`}
        aria-label={props.label}
        data-edit-field=""
        defaultValue={editing.text}
        spellCheck={false}
        style={fieldLook(column, props.box)}
        onInput={(event) => {
          setFilter(event.currentTarget.value);
          setHighlight(0);
        }}
        onKeyDown={onKey}
      />
      <ChoiceList
        id={`table-choices-${editing.session}`}
        label={translate("table.choices", { column: props.name })}
        options={options}
        highlight={shown}
        width={props.box.w}
        onPick={(index) => pick(index)}
      />
    </>
  );
}

/**
 * What a key does in a choice cell's field: Up and Down move the highlight, held at the list's
 * ends; Enter keeps the highlighted choice and moves down (with Shift, up); Tab keeps it and moves
 * to the next cell (with Shift, the one before); null for any other key.
 */
export function choiceKey(
  key: string,
  shift: boolean,
  highlight: number,
  count: number,
):
  | { readonly kind: "highlight"; readonly index: number }
  | { readonly kind: "pick"; readonly step: CellStep }
  | null {
  if (key === "ArrowDown") {
    return { kind: "highlight", index: Math.max(0, Math.min(count - 1, highlight + 1)) };
  }
  if (key === "ArrowUp") return { kind: "highlight", index: Math.max(0, highlight - 1) };
  if (key === "Enter") return { kind: "pick", step: shift ? "up" : "down" };
  if (key === "Tab") return { kind: "pick", step: shift ? "previous" : "next" };
  return null;
}

/**
 * A choice cell's list of choices, each in its color, under its field.
 */
function ChoiceList(
  props: {
    readonly id: string;
    readonly label: string;
    readonly options: readonly { readonly id: string; readonly choice: TableChoice | null }[];
    readonly highlight: number;
    readonly width: number;
    readonly onPick: (index: number) => void;
  },
): ReactNode {
  return (
    <div
      id={props.id}
      role="listbox"
      aria-label={props.label}
      data-table-choice-list=""
      style={{
        position: "absolute",
        top: "100%",
        left: 0,
        minWidth: props.width,
        marginTop: 4,
        padding: 4,
        borderRadius: 8,
        background: "var(--popover)",
        color: "var(--popover-foreground)",
        border: "1px solid var(--border)",
        boxShadow: "var(--shadow-float)",
        font: "13px/18px var(--font-sans, sans-serif)",
      }}
    >
      {props.options.length === 0
        ? <div style={{ padding: "6px 8px" }}>{translate("table.noChoiceMatches")}</div>
        : props.options.map((option, index) => (
          <ChoiceRow
            key={option.id === "" ? "-" : option.id}
            option={option}
            chosen={index === props.highlight}
            onPick={() => props.onPick(index)}
          />
        ))}
    </div>
  );
}

/**
 * One choice in the list, as a pill in its color, or No value.
 */
function ChoiceRow(
  props: {
    readonly option: { readonly id: string; readonly choice: TableChoice | null };
    readonly chosen: boolean;
    readonly onPick: () => void;
  },
): ReactNode {
  const { choice } = props.option;
  const tone = CHOICE_TONES[choice?.color ?? "gray"];
  return (
    <div
      role="option"
      aria-selected={props.chosen}
      data-table-choice-option={props.option.id}
      onPointerDown={(event) => {
        // The field keeps the keyboard; the pick happens on the press.
        event.preventDefault();
        props.onPick();
      }}
      style={{
        height: CHOICE_ROW_HEIGHT,
        display: "flex",
        alignItems: "center",
        padding: "0 6px",
        borderRadius: 6,
        cursor: "pointer",
        background: props.chosen ? "var(--selection-soft)" : "transparent",
      }}
    >
      {choice === null
        ? <span style={{ color: "var(--muted-foreground)" }}>{translate("table.noValue")}</span>
        : (
          <span
            dir="auto"
            style={{
              padding: "1px 8px",
              borderRadius: 999,
              background: `var(--tone-${tone}-bg)`,
              border: `1px solid var(--tone-${tone}-border)`,
              color: `var(--tone-${tone}-fg)`,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {choice.name}
          </span>
        )}
    </div>
  );
}
