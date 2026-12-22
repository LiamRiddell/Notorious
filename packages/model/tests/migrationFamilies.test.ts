/**
 * The vault tree, the thread index and a thread's messages under the shared migration engine
 * (#1149, ADR-0305): each family's frozen fixtures migrate to their expected output, a migration
 * is one change with no writer, a newer or unreadable schema is refused by name and leaves the
 * document as it was, a step that fails (or a gap in the chain) leaves it as it was, two replicas
 * that migrate at once merge to one result, and a migration that was never saved is made again to
 * the same result.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { Value } from "loro-crdt";
import {
  chainProblems,
  CrdtDocument,
  defineStep,
  documentFromRoots,
  FAMILIES,
  type FamilyName,
  liveSchemaOf,
  migrateFamily,
  migrateThreadIndex,
  migrateThreadMessages,
  migrateTree,
  type Migration,
  readTreeSchema,
  rootsOfDocument,
  STEP_ID,
  THREAD_INDEX_MIGRATIONS,
  THREAD_INDEX_SCHEMA,
  THREAD_MESSAGES_MIGRATIONS,
  THREAD_MESSAGES_SCHEMA,
  ThreadIndex,
  ThreadIndexError,
  ThreadMessages,
  ThreadMessagesError,
  TREE_MIGRATIONS,
  TREE_SCHEMA,
  TreeError,
  VaultTree,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { checkGolden } from "../src/migrations/golden.ts";
import { fixtureAt, recordOf } from "./migrationKit.ts";

/**
 * The document of the fixture frozen at `schema` for `family`.
 */
async function documentAt(family: FamilyName, schema: number): Promise<CrdtDocument> {
  return documentFromRoots((await fixtureAt(schema, family)).roots);
}

/**
 * The commit messages of a document, oldest first.
 */
function messagesOf(document: CrdtDocument): string[] {
  return loroOf(document).getAllChanges().get(loroOf(document).peerIdStr)?.map((change) =>
    change.message ?? ""
  ) ?? [];
}

Deno.test("families: every frozen fixture of every family migrates to its expected output", async () => {
  for (const entry of FAMILIES) {
    for (let schema = 1; schema <= entry.current; schema++) {
      const fixture = await fixtureAt(schema, entry.name);
      assertEquals(fixture.schema, schema);
      assertEquals(checkGolden(fixture, entry.steps, entry.current, entry.golden), []);
    }
  }
});

Deno.test("families: vault format 3 starts every family at schema 1; the tree has three steps, rail layouts (ADR-0465), recipes (ADR-0511) and removed recipes (ADR-0604)", () => {
  assertEquals(TREE_MIGRATIONS.length, 3);
  assertEquals(THREAD_INDEX_MIGRATIONS.length, 0);
  assertEquals(THREAD_MESSAGES_MIGRATIONS.length, 0);
  assertEquals(TREE_SCHEMA, 4);
  assertEquals(THREAD_INDEX_SCHEMA, 1);
  assertEquals(THREAD_MESSAGES_SCHEMA, 1);
  for (const entry of FAMILIES) assertEquals(chainProblems(entry.steps, entry.current), []);
});

/**
 * A made-up step 4 to 5 for the tree, after the registry's own steps (rail layouts, recipes, removed recipes).
 */
const WEIGHTS_AFTER = defineStep({
  id: "tree005BrandColorWeights",
  from: 4,
  to: 5,
  describe: "give every brand color a weight",
  why: "a build that reads only schema 4 would drop a color's weight on its next change",
  migrate: (view) => {
    for (const color of view.items("brandColors")) color.setDefault("weight", 1);
  },
});

/**
 * A made-up step 1 to 2 for the tree that gives every brand color a `weight`.
 */
