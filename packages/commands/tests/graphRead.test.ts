/**
 * @module
 * `board.graph.read` and the relationships `board.block.read` asks for (#1274, ADR-0320): the
 * query each sends with its defaults filled in, a registered read that is an MCP tool and that a
 * read-only agent may run, and what each answers from the board's reply: the relationships
 * section, its Mermaid text as the text an agent reads first, a refusal by name for a focus block
 * the board lacks. Hostile input is refused by its path before the board is read.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  blockReadRelationships,
  GRAPH_READ_INPUT,
  graphAnswer,
  graphQuery,
  InputError,
  readAnswer,
} from "@notorious/commands";
import type { BlocksMessage, RelationshipRequest, RelationshipSection } from "@notorious/protocol";
import { parseClientMessage } from "@notorious/protocol";
// The read is the connectors plugin's (ADR-0394); its query and answer are the core's.
import { CONNECTORS_REGISTRY } from "#connectors-registry";

const BOARD = "01JB8Q00000000000000000FWX";

/**
 * A section as a board answers one.
 */
const SECTION: RelationshipSection = {
  version: 12,
  text: 'flowchart LR\n%% board x version 12 detail labels\na["Ask"]\n',
  ids: { a: "n1" },
  folded: [],
  omitted: 0,
  missing: [],
};

/**
 * A reply to a read, with `relationships` when given.
 */
function reply(relationships?: RelationshipSection): BlocksMessage {
  return {
    type: "blocks",
    id: 1,
    board: BOARD,
    seq: 3,
    blocks: [],
    connectors: [],
    ...(relationships === undefined ? {} : { relationships }),
  };
}

Deno.test("graph read: every default is filled in, and what is given is sent", () => {
  // Nothing given: the whole board, two connectors out both ways, labels and the focus's ids.
  assertEquals(graphQuery(GRAPH_READ_INPUT.read({}, "input")), {
    focus: null,
    depth: 2,
    direction: "both",
    detail: "labels",
    ids: "focus",
    budget: 8_000,
  });
  const given: RelationshipRequest = {
    focus: ["a"],
    depth: 0,
    direction: "in",
    detail: "geometry",
    ids: "none",
    budget: 100,
    since: 7,
  };
  assertEquals(graphQuery(GRAPH_READ_INPUT.read(given, "input")), given);
  assertEquals(blockReadRelationships(["a"]).focus, ["a"]);
  assertEquals(blockReadRelationships(null), {
    focus: null,
    depth: 1,
    direction: "both",
    detail: "labels",
    ids: "all",
    budget: 8_000,
  });
});

Deno.test("graph read: a registered read, its request a read message the server takes", () => {
  const command = CONNECTORS_REGISTRY.get("board.graph.read");
  assert(command?.kind === "request");
  assertEquals(command.effect, "read");
  const request = command.request(command.input.read({ focus: ["a"], since: 4 }, "input"));
  assert(parseClientMessage({ ...request, id: 1, board: BOARD }).ok);
  assertEquals(request.type, "read");
});

Deno.test("graph read: the answer is the section, with its text for the agent to read", () => {
  const answer = graphAnswer(reply(SECTION));
  assert(answer.ok);
  assertEquals(answer.value, { ...SECTION });
  assert(answer.summary?.startsWith(SECTION.text));
  assert(answer.summary?.includes('"ids":{"a":"n1"}'));
});

Deno.test("graph read: a focus block the board lacks, or no section, is refused by name", () => {
  assertEquals(graphAnswer(reply({ ...SECTION, missing: ["zz", "yy"] })), {
    ok: false,
    code: "missing",
    message: "no block zz",
  });
  const none = graphAnswer(reply());
  assertEquals(none.ok, false);
});

Deno.test("block read: the relationships asked for go beside the blocks", () => {
  const read = readAnswer(reply(SECTION), { board: () => undefined });
  assert(read.ok);
  assertEquals(read.value["relationships"], SECTION);
  const plain = readAnswer(reply(), { board: () => undefined });
  assert(plain.ok);
  assertEquals("relationships" in plain.value, false);
});

Deno.test("hostile: oversized, repeated, out of range and unknown input is refused by its path", () => {
  const bad: readonly Record<string, unknown>[] = [
    { focus: Array.from({ length: 1_001 }, (_, i) => `b${i}`) },
    { focus: ["a", "a"] },
    { focus: ["x".repeat(65)] },
    { focus: ["a\u0000b"] },
    { focus: "a" },
    { depth: -1 },
    { depth: 1.5 },
    { budget: 99 },
    { budget: 100_001 },
    { budget: Number.NaN },
    { since: -1 },
    { detail: "everything" },
    { direction: "up" },
    { ids: "some" },
    { extra: true },
  ];
  for (const input of bad) {
    assertThrows(
      () => GRAPH_READ_INPUT.read(input, "input"),
      InputError,
      undefined,
      JSON.stringify(input).slice(0, 60),
    );
  }
  // Ids named like inherited properties are ids like any other.
  const words = GRAPH_READ_INPUT.read({ focus: [...PROTOTYPE_WORDS] }, "input");
  assertEquals(graphQuery(words).focus, [...PROTOTYPE_WORDS]);
});
