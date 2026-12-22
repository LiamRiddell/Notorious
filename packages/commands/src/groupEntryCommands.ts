/**
 * @module
 * Entering a group (#1822, rule T6 of the interaction model, ADR-0474): `app.selection.enter_group`
 * selects the first member of a group, in reading order, alone, which is how the keyboard steps into
 * it as a double click does with the pointer; Escape steps back out. It changes only the person's
 * own screen, so it is an app command and no agent tool. Enter on a selected group and the menu's
 * Enter group row run it; the plan is `planEnterGroup` beside the other selection steps.
 *
 * ```mermaid
 * flowchart LR
 *   KEY["Enter on a group, menu row"] --> VIEW["app.selection.enter_group"]
 *   VIEW --> PLAN["planEnterGroup: first member in reading order"]
 *   PLAN --> SELECT["the member selected alone, shown"]
 * ```
 */
import { FIELDS } from "./boardCommandInputs.ts";
import type { ViewCommand } from "./registry.ts";
import { object, optional } from "./schema.ts";

/**
 * The input of `app.selection.enter_group`: `group`, the group to enter, which is the one group
 * selected when left out. A look-alike, oversized or script-shaped id is refused by name.
 */
export const ENTER_GROUP_INPUT = object({ group: optional(FIELDS.block) });

/**
 * The group entry view commands, joined to the view commands.
 */
export const GROUP_ENTRY_VIEW_COMMANDS = [
  {
    kind: "view",
    name: "app.selection.enter_group",
    title: "Enter group",
    description:
      "Enters a group (#1822, rule T6): selects its first member in reading order, alone, so the " +
      "arrow keys and Tab move among the members; Escape steps back out to the group. Takes " +
      "`group`, the group to enter, or enters the one group selected; says so and does nothing " +
      "for anything else, or a group with no member.",
    effect: "write",
    input: ENTER_GROUP_INPUT,
    keys: [],
  },
] as const satisfies readonly ViewCommand[];

/**
 * The group entry commands' names, which a menu row may run.
 */
export type GroupEntryCommandName = (typeof GROUP_ENTRY_VIEW_COMMANDS)[number]["name"];
