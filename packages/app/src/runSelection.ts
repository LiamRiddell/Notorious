/**
 * @module
 * Running a selection command on the person's own selection (ADR-0101): planned against the board
 * on screen and the selection as it stands, then shown, with the plan's note in the status line.
 */
import { failure } from "./boardMessage.ts";
import type { SelectionCommand, SelectionPlan } from "@notorious/commands";
import type { BoardPort } from "./pageCommands/pageCommandTypes.ts";
import { splitSelection } from "./selectionSource.ts";

/**
 * Runs a selection command on the person's own selection (ADR-0101): planned against the board on
 * screen and the selection as it stands, as the board plans an agent's, then shown, with the
 * plan's note in the status line. Answers the plan.
 */
export function runSelection(
  port: BoardPort,
  command: SelectionCommand,
  input: unknown,
): SelectionPlan {
  const source = port.selectionSource();
  const current = port.selection;
  const plan = command.select(input, source, [...current, ...port.connectorSelection]);
  const { blocks, connectors } = splitSelection(source, plan);
  if (!sameList(blocks, current)) port.select(blocks);
  const linesMoved = !sameList(connectors, port.connectorSelection);
  if (linesMoved) port.selectConnectors(connectors);
  if (plan.note !== null) port.say(failure(plan.note));
  // A step onto one line says where it runs, as a step onto a block says its name (#1830).
  const [line] = connectors;
  if (STEPS.has(command.name) && linesMoved && blocks.length === 0 && line !== undefined) {
    const words = connectors.length === 1 ? port.describeLine?.(line) ?? null : null;
    if (words !== null) port.say(words);
  }
  // A step between blocks brings where it went on screen: the block added last, or all of them.
  if (STEPS.has(command.name) && !sameList(blocks, current)) {
    port.showBlocks(command.name === "board.selection.nearest" ? blocks.slice(-1) : blocks);
  }
  return plan;
}

/**
 * The selection commands that step from block to block (#190): the view follows them.
 */
const STEPS: ReadonlySet<string> = new Set([
  "board.selection.next",
  "board.selection.previous",
  "board.selection.nearest",
  "board.selection.children",
  "board.selection.parent",
  "board.selection.walk",
]);

/**
 * Whether two lists hold the same ids in the same order.
 */
function sameList(one: readonly string[], other: readonly string[]): boolean {
  return one.length === other.length && one.every((id, at) => other[at] === id);
}
