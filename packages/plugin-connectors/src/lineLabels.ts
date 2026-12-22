/**
 * @module
 * What the selected lines' labels share, and the changes that set it (#108): the orientation,
 * type size and color every label of the selected lines holds, read with their defaults or as
 * `mixed`, and the `board.connector.label` inputs that set each, one for each label not already
 * there, run together as one change and one undo step. The line toolbar's Add text popover offers
 * them (`lineTextPopover.tsx`), and so does More when the bar folds it.
 */
import { LABEL_DEFAULT_SIZE, type LabelOrientation, labelsOf } from "@notorious/model/blocks";
import {
  type ControlEnabled,
  type SceneConnector,
  selectedConnectors,
  type SelectionView,
} from "@notorious/app/plugin";
import { translate } from "./connectorsWords.ts";

/**
 * Whether the selected lines carry a label for Text direction, size and color to set.
 */
export function anyLabel(selection: SelectionView): ControlEnabled {
  return selectedConnectors(selection).some((connector) => labelsOf(connector).length > 0)
    ? true
    : { reason: translate("line.addTextFirst") };
}

/**
 * The orientation every label of the selected lines shares, `mixed` when they differ, or
 * undefined when they carry none (#108).
 */
export function labelOrientation(
  connectors: readonly SceneConnector[],
): LabelOrientation | "mixed" | undefined {
  let found: LabelOrientation | undefined;
  for (const label of connectors.flatMap((connector) => labelsOf(connector))) {
    const orientation = label.orientation ?? "horizontal";
    if (found === undefined) found = orientation;
    else if (found !== orientation) return "mixed";
  }
  return found;
}

/**
 * One `board.connector.label` for each label of the selected lines not already `orientation`, run
 * together as one change and one undo step (#108).
 */
export function orientationInputs(
  selection: SelectionView,
  orientation: LabelOrientation,
): readonly unknown[] {
  return selectedConnectors(selection).flatMap((connector) =>
    labelsOf(connector)
      .filter((label) => (label.orientation ?? "horizontal") !== orientation)
      .map((label) => ({ id: connector.id, label: label.id, orientation }))
  );
}

/**
 * The type sizes Text size offers, in board units, the caption size among them (#108).
 */
export const LABEL_SIZE_PRESETS = Object.freeze([10, 13, 18, 24, 36, 48]);

/**
 * The size or color every label of the selected lines shares, each read with its default, `mixed`
 * when they differ, or undefined when they carry none (#108).
 */
export function labelLook(
  connectors: readonly SceneConnector[],
  field: "size" | "color",
): string | "mixed" | undefined {
  let found: string | undefined;
  for (const label of connectors.flatMap((connector) => labelsOf(connector))) {
    const value = field === "size" ? `${label.size ?? LABEL_DEFAULT_SIZE}` : label.color ?? "auto";
    if (found === undefined) found = value;
    else if (found !== value) return "mixed";
  }
  return found;
}

/**
 * One `board.connector.label` for each label of the selected lines not already at `size` or in
 * `color`, run together as one change and one undo step (#108).
 */
export function labelLookInputs(
  selection: SelectionView,
  look: { readonly size: number } | { readonly color: string },
): readonly unknown[] {
  return selectedConnectors(selection).flatMap((connector) =>
    labelsOf(connector)
      .filter((label) =>
        "size" in look
          ? (label.size ?? LABEL_DEFAULT_SIZE) !== look.size
          : (label.color ?? "auto") !== look.color
      )
      .map((label) => ({ id: connector.id, label: label.id, ...look }))
  );
}
