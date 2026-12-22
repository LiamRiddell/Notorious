import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import {
  BOARD_MIGRATIONS,
  BOARD_SCHEMA,
  defineStep,
  FAMILIES,
  type Migration,
} from "@notorious/model";
import {
  checkMigrations,
  DERIVED_CONSTANTS,
  familyProblems,
  fileProblems,
  handWrittenVersions,
  pageProblems,
  readFixtures,
  updateGolden,
  withSortedKeys,
} from "../migrationCheck.ts";
import { PLACEHOLDER } from "../migrationTemplates.ts";
import { readOptionalText } from "../optionalPage.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

Deno.test("migration:check: the repository passes its own gate", async () => {
  assertEquals(await checkMigrations(ROOT), []);
});

Deno.test("migration:check: a format constant written by hand, or derived wrongly, is named", () => {
  // Step 1: a derived constant passes; a number, a typed number, a missing one and a wrong source fail.
  assertEquals(
    handWrittenVersions("export const BOARD_SCHEMA = FORMAT_VERSIONS.boardSchema;", "BOARD_SCHEMA"),
    [],
  );
  assertEquals(handWrittenVersions("export const BOARD_SCHEMA = 40;", "BOARD_SCHEMA").length, 1);
  assertEquals(
    handWrittenVersions("export const BOARD_SCHEMA: number = 41;", "BOARD_SCHEMA").length,
    1,
  );
  assertEquals(handWrittenVersions("", "BOARD_SCHEMA").length, 1, "a constant that is gone");
  assertEquals(
    handWrittenVersions("export const BOARD_SCHEMA = other.thing;", "BOARD_SCHEMA").length,
    1,
  );
  // Step 2: the gate watches every family's constant and the four other formats.
  assertEquals(DERIVED_CONSTANTS.map(([, name]) => name), [
    "BOARD_SCHEMA",
    "TREE_SCHEMA",
    "THREAD_INDEX_SCHEMA",
    "THREAD_MESSAGES_SCHEMA",
    "FRAGMENT_VERSION",
    "COLLABORATION_PROTOCOL_VERSION",
    "ARCHIVE_FORMAT",
    "VAULT_FORMAT_VERSION",
  ]);
});

Deno.test("migration:check: vault-format.md must say the current schema in both places", () => {
  const good = "records its schema (now 40) ... this board uses schema 41, made by a newer " +
    "Notorious; this version reads up to 40";
  assertEquals(pageProblems(good, 40), []);
  assertEquals(pageProblems(good, 41).length, 2);
  assertEquals(pageProblems("", 40).length, 2);
  // The tree's own refusal sentence does not stand for the board's.
  const tree = "records its schema (now 40) ... tree uses schema 41, made by a newer Notorious; " +
    "this version reads up to 40";
  assertEquals(pageProblems(tree, 40).length, 1);
});

/**
 * A folder holding a step's file and test, and whatever else `extra` adds.
 */
