/**
 * @module
 * Planning a `run`: each command call is looked up in the registry, its input read against
 * the command's schema, and the command planned against the board as it is before the run. A
 * command is also told the connectors the calls before it draw, so a run can draw a connector and
 * fold the block it leaves (#4486).
 * The edits of every call, in order, become one change. Anything wrong with any call
 * refuses the whole run, naming the call.
 */
import type { Board } from "@notorious/model";
import type { FlowEdge } from "@notorious/model/blocks";
import {
  CommandError,
  type CommandRegistry,
  InputError,
  inputRefusalCode,
  type PlanPlace,
  UNKNOWN_PLACE,
} from "@notorious/commands";
import {
  type BoardOperation,
  type CommandCall,
  MAX_RUN_OPERATIONS,
  pulse,
} from "@notorious/protocol";
import { OperationError } from "./operationBlocks.ts";

/**
 * Plans one call, the `at`-th of its run counting from 0, on the board `place` names.
 */
function planCall(
  registry: CommandRegistry,
  board: Board,
  call: CommandCall,
  at: number,
  place: PlanPlace,
): readonly BoardOperation[] {
  const command = registry.edit(call.command);
  if (command === undefined) {
    const known = registry.get(call.command);
    throw new OperationError(
      known === undefined ? "missing" : "invalid",
      known === undefined
        ? `command ${at + 1}: no command named ${call.command}`
        : `command ${at + 1}: ${call.command} is not an edit; send it as its own request`,
    );
  }
  let input: unknown;
  try {
    input = command.input.read(call.input, `commands[${at}].input`);
  } catch (error) {
    // A getter or proxy that throws while being read is only a malformed input. A stacking key
    // or a board link's target that is not one has a code of its own, so an agent can tell it
    // apart.
    const reason = error instanceof InputError ? error.message : "the input could not be read";
    const code = error instanceof InputError ? inputRefusalCode(error.path) : "invalid";
    throw new OperationError(code, `command ${at + 1}: ${reason}`);
  }
  try {
    return command.plan(input, board, place);
  } catch (error) {
    if (error instanceof CommandError) {
      throw new OperationError(error.reason, `command ${at + 1}: ${error.message}`);
    }
    throw error;
  }
}

/**
 * The edits of every call in a run, in order, planned on the board `place` names. Throws an
 * OperationError naming the first call that cannot run.
 */
export function planRun(
  registry: CommandRegistry,
  board: Board,
  calls: readonly CommandCall[],
  place: PlanPlace = UNKNOWN_PLACE,
): BoardOperation[] {
  const operations: BoardOperation[] = [];
  const drawn: FlowEdge[] = [];
  const within: PlanPlace = { ...place, drawn };
  calls.forEach((call, at) => {
    // A run of 30,000 calls is planned in one task, which pulses as it goes (#1436).
    pulse();
    const planned = planCall(registry, board, call, at, within);
    operations.push(...planned);
    for (const operation of planned) {
      if (operation.action === "connect") drawn.push(operation);
    }
    if (operations.length > MAX_RUN_OPERATIONS) {
      throw new OperationError("too_large", `a run makes at most ${MAX_RUN_OPERATIONS} edits`);
    }
  });
  return operations;
}
