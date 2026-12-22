/**
 * @module
 * Tests of the step helpers and the runner (#1149, ADR-0303): each helper writes only what
 * differs and refuses what it should; a step declared with `defineStep` keeps the contract every
 * step keeps (the same kit the scaffolded test uses); the runner makes one change attributed to
 * the app, leaves the board unchanged when a step fails, and two replicas that migrate at once
 * converge; and hostile input, an oversized board, a downgrade and an interrupted save end in the
 * right result or an honest refusal, never a crash or a lost edit.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
import { fieldsOf, literal, number, optional, text } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";
import {
  BOARD_SCHEMA,
  CrdtDocument,
  CrdtError,
  defineStep,
  DocumentView,
  type GoldenJson,
  liveSchema,
  migrateBoard,
  type Migration,
  MIGRATION_MESSAGE,
  migrationPlan,
  readSchema,
  SchemaError,
  StepError,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { rootsOfDocument } from "../module.ts";
import {
  assertConverges,
  assertFailureLeavesBoard,
  assertIdempotent,
  assertMigrates,
  assertRefusesNewer,
  assertSurvivesHostile,
  boardOf,
  hostileOf,
  recordOf,
  replicaOf,
} from "./migrationKit.ts";

/**
 * A step shaped like a real one: `hue` becomes `color`, every block gets a `priority`, a
 * fractional width is rounded, and a retired `legacy` field goes.
 */
const TIDY = defineStep({
  id: "board002TidyBlocks",
  from: 1,
  to: 2,
  describe: "rename hue, add priority, round widths, drop legacy",
  why: "an older build would show no priority and keep drawing from the old hue key",
  shapes: {
    blocks: {
      before: fieldsOf({ kind: text({ max: 64, min: 1 }) }),
      after: fieldsOf({
        kind: text({ max: 64, min: 1 }),
        priority: number({ min: 0, max: 9, whole: true }),
      }),
    },
  },
  migrate: (view) => {
    for (const block of view.items("blocks")) {
      block.rename("hue", "color");
      block.setDefault("priority", 0);
      block.convert("w", (w) => typeof w === "number" ? Math.round(w) : undefined);
      block.drop("legacy");
    }
  },
});

/**
 * A board of schema 1 to run it on.
 */
const ROOTS = {
  meta: { kind: "board", schema: 1 },
  blocks: {
    first: { kind: "sticky", x: 1, y: 2, w: 10.4, h: 5, hue: "red", legacy: true },
    second: { kind: "note", x: 3, y: 4, w: 7, h: 5, hue: "green", color: "blue", priority: 3 },
    third: { kind: "frame", x: 0, y: 0, w: 99.5, h: 9, text: { $text: "kept" } },
  },
  connectors: { k: { from: "first", to: "second", label: "" } },
};

Deno.test("defineStep: the contract every step keeps, by the same kit the scaffold uses", () => {
  const migrated = assertMigrates(TIDY, ROOTS);
  const blocks = recordOf(migrated["blocks"]);
  assertEquals(recordOf(blocks["first"]), {
    kind: "sticky",
    x: 1,
    y: 2,
    w: 10,
    h: 5,
    color: "red",
    priority: 0,
  });
  assertEquals(recordOf(blocks["second"])["color"], "blue", "a value already at the new key wins");
  assertEquals(recordOf(blocks["second"])["priority"], 3, "a stored priority is kept");
  assertEquals(recordOf(blocks["third"])["w"], 100);
  assertEquals(recordOf(blocks["third"])["text"], "kept", "text is left as it is");
  assertEquals(migrated["connectors"], ROOTS.connectors);
  assertIdempotent(TIDY, ROOTS);
  assertConverges(TIDY, ROOTS);
  assertSurvivesHostile(TIDY, ROOTS);
  assertRefusesNewer(TIDY, ROOTS);
  assertFailureLeavesBoard(ROOTS, TIDY.from);
});

