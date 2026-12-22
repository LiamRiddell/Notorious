/**
 * @module
 * The popovers a table's toolbar opens (#1410, ADR-0331), drawn with the kit's parts: Sort, Group,
 * a column's menu and a row's menu as the kit's Menu (the arrows move, Enter chooses, Escape gives
 * the keyboard back to the cell), and Filter as a small dialog of one line a filter (its column,
 * its test and its value) with Add filter and Clear filters under them. Each draws what the table
 * holds now, so a change someone else or an agent makes while one is open shows in it at once,
 * and each choice runs one registered command, one change and one undo step. A column's menu
 * renames its column in a field of its own, Rename on the right.
 *
 * ```mermaid
 * flowchart LR
 *   DATA["The table now: its menu or its filters"] --> MENU["MenuPanel: the kit's Menu"]
 *   DATA --> FILTER["FilterPanel: a line a filter"]
 *   MENU -->|"a row chosen"| RUN["board.table.*"]
 *   FILTER -->|"a column, a test, a value kept"| RUN
 *   MENU -->|"Rename column"| RENAME["RenameForm: board.table.column.update"]
 * ```
 */
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import {
  columnName,
  MAX_COLUMN_NAME,
  MAX_TABLE_FILTERS,
  type TableColumn,
  type TableFilter,
} from "@notorious/model/blocks";
import { SIZE } from "@notorious/ui";
import { Nui, type NuiMenuItem } from "@notorious/ui/kit";
import { type MenuRow, type PopoverProps } from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";
import { call, chosenAction, type TableMenu } from "./tableMenus.ts";
import { TEST_WORDS } from "./tableWords.ts";
import {
  filtersCall,
  filterValue,
  newFilter,
  onColumn,
  roomForFilter,
  takesValue,
  testsFor,
  withFilter,
} from "./tableFilters.ts";

/**
 * The look of the popover's own dialogs (Filter, a column's name): a card over the board, as the
 * library's and the kit's menus are.
 */
const DIALOG_LOOK =
  "nui-float flex max-w-full flex-col gap-[var(--space-2)] p-[var(--space-3)] text-card-foreground";

/**
 * How wide the table's menus are, in pixels: the kit's menu width, as the tags popover's.
 */
const MENU_WIDTH = SIZE["menu-width"];

/**
 * One row as the kit's Menu draws it: a submenu of its rows, a radio row of a choice, or an
 * action with its glyph; a dimmed row says why under its label.
 */
function menuItem(row: MenuRow, radio: boolean): NuiMenuItem {
  const dimmed = row.disabled === undefined ? {} : { disabled: true, description: row.disabled };
  if ("items" in row.does) {
    return {
      type: "submenu",
      label: row.label,
      icon: row.icon ?? false,
      value: row.id,
      items: row.does.items.map((item) => menuItem(item, item.checked !== undefined)),
    };
  }
  if (radio) {
    return {
      type: "radio",
      label: row.label,
      value: row.id,
      checked: row.checked === true,
      ...dimmed,
    };
  }
  return {
    type: "item",
    label: row.label,
    value: row.id,
    icon: row.icon ?? false,
    ...(row.danger === true ? { danger: true } : {}),
    ...dimmed,
  };
}

/**
 * A table menu's rows as the kit's Menu draws them: each group under its label, a separator
 * between groups.
 */
export function menuItems(menu: TableMenu): NuiMenuItem[] {
  const items: NuiMenuItem[] = [];
  menu.forEach((group, at) => {
    if (at > 0) items.push({ type: "separator" });
    if (group.label !== undefined) items.push({ type: "label", label: group.label });
    for (const row of group.rows) items.push(menuItem(row, group.radio === true));
  });
  return items;
}

/**
 * A table menu in the kit's Menu: a row chosen runs its command; choosing the checked row of a
 * choice, or a dimmed one, runs nothing.
 */
export function MenuPanel(props: PopoverProps & { readonly menu: TableMenu }): ReactNode {
  return (
    <Nui.Menu
      label={props.label}
      items={menuItems(props.menu)}
      width={MENU_WIDTH}
      autoFocus={props.keyboard}
      onSelect={(value) => {
        const does = chosenAction(props.menu, value);
        if (does !== null) props.run(does);
      }}
      onClose={() => props.onClose()}
    />
  );
}

