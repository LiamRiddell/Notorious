/**
 * @module
 * How the vote commands run on the board's screen (#1010, ADR-0243): each asks the open board's
 * voting part (`BoardPort.part`, ADR-0364) for the step its plan carries, which goes to the core
 * as `board.vote`; a refusal is said in the status line. The person's selection is left as it is,
 * as the commands' plans leave it. An agent's call runs in the board's actor instead.
 */
import { PageCommandError, type PluginHandler, type PluginPort } from "@notorious/app/plugin";
import { VOTE_COMMANDS, voteRequestOf } from "./voteCommands.ts";
import { VotingBoardPart } from "./votingBoardPart.ts";

/**
 * The open board's voting part, or a refusal by name when the board has none (a page composed
 * without the voting plugin's part).
 */
function voting(port: PluginPort, command: string): VotingBoardPart {
  const part = port.part("voting");
  if (!(part instanceof VotingBoardPart)) {
    throw new PageCommandError(`${command}: this board has no dot vote`);
  }
  return part;
}

/**
 * The handler of vote command `name`: the step its input asks for, sent through the board's part.
 */
function voteHandler(name: string): PluginHandler {
  return {
    run: (input, port) => {
      const request = voteRequestOf(name, input);
      if (request === undefined) throw new PageCommandError(`${name} is not a vote command`);
      voting(port, name).request(request);
    },
  };
}

/**
 * The vote commands' handlers, by name.
 */
export const VOTE_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze(
  Object.fromEntries(VOTE_COMMANDS.map((command) => [command.name, voteHandler(command.name)])),
);