const WEIGHTS = defineStep({
  id: "tree002BrandColorWeights",
  from: 1,
  to: 2,
  describe: "give every brand color a weight",
  why: "a build that reads only schema 1 would drop a color's weight on its next change",
  migrate: (view) => {
    for (const color of view.items("brandColors")) color.setDefault("weight", 1);
  },
});

Deno.test("tree: a tree with no meta is schema 1, and a current tree migrates by writing nothing", async () => {
  const empty = CrdtDocument.create();
  assertEquals(readTreeSchema(empty), 1);
  const document = await documentAt("tree", TREE_SCHEMA);
  assertEquals(readTreeSchema(document), TREE_SCHEMA);
  const version = document.version();
  assertEquals(migrateTree(document), TREE_SCHEMA);
  assert(!document.changedSince(version));
  assertEquals(messagesOf(document).filter((message) => message.startsWith("tree.migrated")), []);
});

Deno.test("tree: the settings, colors, templates and presets of a tree survive opening", async () => {
  const document = await documentAt("tree", TREE_SCHEMA);
  const before = rootsOfDocument(await documentAt("tree", TREE_SCHEMA));
  assertEquals(migrateTree(document), TREE_SCHEMA);
  assertEquals(rootsOfDocument(document), before);
  const tree = new VaultTree(await documentAt("tree", TREE_SCHEMA));
  migrateTree(tree.document);
  assertEquals(tree.templates().map((template) => template.name), ["Weekly plan"]);
  assertEquals(tree.brandColors().map((color) => color.name), ["Ocean", "Sand"]);
});

Deno.test("tree: the projects and boards of a tree survive a step with their names, order, nesting, stars and looks", async () => {
  const document = await documentAt("tree", 1);
  const before = new VaultTree(document).entries();
  assertEquals(before.map((entry) => entry.name).slice(0, 3), [
    "Trip planning",
    "Itinerary",
    "Packing list",
  ]);
  migrateTree(document, [WEIGHTS], 2);
  const after = new VaultTree(document).entries();
  assertEquals(after, before);
  // The trip's board keeps its star and the project its icon and color.
  const trip = after.find((entry) => entry.name === "Trip planning");
  assertEquals([trip?.icon, trip?.tone], ["ms:flight", "blue"]);
  assertEquals(after.find((entry) => entry.name === "Itinerary")?.starred, true);
  // Each board still names its document; nesting two projects deep is kept.
  const hotels = after.find((entry) => entry.name.startsWith("Hotels"));
  assertEquals(hotels?.documentId, "01JB8Q00000000000000000003");
  assertEquals(after.find((entry) => entry.id === hotels?.parent)?.name, "Bookings");
  const unfiled = after.find((entry) => entry.name === "Unfiled");
  assertEquals(after.find((entry) => entry.name === "Scratch pad")?.parent, unfiled?.id);
});

Deno.test("tree: two replicas that run a step on a tree with projects and boards merge to the same tree", async () => {
  const first = await documentAt("tree", 1);
  const second = CrdtDocument.create();
  second.import(first.exportSnapshot());
  migrateTree(first, [WEIGHTS], 2);
  migrateTree(second, [WEIGHTS], 2);
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  assertEquals(first.exportCanonicalSnapshot(), second.exportCanonicalSnapshot());
  const entries = new VaultTree(first).entries();
  assertEquals(entries.filter((entry) => entry.kind === "board").length, 5);
  assertEquals(entries, new VaultTree(second).entries());
});

Deno.test("tree: a newer schema is refused by name and the tree is left as it was", async () => {
  const document = await documentAt("tree", 1);
  loroOf(document).getMap("meta").set("schema", TREE_SCHEMA + 1);
  document.commit();
  const before = document.exportCanonicalSnapshot();
  const error = assertThrows(() => migrateTree(document), TreeError);
  assertEquals(error.problem, "newer_schema");
  assert(error.message.includes(`schema ${TREE_SCHEMA + 1}`));
  assertEquals(document.exportCanonicalSnapshot(), before);
});