/**
 * What a column's menu reads: the table, the column, its name now and its menu.
 */
export interface ColumnData {
  readonly id: string;
  readonly column: string;
  readonly name: string;
  readonly menu: TableMenu;
}

/**
 * The value of the column menu's Rename row.
 */
const RENAME = "column.rename";

/**
 * A column's menu: Rename column first, which turns the menu into the column's name field, then
 * the column's rows.
 */
export function ColumnPanel(props: PopoverProps & { readonly data: ColumnData }): ReactNode {
  const [renaming, setRenaming] = useState(false);
  // Choosing Rename closes the kit's menu; the popover stays, holding the field instead.
  const staying = useRef(false);
  if (renaming) {
    return <RenameForm {...props} onCancel={() => setRenaming(false)} />;
  }
  const rename: NuiMenuItem = {
    type: "item",
    label: translate("table.renameColumn"),
    icon: "pencil",
    value: RENAME,
  };
  return (
    <Nui.Menu
      label={props.label}
      items={[rename, { type: "separator" }, ...menuItems(props.data.menu)]}
      width={MENU_WIDTH}
      autoFocus={props.keyboard}
      onSelect={(value) => {
        if (value === RENAME) {
          staying.current = true;
          setRenaming(true);
          return;
        }
        const does = chosenAction(props.data.menu, value);
        if (does !== null) props.run(does);
      }}
      onClose={() => {
        if (staying.current) staying.current = false;
        else props.onClose();
      }}
    />
  );
}

/**
 * Escape in a popover's own field or list closes the popover, the keyboard going back to its cell.
 */
function closesOnEscape(event: KeyboardEvent<HTMLElement>, close: () => void): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  event.preventDefault();
  event.stopPropagation();
  close();
}

/**
 * The column's name in a field: Enter or Rename keeps it, Cancel goes back to the menu, Escape
 * closes the popover. A name with a broken character is refused under the field.
 */
function RenameForm(
  props: PopoverProps & { readonly data: ColumnData; readonly onCancel: () => void },
): ReactNode {
  const { data } = props;
  const [name, setName] = useState(data.name);
  const [problem, setProblem] = useState<string | null>(null);
  const save = () => {
    const to = name.trim();
    if (!to.isWellFormed()) {
      setProblem(translate("table.nameBroken"));
      return;
    }
    if (to !== data.name.trim()) {
      props.run(call("board.table.column.update", { id: data.id, column: data.column, name: to }));
    }
    props.onClose();
  };
  return (
    <div
      role="group"
      aria-label={translate("table.renameColumn")}
      data-part="table-column-rename"
      data-elevation="raised"
      className={`${DIALOG_LOOK} w-[var(--menu-width)]`}
      onKeyDown={(event) => closesOnEscape(event, props.onClose)}
    >
      <Nui.Input
        size="sm"
        aria-label={translate("table.columnName")}
        value={name}
        maxLength={MAX_COLUMN_NAME}
        invalid={problem !== null}
        autoFocus
        onChange={(event) => {
          setName(event.currentTarget.value);
          setProblem(null);
        }}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          save();
        }}
      />
      {problem === null
        ? null
        : <span role="alert" className="text-small text-destructive">{problem}</span>}
      <div className="flex justify-end gap-[var(--space-2)]">
        <Nui.Button size="sm" variant="ghost" onClick={() => props.onCancel()}>
          {translate("table.cancel")}
        </Nui.Button>
        <Nui.Button size="sm" data-part="table-rename-save" onClick={save}>
          {translate("table.rename")}
        </Nui.Button>
      </div>
    </div>
  );
}

/**
 * What the Filter popover reads: the table, its columns and its live filters.
 */
export interface FilterData {
  readonly id: string;
  readonly columns: readonly TableColumn[];
  readonly filters: readonly TableFilter[];
}

/**
 * A value being typed into a filter's field, kept while the filter it was typed for is still as
 * it was: someone else changing that filter meanwhile shows their change instead.
 */