Deno.test("defineStep: a declaration that cannot be chained is refused when the file loads", () => {
  // The good declaration chains; each bad one breaks one rule and is refused as the file loads.
  const good = {
    id: "board002Ok",
    from: 1,
    to: 2,
    describe: "d",
    why: "w",
    migrate: () => {},
  };
  assertEquals(defineStep(good).to, 2);
  for (
    const bad of [
      { ...good, id: "board_002" },
      { ...good, id: "Board002Ok" },
      { ...good, id: "board003Ok" },
      { ...good, id: "board002" },
      { ...good, to: 3 },
      { ...good, from: 0, to: 1, id: "board001Ok" },
      { ...good, from: 1.5, to: 2.5 },
      { ...good, describe: " " },
      { ...good, why: "" },
      { ...good, why: "w".repeat(401) },
    ]
  ) {
    assertEquals(assertThrows(() => defineStep(bad), ArgumentError).code, "argument.invalid");
  }
  assert(Object.isFrozen(defineStep(good)), "a registered step cannot be changed");
});

Deno.test("view helpers: each writes only what differs, so a second run writes nothing", () => {
  // Each helper runs, then runs again on its own result: the second run must write nothing.
  const document = boardOf(ROOTS);
  const view = new DocumentView({ map: (name) => loroOf(document).getMap(name) });
  const [head, next] = view.items("blocks");
  assert(head !== undefined && next !== undefined);
  assertEquals(head.setDefault("n", 1), true);
  assertEquals(head.setDefault("n", 2), false, "a default never replaces a value");
  assertEquals(head.rename("n", "m"), true);
  assertEquals(head.rename("n", "m"), false, "nothing left to rename");
  assertEquals(head.get("m"), 1);
  assertEquals(head.convert("m", (value) => value), false, "the same value is not written");
  assertEquals(head.convert("m", () => undefined), false, "undefined leaves it");
  assertEquals(head.convert("m", () => 2), true);
  assertEquals(head.convert("absent", () => 2), false);
  assertEquals(head.moveTo("m", view.meta, "moved"), true);
  assertEquals(view.meta.get("moved"), 2);
  assertEquals(head.has("m"), false);
  assertEquals(head.drop("moved"), false);
  assertEquals(head.drop("kind"), true);
  assertEquals(next.keys(), [...next.keys()].sort(), "keys come sorted");
  document.commit();
  const before = document.version();
  const again = new DocumentView({ map: (name) => loroOf(document).getMap(name) });
  const reread = again.items("blocks")[0];
  assert(reread !== undefined);
  reread.drop("kind");
  reread.drop("m");
  assert(!document.changedSince(before), "dropping what is gone writes nothing");
});

Deno.test("view helpers: containers are refused, and so are keys and values a board cannot hold", () => {
  const document = boardOf(ROOTS);
  const view = new DocumentView({ map: (name) => loroOf(document).getMap(name) });
  const frame = view.items("blocks")[2];
  assert(frame !== undefined);
  assertThrows(() => frame.rename("text", "words"), StepError, "container");
  assertThrows(() => frame.moveTo("text", view.meta), StepError, "container");
  assertThrows(() => frame.convert("text", () => "x"), StepError, "container");
  assertEquals(frame.get("text"), "kept", "refusing changed nothing");
  for (const key of ["", "a".repeat(257), "__proto__", "constructor", "prototype"]) {
    assertThrows(() => frame.setDefault(key, 1), StepError, "not allowed");
    assertThrows(() => frame.drop(key), StepError);
    assertThrows(() => frame.rename(key, "ok"), StepError);
  }
  // What the types forbid, as a step written loosely could still hand over.
  const setDefault = (value: unknown) => Reflect.apply(frame.setDefault, frame, ["v", value]);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assertThrows(() => setDefault(value), StepError, "finite");
  }
  assertThrows(() => setDefault(new Date(0)), StepError);
  assertThrows(() => setDefault(undefined), StepError);
  assertThrows(() => setDefault(() => 1), StepError);
  assertThrows(() => setDefault(JSON.parse('{"__proto__":1}')), StepError, "not allowed");
  let deep: unknown = 1;
  for (let depth = 0; depth < 40; depth++) deep = [deep];
  assertThrows(() => setDefault(deep), StepError, "deep");
  assertEquals(frame.has("v"), false, "nothing was written");
});

