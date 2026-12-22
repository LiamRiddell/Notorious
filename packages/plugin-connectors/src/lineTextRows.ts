/**
 * @module
 * The rows of the line toolbar's Add text popover (#1901, the reference whiteboard's Text cell):
 * Add text first, which opens a new label on the one selected line for typing where it sits, then
 * Text direction, Text size and Text color, each a submenu of the choices every label of the
 * selected lines can take. They are plain data: the popover draws them in the kit's Menu
 * (`lineTextPopover.tsx`), More lists them when the bar folds the cell, and the tests read the same
 * rows. Each choice is one
 * `board.connector.label` for each label it changes, run together as one change and one undo
 * step; Add text is the view command `app.line.label`, which writes nothing until the label is
 * typed. Direction, size and color wait for a label, and say so.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["The selected lines"] --> ROWS["lineTextRows"]
 *   ROWS --> POPOVER["The popover: the kit's Menu"]
 *   ROWS --> MORE["More: the rows folded"]
 *   POPOVER -->|"Add text"| LABEL["app.line.label: typing where it sits"]
 *   POPOVER -->|"a choice"| EDIT["board.connector.label: one change"]
 * ```
 */
import { BOARD_COLORS, colorLabel, LABEL_ORIENTATIONS } from "@notorious/model/blocks";
import { type MenuRow, selectedConnectors, type SelectionView } from "@notorious/app/plugin";
import { textIcon } from "./capIcons.ts";
import { translate } from "./connectorsWords.ts";
import {
  anyLabel,
  LABEL_SIZE_PRESETS,
  labelLook,
  labelLookInputs,
  labelOrientation,
  orientationInputs,
} from "./lineLabels.ts";

/**
 * The row that opens a new label on the one selected line, dimmed with the reason for none or
 * several.
 */
function addTextRow(selection: SelectionView): MenuRow {
  const one = selectedConnectors(selection).length === 1;
  return {
    id: "text.add",
    label: translate("line.addText"),
    icon: "type",
    does: { command: "app.line.label", input: { add: true } },
    ...(one ? {} : { disabled: translate("line.selectOneLine") }),
  };
}

/**
 * One checkable choice of a submenu: a row that runs `board.connector.label` for each label it
 * changes, checked when `on`.
 */
function choiceRow(
  id: string,
  label: string,
  on: boolean,
  each: readonly unknown[],
  extra: Partial<MenuRow> = {},
): MenuRow {
  return {
    id,
    label,
    ...extra,
    checked: on,
    does: { command: "board.connector.label", each },
  };
}

/**
 * Text direction's rows: level, or turned with the line, the one the labels share checked.
 */
function directionRow(selection: SelectionView, dimmed: Partial<MenuRow>): MenuRow {
  const now = labelOrientation(selectedConnectors(selection));
  return {
    id: "text.direction",
    label: translate("line.textDirection"),
    icon: textIcon("horizontal"),
    ...dimmed,
    does: {
      items: LABEL_ORIENTATIONS.map((orientation): MenuRow =>
        choiceRow(
          `text.direction.${orientation}`,
          translate("line.word", { word: orientation }),
          now === orientation,
          orientationInputs(selection, orientation),
        )
      ),
    },
  };
}

/**
 * Text size's rows: each preset size, the one the labels share checked.
 */
function sizeRow(selection: SelectionView, dimmed: Partial<MenuRow>): MenuRow {
  const now = labelLook(selectedConnectors(selection), "size");
  return {
    id: "text.size",
    label: translate("line.textSize"),
    icon: "heading",
    ...dimmed,
    does: {
      items: LABEL_SIZE_PRESETS.map((size): MenuRow =>
        choiceRow(
          `text.size.${size}`,
          `${size}`,
          now === `${size}`,
          labelLookInputs(selection, { size }),
        )
      ),
    },
  };
}

/**
 * Text color's rows: the theme's own, then each board color, the one the labels share checked.
 */
function colorRow(selection: SelectionView, dimmed: Partial<MenuRow>): MenuRow {
  const now = labelLook(selectedConnectors(selection), "color");
  // Each color is a checkable choice drawn with its swatch.
  const choose = (id: string, label: string, color: string): MenuRow =>
    choiceRow(`text.color.${id}`, label, now === color, labelLookInputs(selection, { color }), {
      swatch: color,
    });
  return {
    id: "text.color",
    label: translate("line.textColor"),
    icon: "palette",
    ...dimmed,
    does: {
      items: [
        choose("auto", translate("line.themeTextColor"), "auto"),
        ...BOARD_COLORS.map((color): MenuRow => choose(color, colorLabel(color), color)),
      ],
    },
  };
}

/**
 * The popover's rows for the selected lines: Add text, then the three submenus. With no line
 * selected, none.
 */
export function lineTextRows(selection: SelectionView): readonly MenuRow[] {
  if (selectedConnectors(selection).length === 0) return [];
  const labeled = anyLabel(selection);
  const dimmed: Partial<MenuRow> = labeled === true ? {} : { disabled: labeled.reason };
  return [
    addTextRow(selection),
    directionRow(selection, dimmed),
    sizeRow(selection, dimmed),
    colorRow(selection, dimmed),
  ];
}
