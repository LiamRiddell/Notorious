/**
 * @module
 * `board.graph.read`'s answer schema (ADR-0413, #1771): the command carries GRAPH_READ_ANSWER as
 * its `output`, and what it answers for a board's relationships, with the change number the
 * gateway adds, holds to it; an answer missing that number, or with a field the section does not
 * name, is refused.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { type BlocksMessage, GRAPH_READ_ANSWER } from "@notorious/protocol";
import { graphAnswer } from "@notorious/commands";
import { check } from "@notorious/validation";
import { RELATIONSHIP_READ_TABLE } from "../src/relationshipReads.ts";

const BOARD = "01JB8Q00000000000000000GA1";

/**
 * A board's reply carrying a relationship section of two blocks joined by a connector.
 */
const REPLY: BlocksMessage = {
  type: "blocks",
  id: 1,
  board: BOARD,
  seq: 7,
  blocks: [],
  connectors: [],
  relationships: {
    version: 7,
    text: "%% board 01JB8Q00000000000000000GA1 version 7 detail labels\nflowchart LR\n  a --> b",
    ids: { a: "n1", b: "n2", c: "c1" },
    folded: [],
    omitted: 0,
    missing: [],
  },
};

Deno.test("graph answer schema: the read carries it, and its answer holds to it with seq", () => {
  const graph = RELATIONSHIP_READ_TABLE.find((command) => command.name === "board.graph.read");
  assertEquals(graph?.output, GRAPH_READ_ANSWER);
  // The answer the command makes from the board's reply.
  const answer = graphAnswer(REPLY);
  assert(answer.ok, JSON.stringify(answer));
  // The gateway answers every read from a board with the change number it was read at.
  const read = check(GRAPH_READ_ANSWER, { seq: REPLY.seq, ...answer.value });
  assert(read.ok, read.ok ? "" : JSON.stringify(read.problem));
  assert(!check(GRAPH_READ_ANSWER, answer.value).ok, "no seq");
  assert(
    !check(GRAPH_READ_ANSWER, { seq: 7, ...answer.value, mermaid: "x" }).ok,
    "an unnamed field",
  );
});
