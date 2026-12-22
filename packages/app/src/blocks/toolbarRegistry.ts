/**
 * @module
 * The toolbar sections of every kind, checked once when the module loads (#179). A section id is
 * one meaning across kinds ("collapse"), so two kinds declaring the same id must declare the same
 * shape: the same mode, order, priority and controls, each with the same id, kind and action.
 * A menu control's choices are a list with no id twice. Anything else throws here, in every build
 * and every test run, never in a person's hands. Ids are kept in a `Map`, so `__proto__` or
 * `constructor` as an id is an id like any other and never reaches `Object.prototype`. Every
 * command a control names is a literal from the command tables, so a control naming no command
 * fails to compile; a unit test also checks each one is registered and offered to agents as an
 * MCP tool.
 */
import { ArgumentError } from "@notorious/validation/errors";
import { viewsInOrder } from "./registry.ts";
import type { CommandAction, ToolbarControl, ToolbarSection } from "./shared/contract.ts";

/**
 * Every command a control may run, each with how it reads the selection: its command, the one it
 * runs while on, each of its choices', or the one a text color's palette runs (#211). An edit or
 * a style item runs none of its own (a style item's choices each run `board.block.style`).
 */
export function controlCommands(control: ToolbarControl): readonly CommandAction[] {
  const action = control.action;
  // A popover runs its own commands (#1410), as the tags popover does.
  if ("edit" in action || "style" in action || "tags" in action || "popover" in action) return [];
  if ("markColor" in action) {
    const item = action.markColor;
    return [{ command: item.command, inputs: (selection) => item.inputs(selection) }];
  }
  if ("choices" in action) return action.choices;
  return action.whenOn === undefined ? [action] : [action, action.whenOn];
}

/**
 * What a control is, apart from how it reads the selection: two controls of one section id must
 * agree on it.
 */
function controlShape(control: ToolbarControl): string {
  const action = control.action;
  const does = "edit" in action
    ? `edit ${action.edit.field ?? ""} ${action.edit.entry}`
    : "style" in action
    ? `style ${JSON.stringify(action.style)}`
    : "markColor" in action
    ? `markColor ${JSON.stringify(action.markColor)}`
    : "tags" in action
    ? "tags"
    : "popover" in action
    ? `popover ${action.popover.popup}`
    : "choices" in action
    ? `choices ${JSON.stringify(action.choices.map((choice) => [choice.id, choice.command]))}`
    : `command ${action.command} ${action.whenOn?.command ?? ""}`;
  return JSON.stringify([control.id, control.kind, control.label, control.icon, does]);
}

/**
 * What a section is, as two kinds declaring its id must agree on it.
 */
export function sectionShape(section: ToolbarSection): string {
  const controls = section.controls.map(controlShape);
  return JSON.stringify([section.mode, section.order, section.priority, section.group, controls]);
}

/**
 * The error a malformed toolbar declaration throws: an ArgumentError from the page, saying what
 * is wrong with it.
 */
function malformed(message: string): ArgumentError {
  return new ArgumentError({ message, part: "page" });
}

/**
 * Checks one section on its own: an id, finite order and priority, controls with ids that are
 * not repeated.
 */
function checkSection(kind: string, section: ToolbarSection): void {
  if (typeof section.id !== "string" || section.id === "") {
    throw malformed(`the ${kind} offers a toolbar section with no id`);
  }
  if (!Number.isFinite(section.order) || !Number.isFinite(section.priority)) {
    throw malformed(`the ${kind}'s toolbar section ${section.id} has no order or priority`);
  }
  const ids = new Set<string>();
  for (const control of section.controls) {
    if (ids.has(control.id)) {
      throw malformed(`the ${kind}'s toolbar section ${section.id} repeats ${control.id}`);
    }
    ids.add(control.id);
    const action = control.action;
    if (!("choices" in action)) continue;
    const choices = new Set(action.choices.map((choice) => choice.id));
    if (choices.size === 0 || choices.size !== action.choices.length) {
      throw malformed(`the ${kind}'s toolbar control ${section.id}.${control.id} has no choices`);
    }
  }
}

/**
 * Every section the views declare, by id, each declared with one shape; throws for a section that
 * is malformed or that two kinds declare differently.
 */
export function registerSections(
  views: readonly { readonly kind: string; readonly toolbar: readonly ToolbarSection[] }[],
): ReadonlyMap<string, ToolbarSection> {
  const sections = new Map<string, ToolbarSection>();
  const owners = new Map<string, string>();
  for (const view of views) {
    for (const section of view.toolbar) {
      checkSection(view.kind, section);
      const known = sections.get(section.id);
      if (known === undefined) {
        sections.set(section.id, section);
        owners.set(section.id, view.kind);
        continue;
      }
      if (sectionShape(known) !== sectionShape(section)) {
        const owner = owners.get(section.id) ?? "another kind";
        throw malformed(
          `the ${view.kind} declares toolbar section ${section.id} unlike the ${owner}`,
        );
      }
    }
  }
  return sections;
}

/**
 * Every toolbar section the shared kinds declare, by id. A kind a plugin package hands in is
 * checked against these when the page is composed (`composePage`).
 */
export const TOOLBAR_SECTIONS: ReadonlyMap<string, ToolbarSection> = registerSections(
  viewsInOrder(),
);