Deno.test("tree: a schema that is not a whole number is bad_schema, never a crash", async () => {
  const hostile: Value[] = [
    "1",
    0,
    -3,
    1.5,
    Number.MAX_SAFE_INTEGER + 2,
    null,
    true,
    ...PROTOTYPE_WORDS,
    { a: 1 },
  ];
  for (const value of hostile) {
    const document = await documentAt("tree", 1);
    const meta = loroOf(document).getMap("meta");
    // A plain value of any type, as a hostile file could hold.
    meta.set("schema", value);
    document.commit();
    const before = document.exportCanonicalSnapshot();
    const error = assertThrows(() => migrateTree(document), TreeError);
    assert(error.problem === "bad_schema" || error.problem === "newer_schema", String(value));
    assertEquals(document.exportCanonicalSnapshot(), before);
  }
});

Deno.test("tree: a gap in the chain is bad_schema and writes nothing", async () => {
  const document = await documentAt("tree", 1);
  const before = document.exportCanonicalSnapshot();
  const error = assertThrows(() => migrateTree(document, [], 2), TreeError);
  assertEquals(error.problem, "bad_schema");
  assert(error.message.includes("vault tree schema 1"));
  assertEquals(document.exportCanonicalSnapshot(), before);
});

Deno.test("tree: a step that fails half way leaves the tree byte for byte as it was", async () => {
  const broken: Migration = {
    from: 1,
    describe: "fails",
    apply: (root) => {
      root.map("settings").set("half", true);
      throw new Error("deliberate");
    },
  };
  const document = await documentAt("tree", 1);
  const before = document.exportCanonicalSnapshot();
  const error = assertThrows(() => migrateTree(document, [broken], 2), TreeError);
  assertEquals(error.problem, "migration_failed");
  assert(error.message.includes("vault tree schema 1"));
  assertEquals(document.exportCanonicalSnapshot(), before);
});

Deno.test("tree: a new step in the tree's chain runs on a copy first, as one change, and is idempotent", async () => {
  const steps = [...TREE_MIGRATIONS, WEIGHTS_AFTER];
  const document = await documentAt("tree", 1);
  assertEquals(migrateTree(document, steps, 5), 1);
  assertEquals(readTreeSchema(document, 5), 5);
  const colors = recordOf(rootsOfDocument(document)["brandColors"]);
  assertEquals(Object.values(colors).map((color) => recordOf(color)["weight"]), [1, 1]);
  assertEquals(
    messagesOf(document).filter((message) => message.startsWith("tree.migrated")),
    ["tree.migrated:1->5"],
  );
  const version = document.version();
  assertEquals(migrateTree(document, steps, 5), 5);
  assert(!document.changedSince(version));
});

Deno.test("tree: two replicas migrating at once merge to one tree", async () => {
  const steps = [...TREE_MIGRATIONS, WEIGHTS_AFTER];
  const first = await documentAt("tree", 1);
  const second = CrdtDocument.create();
  second.import(first.exportSnapshot());
  migrateTree(first, steps, 5);
  migrateTree(second, steps, 5);
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  assertEquals(first.exportCanonicalSnapshot(), second.exportCanonicalSnapshot());
  assertEquals(readTreeSchema(first, 5), 5);
});

Deno.test("tree: a migration that was never saved is made again to the same result", async () => {
  // Quitting before the save: the next open starts from the stored tree and migrates again.
  const first = await documentAt("tree", 1);
  migrateTree(first, [WEIGHTS], 2);
  const reopened = await documentAt("tree", 1);
  migrateTree(reopened, [WEIGHTS], 2);
  assertEquals(rootsOfDocument(reopened), rootsOfDocument(first));
});

