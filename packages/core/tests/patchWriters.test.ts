/**
 * An agent's undo and redo in a patch (#1738): only a commit whose note is the step, from a
 * session other than the person's own whose presence is an agent, is named; a person's, the
 * person's own and an unknown session's are not; at most ten, the latest last.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { agentStepsOf, changedByAgentsOf, MAX_AGENT_STEPS } from "../src/patchWriters.ts";

const PRESENCE = [
  { session: "s-scout", name: "Scout", kind: "agent" },
  { session: "s-cy", name: "Cy", kind: "person" },
  { session: "s-me", name: "Ana", kind: "person" },
];

Deno.test("agent steps: an agent's undo and redo are named, nobody else's", () => {
  const commits = [
    { session: "s-scout", note: "undo", blocks: ["a", "b"] },
    { session: "s-scout", note: "Move notes", blocks: ["a"] },
    { session: "s-cy", note: "undo", blocks: ["c"] },
    { session: "s-me", note: "redo", blocks: ["d"] },
    { session: "s-gone", note: "undo", blocks: ["e"] },
    { session: "s-scout", note: "redo", blocks: [] },
  ];
  assertEquals(agentStepsOf(commits, PRESENCE, "s-me"), [
    { step: "undo", name: "Scout", touched: 2 },
    { step: "redo", name: "Scout", touched: 0 },
  ]);
  assertEquals(agentStepsOf([], PRESENCE, "s-me"), []);
  // An agent whose name is blank is not named; prototype words as notes are no step.
  assertEquals(
    agentStepsOf([{ session: "s-x", note: "undo", blocks: [] }], [{
      session: "s-x",
      name: " ",
      kind: "agent",
    }], null),
    [],
  );
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(
      agentStepsOf([{ session: "s-scout", note: word, blocks: [] }], PRESENCE, null),
      [],
      word,
    );
  }
});

Deno.test("agent steps: at most ten, the latest last", () => {
  const many = Array.from(
    { length: 50 },
    (_, at) => ({ session: "s-scout", note: "undo", blocks: Array(at).fill("x") }),
  );
  const steps = agentStepsOf(many, PRESENCE, "s-me");
  assertEquals(steps.length, MAX_AGENT_STEPS);
  assertEquals(steps.at(-1)?.touched, 49);
});

Deno.test("changed by agents: a block whose last commit is an agent's, its edit or its undo (#1715)", () => {
  const commits = [
    { session: "s-scout", blocks: ["a", "b"] },
    { session: "s-cy", blocks: ["b", "c"] },
    { session: "s-me", blocks: ["d"] },
    { session: "s-scout", blocks: ["e"] },
  ];
  // b went on to a person's change, c and d never were an agent's, f is named by no commit.
  assertEquals(
    changedByAgentsOf(["a", "b", "c", "d", "e", "f"], commits, PRESENCE, "s-me"),
    ["a", "e"],
  );
  assertEquals(changedByAgentsOf([], commits, PRESENCE, "s-me"), []);
  assertEquals(changedByAgentsOf(["a"], [], PRESENCE, "s-me"), []);
  // With no agent on the board, or the agent's own session being the person's, nothing is named.
  assertEquals(
    changedByAgentsOf(["a"], commits, PRESENCE.filter((entry) => entry.kind !== "agent"), null),
    [],
  );
  assertEquals(changedByAgentsOf(["a"], commits, PRESENCE, "s-scout"), []);
});

Deno.test("changed by agents: hostile ids and sessions are only keys", () => {
  for (const word of PROTOTYPE_WORDS) {
    const commits = [{ session: word, blocks: [word] }];
    const presence = [{ session: word, kind: "agent" }];
    assertEquals(changedByAgentsOf([word], commits, presence, null), [word], word);
    assertEquals(changedByAgentsOf([word], commits, PRESENCE, null), [], word);
  }
  // A session that merely looks like an agent's, in another case, is not one.
  assertEquals(
    changedByAgentsOf(["a"], [{ session: "S-SCOUT", blocks: ["a"] }], PRESENCE, null),
    [],
  );
});
