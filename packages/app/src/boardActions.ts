/**
 * @module
 * Runs what a menu row or a toolbar control does, shared by the app's board controller and the
 * Storybook harness so the stories press exactly what the app presses: an edit command once per
 * input as one change (one `board.run`, one undo step), a view command on the board's screen
 * through the page's command runner (ADR-0051), as is a selection command (ADR-0101), an edit of
 * the block the menu is for or of the only selected block, or the board menu's Add. A submenu row
 * does nothing itself; the menu opens it. A plugin package's view command (the comments plugin's
 * Add comment, ADR-0374) runs through the page's command runner too, read from the page's registry
 * while its plugin is on.
 */
import type { BlockKind } from "@notorious/model/blocks";
import type { Point } from "@notorious/canvas";
import { SELECTION_COMMANDS, VIEW_COMMANDS } from "@notorious/commands";
import type { ActionTarget, EditRequest } from "./blocks/shared/contract.ts";
import { callInput, type CommandCall } from "./edits.ts";
import { PAGE_REGISTRY } from "./pageCommands/pageCommands.ts";

/**
 * The view and selection commands' names, which run through the page's command runner rather
 * than as edits on the board (ADR-0051, ADR-0101).
 */
const VIEW_NAMES: ReadonlySet<string> = new Set(
  [...VIEW_COMMANDS, ...SELECTION_COMMANDS].map((command) => command.name),
);

/**
 * Whether `command` runs through the page's command runner: a shared view or selection command,
 * or one a plugin package handed the page, while its plugin is on.
 */
function runsOnThePage(command: string): boolean {
  if (VIEW_NAMES.has(command)) return true;
  const kind = PAGE_REGISTRY.get(command)?.kind;
  return kind === "view" || kind === "selection";
}

/**
 * What an action may do on the board.
 */
export interface ActionPorts {
  readonly selection: readonly string[];
  /**
   * Runs command calls as one change.
   */
  run(calls: readonly CommandCall[]): void;
  edit(id: string, request: EditRequest): void;
  /**
   * Runs a view or selection command through the page's command runner.
   */
  command(name: string, input: unknown): void;
  /**
   * Adds a block of `kind` with its center at a board point, as `board.block.add`.
   */
  add(kind: BlockKind, at: Point): void;
}

/**
 * Runs `target` for `block`, the block a menu is for (undefined for the toolbar, which acts on
 * the selection).
 */
export function runBoardAction(
  target: ActionTarget,
  block: string | undefined,
  ports: ActionPorts,
): void {
  if ("edit" in target) {
    const only = ports.selection.length === 1 ? ports.selection[0] : undefined;
    const id = block ?? only;
    if (id !== undefined) ports.edit(id, target.edit);
    return;
  }
  if ("items" in target) return;
  if ("view" in target) {
    ports.add(target.kind, target.at);
    return;
  }
  const inputs = "each" in target ? target.each : [target.input];
  if (inputs.length === 0) return;
  const command = target.command;
  if (runsOnThePage(command)) {
    for (const input of inputs) ports.command(command, input);
    return;
  }
  ports.run(inputs.map((input) => ({ command, input: callInput(input) })));
}
