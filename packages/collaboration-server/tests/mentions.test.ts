/**
 * @module
 * Agent mentions (#208, ADR-0192 addendum), the parts: which edits tell an agent it was
 * mentioned, once per agent per message, never the writer, never a person, and no more than the
 * room given. Boundary: no room, a message naming the same agent twice, a thread of mentions at
 * the cap. Hostile: agent names like inherited properties, names with hidden look-alike
 * characters kept apart from the plain name, text kept as it was written.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { BoardOperation } from "@notorious/protocol";
import { MAX_PENDING_MENTIONS, mentionsIn, touchesComments } from "../src/mentions.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const PERSON = { kind: "person", name: "Sam" } as const;

/**
 * A comment edit starting thread `id` with message `message`, mentioning `mentions`.
 */
function comment(
  id: string,
  message: string,
  mentions: Array<{ kind: "person" | "agent"; name: string }>,
  text = "Look at this",
): BoardOperation {
  return {
    action: "comment",
    id,
    anchor: { type: "board", x: 1, y: 2 },
    message: { id: message, text, mentions },
  };
}

/**
 * A reply edit to thread `id`.
 */
function reply(
  id: string,
  message: string,
  mentions: Array<{ kind: "person" | "agent"; name: string }>,
): BoardOperation {
  return { action: "commentReply", id, message: { id: message, text: "Yes", mentions } };
}

Deno.test("mentions: a comment and a reply tell each agent they name, in order", () => {
  const found = mentionsIn(
    [
      comment("t1", "m1", [{ kind: "agent", name: "Scout" }]),
      reply("t1", "m2", [{ kind: "agent", name: "Builder" }, { kind: "agent", name: "Scout" }]),
    ],
    BOARD,
    PERSON,
    1234,
  );
  assertEquals(found.map((one) => [one.agent, one.message.message]), [
    ["Scout", "m1"],
    ["Builder", "m2"],
    ["Scout", "m2"],
  ]);
  assertEquals(found[0]?.message, {
    type: "mentioned",
    board: BOARD,
    thread: "t1",
    message: "m1",
    author: PERSON,
    text: "Look at this",
    at: 1234,
  });
});

Deno.test("mentions: a person named, an agent named twice and the writer themself tell no one more", () => {
  const twice = mentionsIn(
    [comment("t1", "m1", [{ kind: "agent", name: "Scout" }, { kind: "agent", name: "Scout" }])],
    BOARD,
    PERSON,
    0,
  );
  assertEquals(twice.length, 1);
  assertEquals(
    mentionsIn([comment("t1", "m1", [{ kind: "person", name: "Scout" }])], BOARD, PERSON, 0),
    [],
  );
  const own = { kind: "agent", name: "Scout" } as const;
  assertEquals(
    mentionsIn([comment("t1", "m1", [{ kind: "agent", name: "Scout" }])], BOARD, own, 0),
    [],
  );
  // A person who shares an agent's name is a different writer, so the agent is still told.
  const namesake = { kind: "person", name: "Scout" } as const;
  assertEquals(
    mentionsIn([comment("t1", "m1", [{ kind: "agent", name: "Scout" }])], BOARD, namesake, 0)
      .length,
    1,
  );
});

Deno.test("mentions: an edit, a resolve, a move and other edits tell no one", () => {
  const edits: BoardOperation[] = [
    {
      action: "commentEdit",
      id: "t1",
      message: { id: "m1", text: "x", mentions: [{ kind: "agent", name: "Scout" }] },
    },
    { action: "commentResolve", id: "t1", resolved: true },
    { action: "commentRemove", id: "t1" },
  ];
  assertEquals(mentionsIn(edits, BOARD, PERSON, 0), []);
  assertEquals(mentionsIn([], BOARD, PERSON, 0), []);
});

Deno.test("mentions: no more than the room given, and none with no room", () => {
  const edits = Array.from(
    { length: 5 },
    (_, at) => comment(`t${at}`, `m${at}`, [{ kind: "agent", name: "Scout" }]),
  );
  assertEquals(mentionsIn(edits, BOARD, PERSON, 0, 3).length, 3);
  assertEquals(mentionsIn(edits, BOARD, PERSON, 0, 0), []);
  assertEquals(mentionsIn(edits, BOARD, PERSON, 0, -4), []);
  assertEquals(mentionsIn(edits, BOARD, PERSON, 0).length, 5);
  assert(MAX_PENDING_MENTIONS >= 100);
});

Deno.test("mentions: names like inherited properties and look-alikes are only names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const found = mentionsIn(
        [comment("t1", "m1", [{ kind: "agent", name: word }])],
        BOARD,
        PERSON,
        0,
      );
      assertEquals(found.map((one) => one.agent), [word]);
    }
    // A zero-width space makes a different name, which matches only an agent called that.
    const found = mentionsIn(
      [comment("t1", "m1", [{ kind: "agent", name: "Sco​ut" }])],
      BOARD,
      PERSON,
      0,
    );
    assertEquals(found[0]?.agent === "Scout", false);
  });
});

Deno.test("mentions: touchesComments is true for comment edits and false for the rest", () => {
  assert(touchesComments(comment("t", "m", [])));
  assert(touchesComments({ action: "commentReadAll" }));
  assert(touchesComments({ action: "commentResolve", id: "t", resolved: true }));
  assert(!touchesComments({ action: "blockLayer", id: "a", layer: null }));
  assert(!touchesComments({ action: "layerRemove", id: "l" }));
});