Deno.test("tree: items named like what every object inherits are migrated or left alone, never crashed on", async () => {
  const steps = [...TREE_MIGRATIONS, WEIGHTS_AFTER];
  const document = await documentAt("tree", 1);
  const colors = loroOf(document).getMap("brandColors");
  for (const word of PROTOTYPE_WORDS) colors.set(word.slice(0, 64) || "empty", "not a map");
  colors.set("a".repeat(100_000), "an id far too long");
  document.commit();
  assertEquals(migrateTree(document, steps, 5), 1);
  assertEquals(readTreeSchema(document, 5), 5);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("thread index: a schema 1 index opens with no change and lists its threads", async () => {
  const document = await documentAt("threadIndex", 1);
  const version = document.version();
  assertEquals(migrateThreadIndex(document), 1);
  assert(!document.changedSince(version));
  const index = ThreadIndex.open(document);
  assertEquals(index.list().map((summary) => summary.id).sort(), ["t-budget", "t-weekly"]);
  assertEquals(index.get("t-weekly")?.state, "accepted");
  assertEquals(index.get("t-budget")?.state, "discarded");
});

Deno.test("thread index: a newer schema, a missing kind and a bad number are refused by name", async () => {
  const newer = await documentAt("threadIndex", 1);
  loroOf(newer).getMap("meta").set("schema", THREAD_INDEX_SCHEMA + 1);
  newer.commit();
  const before = newer.exportCanonicalSnapshot();
  assertEquals(
    assertThrows(() => migrateThreadIndex(newer), ThreadIndexError).problem,
    "newer_schema",
  );
  assertEquals(newer.exportCanonicalSnapshot(), before);
  const other = await documentAt("tree", 1);
  assertEquals(
    assertThrows(() => migrateThreadIndex(other), ThreadIndexError).problem,
    "not_a_thread_index",
  );
  const bad = await documentAt("threadIndex", 1);
  loroOf(bad).getMap("meta").set("schema", "1");
  bad.commit();
  assertEquals(assertThrows(() => migrateThreadIndex(bad), ThreadIndexError).problem, "bad_schema");
});

Deno.test("thread index: a failing step leaves the index as it was, and two replicas converge", async () => {
  const broken: Migration = {
    from: 1,
    describe: "fails",
    apply: (root) => {
      root.map("threadIds").set("half", true);
      throw new Error("deliberate");
    },
  };
  const document = await documentAt("threadIndex", 1);
  const before = document.exportCanonicalSnapshot();
  const error = assertThrows(() => migrateThreadIndex(document, [broken], 2), ThreadIndexError);
  assertEquals(error.problem, "migration_failed");
  assertEquals(document.exportCanonicalSnapshot(), before);
  const step: Migration = { from: 1, describe: "number only", apply: () => {} };
  const first = await documentAt("threadIndex", 1);
  const second = CrdtDocument.create();
  second.import(first.exportSnapshot());
  migrateThreadIndex(first, [step], 2);
  migrateThreadIndex(second, [step], 2);
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  assertEquals(first.exportCanonicalSnapshot(), second.exportCanonicalSnapshot());
});

Deno.test("thread messages: a current thread migrates by doing nothing, and a newer one is refused", async () => {
  const document = await documentAt("threadMessages", 1);
  const version = document.version();
  assertEquals(migrateThreadMessages(document), 1);
  assert(!document.changedSince(version));
  assertEquals(ThreadMessages.open("t-weekly", document).read().messages.length, 2);
  const newer = await documentAt("threadMessages", 1);
  loroOf(newer).getMap("meta").set("schema", THREAD_MESSAGES_SCHEMA + 1);
  newer.commit();
  const before = newer.exportCanonicalSnapshot();
  assertEquals(
    assertThrows(() => migrateThreadMessages(newer), ThreadMessagesError).problem,
    "newer_schema",
  );
  assertThrows(() => ThreadMessages.open("t-weekly", newer), ThreadMessagesError, "newer");
  assertEquals(newer.exportCanonicalSnapshot(), before);
  const board = documentFromRoots({ meta: { kind: "board", schema: 1 } });
  assertEquals(
    assertThrows(() => migrateThreadMessages(board), ThreadMessagesError).problem,
    "not_a_thread",
  );
});

Deno.test("thread messages: the first step will run through the engine as one change", async () => {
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
  const document = await documentAt("threadMessages", 1);
  assertEquals(migrateThreadMessages(document, [step], 2), 1);
  assertEquals(
    messagesOf(document).filter((message) => message.startsWith("thread.migrated")),
    ["thread.migrated:1->2"],
  );
  const messages = recordOf(rootsOfDocument(document)["messages"]);
  assertEquals(Object.values(messages).map((message) => recordOf(message)["edited"]), [
    false,
    false,
  ]);
});

Deno.test("live schema: every family says writable, newer or unreadable, never throws for a schema", async () => {
  for (const entry of FAMILIES) {
    const current = await documentAt(entry.name, entry.current);
    assertEquals(liveSchemaOf(entry.name, current), { writable: true, schema: entry.current });
    // A document of an older schema is writable too: the build migrates it.
    const oldest = await documentAt(entry.name, 1);
    const found = liveSchemaOf(entry.name, oldest);
    assert(found.writable, entry.name);
    // One schema past this build is newer, with the words the person is shown.
    const newer = await documentAt(entry.name, entry.current);
    loroOf(newer).getMap("meta").set("schema", entry.current + 1);
    newer.commit();
    const refused = liveSchemaOf(entry.name, newer);
    assert(!refused.writable && refused.newer, entry.name);
    assert(!refused.writable && refused.message.includes(`schema ${entry.current + 1}`));
    // A number nobody can read is unreadable, not newer.
    const hostile: Value[] = ["3", 0, -1, 1.5, null, true, ...PROTOTYPE_WORDS, { a: 1 }];
    for (const value of hostile) {
      const document = await documentAt(entry.name, entry.current);
      loroOf(document).getMap("meta").set("schema", value);
      document.commit();
      const bad = liveSchemaOf(entry.name, document);
      assert(!bad.writable && !bad.newer, `${entry.name} ${String(value)}`);
    }
  }
  // A thread index or a thread with no meta yet is not one: said so, so a watcher can wait.
  const empty = documentFromRoots({ other: {} });
  const noIndex = liveSchemaOf("threadIndex", empty);
  assert(!noIndex.writable && noIndex.problem === "not_a_thread_index");
  const noThread = liveSchemaOf("threadMessages", empty);
  assert(!noThread.writable && noThread.problem === "not_a_thread");
});

Deno.test("migrate family: each family's document is brought to its current schema, and a newer one is refused", async () => {
  for (const entry of FAMILIES) {
    const document = await documentAt(entry.name, 1);
    migrateFamily(entry.name, document);
    assertEquals(entry.read(document, entry.current), entry.current);
    const version = document.version();
    migrateFamily(entry.name, document);
    assert(!document.changedSince(version), `${entry.name} again`);
    loroOf(document).getMap("meta").set("schema", entry.current + 1);
    document.commit();
    assertThrows(() => migrateFamily(entry.name, document));
  }
});

Deno.test("step ids: each family's prefix is accepted, with its own target schema, and no other", () => {
  for (const id of ["board041Foo", "tree005Foo", "threadIndex004Foo", "threadMessages002Foo"]) {
    assert(STEP_ID.test(id), id);
  }
  for (const id of ["thread004Foo", "Tree005Foo", "tree05Foo", "tree005foo", "vault005Foo"]) {
    assert(!STEP_ID.test(id), id);
  }
  const make = (id: string, to: number) =>
    defineStep({ id, from: to - 1, to, describe: "d", why: "w", migrate: () => {} });
  for (const id of ["tree006Foo", "tree5Foo"]) {
    const error = assertThrows(() => make(id, 5), ArgumentError);
    assertEquals(error.code, "argument.invalid");
    assertEquals(error.context["argument"], "id");
  }
});
