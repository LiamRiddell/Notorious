/**
 * @module
 * The page's step of a dot vote (#1010, ADR-0243): `board.vote` params and the `board.votes` event.
 * Boundary: dots from 1 to the most; hostile: unknown fields, other actions, prototype names and
 * ids with markup, which are refused by name.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BOARD_VOTES, MAX_DOTS, VOTE_ACTIONS, VOTE_STEP } from "../module.ts";
import { CORE_EVENTS, CORE_METHODS } from "../src/coreApi.ts";

const BOARD = "01HZX3Q8K2M4N6P8R0T2V4W6Y8";

function reads(value: unknown): boolean {
  try {
    VOTE_STEP.read(value, "params");
    return true;
  } catch {
    return false;
  }
}

Deno.test("vote step: every action reads with the fields it takes", () => {
  assertEquals([...VOTE_ACTIONS], ["start", "place", "take", "end", "cancel"]);
  assert(reads({ board: BOARD, action: "start", dots: 3, scope: "board", kinds: ["sticky"] }));
  assert(reads({ board: BOARD, action: "place", block: "n1" }));
  assert(reads({ board: BOARD, action: "end" }));
  assert(CORE_METHODS.has("board.vote"));
  assert(CORE_EVENTS.has("board.votes"));
});

Deno.test("vote step: dots, actions, fields and ids are held to their limits", () => {
  assert(reads({ board: BOARD, action: "start", dots: 1 }));
  assert(reads({ board: BOARD, action: "start", dots: MAX_DOTS }));
  for (const dots of [0, -1, MAX_DOTS + 1, 1.5, Number.NaN, Infinity, "3"]) {
    assert(!reads({ board: BOARD, action: "start", dots }), `${dots}`);
  }
  for (const action of ["Start", "vote", "", "place ", null, 1]) {
    assert(!reads({ board: BOARD, action }), String(action));
  }
  assert(!reads({ board: BOARD, action: "end", extra: 1 }));
  assert(!reads({ board: BOARD, action: "start", kinds: ["sticky", "sticky"] }));
  assert(!reads({ board: BOARD, action: "start", kinds: ["nonsense"] }));
  for (const block of ["<script>", "a b", "", "x".repeat(65), "n1​"]) {
    assert(!reads({ board: BOARD, action: "place", block }), block);
  }
  for (const word of PROTOTYPE_WORDS) {
    assert(!reads({ board: BOARD, action: "end", [word]: 1 }) || word === "x", word);
  }
});

Deno.test("board votes event: a vote or none, for a board", () => {
  assertEquals(BOARD_VOTES.read({ board: BOARD, vote: null }, "event"), {
    board: BOARD,
    vote: null,
  });
  let refused = false;
  try {
    BOARD_VOTES.read({ board: BOARD }, "event");
  } catch {
    refused = true;
  }
  assert(refused);
});
