/**
 * @module
 * The popover of the line toolbar's Add text cell (#1901), drawn in the kit's Menu: Add text, then
 * Text direction, Text size and Text color as submenus, each radio row checked for the value the
 * selected lines' labels share. The arrows move, Enter chooses, Escape gives the keyboard back to
 * the cell. A row chosen runs its registered command (`app.line.label` or
 * `board.connector.label`), one change and one undo step, so an agent does the same over MCP.
 * The rows are read from the lines each time the bar is composed (`lineTextRows.ts`), so a label
 * someone else adds shows in the popover while it is open.
 *
 * ```mermaid
 * flowchart LR
 *   LINES["The selected lines now"] --> ROWS["lineTextRows"]
 *   ROWS --> MENU["TextMenu: the kit's Menu"]
 *   MENU -->|"a row chosen"| RUN["props.run: its command"]
 * ```
 */
import type { ReactNode } from "react";
import { SIZE } from "@notorious/ui";
import { swatchFill } from "@notorious/ui/colors";
import { Nui, type NuiMenuItem } from "@notorious/ui/kit";
import type { KindPopover, MenuRow, PopoverProps } from "@notorious/app/plugin";
import { selectedConnectors } from "@notorious/app/plugin";
import { lineTextRows } from "./lineTextRows.ts";

/**
 * One row as the kit's Menu draws it: a submenu of its rows, a radio row for a choice, or an
 * action with its glyph; a color's row draws its swatch before its name, a dimmed row says why.
 */
export function textMenuItem(row: MenuRow): NuiMenuItem {
  const dimmed = row.disabled === undefined ? {} : { disabled: true, description: row.disabled };
  if ("items" in row.does) {
    return {
      type: "submenu",
      label: row.label,
      icon: row.icon ?? false,
      value: row.id,
      items: row.does.items.map(textMenuItem),
      ...dimmed,
    };
  }
  if (row.checked === undefined) {
    return { type: "item", label: row.label, value: row.id, icon: row.icon ?? false, ...dimmed };
  }
  return {
    type: "radio",
    label: row.label,
    value: row.id,
    checked: row.checked,
    ...(row.swatch === undefined ? {} : { content: swatchLabel(row.swatch, row.label) }),
    ...dimmed,
  };
}

/**
 * A color's name beside a small swatch of it, as a radio row draws its content.
 */
function swatchLabel(swatch: string, name: string): ReactNode {
  return (
    <span className="flex items-center gap-[var(--space-2)]">
      <span
        aria-hidden="true"
        className="nui-context-toolbar__swatch"
        style={{
          background: swatch === "auto" ? "var(--border-strong)" : swatchFill(swatch),
          width: "var(--space-4)",
          height: "var(--space-4)",
        }}
      />
      <span>{name}</span>
    </span>
  );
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
 * The Add text popover's menu: a row chosen runs its command; a dimmed row runs nothing.
 */
function TextMenu(props: PopoverProps & { readonly rows: readonly MenuRow[] }): ReactNode {
  return (
    <Nui.Menu
      label={props.label}
      items={props.rows.map(textMenuItem)}
      width={SIZE["menu-width"]}
      autoFocus={props.keyboard}
      onSelect={(value) => {
        const row = rowNamed(props.rows, value);
        if (row !== undefined && row.disabled === undefined) props.run(row.does);
      }}
      onClose={() => props.onClose()}
    />
  );
}

/**
 * The Add text cell's popover: its key is its rows, so the bar draws again only when they change.
 */
export const LINE_TEXT_POPOVER: KindPopover = {
  popup: "menu",
  open: (selection) => {
    if (selectedConnectors(selection).length === 0) return null;
    const rows = lineTextRows(selection);
    return {
      key: JSON.stringify(rows),
      active: false,
      draw: (props: PopoverProps) => <TextMenu {...props} rows={rows} />,
    };
  },
  rows: lineTextRows,
};
