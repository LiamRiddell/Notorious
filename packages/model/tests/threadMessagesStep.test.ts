/**
 * @module
 * A thread's messages on the shared migration engine (#1149, ADR-0305, ADR-0308): schema 1 is the
 * only schema, so nothing is registered, but the first step must meet the same contract as a
 * board's. A made-up step 1 to 2 that marks every message as not edited stands in for it, and is
 * held to every check the scaffold's test template makes (survives a save, a second run writes
 * nothing, two replicas converge, hostile input, a newer thread refused, a failing step leaves the
 * thread alone), on a thread with every kind of message and the text people really send.
 */
import { assert, assertEquals } from "@std/assert";
import {
  defineStep,
  documentFromRoots,
  migrateThreadMessages,
  rootsOfDocument,
} from "../module.ts";
import {
  assertConverges,
  assertFailureLeavesBoard,
  assertIdempotent,
  assertMigrates,
  assertRefusesNewer,
  assertSurvivesHostile,
  fixtureAt,
  recordOf,
} from "./migrationKit.ts";

/**
 * The step the first change to a thread's shape would add: every message says whether it was
 * edited.
 */
const step = defineStep({
  id: "threadMessages002Edited",
  from: 1,
  to: 2,
  describe: "mark every message as not edited",
  why: "a build that reads only schema 1 would drop the edited flag from the next change",
  migrate: (view) => {
    for (const message of view.items("messages")) message.setDefault("edited", false);
  },
});

/**
 * The thread frozen at schema 1, with more messages of every kind: a request, an answer, a long
 * one, one in another script, one that looks like markup, and one that holds nothing.
 */
const base = (await fixtureAt(1, "threadMessages")).roots;
const roots = {
  ...base,
  messages: {
    ...recordOf(base["messages"]),
    "01JB8Q00000000000000000003": {
      kind: "message",
      authorKind: "agent",
      authorName: "Planner",
      at: 1700000200000,
      text: "x".repeat(20_000),
    },
    "01JB8Q00000000000000000004": {
      kind: "message",
      authorKind: "person",
      authorName: "Zoë 日本語",
      at: 1700000300000,
      text: "<script>alert(1)</script> and a ‮right-to-left override",
    },
    "01JB8Q00000000000000000005": {
      kind: "message",
      authorKind: "agent",
      authorName: "Planner",
      at: 1700000400000,
      text: "",
    },
  },
};

Deno.test("threadMessages002Edited: migrates a thread and the result survives a save", () => {
  const migrated = assertMigrates(step, roots, "threadMessages");
  const messages = recordOf(migrated["messages"]);
  assertEquals(Object.keys(messages).length, 5);
  for (const message of Object.values(messages)) assertEquals(recordOf(message)["edited"], false);
  // What was there is untouched.
  assertEquals(
    recordOf(messages["01JB8Q00000000000000000004"])["text"],
    "<script>alert(1)</script> and a ‮right-to-left override",
  );
});

Deno.test("threadMessages002Edited: a second run writes nothing", () => {
  assertIdempotent(step, roots);
});

Deno.test("threadMessages002Edited: two replicas migrating at once converge to one thread", () => {
  assertConverges(step, roots, "threadMessages");
});

Deno.test("threadMessages002Edited: hostile input is migrated or refused, never a crash", () => {
  assertSurvivesHostile(step, roots, "threadMessages");
});

Deno.test("threadMessages002Edited: a thread of the next schema is refused by name", () => {
  assertRefusesNewer(step, roots, "threadMessages");
});

Deno.test("threadMessages002Edited: a step that fails half way leaves the thread as it was", () => {
  assertFailureLeavesBoard(roots, step.from, "threadMessages");
});

Deno.test("threadMessages002Edited: a thread migrated through the engine is one change and keeps its meta", () => {
  const document = documentFromRoots(roots);
  assertEquals(migrateThreadMessages(document, [step], 2), 1);
  const after = rootsOfDocument(document);
  assertEquals(recordOf(after["meta"])["schema"], 2);
  assertEquals(recordOf(after["meta"])["kind"], "thread");
  assertEquals(recordOf(after["meta"])["thread"], "t-weekly");
  // Opened again at schema 2 it writes nothing.
  const version = document.version();
  assertEquals(migrateThreadMessages(document, [step], 2), 2);
  assert(!document.changedSince(version));
});
