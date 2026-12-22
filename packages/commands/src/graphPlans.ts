/**
 * @module
 * What `board.graph.read` asks and answers (#1274, ADR-0320): how the blocks of a board relate,
 * as Mermaid flowchart text written by the board's relationship index, from `focus` blocks (or
 * the whole board) `depth` connectors out, at a `detail`, inside a token `budget`, with the ids it
 * names as a map beside the text, and with `since` only what changed after a version. Mermaid is
 * read only: no command takes it and changes the board. `board.block.read` asks the same index for
 * the blocks it reads and everything one connector away (`blockReadRelationships`).
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["focus, depth, direction, detail, ids, budget, since"] --> QUERY["graphQuery"]
 *   QUERY -->|"read (relationships)"| BOARD["board actor: the relationship index"]
 *   BOARD -->|"blocks (relationships)"| ANSWER["graphAnswer: text, ids, folded, omitted"]
 * ```
 */
import {
  DEFAULT_RELATIONSHIP_BUDGET,
  MAX_LOCK_BLOCKS,
  MAX_READ_BLOCKS,
  MAX_RELATIONSHIP_BUDGET,
  MIN_RELATIONSHIP_BUDGET,
  RELATIONSHIP_DETAILS,
  RELATIONSHIP_DIRECTIONS,
  RELATIONSHIP_ID_CHOICES,
  type RelationshipRequest,
  type RelationshipSection,
} from "@notorious/protocol";
import type { BlocksMessage } from "@notorious/protocol";
import { FIELDS } from "./boardCommandInputs.ts";
import type { RequestAnswer } from "./registry.ts";
import { type Infer, list, number, object, oneOf, optional } from "./schema.ts";

/**
 * The most connectors a flow or a graph is followed through: as many as a board may hold blocks,
 * which is every block a flow can reach.
 */
export const MAX_FLOW_DEPTH = MAX_READ_BLOCKS;

/**
 * How many connectors out from the focus a read follows unless given.
 */
export const DEFAULT_GRAPH_DEPTH = 2;

/**
 * The input of `board.graph.read`.
 */
export const GRAPH_READ_INPUT = object({
  focus: optional(
    list(FIELDS.block, {
      max: MAX_LOCK_BLOCKS,
      unique: true,
      description: "The blocks to start from; the whole board unless given. A frame or group " +
        "brings everything it holds",
    }),
  ),
  depth: optional(
    number({
      min: 0,
      max: MAX_FLOW_DEPTH,
      whole: true,
      description: `How many connectors out from the focus; ${DEFAULT_GRAPH_DEPTH} unless given`,
    }),
  ),
  direction: optional(
    oneOf(
      RELATIONSHIP_DIRECTIONS,
      "in: what feeds the focus; out: what it feeds; both (unless given): either way",
    ),
  ),
  detail: optional(
    oneOf(
      RELATIONSHIP_DETAILS,
      "topology: aliases, kinds and connectors; labels (unless given): with titles and " +
        "connector labels; geometry: also a %% line with each block's place and size",
    ),
  ),
  ids: optional(
    oneOf(
      RELATIONSHIP_ID_CHOICES,
      "Which aliases the ids map answers: focus (unless given), the focus blocks and the " +
        "connectors between them; all; or none",
    ),
  ),
  budget: optional(
    number({
      min: MIN_RELATIONSHIP_BUDGET,
      max: MAX_RELATIONSHIP_BUDGET,
      whole: true,
      description: "The most tokens the text may take, estimated from its characters; " +
        `${DEFAULT_RELATIONSHIP_BUDGET} unless given`,
    }),
  ),
  since: optional(
    number({
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
      whole: true,
      description: "A version an earlier answer named: only what changed after it",
    }),
  ),
});

/**
 * The input of `board.graph.read`, as read.
 */
export type GraphReadInput = Infer<typeof GRAPH_READ_INPUT>;

/**
 * The relationship query `board.graph.read` sends for `input`, with every default filled in.
 */
export function graphQuery(input: GraphReadInput): RelationshipRequest {
  return {
    focus: input.focus === undefined ? null : [...input.focus],
    depth: input.depth ?? DEFAULT_GRAPH_DEPTH,
    direction: input.direction ?? "both",
    detail: input.detail ?? "labels",
    ids: input.ids ?? "focus",
    budget: input.budget ?? DEFAULT_RELATIONSHIP_BUDGET,
    ...(input.since === undefined ? {} : { since: input.since }),
  };
}

/**
 * The relationship query `board.block.read` sends: the blocks read, or the whole board, and
 * everything one connector away either way, with titles, every id the text names and the
 * default budget.
 */
export function blockReadRelationships(ids: readonly string[] | null): RelationshipRequest {
  return {
    focus: ids === null ? null : [...ids],
    depth: 1,
    direction: "both",
    detail: "labels",
    ids: "all",
    budget: DEFAULT_RELATIONSHIP_BUDGET,
  };
}

/**
 * The text an agent reads first: the Mermaid text, then a line with the ids map and what was
 * folded and left out.
 */
function summaryOf(section: RelationshipSection): string {
  const { text, ...rest } = section;
  return `${text}${JSON.stringify(rest)}`;
}

/**
 * What `board.graph.read` answers from the board's reply: the relationships section, with its
 * text also as the answer's text; refused as missing when a focus block is not on the board.
 */
export function graphAnswer(reply: BlocksMessage): RequestAnswer {
  const section = reply.relationships;
  if (section === undefined) {
    return { ok: false, code: "invalid", message: "the board answered no relationships" };
  }
  const [missing] = section.missing;
  if (missing !== undefined) return { ok: false, code: "missing", message: `no block ${missing}` };
  return { ok: true, value: { ...section }, summary: summaryOf(section) };
}
