/**
 * @module
 * The `mentioning` filter of `board.comment.list` (#208, ADR-0192 addendum): an agent that was
 * not connected when it was mentioned finds the threads that name it, optionally after a time.
 * Boundary: the same name as a person and as an agent, `since` to the millisecond, a thread that
 * mentions the writer only before `since`. Hostile: names like inherited properties.
 */
import "#plugin-words";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { CommentThreadView } from "@notorious/protocol";
import { commentMatches } from "../commands.ts";

type Writer = { kind: "person" | "agent"; name: string };

/**
 * A thread with one message for each `[time, mentions]` pair, the time in milliseconds.
 */
function thread(messages: ReadonlyArray<readonly [number, Writer[]]>): CommentThreadView {
  return {
    id: "t1",
    anchor: { type: "board", x: 0, y: 0 },
    createdBy: { kind: "person", name: "Sam" },
    messages: messages.map(([createdAt, mentions], at) => ({
      id: `m${at}`,
      author: { kind: "person", name: "Sam" },
      text: "x",
      createdAt,
      mentions,
    })),
  };
}

const SCOUT: Writer = { kind: "agent", name: "Scout" };

Deno.test("comment mentioning: only threads with a message that names the writer", () => {
  const named = thread([[10, [SCOUT]]]);
  assertEquals(commentMatches(named, { mentioning: SCOUT }), true);
  assertEquals(commentMatches(thread([[10, []]]), { mentioning: SCOUT }), false);
  assertEquals(commentMatches(named, { mentioning: { kind: "agent", name: "Builder" } }), false);
  // A person with the agent's name is another writer.
  assertEquals(commentMatches(named, { mentioning: { kind: "person", name: "Scout" } }), false);
});

Deno.test("comment mentioning: with since, the message that names the writer must be after it", () => {
  const named = thread([[10, []], [20, [SCOUT]]]);
  assertEquals(commentMatches(named, { mentioning: SCOUT, since: 19 }), true);
  assertEquals(commentMatches(named, { mentioning: SCOUT, since: 20 }), false);
  // A later message that names no one does not stand in for the earlier one that did.
  const earlier = thread([[10, [SCOUT]], [30, []]]);
  assertEquals(commentMatches(earlier, { mentioning: SCOUT, since: 20 }), false);
  assertEquals(commentMatches(earlier, { mentioning: SCOUT, since: 5 }), true);
});

Deno.test("comment mentioning: without the filter nothing changes", () => {
  assertEquals(commentMatches(thread([[10, []]]), {}), true);
  assertEquals(commentMatches(thread([[10, []]]), { since: 10 }), false);
});

Deno.test("comment mentioning: names like inherited properties are only names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const named = thread([[10, [{ kind: "agent", name: word }]]]);
      assertEquals(commentMatches(named, { mentioning: { kind: "agent", name: word } }), true);
      assertEquals(commentMatches(named, { mentioning: SCOUT }), false);
    }
  });
});
