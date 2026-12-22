/**
 * @module
 * The connectors plugin's reads of how blocks relate (#530, #1274, ADR-0320, ADR-0394):
 * `board.flow.read`, the flows through one block (`flowPlans.ts`), and `board.graph.read`, the
 * board's relationships as Mermaid flowchart text. What the board answers a relationship read with
 * (the folding, the budget, the aliases) and the relationships a block read carries are the
 * core's (`graphQuery`, `graphAnswer`, `blockReadRelationships` in `@notorious/commands`), since
 * `board.block.read` asks for them whatever the switch.
 */
import { GRAPH_READ_ANSWER } from "@notorious/protocol";
import {
  GRAPH_READ_INPUT,
  graphAnswer,
  graphQuery,
  type RequestCommand,
  withOutput,
} from "@notorious/commands";
import { FLOW_READ_INPUT, flowAnswer } from "./flowPlans.ts";
import { MAP_READ_INPUT, mapReadAnswer } from "./mindMapOutline.ts";
import { request } from "./connectorViews.ts";

/**
 * The relationship reads, in the order the shared requests listed them.
 */
export const RELATIONSHIP_READ_TABLE = [
  request(
    "board.flow.read",
    "Read flows",
    "Reads the flows through a block: the blocks its connectors join it to, read as a graph in " +
      "which each connector with a block at both ends runs from its `from` block to its `to` " +
      "block, and a connector with a free end joins nothing. Answers `incomers` (the blocks " +
      "with a connector to it), `outgoers` (the blocks it has a connector to), `reached` (every " +
      "block found following the connectors `direction` within `depth` of them, nearest first, " +
      "each with its fewest connectors, kind and title) and `connectors` (those joining the " +
      "block and the blocks reached); `folded` (whether the block is folded with " +
      "board.block.fold), `foldsAway` (the blocks folding it alone puts away, with what they " +
      "hold) and `hidden` (which of the block and the blocks reached the board's folds put away " +
      "now). Nothing on the board changes.",
    "read",
    FLOW_READ_INPUT,
    () => ({ type: "read", blocks: null }),
    [],
    (input, reply) => flowAnswer(input, reply),
  ),
  request(
    "board.mindmap.read",
    "Read a mind map",
    "Reads the mind map holding node `id` as an outline (#1833), the way board.mindmap.add takes " +
      "one: `root` is the root's id, `layout` its layout, `outline` the nested list (each item's " +
      "words on one line, two spaces a level, a node's children in the order they stand across " +
      "the flow) and `nodes` each node in outline order with its `id`, its `level` (the root is " +
      "1), its `parent` id (null for the root) and its words exactly as stored. Missing for a " +
      "block that is not there, invalid for one in no mind map. Nothing on the board changes.",
    "read",
    MAP_READ_INPUT,
    () => ({ type: "read", blocks: null }),
    [],
    (input, reply) => mapReadAnswer(input, reply),
  ),
  withOutput(
    GRAPH_READ_ANSWER,
    request(
      "board.graph.read",
      "Read relationships",
      "Reads how the board's blocks relate as Mermaid flowchart text, a read format only: from " +
        "the `focus` blocks (the whole board unless given; a frame brings what it holds), `depth` " +
        "connectors out (2 unless given) `direction` in, out or both, each frame or group holding " +
        "them as a subgraph and each connector as `a k@--> b`, named by short aliases that stay " +
        "the same from read to read. `detail`: topology (kinds and connectors), labels (unless " +
        "given; titles cut at 120 characters and connector labels) or geometry (also a `%% a at x " +
        "y size w h` line per block). The text opens with `%% board <id> version <n> detail " +
        "<detail>`. `ids` answers each alias with its block or connector id, beside the text: " +
        "focus (unless given; the focus blocks and the connectors between them), all or none. " +
        "Within `budget` tokens (8,000 unless given, at most 100,000), the frames farthest from the " +
        "focus fold into one node each, `{{ }}`, with their connectors merged into one edge each " +
        "way labeled with their count, listed in `folded`; past that, the blocks farthest from the " +
        "focus are left out and counted in `omitted`. Read again with a folded frame in `focus` to " +
        "open it. With `since`, a version an earlier answer named: only the lines added or changed " +
        "after it and `%% removed` lines naming the aliases that went; `whole` is true when that " +
        "could not be told and the answer is whole. Missing for a focus block the board does not " +
        "hold. Nothing on the board changes; to draw a diagram, write it in a Mermaid block.",
      "read",
      GRAPH_READ_INPUT,
      (input) => ({ type: "read", blocks: [], relationships: graphQuery(input) }),
      [],
      (_input, reply) => graphAnswer(reply),
    ),
  ),
] as const satisfies readonly RequestCommand[];

/**
 * The name of one of the relationship reads: a literal union.
 */
export type RelationshipReadName = (typeof RELATIONSHIP_READ_TABLE)[number]["name"];
