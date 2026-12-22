/**
 * @module
 * What `board.flow.read` answers (#530): the flows through one block, read from the whole board
 * as a graph of the blocks its connectors join (`FlowGraph`). An agent asks what feeds a block,
 * what it feeds, and every block a flow reaches from it within some number of connectors, and
 * gets each block's kind and title with it, so it need not read the board again to name them.
 * The command is the connectors plugin's (ADR-0394); how deep a flow is followed is the core's
 * (`MAX_FLOW_DEPTH`, which the graph read shares).
 */
import {
  FLOW_DIRECTIONS,
  type FlowDirection,
  FlowGraph,
  type FlowStep,
  foldedAway,
} from "@notorious/model/blocks";
import type { BlocksMessage } from "@notorious/protocol";
import {
  FIELDS,
  MAX_FLOW_DEPTH,
  number,
  object,
  oneOf,
  optional,
  type RequestAnswer,
} from "@notorious/commands";

/**
 * The input of `board.flow.read`: the block, which way, and how many connectors deep.
 */
export const FLOW_READ_INPUT = object({
  block: FIELDS.block,
  direction: optional(
    oneOf(
      FLOW_DIRECTIONS,
      "in: what feeds the block; out: what it feeds; both (unless given): either way",
    ),
  ),
  depth: optional(
    number({
      min: 1,
      max: MAX_FLOW_DEPTH,
      whole: true,
      description: "How many connectors to follow; 1 (unless given) for the blocks next to it",
    }),
  ),
});

/**
 * A block a flow reaches, named as the reader sees it.
 */
interface ReachedBlock extends FlowStep {
  readonly kind: string;
  readonly title: string;
}

/**
 * The board's folded blocks (#550, ADR-0139) and each block's frame or group, as `foldedAway` reads
 * them, from a read of the whole board.
 */
function foldsOf(reply: BlocksMessage): {
  readonly folded: string[];
  readonly parents: Map<string, string | null>;
} {
  const folded: string[] = [];
  const parents = new Map<string, string | null>();
  for (const block of reply.blocks) {
    if (block.folded === true) folded.push(block.id);
    parents.set(block.id, block.parent);
  }
  return { folded, parents };
}

/**
 * What `board.flow.read` answers for `input`, from a read of the whole board: the blocks next to
 * the block each way, every block reached its way within `depth`, and the connectors joining the
 * block and those it reached; with whether the block is folded, what folding it alone puts away, and
 * which of it and those reached the board's folds put away now (#550). A block the board does not
 * hold is refused as missing.
 */
export function flowAnswer(
  input: { readonly block: string; readonly direction?: FlowDirection; readonly depth?: number },
  reply: BlocksMessage,
): RequestAnswer {
  const blocks = new Map(reply.blocks.map((block) => [block.id, block]));
  if (!blocks.has(input.block)) {
    return { ok: false, code: "missing", message: `no block ${input.block}` };
  }
  const graph = new FlowGraph(reply.connectors);
  const direction = input.direction ?? "both";
  const depth = input.depth ?? 1;
  const reached: ReachedBlock[] = [];
  for (const step of graph.reach(input.block, direction, depth)) {
    // A connector can name a block this read left out (one of a kind this build cannot read).
    const block = blocks.get(step.id);
    if (block !== undefined) reached.push({ ...step, kind: block.kind, title: block.title });
  }
  const among = new Set([input.block, ...reached.map((step) => step.id)]);
  const folds = foldsOf(reply);
  return {
    ok: true,
    value: {
      block: input.block,
      direction,
      depth,
      incomers: graph.incomers(input.block).filter((id) => blocks.has(id)),
      outgoers: graph.outgoers(input.block).filter((id) => blocks.has(id)),
      reached,
      connectors: graph.edgesWithin(among),
      folded: blocks.get(input.block)?.folded === true,
      foldsAway: [...foldedAway(graph, [input.block], folds.parents)]
        .filter((id) => id !== input.block && blocks.has(id)),
      hidden: [...foldedAway(graph, folds.folded, folds.parents)].filter((id) => among.has(id)),
    },
  };
}
