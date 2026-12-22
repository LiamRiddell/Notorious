/**
 * @module
 * The popover of the line toolbar's Line style cell (#1901), the reference whiteboard's: the line's
 * width from 1 to 24 (a slider, a field and presets), its type (straight, elbow or curved), its
 * pattern (solid, dashed or dotted), its opacity and a Line jumps switch, drawn with the kit's
 * style popover. The colors are the color dot's, a cell of their own. Every choice runs one
 * `board.connector.style` for every selected line, one change and one undo step; a slider commits
 * once when it is let go. A mixed selection shows no choice pressed until one is made, and Line
 * jumps is dimmed with its reason when every selected line is curved, since a curved line draws
 * plain crossings.
 *
 * ```mermaid
 * flowchart LR
 *   LINES["The selected lines now"] --> VIEW["lineStyleView: values shared or mixed"]
 *   VIEW --> POPOVER["BoardStylePopover: width, type, pattern, opacity, jumps"]
 *   POPOVER -->|"a choice"| PATCH["stylePatch"] --> RUN["board.connector.style { ids, patch }"]
 * ```
 */
import type { ReactNode } from "react";
import { BORDER_WIDTHS, LINE_SHAPES } from "@notorious/model/blocks";
import { BoardStylePopover, type StyleChoice, type StylePart } from "@notorious/ui/colors";
import {
  connectorValue,
  type KindPopover,
  lineRows,
  type PopoverProps,
  selectedConnectors,
  type SelectionView,
} from "@notorious/app/plugin";
import { translate } from "./connectorsWords.ts";

/**
 * The parts the popover draws, in the order the kit sets them.
 */
const PARTS: readonly StylePart[] = Object.freeze([
  "opacity",
  "line",
  "thickness",
  "shape",
  "jumps",
]);

/**
 * What the popover reads of the selected lines: each value they share, or `mixed`.
 */
export interface LineStyleView {
  readonly ids: readonly string[];
  readonly stroke: string | number | "mixed" | undefined;
  readonly width: string | number | "mixed" | undefined;
  readonly opacity: string | number | "mixed" | undefined;
  readonly shape: string | number | "mixed" | undefined;
  readonly jumps: string | number | "mixed" | undefined;
  /**
   * Whether every selected line is curved, which draws no jumps.
   */
  readonly curved: boolean;
}

/**
 * The values the selected lines share for the popover.
 */
export function lineStyleView(selection: SelectionView): LineStyleView {
  const lines = selectedConnectors(selection);
  return {
    ids: lines.map((line) => line.id),
    stroke: connectorValue(lines, "stroke"),
    width: connectorValue(lines, "width"),
    opacity: connectorValue(lines, "opacity"),
    shape: connectorValue(lines, "shape"),
    jumps: connectorValue(lines, "jumps"),
    curved: lines.length > 0 && lines.every((line) => connectorValue([line], "shape") === "curved"),
  };
}

/**
 * The patch a choice of the popover sets, as `board.connector.style` takes it, or null for a part
 * the popover does not take. The one part left is the line's type.
 */
export function stylePatch(choice: StyleChoice): Readonly<Record<string, string | number>> | null {
  switch (choice.part) {
    case "line":
      return { stroke: choice.value };
    case "thickness":
      return { width: choice.value };
    case "opacity":
      return { opacity: choice.value };
    case "jumps":
      return { jumps: choice.value ? "on" : "off" };
    case "color":
    case "corners":
      return null;
    default:
      return { shape: choice.value };
  }
}

/**
 * A shared value as the kit's popover reads a choice: the value, or `mixed` for one that is
 * not a text it names.
 */
function chosen<Value extends string>(
  value: string | number | undefined,
  allowed: readonly Value[],
): Value | "mixed" {
  return allowed.find((each) => each === value) ?? "mixed";
}

/**
 * A shared value as a number, `mixed` or undefined.
 */
function numeric(value: string | number | undefined): number | "mixed" | undefined {
  if (value === "mixed") return "mixed";
  return typeof value === "number" ? value : undefined;
}

/**
 * The popover for `view`: each choice runs one `board.connector.style` for the lines.
 */
function LineStylePanel(props: PopoverProps & { readonly view: LineStyleView }): ReactNode {
  const { view } = props;
  return (
    <BoardStylePopover
      label={props.label}
      parts={PARTS}
      palette="board"
      color="mixed"
      line={chosen(view.stroke, ["solid", "dashed", "dotted"] as const)}
      thickness={numeric(view.width)}
      thicknesses={BORDER_WIDTHS}
      opacity={numeric(view.opacity)}
      shape={chosen(view.shape, LINE_SHAPES)}
      jumps={view.jumps === "mixed" ? "mixed" : view.jumps === "on"}
      jumpsDisabled={view.curved ? translate("line.popoverNoJumps") : undefined}
      autoFocus={props.keyboard}
      onPreview={() => {}}
      onCommit={(choice) => {
        const patch = stylePatch(choice);
        if (patch === null) return;
        props.run({ command: "board.connector.style", input: { ids: view.ids, patch } });
      }}
    />
  );
}

/**
 * The Line style cell's popover: its key is the values it draws, so the bar draws again only when
 * they change.
 */
export const LINE_STYLE_POPOVER: KindPopover = {
  popup: "dialog",
  open: (selection) => {
    const view = lineStyleView(selection);
    if (view.ids.length === 0) return null;
    return {
      key: JSON.stringify(view),
      active: false,
      draw: (props: PopoverProps) => <LineStylePanel {...props} view={view} />,
    };
  },
  rows: lineRows,
};
