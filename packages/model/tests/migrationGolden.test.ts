/**
 * @module
 * The golden-file suite (#1149, ADR-0303): a frozen board for every schema from 1 to the current
 * one, each migrated forward and held to its expected output and to the current shape of a
 * board; the registry is a whole chain; the steps that change data are idempotent; and the suite
 * itself refuses what is broken or hostile, so a bad fixture or a bad step is reported by name.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
import {
  BOARD_DOCUMENT_SHAPE,
  BOARD_MIGRATIONS,
  BOARD_SCHEMA,
  chainProblems,
  checkGolden,
  defineStep,
  documentFromRoots,
  expectedAt,
  GoldenError,
  type GoldenFixture,
  type GoldenJson,
  markCurrent,
  migrateBoard,
  type Migration,
  readGoldenFixture,
  rootsOfDocument,
  stepRepeatProblem,
  VaultTree,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { check } from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";
import { fixtureAt, fixtureName, recordOf } from "./migrationKit.ts";

const FIXTURES: GoldenFixture[] = [];
for (let schema = 1; schema <= BOARD_SCHEMA; schema++) FIXTURES.push(await fixtureAt(schema));

Deno.test("golden: a frozen board exists for every schema, named and numbered alike", async () => {
  assertEquals(FIXTURES.length, BOARD_SCHEMA);
  const names: string[] = [];
  for await (const entry of Deno.readDir(new URL("./fixtures/boards/", import.meta.url))) {
    names.push(entry.name);
  }
  assertEquals(names.sort(), FIXTURES.map((fixture) => fixtureName(fixture.schema)));
  for (const fixture of FIXTURES) {
    const meta = recordOf(fixture.roots["meta"]);
    assertEquals(meta["schema"], fixture.schema, `v${fixture.schema} names its own schema`);
    assertEquals(meta["kind"], "board");
  }
});

for (const fixture of FIXTURES) {
  Deno.test(`golden: schema ${fixture.schema} migrates to the current board, as it always did`, () => {
    assertEquals(checkGolden(fixture, BOARD_MIGRATIONS, BOARD_SCHEMA), []);
  });
}

Deno.test("golden: migrating keeps every block, connector and text a board had", () => {
  for (const fixture of FIXTURES) {
    const after = rootsOfDocument(migrated(fixture));
    for (const root of ["blocks", "connectors"]) {
      const before = recordOf(fixture.roots[root] ?? {});
      const kept = recordOf(after[root] ?? {});
      assertEquals(
        Object.keys(kept).sort(),
        Object.keys(before).sort(),
        `v${fixture.schema} ${root}`,
      );
    }
    const blocks = recordOf(fixture.roots["blocks"] ?? {});
    for (const [id, block] of Object.entries(blocks)) {
      const text = recordOf(block)["text"];
      const wrote = typeof text === "object" && text !== null ? Reflect.get(text, "$text") : null;
      const kept = recordOf(recordOf(after["blocks"])[id])["text"];
      assertEquals(kept, wrote, `v${fixture.schema} ${id}'s text`);
    }
  }
});

/**
 * The fixture as a document migrated to the current schema.
 */
function migrated(fixture: GoldenFixture) {
  const document = documentFromRoots(fixture.roots);
  migrateBoard(document, BOARD_MIGRATIONS, BOARD_SCHEMA);
  return document;
}

Deno.test("golden: every step is idempotent on a board of its own schema", () => {
  for (const step of BOARD_MIGRATIONS) {
    const fixture = FIXTURES[step.from - 1];
    assert(fixture !== undefined, `a fixture for schema ${step.from}`);
    assertEquals(stepRepeatProblem(step, fixture), null);
  }
});

Deno.test("registry: vault format 3 starts the board at schema 1, each step after it chained", () => {
  // Schema 2 marks mind map roots (ADR-0423); schema 3 fills boxes from each block's map (ADR-0454);
  // schema 4 gives a drawing an opacity (ADR-0458); schema 5 adds the checklist formats (ADR-0453);
  // schema 6 repairs boxes an early build saved wrong, from the board's history (ADR-0454);
  // schema 7 has pictures and row files name registry assets (ADR-0486).
  assertEquals(BOARD_SCHEMA, 7);
  assertEquals(BOARD_MIGRATIONS.map((step) => step.from), [1, 2, 3, 4, 5, 6]);
  assertEquals(chainProblems(BOARD_MIGRATIONS, BOARD_SCHEMA), []);
  assert(Object.isFrozen(BOARD_MIGRATIONS), "the registry cannot be changed at run time");
});