Deno.test("view: items come sorted, ids that are no id and entries that are no map are left out", () => {
  const document = boardOf(ROOTS);
  const blocks = loroOf(document).getMap("blocks");
  blocks.set("junk", "text, not a map");
  blocks.setContainer("bad id!", new LoroMap());
  blocks.setContainer("a".repeat(65), new LoroMap());
  document.commit();
  const view = new DocumentView({ map: (name) => loroOf(document).getMap(name) });
  assertEquals(view.items("blocks").map((item) => item.id), ["first", "second", "third"]);
  assertEquals(view.items("nothing"), [], "a root that was never written has no items");
  assertThrows(() => view.items("__proto__"), StepError);
});

Deno.test("view: an item that does not match the before shape is left alone and counted", () => {
  const document = boardOf(ROOTS);
  const view = new DocumentView({ map: (name) => loroOf(document).getMap(name) }, {
    blocks: { before: fieldsOf({ kind: literal("sticky") }) },
  });
  assertEquals(view.items("blocks").map((item) => item.id), ["first"]);
  assertEquals(view.skipped, 2);
});

Deno.test("view: a result that breaks the after shape fails the step and the board is as it was", () => {
  // A step whose result breaks the shape it declared: a priority above the largest allowed.
  const after = fieldsOf({ priority: optional(number({ min: 0, max: 9 })) });
  const strict = defineStep({
    id: "board002Strict",
    from: 1,
    to: 2,
    describe: "writes a priority that is out of range",
    why: "w",
    shapes: { blocks: { after } },
    migrate: (view) => {
      for (const block of view.items("blocks")) block.setDefault("priority", 99);
    },
  });
  const document = boardOf(ROOTS);
  const before = document.exportCanonicalSnapshot();
  const error = assertThrows(() => migrateBoard(document, [strict], 2), SchemaError);
  assertEquals(error.problem, "migration_failed");
  assert(error.message.includes("schema 1 to 2") && error.message.includes("after the step"));
  assertEquals(document.exportCanonicalSnapshot(), before);
  assertEquals(readSchema(document, 2), 1);
});

Deno.test("runner: one change by the app, with its own message, however many steps it runs", () => {
  const steps: Migration[] = [TIDY, {
    from: 2,
    describe: "second",
    apply: (root) => root.map("meta").set("two", true),
  }, { from: 3, describe: "third", apply: (root) => root.map("meta").set("three", true) }];
  const document = boardOf(ROOTS);
  const changes = document.changeCount();
  assertEquals(migrateBoard(document, steps, 4), [1, 2, 3]);
  assertEquals(document.changeCount(), changes + 1, "one change for three steps");
  assertEquals(readSchema(document, 4), 4);
  assertEquals(recordOf(rootsOfDocument(document)["meta"])["three"], true);
  const loro = loroOf(document);
  const history = loro.getAllChanges();
  const last = [...history.values()].flat().at(-1);
  assertEquals(last?.message, `${MIGRATION_MESSAGE}:1->4`);
  assertEquals(migrateBoard(document, steps, 4), [], "a current board is left alone");
  assertEquals(document.changeCount(), changes + 1);
});

Deno.test("runner: a gap is refused before anything is written, a newer board by name", () => {
  const document = boardOf(ROOTS);
  const before = document.exportCanonicalSnapshot();
  const error = assertThrows(() => migrateBoard(document, [], 2), SchemaError);
  assertEquals(error.problem, "bad_schema");
  assert(error.message.includes("no migration from board schema 1"));
  assertEquals(document.exportCanonicalSnapshot(), before);
  assertEquals(migrationPlan(2, [{ from: 2, describe: "d", apply: () => {} }], 3).length, 1);
  const newer = boardOf({ ...ROOTS, meta: { kind: "board", schema: BOARD_SCHEMA + 1 } });
  const refusal = assertThrows(() => migrateBoard(newer), SchemaError);
  assertEquals(refusal.problem, "newer_schema");
  assert(refusal.message.includes(`schema ${BOARD_SCHEMA + 1}`));
  assert(refusal.message.includes(`reads up to ${BOARD_SCHEMA}`));
});

Deno.test("runner: a downgrade attempt is refused, writes nothing, and says read only", () => {
  // A build that stops at schema 1 meets a board two schemas on.
  const document = boardOf({ ...ROOTS, meta: { kind: "board", schema: 3 } });
  const before = document.exportCanonicalSnapshot();
  assertThrows(() => migrateBoard(document, [TIDY], 2), SchemaError, "uses schema 3");
  const live = liveSchema(document, 2);
  assert(!live.writable);
  assertEquals(live.problem, "newer_schema");
  assert(live.message.includes("newer Notorious"));
  assertEquals(document.exportCanonicalSnapshot(), before, "a refusal writes nothing");
  const own = liveSchema(boardOf(ROOTS), 5);
  assertEquals(own.writable, true);
});

