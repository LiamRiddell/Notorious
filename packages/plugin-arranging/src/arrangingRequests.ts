/**
 * @module
 * The arranging plugin's reads (#164, #505): `board.block.overlaps` names the pairs of blocks
 * whose boxes overlap and `board.block.measure` answers the gaps between blocks, each from a read
 * of the whole board. Nothing on the board changes. They are in the tool list while the plugin is
 * on (ADR-0364).
 */
import type {
  BoardRequest,
  RequestAnswer,
  RequestCommand,
  Schema,
  VaultBoards,
} from "@notorious/commands";
import type { BlocksMessage } from "@notorious/protocol";
import { MEASURE_INPUT, measureAnswer } from "./measurePlans.ts";
import { OVERLAPS_INPUT, overlapsAnswer } from "./overlapPlans.ts";

/**
 * Builds a read of the whole board from its parts, answered from the board's reply.
 */
function request<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  answer: (input: Input, reply: BlocksMessage, vault: VaultBoards) => RequestAnswer,
): RequestCommand<Input> {
  const build = (): BoardRequest => ({ type: "read", blocks: null });
  return {
    kind: "request",
    name,
    title,
    description,
    effect: "read",
    input,
    request: build,
    answer,
  };
}

/**
 * The arranging plugin's reads, in the order the tool list shows them.
 */
export const ARRANGING_REQUESTS: readonly RequestCommand[] = Object.freeze([
  request(
    "board.block.overlaps",
    "Find overlapping blocks",
    "Finds the blocks whose boxes overlap: each pair as two block ids, in the board's order, " +
      "at most 10,000 pairs, with `more` true when there were others. Blocks that only touch " +
      "along an edge do not overlap, and a block and the frame or group that holds it are not " +
      "a pair. Given `ids`, only the pairs with one of those blocks in them. Missing for a " +
      "block the board does not hold. Nothing on the board changes; board.block.separate " +
      "moves overlapping blocks apart.",
    OVERLAPS_INPUT,
    (input, reply) => overlapsAnswer(input, reply),
  ),
  request(
    "board.block.measure",
    "Measure between blocks",
    "Answers the gaps between the box round `ids` and the box of `to`, in whole board units, " +
      "as a person sees them holding Alt over a block (#164): `dx` across and `dy` up and down, " +
      "each 0 where the boxes overlap or touch on that axis. Missing for a block the board does " +
      "not hold; `to` among `ids` is refused. Nothing on the board changes.",
    MEASURE_INPUT,
    (input, reply) => measureAnswer(input, reply),
  ),
]);
