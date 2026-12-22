/**
 * @module
 * The order of a row of buttons (#1281, density.md section 3): the primary action is the last,
 * on the right, and the others come before it, the heavier nearer to it. A right-to-left page
 * mirrors the row, so there the primary is on the left. The kit draws actions given as strings
 * primary first, so every row in the app takes its actions from here: written primary first, as
 * a person names them ("Save or Cancel"), and handed to the kit in the order they are drawn, each
 * with its variant named, so no rule of the kit's about a position decides how a button looks.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";

/**
 * A kit Button variant an action can name.
 */
export type ActionVariant = "default" | "secondary" | "outline" | "ghost" | "destructive" | "link";

/**
 * The variants a row's primary action can take: ink, or destructive for one that deletes.
 */
export type PrimaryVariant = "default" | "destructive";

/**
 * One action of a row: its words, and what the kit's action objects take besides.
 */
export interface RowAction {
  /**
   * The verb, in sentence case ("Try again").
   */
  readonly label: string;
  /**
   * What the component's `onAction` reports. The label when left out.
   */
  readonly value?: string;
  /**
   * The Button's variant. Left out, the primary is `default` (or the row's primary variant) and
   * every other action `outline`.
   */
  readonly variant?: ActionVariant;
  /**
   * A kit icon name before the label.
   */
  readonly icon?: string;
  readonly disabled?: boolean;
  readonly loading?: boolean;
}

/**
 * An action as a row is written: its label alone, or the action with its other parts.
 */
export type RowActionInput = string | RowAction;

/**
 * An action with every part a row draws decided: the value and the variant are always named.
 */
export interface OrderedAction extends RowAction {
  readonly value: string;
  readonly variant: ActionVariant;
}

/**
 * The action written as `input`, with its value and its variant named.
 */
function decided(input: RowActionInput, variant: ActionVariant): OrderedAction {
  const action: RowAction = typeof input === "string" ? { label: input } : input;
  return { ...action, value: action.value ?? action.label, variant: action.variant ?? variant };
}

/**
 * A row's actions in the order they are drawn. `actions` are written primary first and the
 * others by falling weight ("Locate, Try again, Close vault"); the row is drawn the other way
 * round, so the lightest is first and the primary last ("Close vault, Try again, Locate"). Each
 * action names its variant: the primary `primary` unless it names its own, the others `outline`
 * unless they name theirs. An empty list draws an empty row.
 */
export function rowActions(
  actions: readonly RowActionInput[],
  primary: PrimaryVariant = "default",
): OrderedAction[] {
  return actions.map((action, index) => decided(action, index === 0 ? primary : "outline"))
    .reverse();
}

/**
 * How a row drawn as kit Buttons behaves.
 */
export interface RowButtonOptions {
  /**
   * Called with the pressed action's value. Buttons given to a kit component as parts never
   * reach that component's own `onAction`, so the row calls this one.
   */
  readonly onAction?: (value: string) => void;
  /**
   * The primary's variant when it names none. Default `default`.
   */
  readonly primary?: PrimaryVariant;
  /**
   * The Buttons' size: `sm` in a notice, a banner or a toast. Default `default`.
   */
  readonly size?: "default" | "sm";
  /**
   * The primary submits the form round the row (a Dialog with `onSubmit`): it is drawn as a
   * submit button, and its press reaches the form rather than `onAction`.
   */
  readonly submit?: boolean;
  /**
   * The primary takes focus as the row is drawn. A Dialog whose body holds nothing to focus
   * otherwise starts on its first action, which this order makes the lightest; a dialog that
   * guards a slip (a destructive primary) leaves this off so focus starts on Cancel.
   */
  readonly focusPrimary?: boolean;
}

/**
 * A row's actions drawn as kit Buttons in their order (`rowActions`), for a kit component that
 * takes parts: an EmptyState, whose strings are drawn primary first, and a Dialog with a form,
 * whose first string action becomes its submit button. Each Button carries its value as its
 * native `value`.
 */
export function rowButtons(
  actions: readonly RowActionInput[],
  options: RowButtonOptions = {},
): ReactNode[] {
  const ordered = rowActions(actions, options.primary);
  const last = ordered.length - 1;
  return ordered.map((action, index) => {
    const submits = options.submit === true && index === last;
    const focused = options.focusPrimary === true && index === last;
    return (
      <Nui.Button
        key={`${index}:${action.value}`}
        variant={action.variant}
        size={options.size ?? "default"}
        type={submits ? "submit" : "button"}
        value={action.value}
        {...(action.icon === undefined ? {} : { icon: action.icon })}
        disabled={action.disabled === true}
        loading={action.loading === true}
        {...(focused ? { autoFocus: true } : {})}
        {...(submits ? {} : { onClick: () => options.onAction?.(action.value) })}
      >
        {action.label}
      </Nui.Button>
    );
  });
}