Deno.test("liveSchema: not a board, a bad number and a hostile meta are refusals, never a throw", async () => {
  await expectPrototypeUntouched(() => {
    const bad = (meta: Record<string, unknown>) => {
      const document = CrdtDocument.create();
      const map = loroOf(document).getMap("meta");
      for (const [key, value] of Object.entries(meta)) Reflect.apply(map.set, map, [key, value]);
      document.commit();
      return liveSchema(document);
    };
    assertEquals(bad({}).writable, false);
    assertEquals(bad({ kind: "tree", schema: 1 }).writable, false);
    for (const schema of ["40", 0, -1, 1.5, Number.NaN, null, true, "__proto__"]) {
      const live = bad({ kind: "board", schema });
      assert(!live.writable, `schema ${String(schema)} is refused`);
      assertEquals(live.problem, "bad_schema");
    }
    for (const word of PROTOTYPE_WORDS) assert(!bad({ kind: word, schema: 1 }).writable);
    assertEquals(bad({ kind: "board", schema: BOARD_SCHEMA }).writable, true);
  });
});

Deno.test("runner: a step that throws half way leaves the board byte for byte as it was", () => {
  assertFailureLeavesBoard(ROOTS, 1);
  const error = new Error("late");
  const late: Migration = {
    from: 1,
    describe: "changes a lot, then fails",
    apply: (root) => {
      const blocks = root.map("blocks");
      for (const id of blocks.keys()) {
        const block = blocks.get(id);
        if (block instanceof LoroMap) block.set("touched", true);
      }
      throw error;
    },
  };
  const document = boardOf(ROOTS);
  const before = document.exportCanonicalSnapshot();
  const changes = document.changeCount();
  assertThrows(() => migrateBoard(document, [late], 2), SchemaError, "late");
  assertEquals(document.exportCanonicalSnapshot(), before);
  assertEquals(document.changeCount(), changes, "not even a change to undo it");
  assertEquals(readSchema(document, 2), 1);
});

Deno.test("runner: a step that is not deterministic is caught by the dry run, not kept", () => {
  let runs = 0;
  const flaky: Migration = {
    from: 1,
    describe: "fails the second time it runs",
    apply: (root) => {
      runs += 1;
      root.map("meta").set("flaky", runs);
      if (runs > 1) throw new Error("second run");
    },
  };
  const document = boardOf(ROOTS);
  const before = document.exportCanonicalSnapshot();
  // The dry run is the first run and passes; the real run is the second and fails: the board goes
  // back to where it was, and the failure is reported.
  assertThrows(() => migrateBoard(document, [flaky], 2), SchemaError, "second run");
  assertEquals(readSchema(document, 2), 1);
  assertEquals(recordOf(rootsOfDocument(document)["meta"])["flaky"], undefined);
  assertEquals(rootsOfDocument(boardOf(ROOTS)), rootsOfDocument(document));
  assert(before.byteLength > 0);
});

Deno.test("runner: hostile documents are migrated or refused, never a crash", async () => {
  await expectPrototypeUntouched(() => {
    const document = hostileOf(ROOTS);
    migrateBoard(document, [TIDY], 2);
    const blocks = recordOf(rootsOfDocument(document)["blocks"]);
    assertEquals(recordOf(blocks["first"])["color"], "red");
    for (const word of PROTOTYPE_WORDS) {
      const item = blocks[word.slice(0, 64) || "empty"];
      if (item !== undefined) assertEquals(recordOf(item)["kind"], word, "left as it was");
    }
    assertEquals(blocks["junk"], "not a map");
  });
  assertSurvivesHostile(TIDY, ROOTS);
});