interface ValueDraft {
  readonly column: string;
  readonly test: string;
  readonly base: string;
  readonly text: string;
  readonly problem: string | null;
}

/**
 * The classes of a select in the popover: the kit's field look on a real select, so the keyboard
 * and a screen reader work as they do for any select (as the find bar's filter).
 */
const SELECT =
  "h-[calc(var(--space-unit)*8)] min-w-0 rounded-md border border-border bg-card px-[var(--space-2)] text-small " +
  "text-card-foreground outline-none focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring";

/**
 * The Filter popover: a line a filter, Clear filters and Add filter (on the right) under them.
 * Every change runs `board.table.filter` with the whole list, one change and one undo step.
 */
export function FilterPanel(props: PopoverProps & { readonly data: FilterData }): ReactNode {
  const { data } = props;
  const [drafts, setDrafts] = useState<ReadonlyMap<number, ValueDraft>>(new Map());
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Opened from the keyboard, the popover takes it on its first control.
    if (props.keyboard) {
      box.current?.querySelector<HTMLElement>("select, input, button:not(:disabled)")?.focus();
    }
  }, [props.keyboard]);
  const send = (filters: readonly TableFilter[]) => {
    setDrafts(new Map());
    props.run(filtersCall(data.id, filters));
  };
  const draft = (index: number, next: ValueDraft | null) =>
    setDrafts((now) => {
      const copy = new Map(now);
      if (next === null) copy.delete(index);
      else copy.set(index, next);
      return copy;
    });
  const added = newFilter(data);
  return (
    <div
      ref={box}
      role="group"
      aria-label={props.label}
      data-part="table-filter"
      data-elevation="raised"
      className={`${DIALOG_LOOK} w-[var(--find-bar-width)]`}
      onKeyDown={(event) => closesOnEscape(event, props.onClose)}
    >
      {data.filters.length === 0
        ? <p className="text-small text-muted-foreground">{translate("table.noFilters")}</p>
        : null}
      {data.filters.map((filter, index) => (
        <FilterLine
          key={index}
          index={index}
          filter={filter}
          columns={data.columns}
          draft={drafts.get(index)}
          onDraft={(next) => draft(index, next)}
          onChange={(next) => send(withFilter(data.filters, index, next))}
        />
      ))}
      <div className="flex items-center justify-between gap-[var(--space-2)]">
        <Nui.Button
          size="sm"
          variant="ghost"
          disabled={data.filters.length === 0}
          onClick={() => send([])}
        >
          {translate("table.clearFilters")}
        </Nui.Button>
        <Nui.Button
          size="sm"
          variant="secondary"
          icon="plus"
          data-part="table-add-filter"
          disabled={added === null || !roomForFilter(data.filters)}
          {...(roomForFilter(data.filters)
            ? {}
            : { title: translate("table.filterLimit", { max: MAX_TABLE_FILTERS }) })}
          onClick={() => {
            if (added !== null && roomForFilter(data.filters)) send([...data.filters, added]);
          }}
        >
          {translate("table.addFilter")}
        </Nui.Button>
      </div>
    </div>
  );
}

/**
 * What one filter's line is given.
 */
interface FilterLineProps {
  readonly index: number;
  readonly filter: TableFilter;
  readonly columns: readonly TableColumn[];
  readonly draft: ValueDraft | undefined;
  onDraft(next: ValueDraft | null): void;
  onChange(next: TableFilter | null): void;
}

/**
 * The draft typed for `filter`, when it was typed for the filter as it is now.
 */
function draftFor(filter: TableFilter, draft: ValueDraft | undefined): ValueDraft | undefined {
  if (draft === undefined) return undefined;
  const same = draft.column === filter.column && draft.test === filter.test &&
    draft.base === (filter.value ?? "");
  return same ? draft : undefined;
}

/**
 * One filter: its column, its test, its value and its remove button, and what is wrong with the
 * value typed, under them.
 */