Deno.test("registry: a gap, a repeat, a short chain and an extra step are named", () => {
  const step = (from: number): Migration => ({ from, describe: "x", apply: () => {} });
  assertEquals(chainProblems([step(1), step(2), step(3)], 4), []);
  assertEquals(chainProblems([step(1), step(3)], 3).length >= 1, true, "a gap");
  assertEquals(chainProblems([step(1), step(1)], 3).length >= 1, true, "a repeat");
  assert(chainProblems([step(1), step(2)], 4)[0]?.includes("a step is missing"));
  assert(chainProblems([step(1), step(2), step(3)], 3)[0]?.includes("extra"));
  assert(chainProblems([step(2)], 3).length >= 1, "a chain must start at schema 1");
  assertEquals(chainProblems([], 1), []);
  assert(chainProblems([], 2)[0]?.includes("missing"));
  const named = defineStep({
    id: "board002Same",
    from: 1,
    to: 2,
    describe: "d",
    why: "w",
    migrate: () => {},
  });
  assert(chainProblems([named, { ...named, from: 2 }], 3).some((line) => line.includes("twice")));
});

Deno.test("golden: a fixture that does not migrate to its expected output is named", () => {
  const first = FIXTURES[0];
  assert(first !== undefined);
  const wrong: GoldenFixture = { ...first, expected: { ...first.expected, blocks: {} } };
  assertEquals(checkGolden(wrong, BOARD_MIGRATIONS, BOARD_SCHEMA), [
    "v1: the migrated board is not the expected output",
  ]);
});

Deno.test("golden: a result that breaks the current shape of a board is named", () => {
  const first = FIXTURES[0];
  assert(first !== undefined);
  const roots = JSON.parse(JSON.stringify(first.roots));
  roots.blocks.f1.z = "not a key!";
  const bad: GoldenFixture = {
    ...first,
    roots,
    expected: markCurrent(roots),
  };
  const problems = checkGolden(bad, BOARD_MIGRATIONS, BOARD_SCHEMA);
  assert(problems.some((line) => line.includes("board.blocks")), problems.join("; "));
  assertEquals(check(BOARD_DOCUMENT_SHAPE, { meta: { kind: "board", schema: 1 } }).ok, true);
  assertEquals(check(BOARD_DOCUMENT_SHAPE, { meta: { kind: "tree", schema: 1 } }).ok, false);
});

Deno.test("golden: a step that throws on its fixture is reported with the schema", () => {
  const first = FIXTURES[0];
  assert(first !== undefined);
  const broken: Migration = {
    from: 1,
    describe: "throws",
    apply: () => {
      throw new Error("boom");
    },
  };
  const problems = checkGolden(first, [broken], 2);
  assertEquals(problems.length, 1);
  assert(problems[0]?.startsWith("v1:") && problems[0].includes("boom"));
  assert(stepRepeatProblem(broken, first)?.includes("threw"));
});

Deno.test("golden: a step that writes more each time it runs is not idempotent", () => {
  const first = FIXTURES[0];
  assert(first !== undefined);
  let runs = 0;
  const counting: Migration = {
    from: 1,
    describe: "counts",
    apply: (root) => {
      runs += 1;
      root.map("meta").set("runs", runs);
    },
  };
  assert(stepRepeatProblem(counting, first)?.includes("not idempotent"));
  const steady: Migration = {
    from: 1,
    describe: "sets a default",
    apply: (root) => {
      const meta = root.map("meta");
      if (meta.get("flag") === undefined) meta.set("flag", true);
    },
  };
  assertEquals(stepRepeatProblem(steady, first), null);
});

Deno.test("golden: a fixture file is read through a schema, and a bad one is refused by name", () => {
  const first = FIXTURES[0];
  assert(first !== undefined);
  const text = JSON.stringify({ schema: 1, roots: first.roots, expected: first.expected });
  assertEquals(readGoldenFixture(text).schema, 1);
  for (
    const bad of [
      "",
      "{",
      "[]",
      "null",
      "{}",
      '{"schema":0,"roots":{},"expected":{}}',
      '{"schema":1,"roots":[],"expected":{}}',
      '{"schema":1,"roots":{},"expected":3}',
    ]
  ) {
    const error = assertThrows(() => readGoldenFixture(bad), GoldenError);
    assert(error instanceof FormatError, bad);
    assertEquals(error.code, "migration.fixture-malformed");
  }
  // Text that is not JSON keeps what JSON.parse threw as the cause.
  assert(assertThrows(() => readGoldenFixture("{"), GoldenError).cause instanceof SyntaxError);
  assertEquals(expectedAt(first, 9)["meta"], { ...recordOf(first.expected["meta"]), schema: 9 });
});