Deno.test("runner: two replicas migrating at once, from different histories, end on one board", () => {
  const first = boardOf(ROOTS);
  const second = replicaOf(first);
  // The second replica edits before it migrates, as a person would.
  loroOf(second).getMap("blocks").setContainer("added", new LoroMap()).set("kind", "note");
  second.commit("edit");
  migrateBoard(first, [TIDY], 2);
  migrateBoard(second, [TIDY], 2);
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  assertEquals(first.exportCanonicalSnapshot(), second.exportCanonicalSnapshot());
  assertEquals(readSchema(first, 2), 2);
  const added = recordOf(recordOf(rootsOfDocument(first)["blocks"])["added"]);
  assertEquals(added["priority"], 0, "the block the other replica added got its default too");
});

Deno.test("runner: a lower number winning the merge is put right by migrating again", () => {
  const second: Migration = { from: 2, describe: "second", apply: () => {} };
  const newer = boardOf(ROOTS);
  const older = replicaOf(newer);
  migrateBoard(newer, [TIDY, second], 3);
  // The older build knows only the first step and migrates to 2, writing the number last.
  loroOf(older).getMap("blocks").setContainer("late", new LoroMap()).set("kind", "note");
  migrateBoard(older, [TIDY, second], 2);
  for (let round = 0; round < 2; round++) {
    newer.import(older.exportSince(null));
    older.import(newer.exportSince(null));
    for (const document of [newer, older]) {
      if (readSchema(document, 3) < 3) migrateBoard(document, [TIDY, second], 3);
    }
  }
  newer.import(older.exportSince(null));
  older.import(newer.exportSince(null));
  assertEquals(newer.exportCanonicalSnapshot(), older.exportCanonicalSnapshot());
  assertEquals(readSchema(newer, 3), 3);
  assertEquals(recordOf(recordOf(rootsOfDocument(newer)["blocks"])["late"])["priority"], 0);
});

Deno.test("runner: a migration cut off mid-save leaves the other replica whole, then complete", () => {
  const source = boardOf(ROOTS);
  const reader = replicaOf(source);
  const before = reader.exportCanonicalSnapshot();
  migrateBoard(source, [TIDY], 2);
  const update = source.exportSince(reader.version());
  // The device quit while the update was being written: only part of it reached the disk.
  for (const cut of [1, update.byteLength >> 1, update.byteLength - 1]) {
    const partial = update.slice(0, cut);
    try {
      reader.import(partial);
      assert(false, "a cut update must not import");
    } catch (error) {
      assert(error instanceof CrdtError, "the cut is refused by name");
    }
    assertEquals(reader.exportCanonicalSnapshot(), before, "a refused update changes nothing");
    assertEquals(readSchema(reader, 2), 1);
  }
  reader.import(update);
  assertEquals(readSchema(reader, 2), 2);
  assertEquals(reader.exportCanonicalSnapshot(), source.exportCanonicalSnapshot());
});

Deno.test("runner: 10,000 blocks migrate in one change within a few seconds, shapes checked", () => {
  const blocks: Record<string, GoldenJson> = {};
  for (let at = 0; at < 10_000; at++) {
    blocks[`b${at}`] = { kind: "sticky", x: at, y: 0, w: 10.5, h: 5, hue: "red" };
  }
  const document = boardOf({ meta: { kind: "board", schema: 1 }, blocks, connectors: {} });
  const changes = document.changeCount();
  const started = performance.now();
  migrateBoard(document, [TIDY], 2);
  const took = performance.now() - started;
  // Loro may cut one large commit into several changes; every one carries the migration's message.
  const added = [...loroOf(document).getAllChanges().values()].flat().slice(changes);
  assert(
    added.length >= 1 && added.every((change) => change.message === `${MIGRATION_MESSAGE}:1->2`),
  );
  assertFasterThan(
    took,
    5_000,
    `10,000 blocks took ${took.toFixed(0)} ms (the budget is in benchmarks)`,
  );
  assertEquals(recordOf(recordOf(rootsOfDocument(document)["blocks"])["b9999"])["color"], "red");
});

Deno.test("runner: oversized values are left as the step finds them, never copied whole", () => {
  const huge = "x".repeat(5_000_000);
  const document = boardOf({
    meta: { kind: "board", schema: 1 },
    blocks: { first: { kind: "sticky", hue: "red", note: huge } },
    connectors: {},
  });
  migrateBoard(document, [TIDY], 2);
  const sticky = recordOf(recordOf(rootsOfDocument(document)["blocks"])["first"]);
  assertEquals(sticky["color"], "red");
  assertEquals(String(sticky["note"]).length, 5_000_000);
});
