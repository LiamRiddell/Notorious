/**
 * @module
 * Entering a group from the keyboard and the menu (#1822, rule T6, ADR-0474): the page's side of
 * `app.selection.enter_group`. It reads the plan the commands package makes (`planEnterGroup`) and
 * applies it to the board's port: the first member of the group selected alone and shown, or the
 * reason said and the selection left as it was.
 */
import { failure } from "./boardMessage.ts";
import { ENTER_GROUP_INPUT, planEnterGroup } from "@notorious/commands";
import type { BoardPort, ViewHandler } from "./pageCommands/pageCommandTypes.ts";

/**
 * Selects the first member of group `group`, or of the one group selected, alone, and shows it;
 * says why when there is no one group to enter.
 */
export function enterGroup(port: BoardPort, group?: string): void {
  const plan = planEnterGroup(port.selectionSource(), port.selection, group);
  if (plan.note !== null) {
    port.say(failure(plan.note));
    return;
  }
  const [member] = plan.selection;
  if (member === undefined || port.selection.length === 1 && port.selection[0] === member) return;
  port.select(plan.selection);
  port.showBlocks(plan.selection);
}

/**
 * The handler of `app.selection.enter_group`: its raw input is read by the schema, which refuses a
 * look-alike or oversized id by name.
 */
export const ENTER_GROUP_HANDLER: ViewHandler = Object.freeze({
  run: (input: unknown, port: BoardPort) =>
    enterGroup(port, ENTER_GROUP_INPUT.read(input, "input").group),
  available: (_: unknown, port: BoardPort) => port.selection.length > 0,
});

/**
 * The page's handlers with Enter group's joined.
 */
export function withGroupEntry(handlers: [string, ViewHandler][]): [string, ViewHandler][] {
  return [...handlers, ["app.selection.enter_group", ENTER_GROUP_HANDLER]];
}