async function withTree(
  files: Record<string, string>,
  run: (root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-check-" });
  try {
    for (const [path, content] of Object.entries(files)) {
      await Deno.mkdir(join(root, path, ".."), { recursive: true });
      await Deno.writeTextFile(join(root, path), content);
    }
    await run(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

const STEPS = "packages/model/src/migrations/steps";
const TESTS = "packages/model/tests/migrations";

/**
 * A registered step with the id the tests below give files to.
 */
function registered(why = "an older build would drop the field"): Migration {
  return defineStep({
    id: "board041Foo",
    from: 40,
    to: 41,
    describe: "d",
    why,
    migrate: () => {},
  });
}

Deno.test("migration:check: a step needs its file and its test, and a file needs its entry", async () => {
  await withTree({}, async (root) => {
    const problems = await fileProblems(root, [registered()]);
    assertEquals(problems, [
      "board041Foo is registered but has no file in steps/",
      "board041Foo has no test in tests/migrations/",
    ]);
  });
  await withTree({
    [`${STEPS}/board041Foo.ts`]: "export default 1;",
    [`${TESTS}/board041Foo.test.ts`]: "// test",
  }, async (root) => {
    assertEquals(await fileProblems(root, [registered()]), []);
  });
  await withTree({
    [`${STEPS}/board041Stray.ts`]: "export default 1;",
    [`${TESTS}/board041Stray.test.ts`]: "// test",
  }, async (root) => {
    assertEquals(await fileProblems(root, []), [
      "steps/board041Stray.ts is not registered in registry.ts",
    ]);
  });
});

Deno.test("migration:check: the template's placeholder, in the why, the step or the test, fails the gate", async () => {
  await withTree({
    [`${STEPS}/board041Foo.ts`]: `// ${PLACEHOLDER}`,
    [`${TESTS}/board041Foo.test.ts`]: `// ${PLACEHOLDER}`,
  }, async (root) => {
    const problems = await fileProblems(root, [registered(`${PLACEHOLDER}: say why`)]);
    assertEquals(problems.length, 3);
    assert(problems.some((line) => line.includes("template's why")));
    assert(problems.some((line) => line.includes("(step)")));
    assert(problems.some((line) => line.includes("(test)")));
  });
});

Deno.test("migration:check: fixtures must exist for every schema, be numbered alike, and none extra", async () => {
  const fixture = (schema: number) =>
    JSON.stringify({
      schema,
      origin: { kind: "hand-built" },
      roots: { meta: { kind: "board", schema } },
      expected: {},
    });
  const folder = "packages/model/tests/fixtures/boards";
  await withTree({
    [`${folder}/v001.json`]: fixture(1),
    [`${folder}/v002.json`]: fixture(7),
    [`${folder}/v004.json`]: "{",
    [`${folder}/v009.json`]: fixture(9),
  }, async (root) => {
    const { fixtures, problems } = await readFixtures(root, 4);
    assertEquals(fixtures.map((each) => each.schema), [1, 7]);
    assertEquals(problems.length, 4);
    assert(problems.some((line) => line.includes("v002.json says it is schema 7")));
    assert(problems.some((line) => line.includes("v003.json is missing")));
    assert(problems.some((line) => line.includes("v004.json cannot be read")));
    assert(problems.some((line) => line.includes("v009.json is for a schema this build lacks")));
  });
});

Deno.test("migration:check: rewriting the expected output of an unchanged registry changes nothing, for every family", async () => {
  const files: Record<string, string> = {};
  let total = 0;
  for (const entry of FAMILIES) {
    const folder = `packages/model/tests/fixtures/${entry.fixtures}`;
    for (let schema = 1; schema <= entry.current; schema++) {
      const name = `v${String(schema).padStart(3, "0")}.json`;
      files[`${folder}/${name}`] = await Deno.readTextFile(join(ROOT, folder, name));
      total++;
    }
  }
  await withTree(files, async (root) => {
    assertEquals(await updateGolden(root), total);
    for (const [path, content] of Object.entries(files)) {
      assertEquals(await Deno.readTextFile(join(root, path)), content, `${path} is unchanged`);
    }
  });
  assertEquals(BOARD_MIGRATIONS.length, BOARD_SCHEMA - 1);
});

Deno.test("migration:check: each family owns the files that start with its name and three digits", async () => {
  await withTree({
    [`${STEPS}/tree005Stray.ts`]: "export default 1;",
    [`${TESTS}/tree005Stray.test.ts`]: "// test",
    [`${STEPS}/board041Foo.ts`]: "export default 1;",
    [`${TESTS}/board041Foo.test.ts`]: "// test",
    [`${STEPS}/threadIndex004Stray.ts`]: `// ${PLACEHOLDER}`,
  }, async (root) => {
    assertEquals(await fileProblems(root, [registered()], "board"), []);
    assertEquals(await fileProblems(root, [], "tree"), [
      "steps/tree005Stray.ts is not registered in treeRegistry.ts",
    ]);
    const thread = await fileProblems(root, [], "threadIndex");
    assertEquals(thread.length, 2);
    assert(thread.some((line) => line.includes("threadIndexRegistry.ts")));
    assertEquals(await fileProblems(root, [], "threadMessages"), []);
  });
});

const VAULT_FORMAT_PAGE = await readOptionalText(join(ROOT, "docs/architecture/vault-format.md"));

Deno.test({
  name: "migration:check: vault-format.md must say each family's current schema",
  ignore: VAULT_FORMAT_PAGE === null,
  fn: () => {
    const page = VAULT_FORMAT_PAGE ?? "";
    for (const entry of FAMILIES) {
      assertEquals(pageProblems(page, entry.current, entry.name), [], entry.name);
      assert(pageProblems(page, entry.current + 1, entry.name).length > 0, entry.name);
      assert(pageProblems("", entry.current, entry.name).length > 0, entry.name);
    }
  },
});

Deno.test("migration:check: a family whose fixture is wrong, missing or stale is named with its label", async () => {
  const tree = FAMILIES.find((entry) => entry.name === "tree");
  assert(tree !== undefined);
  const folder = "packages/model/tests/fixtures/trees";
  const files: Record<string, string> = {};
  for (let schema = 1; schema <= tree.current; schema++) {
    const name = `v${String(schema).padStart(3, "0")}.json`;
    files[`${folder}/${name}`] = await Deno.readTextFile(join(ROOT, folder, name));
  }
  // The tree's registered step and its test are files of the family too.
  for (const step of tree.steps) {
    const id = step.id ?? "";
    files[`${STEPS}/${id}.ts`] = await Deno.readTextFile(join(ROOT, STEPS, `${id}.ts`));
    files[`${TESTS}/${id}.test.ts`] = await Deno.readTextFile(join(ROOT, TESTS, `${id}.test.ts`));
  }
  await withTree(files, async (root) => {
    assertEquals(await familyProblems(root, tree, VAULT_FORMAT_PAGE), []);
  });
  // A stale expected output and a fixture for a schema the build lacks.
  const stale = JSON.parse(files[`${folder}/v001.json`] ?? "{}");
  stale.expected = { settings: {} };
  const broken: Record<string, string> = {
    ...files,
    [`${folder}/v001.json`]: JSON.stringify(stale),
    [`${folder}/v009.json`]: files[`${folder}/v001.json`] ?? "",
  };
  await withTree(broken, async (root) => {
    const problems = await familyProblems(root, tree, VAULT_FORMAT_PAGE);
    assert(problems.every((line) => line.startsWith("vault tree: ")), problems.join("; "));
    assert(problems.some((line) => line.includes("v1: the migrated board is not the expected")));
    assert(problems.some((line) => line.includes("v009.json is for a schema this build lacks")));
  });
  // A missing fixture.
  const missing: Record<string, string> = { ...files };
  delete missing[`${folder}/v001.json`];
  await withTree(missing, async (root) => {
    const problems = await familyProblems(root, tree, VAULT_FORMAT_PAGE);
    assert(problems.some((line) => line.includes("v001.json is missing")), problems.join("; "));
  });
});

Deno.test("migration:check: a fixture must say if it was generated or hand-built, and a bad origin is refused", async () => {
  // Step 1: a fixture with no origin is named; Step 2: good origins pass; Step 3: bad ones are refused.
  const folder = "packages/model/tests/fixtures/boards";
  const board = (origin: unknown) =>
    JSON.stringify({
      schema: 1,
      origin,
      roots: { meta: { kind: "board", schema: 1 } },
      expected: {},
    });
  const unsaid = JSON.stringify({
    schema: 1,
    roots: { meta: { kind: "board", schema: 1 } },
    expected: {},
  });
  await withTree({ [`${folder}/v001.json`]: unsaid }, async (root) => {
    const { problems } = await readFixtures(root, 1);
    assertEquals(problems, [
      "fixture v001.json does not say whether it was generated or hand-built (origin)",
    ]);
  });
  const sha = "4680951aaeeddf62675ef654dcd0b9a6a59f08ab";
  for (const good of [{ kind: "hand-built" }, { kind: "generated", commit: sha }]) {
    await withTree({ [`${folder}/v001.json`]: board(good) }, async (root) => {
      assertEquals((await readFixtures(root, 1)).problems, []);
    });
  }
  const hostile = [
    { kind: "generated" },
    { kind: "hand-built", commit: sha },
    { kind: "generated", commit: "not a sha" },
    { kind: "generated", commit: "4680951a".repeat(6) },
    { kind: "__proto__" },
    { kind: "generated", commit: "<script>alert(1)</script>" },
    "generated",
    null,
  ];
  for (const origin of hostile) {
    await withTree({ [`${folder}/v001.json`]: board(origin) }, async (root) => {
      const { fixtures, problems } = await readFixtures(root, 1);
      assertEquals(fixtures, [], JSON.stringify(origin));
      assert(problems[0]?.includes("cannot be read"), JSON.stringify(origin));
    });
  }
});

Deno.test("migration:check: the expected output is written with its keys in sorted order, whatever order it arrives in", () => {
  const sorted = withSortedKeys(
    JSON.parse('{"b":1,"a":{"d":[{"z":1,"y":2}],"c":null},"__proto__":3}'),
  );
  assertEquals(JSON.stringify(sorted), '{"__proto__":3,"a":{"c":null,"d":[{"y":2,"z":1}]},"b":1}');
  assertEquals(withSortedKeys(5), 5);
  assertEquals(withSortedKeys(null), null);
  assertEquals(withSortedKeys([]), []);
  assertEquals(
    JSON.stringify(withSortedKeys({ b: 1, a: 2 })),
    JSON.stringify(withSortedKeys({ a: 2, b: 1 })),
  );
});
