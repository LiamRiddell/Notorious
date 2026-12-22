/**
 * @module
 * The rows of an open menu as the kit's Menu draws them (#77), shared by the board screen and the
 * Storybook harness: the board's own menu, or the selection's with a dimmed first line naming who
 * holds part of it and, when the toolbar's More opened it, the sections that did not fit the bar
 * at its top. Right-click, More and Shift F10 all build their rows here, so they are the same.
 * Submenu rows open their rows, and a row that is on or off is a checkbox.
 */
import type { BoardController } from "./boardController.ts";
import type { MenuSections } from "./blocks/selectionMenu.ts";
import type { MenuRow } from "./blocks/shared/contract.ts";
import type { MenuEntry } from "./overlays.tsx";
import type { Menu } from "./store/boardStoreTypes.ts";

/**
 * One menu row as the kit's menu draws it, running what it does through `run`: a submenu's rows
 * open from it, and a row that is on or off is a checkbox. A dimmed row's reason is its second
 * line, under its label, so the label always shows whole (#682); beside the label it took the
 * room the label needed ("Scale to origin…").
 */
function rowEntry(row: MenuRow, run: (row: MenuRow) => void): MenuEntry {
  const submenu = "items" in row.does ? row.does.items : undefined;
  return {
    // A reaction's emoji leads its name, since the menu draws a label and an icon only.
    label: row.emoji === undefined ? row.label : `${row.emoji}  ${row.label}`,
    ...(row.icon === undefined ? {} : { icon: row.icon }),
    ...(row.kbd === undefined ? {} : { kbd: row.kbd }),
    ...(row.danger === true ? { danger: true } : {}),
    ...(row.disabled === undefined ? {} : { disabled: true, description: row.disabled }),
    ...(row.checked === undefined ? {} : { type: "checkbox", checked: row.checked }),
    ...(submenu === undefined
      ? { run: () => run(row) }
      : { items: submenu.map((item) => rowEntry(item, run)) }),
  };
}

/**
 * Menu sections as the kit's menu draws them, a separator between sections, under a dimmed
 * first line when the menu has one to say ("Held by Sam").
 */
export function rowEntries(
  sections: MenuSections,
  run: (row: MenuRow) => void,
  notice: string | null = null,
): MenuEntry[] {
  const entries: MenuEntry[] = notice === null
    ? []
    : [{ label: notice, icon: "hand", type: "label", disabled: true }];
  for (const rows of sections) {
    if (rows.length === 0) continue;
    if (entries.length > 0) entries.push({ label: "", separator: true });
    for (const row of rows) entries.push(rowEntry(row, run));
  }
  return entries;
}

/**
 * The entries of an open menu: a dropped line's picker (#118), the board's own, or the
 * selection's with the toolbar's folded sections above it when More opened it. Right-click, More
 * and Shift F10 all come here.
 */
export function menuEntries(
  controller:
    & Pick<BoardController, "menuForBoard" | "menuForSelection" | "runAction">
    & Partial<Pick<BoardController, "menuForDrop">>,
  menu: Menu,
): MenuEntry[] {
  if (menu.drop !== undefined) return controller.menuForDrop?.(menu.drop) ?? [];
  const run = (row: MenuRow) => controller.runAction(row.does, menu.block);
  if (menu.block === undefined) {
    return rowEntries(controller.menuForBoard(menu.board ?? { x: 0, y: 0 }), run);
  }
  const selection = controller.menuForSelection();
  const extra = menu.extra ?? [];
  const sections = extra.length > 0 ? [extra, ...selection.sections] : selection.sections;
  return rowEntries(sections, run, selection.notice);
}

/**
 * What a menu is called for assistive technology.
 */
export function menuLabel(menu: Menu): string {
  if (menu.drop !== undefined) return "Add a block at the end of the line";
  return menu.block === undefined ? "Board" : "Selection";
}
