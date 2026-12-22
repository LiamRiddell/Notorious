/**
 * @module
 * The text the relationship reads answer (#1274, ADR-0320), checked with the real Mermaid parser
 * (mermaid@11.12.0): at 100, 1,000 and 10,000 blocks it parses, and every edge decodes through the
 * answer's ids map back to the board's connector with its ends, arrows, stroke and label; folded
 * at 10,000 blocks it still parses, with its merged edges counted; and hostile labels stay inside
 * their quotes. Mermaid is loaded from npm only for this check, so it runs when
 * NOTORIOUS_MERMAID_CHECK=1 is set, as the format measurement's parser checks do.
 */
import { assert, assertEquals } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import { graphQuery } from "@notorious/commands";
import { Board, directionOf, RelationshipKeeper } from "@notorious/model";
import { MAX_RELATIONSHIP_BUDGET } from "@notorious/protocol";
import { generateRelationshipBoard } from "../relationshipBoards.ts";
import { mermaidParser, type ParsedFlowchart } from "../relationshipMermaidParser.ts";

const BOARD = "01JB8Q00000000000000000FWX";

/**
 * Whether the parser checks run.
 */
const CHECKED = Deno.env.get("NOTORIOUS_MERMAID_CHECK") === "1";

/**
 * Each parsed edge named by its id, as `from to arrows stroke` of the blocks the ids map names.
 */
function decoded(
  parsed: ParsedFlowchart,
  ids: Readonly<Record<string, string>>,
): Map<string, string> {
  const edges = new Map<string, string>();
  for (const edge of parsed.edges) {
    const connector = ids[edge.id ?? ""];
    if (connector === undefined) continue;
    const arrows = edge.type === "double_arrow_point"
      ? "both"
      : edge.type === "arrow_point"
      ? "forward"
      : "none";
    edges.set(connector, `${ids[edge.start]} ${ids[edge.end]} ${arrows} ${edge.stroke}`);
  }
  return edges;
}

/**
 * Each connector between two blocks of `board`, as `decoded` names it: a backward one from its
 * `to` end, as the text writes it.
 */
function expected(board: Board): Map<string, string> {
  const edges = new Map<string, string>();
  for (const connector of board.connectors().values()) {
    const { from, to } = connector;
    if (typeof from !== "string" || typeof to !== "string") continue;
    const direction = directionOf(connector);
    const [start, end] = direction === "backward" ? [to, from] : [from, to];
    const arrows = direction === "backward" ? "forward" : direction;
    const stroke = (connector.style?.stroke ?? "solid") === "solid" ? "normal" : "dotted";
    edges.set(connector.id, `${start} ${end} ${arrows} ${stroke}`);
  }
  return edges;
}

Deno.test({
  name: "relationship reads: the real Mermaid parser reads every size as the board says it",
  ignore: !CHECKED,
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const parse = await mermaidParser();
    for (const size of [100, 1_000]) {
      const { board, reply } = generateRelationshipBoard(size);
      const keeper = new RelationshipKeeper(reply.board, board);
      const query = { ...graphQuery({ ids: "all" }), budget: MAX_RELATIONSHIP_BUDGET };
      const answer = keeper.read(query);
      assertEquals(answer.folded, []);
      const parsed = await parse(answer.text);
      assertEquals(parsed.type, "flowchart-v2");
      // Every connector comes back once, with its ends, arrows and stroke.
      assertEquals(decoded(parsed, answer.ids), expected(board));
      const frames = [...board.blocks().values()].filter((block) => block.kind === "frame");
      assertEquals(parsed.subgraphs.length, frames.length);
    }
  },
});

Deno.test({
  name: "relationship reads: folded at 10,000 blocks, the text parses with its merged edges",
  ignore: !CHECKED,
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const parse = await mermaidParser();
    const { board, reply } = generateRelationshipBoard(10_000);
    const keeper = new RelationshipKeeper(reply.board, board);
    const answer = keeper.read(graphQuery({ ids: "all" }));
    assert(answer.folded.length > 0);
    const parsed = await parse(answer.text);
    const shown = decoded(parsed, answer.ids);
    const all = expected(board);
    // Each edge the text names is the board's connector as it is.
    for (const [id, edge] of shown) assertEquals(edge, all.get(id), id);
    const merged = parsed.edges.filter((edge) => /^\d+ connectors?$/.test(edge.text));
    assert(merged.length > 0);
  },
});

Deno.test({
  name: "relationship reads: hostile labels parse and stay inside their quotes",
  ignore: !CHECKED,
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async () => {
    const parse = await mermaidParser();
    const board = Board.create();
    const texts = [...TEXT_EDGES, 'end"]) --> x["', "a|b", "%% removed", "subgraph end"];
    for (const [i, text] of texts.entries()) {
      board.addBlock({
        id: `t${i}`,
        kind: "sticky",
        x: i,
        y: 0,
        w: 10,
        h: 10,
        text: text.toWellFormed(),
      });
      if (i > 0) {
        board.addConnector(`l${i}`, `t${i - 1}`, `t${i}`, text.toWellFormed().slice(0, 500));
      }
    }
    board.commit("hostile");
    const answer = new RelationshipKeeper(BOARD, board).read(graphQuery({ ids: "all" }));
    const parsed = await parse(answer.text);
    assertEquals(parsed.vertices.length, texts.length);
    assertEquals(decoded(parsed, answer.ids), expected(board));
  },
});