function FilterLine(props: FilterLineProps): ReactNode {
  const { filter, columns, index } = props;
  const at = columns.findIndex((column) => column.id === filter.column);
  const column = columns[at];
  if (column === undefined) return null;
  const tests = testsFor(column.type);
  const shownTests = tests.includes(filter.test) ? tests : [filter.test, ...tests];
  const draft = draftFor(filter, props.draft);
  const number = index + 1;
  return (
    <div
      data-table-filter={index}
      className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto] items-center gap-[var(--space-1)]"
    >
      <select
        aria-label={translate("table.filterColumn", { number })}
        className={SELECT}
        value={column.id}
        onChange={(event) => {
          const chosen = event.currentTarget.value;
          const next = columns.findIndex((each) => each.id === chosen);
          const to = columns[next];
          if (to !== undefined && to.id !== column.id) props.onChange(onColumn(filter, to, next));
        }}
      >
        {columns.map((each, place) => (
          <option key={each.id} value={each.id}>{columnName(each, place)}</option>
        ))}
      </select>
      <select
        aria-label={translate("table.filterTest", { number })}
        className={SELECT}
        value={filter.test}
        onChange={(event) => {
          const test = shownTests.find((each) => each === event.currentTarget.value);
          if (test !== undefined && test !== filter.test) {
            props.onChange(onColumn({ ...filter, test }, column, at));
          }
        }}
      >
        {shownTests.map((test) => (
          <option key={test} value={test}>{translate(TEST_WORDS[test])}</option>
        ))}
      </select>
      <FilterValue {...props} column={column} at={at} draft={draft} />
      <Nui.Button
        size="icon-sm"
        variant="ghost"
        icon="x"
        aria-label={translate("table.removeFilter", { number })}
        onClick={() => props.onChange(null)}
      />
      {draft?.problem === null || draft === undefined
        ? null
        : (
          <span role="alert" className="col-span-4 text-small text-destructive">
            {draft.problem}
          </span>
        )}
    </div>
  );
}

/**
 * A filter's value: none for empty and not empty, a select of the choices for a choice column,
 * and a field for the rest, kept on Enter or when the keyboard leaves it.
 */
function FilterValue(
  props: FilterLineProps & { readonly column: TableColumn; readonly at: number },
): ReactNode {
  const { filter, column, at, draft } = props;
  const label = translate("table.filterValue", { number: props.index + 1 });
  if (!takesValue(filter.test)) return <span aria-hidden="true" />;
  const keep = (text: string) => {
    const read = filterValue(column, at, filter.test, text);
    if ("problem" in read) {
      props.onDraft({ ...draftOf(filter, text), problem: read.problem });
      return;
    }
    props.onDraft(null);
    if (read.value !== (filter.value ?? "")) {
      props.onChange({
        column: filter.column,
        test: filter.test,
        ...(read.value === "" ? {} : { value: read.value }),
      });
    }
  };
  if (column.type === "choice") {
    return (
      <select
        aria-label={label}
        className={SELECT}
        value={filter.value ?? ""}
        onChange={(event) => keep(event.currentTarget.value)}
      >
        <option value="">{translate("table.chooseValue")}</option>
        {(column.choices ?? []).map((choice) => (
          <option key={choice.id} value={choice.name}>{choice.name}</option>
        ))}
      </select>
    );
  }
  return (
    <Nui.Input
      size="sm"
      aria-label={label}
      value={draft?.text ?? filter.value ?? ""}
      invalid={draft?.problem !== null && draft?.problem !== undefined}
      inputMode={column.type === "number" ? "decimal" : "text"}
      {...(column.type === "date" ? { placeholder: translate("table.datePlaceholder") } : {})}
      onChange={(event) =>
        props.onDraft({ ...draftOf(filter, event.currentTarget.value), problem: null })}
      onKeyDown={(event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        keep(event.currentTarget.value);
      }}
      onBlur={(event) => {
        if (draft !== undefined) keep(event.currentTarget.value);
      }}
    />
  );
}

/**
 * A draft of `text` typed for `filter` as it is now.
 */
function draftOf(filter: TableFilter, text: string): Omit<ValueDraft, "problem"> {
  return { column: filter.column, test: filter.test, base: filter.value ?? "", text };
}
