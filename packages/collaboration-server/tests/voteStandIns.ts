/**
 * @module
 * Stand-ins for the voting plugin's commands (ADR-0364) in the board actor's tests. The actor
 * holds the board's dot vote and carries out what a selection plan asks of it (`plan.vote`),
 * whoever declared the command; the commands themselves are the voting plugin's, which no package
 * here may import. Each stand-in has the plugin command's name and asks for the request the
 * plugin's would, five dots on stickies and notes when a start does not say. The plugin's own
 * commands are tested in `packages/plugin-voting`, and through a server in the app's composition
 * tests.
 */
import {
  type CommandRegistry,
  createRegistry,
  type Infer,
  list,
  number,
  object,
  oneOf,
  optional,
  type SelectionCommand,
  text,
  type VoteRequest,
} from "@notorious/commands";
import { BLOCK_KINDS, ITEM_ID_PATTERN, MAX_DOTS } from "@notorious/protocol";

/**
 * What every stand-in reads: the fields of a start and of a dot, each left out when not given.
 */
const INPUT = object({
  dots: optional(number({ min: 1, max: MAX_DOTS, whole: true })),
  scope: optional(text({ max: 64, pattern: ITEM_ID_PATTERN })),
  kinds: optional(list(oneOf(BLOCK_KINDS), { max: BLOCK_KINDS.length, unique: true })),
  id: optional(text({ max: 64, pattern: ITEM_ID_PATTERN })),
});

/**
 * The request a step asks for, from what its input gives.
 */
function requestOf(
  action: VoteRequest["action"],
  given: Infer<typeof INPUT>,
): VoteRequest {
  switch (action) {
    case "start":
      return {
        action,
        dots: given.dots ?? 5,
        scope: given.scope ?? "board",
        kinds: given.kinds ?? ["sticky", "note"],
      };
    case "place":
    case "take":
      return { action, block: given.id ?? "" };
    default:
      return { action };
  }
}

/**
 * The stand-in for `board.vote.<action>`.
 */
function standIn(action: VoteRequest["action"]): SelectionCommand<Infer<typeof INPUT>> {
  return {
    kind: "selection",
    name: `board.vote.${action}`,
    title: `Vote: ${action}`,
    description: `Stands in for the voting plugin's board.vote.${action}.`,
    effect: "read",
    votes: true,
    input: INPUT,
    select: (given, _source, current) => ({
      selection: current,
      dropped: [],
      note: null,
      vote: requestOf(action, given),
    }),
  };
}

/**
 * Every shared command, with the stand-ins for the vote's five.
 */
export const VOTE_REGISTRY: CommandRegistry = createRegistry([{
  plugin: "voting",
  commands: (["start", "place", "take", "end", "cancel"] as const).map(standIn),
}]);