Deno.test("golden: documentFromRoots refuses prototype names, a non-object root and deep nesting", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of ["__proto__", "constructor", "prototype"]) {
      assertThrows(() => documentFromRoots(JSON.parse(`{"${word}":{}}`)), GoldenError);
      assertThrows(
        () => documentFromRoots(JSON.parse(`{"blocks":{"${word}":{"kind":"sticky"}}}`)),
        GoldenError,
      );
      assertThrows(
        () => documentFromRoots(JSON.parse(`{"blocks":{"a":{"${word}":1}}}`)),
        GoldenError,
      );
    }
    assertThrows(() => documentFromRoots({ blocks: 3 }), GoldenError, "not an object");
    let nested: GoldenJson = { $value: 1 };
    for (let depth = 0; depth < 40; depth++) nested = { $map: { inner: nested } };
    assertThrows(() => documentFromRoots({ blocks: { a: { x: nested } } }), GoldenError, "deeper");
  });
  for (const word of PROTOTYPE_WORDS) {
    const document = documentFromRoots({ blocks: { [`id${word.length}`]: { kind: word } } });
    assert(document.changeCount() >= 1);
  }
});

Deno.test("golden: a movable tree is built from nested nodes and read back without Loro's ids", () => {
  const tree: GoldenJson = {
    $tree: [
      {
        data: { kind: "project", name: "Trip" },
        children: [
          { data: { kind: "board", name: "Plan", star: true }, children: [] },
          { data: { kind: "board", name: "Notes" } },
        ],
      },
      { data: { kind: "board", name: "Loose" }, children: [] },
    ],
  };
  const document = documentFromRoots({ tree, meta: { schema: 4 } });
  // Read back with every node's children, in order, and nothing Loro made up.
  const roots = rootsOfDocument(document);
  assertEquals(roots["meta"], { schema: 4 });
  assertEquals(roots["tree"], {
    $tree: [
      {
        data: { kind: "project", name: "Trip" },
        children: [
          { data: { kind: "board", name: "Plan", star: true }, children: [] },
          { data: { kind: "board", name: "Notes" }, children: [] },
        ],
      },
      { data: { kind: "board", name: "Loose" }, children: [] },
    ],
  });
  // Built twice, it reads the same, though the nodes' ids differ.
  assertEquals(rootsOfDocument(documentFromRoots({ tree }))["tree"], roots["tree"]);
  // The built tree is a real tree: the vault reads its entries.
  const entries = new VaultTree(document).entries();
  assertEquals(entries.map((entry) => [entry.kind, entry.name]), [
    ["project", "Trip"],
    ["board", "Plan"],
    ["board", "Notes"],
    ["board", "Loose"],
  ]);
});

Deno.test("golden: a movable tree that is malformed, hostile or too deep is refused by name", () => {
  const refused = (tree: GoldenJson, message: string) =>
    assertThrows(() => documentFromRoots({ tree }), GoldenError, message);
  refused({ $tree: "nodes" }, "not a list");
  refused({ $tree: [3] }, "not a node with data");
  refused({ $tree: [{ children: [] }] }, "not a node with data");
  refused({ $tree: [{ data: "x" }] }, "not a node with data");
  refused({ $tree: [{ data: {}, children: "x" }] }, "children is not a list");
  for (const word of ["__proto__", "constructor", "prototype"]) {
    refused(JSON.parse(`{"$tree":[{"data":{"${word}":1}}]}`), word);
  }
  let deep: GoldenJson = [];
  for (let depth = 0; depth < 40; depth++) deep = [{ data: { kind: "project" }, children: deep }];
  refused({ $tree: deep }, "deeper");
  // A tree root is a root like any other: it cannot be named after what every object inherits.
  assertThrows(() => documentFromRoots(JSON.parse('{"__proto__":{"$tree":[]}}')), GoldenError);
});

Deno.test("golden: text, plain values and nested maps keep the form a fixture gives them", () => {
  // One block that holds each form a fixture can give: text, a plain list, a plain object and a
  // nested map.
  const labels: GoldenJson = { $map: { l1: { $map: { text: "t" } } } };
  const image: GoldenJson = { $value: { asset: "x", width: 1 } };
  const block: GoldenJson = { text: { $text: "hello" }, points: [1, 2, 3], image, labels };
  const document = documentFromRoots({ blocks: { first: block } });
  const stored = loroOf(document).getMap("blocks").get("first");
  assert(stored instanceof LoroMap);
  assertEquals(stored.get("points"), [1, 2, 3]);
  assertEquals(stored.get("image"), { asset: "x", width: 1 });
  assert(stored.get("labels") instanceof LoroMap);
  const plain = {
    text: "hello",
    points: [1, 2, 3],
    image: { asset: "x", width: 1 },
    labels: { l1: { text: "t" } },
  };
  assertEquals(rootsOfDocument(document), { blocks: { first: plain } });
});
