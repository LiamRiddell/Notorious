/**
 * A plugin's command run inside the document's actor (#1668, `content.run`): the plan reads the
 * document as it is and answers the edits, which the edit set checks as it checks any, committed
 * as one change of the writer the token names and undone by that writer. Two runs at once each
 * read the document the other left, so an add of the next number never repeats one. A plan the
 * type does not declare (prototype names included), one that refuses, one that throws, one whose
 * edits break the schema, the wrong planner and a token for another document are each refused by
 * name, with nothing applied.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  contentPlainValue,
  ContentPlanRefusal,
  type ContentTypePart,
  joinContentType,
} from "@notorious/model";
import { PROTOTYPE_WORDS } from "#test-kit";
import { text } from "@notorious/validation";
import { ContentDocuments, ContentTokenRefused, readCommitGroup } from "../module.ts";
import { createContentDocument } from "@notorious/model";

const PLANNED: ContentTypePart = {
  type: "plannedCells",
  roots: { cells: { kind: "map", value: text({ max: 40 }), maxKeys: 100 } },
  limits: { maxEdits: 20, maxValueLength: 100 },
  create: () => [],
  summary: () => "",
  searchText: () => "",
  writers: { markdown: () => "" },
  steps: [],
  plans: {
    // Adds a cell named by how many there are: it reads the document as it is.
    "cell.next": (document, input) => {
      if (typeof input !== "string") throw new ContentPlanRefusal("the input is the text to add");
      return [{ operation: "set", root: "cells", key: `n${document.size("cells")}`, value: input }];
    },
    "cell.explode": () => {
      throw new TypeError("a bug in a plugin");
    },
    "cell.broken": () => [{ operation: "set", root: "cells", key: "k", value: "x".repeat(60) }],
  },
};

joinContentType("timers", PLANNED);

const DOCUMENT = "01JD0000000000000000000001";
const OTHER = "01JD0000000000000000000002";
const BOARD = "01JD00000000000000000000A1";

/**
 * A registry hosting `DOCUMENT` and `OTHER`, and a token for the person and one for an agent.
 */
function hosting() {
  const documents = new ContentDocuments();
  const state = createContentDocument(PLANNED, 1).exportSince(null);
  for (const document of [DOCUMENT, OTHER]) {
    documents.open(
      { document, type: PLANNED.type, state, installed: 1, floor: 0 },
      { send: () => Promise.resolve() },
    );
  }
  const person = documents.grant(DOCUMENT, BOARD, { id: "person", agent: false });
  const agent = documents.grant(DOCUMENT, BOARD, { id: "agent", agent: true });
  return { documents, person, agent };
}

/**
 * The cells of `DOCUMENT` as a plain value.
 */
function cells(documents: ContentDocuments): unknown {
  const actor = documents.actorOf(DOCUMENT);
  assert(actor !== undefined);
  return contentPlainValue(actor.document, PLANNED)["cells"];
}

Deno.test("content run: a plan reads the document as it is and its change is the writer's, kept and undone", async () => {
  const { documents, person, agent } = hosting();
  // Twenty runs at once from two writers: each read the cells the others left, so no number repeats.
  const outcomes = await Promise.all(
    Array.from(
      { length: 20 },
      (_, at) =>
        documents.run(at % 2 === 0 ? person : agent, DOCUMENT, "timers", "cell.next", `v${at}`),
    ),
  );
  assert(outcomes.every((outcome) => outcome.ok));
  assertEquals(Object.keys(Object(cells(documents))).length, 20);
  // The agent's undo takes back its own last run, never the person's.
  const undone = await documents.undo(agent, DOCUMENT);
  assert(undone.ok);
  assertEquals(Object.keys(Object(cells(documents))).length, 19);
});

Deno.test("content run: a plan no type declares, a prototype name or the wrong planner is refused by name", async () => {
  const { documents, person } = hosting();
  for (const name of ["cell.nope", "", ...PROTOTYPE_WORDS]) {
    const outcome = await documents.run(person, DOCUMENT, "timers", name, "x");
    assert(!outcome.ok && outcome.error.reason === "bad_edit", name);
  }
  const wrong = await documents.run(person, DOCUMENT, "other", "cell.next", "x");
  assert(!wrong.ok && wrong.error.reason === "not_owner");
  const nobody = await documents.run(person, DOCUMENT, null, "cell.next", "x");
  assert(!nobody.ok && nobody.error.reason === "not_owner");
  assertEquals(cells(documents), {});
});

