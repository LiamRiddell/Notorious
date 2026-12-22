/**
 * @module
 * The commands that run a dot vote (#1010, ADR-0243). They are selection commands in the registry's
 * sense: they change no block themselves, and the board's actor runs them for the writer that sent
 * them, against the one vote the board holds. The plan carries the request; the actor checks it
 * against who is on the board and what the vote allows, and answers with the writer's dots. They
 * are the voting plugin's (ADR-0364), data only, read by the core and the page alike.
 */
import { BLOCK_KINDS, type BlockKind, ITEM_ID_PATTERN, MAX_DOTS } from "@notorious/protocol";
import { blockDefinition } from "@notorious/model/blocks";
import {
  type CommandPlugin,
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

/**
 * How many dots each person has when the vote does not say.
 */
export const DEFAULT_DOTS = 5;

/**
 * The kinds of block that take dots when the vote does not say.
 */
export const DEFAULT_VOTE_KINDS: readonly BlockKind[] = Object.freeze(
  BLOCK_KINDS.filter((kind) => blockDefinition(kind)?.fields.votes === true),
);

/**
 * The input of `board.vote.start`.
 */
export const VOTE_START_INPUT = object({
  dots: optional(number({
    min: 1,
    max: MAX_DOTS,
    whole: true,
    description: "How many dots each person has (default 5)",
  })),
  scope: optional(text({
    max: 64,
    pattern: ITEM_ID_PATTERN,
    description: "The id of a frame to hold the vote in, or left out for the whole board",
  })),
  kinds: optional(list(oneOf(BLOCK_KINDS), {
    max: BLOCK_KINDS.length,
    unique: true,
    description: "The kinds of block that take dots (default sticky and note)",
  })),
});

/**
 * The input of `board.vote.place` and `board.vote.take`.
 */
export const VOTE_BLOCK_INPUT = object({
  id: text({ max: 64, pattern: ITEM_ID_PATTERN, description: "The block to put a dot on" }),
});

/**
 * An input with no fields.
 */
const NOTHING = object({});

/**
 * The request each vote command asks for, by its name, reading the input against the command's
 * own schema: a `Map`, so `__proto__` finds nothing.
 */
const REQUESTS = new Map<string, (raw: unknown) => VoteRequest>();

/**
 * The request vote command `name` asks for with `raw` as its input, read against the command's
 * schema (an InputError when it does not fit), or undefined for a name that is no vote command.
 */
export function voteRequestOf(name: string, raw: unknown): VoteRequest | undefined {
  return REQUESTS.get(name)?.(raw);
}

/**
 * Builds one vote command from the request its plan carries.
 */
function voteCommand<Input>(
  name: string,
  title: string,
  description: string,
  input: SelectionCommand<Input>["input"],
  request: (input: Input) => VoteRequest,
): SelectionCommand<Input> {
  REQUESTS.set(name, (raw) => request(input.read(raw, "input")));
  return {
    kind: "selection",
    name,
    title,
    description,
    effect: "read",
    votes: true,
    input,
    // The plan only asks; the board's actor checks it against the vote it holds.
    select: (given, _source, current) => ({
      selection: current,
      dropped: [],
      note: null,
      vote: request(given),
    }),
  };
}

/**
 * Starts a vote.
 */
const START = voteCommand<Infer<typeof VOTE_START_INPUT>>(
  "board.vote.start",
  "Start a dot vote",
  "Starts a dot vote on the board (#1010): each person on the board gets `dots` (default 5) to " +
    "put on blocks of the given `kinds` (default sticky and note), on the whole board or inside " +
    "the frame named by `scope`. Nobody sees anyone else's dots until the vote ends. One vote is " +
    "open at a time; starting while one is open is refused `conflict`. You are the facilitator " +
    "and can end the vote. Starting clears the counts the last vote left on the blocks. Your " +
    "selection is unchanged.",
  VOTE_START_INPUT,
  (given) => ({
    action: "start",
    dots: given.dots ?? DEFAULT_DOTS,
    scope: given.scope ?? "board",
    kinds: given.kinds ?? DEFAULT_VOTE_KINDS,
  }),
);

/**
 * Puts a dot on a block.
 */
const PLACE = voteCommand<Infer<typeof VOTE_BLOCK_INPUT>>(
  "board.vote.place",
  "Put a dot on a block",
  "Puts one of your dots on a block in the open vote (#1010). Refused `missing` when no vote is " +
    "open or the block is not on the board, `invalid` when the block is not of a kind the vote " +
    "takes or is outside its frame, and `conflict` when you have no dots left. You may put " +
    "several dots on one block. The answer's note says how many dots you have left.",
  VOTE_BLOCK_INPUT,
  (given) => ({ action: "place", block: given.id }),
);

/**
 * Takes a dot back.
 */
const TAKE = voteCommand<Infer<typeof VOTE_BLOCK_INPUT>>(
  "board.vote.take",
  "Take a dot back",
  "Takes one of your dots back from a block in the open vote (#1010). Refused `missing` when no " +
    "vote is open and `conflict` when you have no dot on that block.",
  VOTE_BLOCK_INPUT,
  (given) => ({ action: "take", block: given.id }),
);

/**
 * Ends the vote.
 */
const END = voteCommand<Infer<typeof NOTHING>>(
  "board.vote.end",
  "End the vote and show the counts",
  "Ends the open dot vote (#1010) and shows each block the number of dots it received, saved on " +
    "the block and in the board's history as one change. Only the person or agent that started " +
    "the vote can end it, or any person when that writer has left the board. Refused `missing` " +
    "when no vote is open and `not_allowed` for anyone else.",
  NOTHING,
  () => ({ action: "end" }),
);

/**
 * Cancels the vote.
 */
const CANCEL = voteCommand<Infer<typeof NOTHING>>(
  "board.vote.cancel",
  "Cancel the vote",
  "Closes the open dot vote (#1010) without showing any counts: every dot is dropped and " +
    "nothing is written to the board. Allowed to the same writers as `board.vote.end`.",
  NOTHING,
  () => ({ action: "cancel" }),
);

/**
 * The commands that run a dot vote.
 */
export const VOTE_COMMANDS: readonly SelectionCommand[] = Object.freeze([
  START,
  PLACE,
  TAKE,
  END,
  CANCEL,
]);

/**
 * What the voting plugin hands the command registry of every process (ADR-0364).
 */
export const VOTING_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "voting",
  commands: VOTE_COMMANDS,
});
