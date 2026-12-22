/**
 * @module
 * The count of dots a block received in a dot vote (#1010, ADR-0243): a whole number from 1 to
 * 100,000 that rides in every read of a block and in a replay frame, and in no edit. Boundary: 1 and
 * 100,000 read, 0 and 100,001 do not. Hostile: other types, fractions, signed zero, non-finite
 * numbers, text that looks like a number.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import {
  BLOCK_VIEW,
  BLOCK_VOTES,
  COLLABORATION_PROTOCOL_VERSION,
  MAX_VOTES,
  readServerMessage,
} from "../module.ts";

Deno.test("block votes: whole numbers from 1 to the most read, nothing else does", () => {
  assertEquals(MAX_VOTES, 100_000);
  for (const good of [1, 2, 20, 99_999, MAX_VOTES]) assert(check(BLOCK_VOTES, good).ok, `${good}`);
  const bad: unknown[] = [
    0,
    -0,
    -1,
    MAX_VOTES + 1,
    1.5,
    2 ** 53,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "3",
    "",
    true,
    null,
    undefined,
    [3],
    { n: 3 },
    ...NUMERIC_EDGES.filter((value) => !Number.isInteger(value) || value < 1 || value > MAX_VOTES),
  ];
  for (const value of bad) assert(!check(BLOCK_VOTES, value).ok, String(value));
});

Deno.test("block votes: a block view carries a count, or none", () => {
  const block = {
    id: "a",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "a0",
    locked: false,
    lockedBy: null,
  };
  assert(check(BLOCK_VIEW, block).ok);
  assert(check(BLOCK_VIEW, { ...block, votes: 4 }).ok);
  assert(!check(BLOCK_VIEW, { ...block, votes: 0 }).ok);
  assert(!check(BLOCK_VIEW, { ...block, votes: "4" }).ok);
});

Deno.test("block votes: the protocol version that brought them is current or later", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 44);
});

Deno.test("votes message: a vote is told as the writer's own view, or null when none is open", () => {
  const state = {
    by: { kind: "person", name: "Ana" },
    facilitator: true,
    scope: "board",
    kinds: ["sticky", "note"],
    dots: 5,
    mine: [{ block: "a", count: 2 }],
    voters: 3,
    done: 1,
  };
  // The server's message is read whole, and each malformed vote below is refused by name.
  const message = { type: "votes", board: "01JB8Q00000000000000000BRD", vote: state };
  assert(readServerMessage(message).ok);
  assert(readServerMessage({ ...message, vote: null }).ok);
  const bad: unknown[] = [
    { ...state, dots: 0 },
    { ...state, dots: 21 },
    { ...state, dots: 2.5 },
    { ...state, kinds: ["video"] },
    { ...state, kinds: ["sticky", "sticky"] },
    { ...state, mine: [{ block: "a b", count: 1 }] },
    { ...state, mine: [{ block: "a", count: 0 }] },
    { ...state, facilitator: "yes" },
    { ...state, by: { kind: "robot", name: "x" } },
    { ...state, scope: "" },
    { ...state, voters: -1 },
    { ...state, extra: 1 },
    "vote",
    [],
  ];
  for (const vote of bad) assert(!readServerMessage({ ...message, vote }).ok, JSON.stringify(vote));
  assert(!readServerMessage({ type: "votes", board: message.board }).ok);
});