Deno.test("content run: a plan that refuses, throws or breaks the schema changes nothing and never stops the actor", async () => {
  const { documents, person } = hosting();
  const refused = await documents.run(person, DOCUMENT, "timers", "cell.next", { not: "text" });
  assert(!refused.ok && refused.error.reason === "bad_edit");
  const exploded = await documents.run(person, DOCUMENT, "timers", "cell.explode", null);
  assert(!exploded.ok && exploded.error.reason === "plan_failed");
  const broken = await documents.run(person, DOCUMENT, "timers", "cell.broken", null);
  assert(!broken.ok);
  assertEquals(cells(documents), {});
  // The actor still takes the next run.
  const fine = await documents.run(person, DOCUMENT, "timers", "cell.next", "ok");
  assert(fine.ok);
  assertEquals(cells(documents), { n0: "ok" });
});

Deno.test("content run: a token for another document or forged is refused by name", async () => {
  const { documents, person } = hosting();
  await assertRejects(
    () => documents.run(person, OTHER, "timers", "cell.next", "x"),
    ContentTokenRefused,
    "another document",
  );
  await assertRejects(
    () => documents.run("0".repeat(32), DOCUMENT, "timers", "cell.next", "x"),
    ContentTokenRefused,
  );
  assertEquals(cells(documents), {});
});

const STEP = "0123456789abcdef0123456789abcdef";
const OTHER_STEP = "fedcba9876543210fedcba9876543210";

Deno.test("content run: plans of one step are one undo step, taken and made again by the step's id", async () => {
  const { documents, person } = hosting();
  for (const value of ["a", "b", "c"]) {
    const outcome = await documents.run(person, DOCUMENT, "timers", "cell.next", value, STEP);
    assert(outcome.ok);
  }
  assertEquals(Object.keys(Object(cells(documents))).length, 3);
  // A plan of no step is its own step, after the merged one.
  await documents.run(person, DOCUMENT, "timers", "cell.next", "d");
  assertEquals(await documents.undo(person, DOCUMENT), { ok: true, edits: 1 });
  // The three plans go back as one, and come again as one.
  const undone = await documents.undoGroup(person, DOCUMENT, STEP);
  assert(undone.ok);
  assertEquals(cells(documents), {});
  const redone = await documents.redoGroup(person, DOCUMENT, STEP);
  assert(redone.ok);
  assertEquals(Object.keys(Object(cells(documents))).length, 3);
});

Deno.test("content run: a plan of another step, or of another writer, never joins a step", async () => {
  const { documents, person, agent } = hosting();
  await documents.run(person, DOCUMENT, "timers", "cell.next", "a", STEP);
  await documents.run(person, DOCUMENT, "timers", "cell.next", "b", OTHER_STEP);
  await documents.run(agent, DOCUMENT, "timers", "cell.next", "c", STEP);
  // The person's first step holds one plan; the other step and the agent's are separate.
  assert((await documents.undoGroup(person, DOCUMENT, STEP)).ok);
  assertEquals(Object.keys(Object(cells(documents))).length, 2);
  assert((await documents.undoGroup(person, DOCUMENT, OTHER_STEP)).ok);
  assertEquals(Object.keys(Object(cells(documents))).length, 1);
  assert((await documents.undoGroup(agent, DOCUMENT, STEP)).ok);
  assertEquals(cells(documents), {});
});

Deno.test("content run: a step is no commit's group, and a step that is not a group id changes nothing", async () => {
  const { documents, person } = hosting();
  await documents.run(person, DOCUMENT, "timers", "cell.next", "a", STEP);
  const actor = documents.actorOf(DOCUMENT);
  assert(actor !== undefined);
  assertEquals(readCommitGroup(actor.document.changes().at(-1)?.message ?? null), null);
  // An undo by a name that is no step finds nothing, whatever it looks like.
  for (const name of ["", "x", ...PROTOTYPE_WORDS]) {
    assertEquals(await documents.undoGroup(person, DOCUMENT, name), { ok: true, edits: 0 }, name);
  }
  assertEquals(Object.keys(Object(cells(documents))).length, 1);
});
