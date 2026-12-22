import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { FORMAT_VERSIONS } from "@notorious/protocol";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  bumpVaultFormat,
  bumpVersion,
  nextFixture,
  nextSteps,
  parseArguments,
  PATHS,
  planScaffold,
  readSources,
  register,
  ScaffoldError,
  stepName,
  writePlan,
} from "../migrationNew.ts";
import { PLACEHOLDER, stepFileText, stepTestText } from "../migrationTemplates.ts";
import { readOptionalText } from "../optionalPage.ts";

const VAULT_FORMAT_PAGE = await readOptionalText(
  new URL("../../docs/architecture/vault-format.md", import.meta.url),
);
const ROOT = fromFileUrl(new URL("../../", import.meta.url));

Deno.test("migration:new: the description and flags are read, and anything else is refused", () => {
  // Ordinary input first, then every way a command line can be wrong.
  const plain = parseArguments(["add a priority to blocks"]);
  assertEquals(plain, {
    description: "add a priority to blocks",
    family: "board",
    fragment: false,
    protocol: false,
    archive: false,
    dryRun: false,
  });
  const all = parseArguments([
    "add",
    "a",
    "priority",
    "--fragment",
    "--protocol",
    "--archive",
    "--dry-run",
  ]);
  assertEquals([all.description, all.fragment, all.protocol, all.archive, all.dryRun], [
    "add a priority",
    true,
    true,
    true,
    true,
  ]);
  for (const bad of [[], [""], ["  "], ["ab"], ["x".repeat(201)]]) {
    assertThrows(() => parseArguments(bad), ScaffoldError);
  }
  assertThrows(() => parseArguments(["a change", "--force"]), ScaffoldError, "--force");
});

Deno.test("migration:new: --for names the family, and anything but a family is refused", () => {
  for (const family of ["board", "tree", "threadIndex", "threadMessages"] as const) {
    assertEquals(parseArguments(["--for", family, "a change"]).family, family);
    assertEquals(parseArguments(["a change", `--for=${family}`]).family, family);
  }
  // The family's name is not part of the description.
  assertEquals(parseArguments(["a", "change", "--for", "tree"]).description, "a change");
  for (const word of ["", "thread", "Tree", "vault", ...PROTOTYPE_WORDS]) {
    assertThrows(() => parseArguments(["a change", `--for=${word}`]), ScaffoldError, "--for takes");
  }
  assertThrows(() => parseArguments(["a change", "--for"]), ScaffoldError, "--for takes");
});

Deno.test("migration:new: a step's name is the first words as letters and digits, or a refusal", async () => {
  assertEquals(stepName("add a priority to blocks"), "AddAPriorityToBlocks");
  assertEquals(stepName("Rename hue -> color (#12)!"), "RenameHueColor12");
  assertEquals(stepName("one two three four five six"), "OneTwoThreeFourFive");
  assert(stepName("w".repeat(500)).length <= 60);
  for (const bad of ["12 things", "-- --", "日本語の変更", "   ", "..."]) {
    assertThrows(() => stepName(bad), ScaffoldError);
  }
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      try {
        assert(/^[A-Z][A-Za-z0-9]*$/.test(stepName(`rename ${word}`)));
      } catch (error) {
        assert(error instanceof ScaffoldError);
      }
    }
  });
});

Deno.test("migration:new: a version is raised on its own line, once, or the file is refused", () => {
  const file = "  boardSchema: 40,\n  fragment: 27,\n";
  assertEquals(bumpVersion(file, "boardSchema", 40, 41), "  boardSchema: 41,\n  fragment: 27,\n");
  assertThrows(() => bumpVersion(file, "boardSchema", 39, 40), ScaffoldError, "exactly once");
  assertThrows(() => bumpVersion(file + file, "fragment", 27, 28), ScaffoldError, "exactly once");
  assertThrows(() => bumpVersion("", "archive", 4, 5), ScaffoldError);
});

Deno.test("migration:new: vault-format.md is brought to the new numbers or the scaffold stops", () => {
  const page =
    'A board records its schema (now 40) in its own data; "this board uses schema 41, made by a' +
    ' newer Notorious; this version reads up to 40"; "this vault tree uses schema 2, made by a' +
    ' newer Notorious; this version reads up to 1". {"version": 27, "origin"} and to 27 for link' +
    " views (#182), as the schema steps above record.";
  const next = bumpVaultFormat(
    page,
    { from: 40, to: 41 },
    { from: 27, to: 28 },
    "Priority On Blocks",
  );
  assert(
    next.includes("(now 41)") &&
      next.includes("board uses schema 42, made by a newer Notorious; this version reads up to 41"),
  );
  // The tree's sentence is the tree's: a board step never changes it.
  assert(
    next.includes("tree uses schema 2, made by a newer Notorious; this version reads up to 1"),
  );
  assert(next.includes('"version": 28,'));
  assert(next.includes("and to 28 for priority on blocks, as the schema steps above record"));
  const noFragment = bumpVaultFormat(page, { from: 40, to: 41 }, null, "x");
  assert(noFragment.includes('"version": 27,'));
  assertThrows(
    () => bumpVaultFormat("nothing here", { from: 40, to: 41 }, null, "x"),
    ScaffoldError,
  );
});

Deno.test("migration:new: the registry gets the import and the entry above its markers", () => {
  const text =
    'import a from "a";\n// migration:imports (x)\nconst steps = [\n  // migration:steps (y)\n];\n';
  const next = register(text, "board041Foo");
  assert(next.includes('import board041Foo from "./steps/board041Foo.ts";\n// migration:imports'));
  assert(next.includes("board041Foo,\n  // migration:steps"));
  assertThrows(() => register("no markers", "board041Foo"), ScaffoldError, "markers");
  assertThrows(() => register("// migration:imports only", "board041Foo"), ScaffoldError);
});

Deno.test("migration:new: the new fixture is the old board with the number raised", () => {
  const previous = JSON.stringify({
    schema: 40,
    roots: { meta: { kind: "board", schema: 40 }, blocks: { a: { kind: "note" } } },
    expected: { meta: { kind: "board", schema: "$current" }, blocks: { a: { kind: "note" } } },
  });
  const parsed = JSON.parse(nextFixture(previous, 41));
  assertEquals(parsed.schema, 41);
  assertEquals(parsed.roots.meta, { kind: "board", schema: 41 });
  assertEquals(parsed.expected.meta, { kind: "board", schema: "$current" });
  assertEquals(parsed.roots.blocks, { a: { kind: "note" } });
  for (const bad of ["[]", "null", '{"roots":3}', '{"roots":{}}', '{"roots":{"meta":null}}']) {
    assertThrows(() => nextFixture(bad, 41), ScaffoldError);
  }
  assertThrows(() => nextFixture("{", 41), SyntaxError);
});

Deno.test("migration:new: the plan names six files, the step beside its test and fixture, versions raised", async () => {
  // The plan is made from this repository's own files and writes nothing.
  const sources = await readSources(ROOT);
  const plan = planScaffold(
    { description: "add a priority to blocks", fragment: true, protocol: true, archive: true },
    sources,
  );
  const id = `board${String(FORMAT_VERSIONS.boardSchema + 1).padStart(3, "0")}AddAPriorityToBlocks`;
  assertEquals(plan.map((file) => file.path), [
    `${PATHS.steps}/${id}.ts`,
    `${PATHS.tests}/${id}.test.ts`,
    `${PATHS.fixtures}/v${String(FORMAT_VERSIONS.boardSchema + 1).padStart(3, "0")}.json`,
    PATHS.registry,
    PATHS.versions,
    // The vault format page is brought along where the tree has it; the public tree has none.
    ...(sources.vaultFormat === null ? [] : [PATHS.vaultFormat]),
  ]);
  const versions = plan[4]?.content ?? "";
  for (const name of ["boardSchema", "fragment", "protocol", "archive"] as const) {
    assert(versions.includes(`${name}: ${FORMAT_VERSIONS[name] + 1},`), `${name} raised`);
  }
  assert(versions.includes(`vault: ${FORMAT_VERSIONS.vault},`), "the vault format is left alone");
  assert(plan[3]?.content.includes(`import ${id} from`));
  const only = planScaffold(
    { description: "add a priority to blocks", fragment: false, protocol: false, archive: false },
    sources,
  );
  assert(
    only[4]?.content.includes(`fragment: ${FORMAT_VERSIONS.fragment},`),
    "fragment left alone",
  );
  assert(
    nextSteps({ description: "x", fragment: true, protocol: false, archive: false }, id).some((
      line,
    ) => line.includes("mcp:reference")),
  );
});

Deno.test("migration:new: a step for another family goes to that family's registry, fixtures and version", async () => {
  const cases = [
    ["tree", "treeSchema", "trees", "treeRegistry.ts"],
    ["threadIndex", "threadIndexSchema", "threadIndexes", "threadIndexRegistry.ts"],
    ["threadMessages", "threadMessagesSchema", "threadMessages", "threadMessagesRegistry.ts"],
  ] as const;
  for (const [family, key, folder, registry] of cases) {
    const sources = await readSources(ROOT, family);
    const plan = planScaffold(
      {
        description: "add a weight to colors",
        family,
        fragment: false,
        protocol: false,
        archive: false,
      },
      sources,
    );
    const to = FORMAT_VERSIONS[key] + 1;
    const id = `${family}${String(to).padStart(3, "0")}AddAWeightToColors`;
    assertEquals(plan.map((file) => file.path), [
      `${PATHS.steps}/${id}.ts`,
      `${PATHS.tests}/${id}.test.ts`,
      `${PATHS.fixtureRoot}/${folder}/v${String(to).padStart(3, "0")}.json`,
      `packages/model/src/migrations/${registry}`,
      PATHS.versions,
      ...(sources.vaultFormat === null ? [] : [PATHS.vaultFormat]),
    ]);
    const versions = plan[4]?.content ?? "";
    assert(versions.includes(`${key}: ${to},`), `${key} raised`);
    assert(versions.includes(`boardSchema: ${FORMAT_VERSIONS.boardSchema},`), "board left alone");
    assert(plan[3]?.content.includes(`import ${id} from`));
    assert(plan[0]?.content.includes(`from: ${to - 1},`));
    assert(plan[1]?.content.includes(`fixtureAt(${to - 1}, "${family}")`));
    assert(plan[1]?.content.includes(`assertMigrates(step, roots, "${family}")`));
    // The page is brought to the new schema, and the board's number is kept.
    if (sources.vaultFormat !== null) {
      const page = plan[5]?.content ?? "";
      assert(page !== sources.vaultFormat, "the page is brought to the new schema");
      assert(page.includes(`records its schema (now ${FORMAT_VERSIONS.boardSchema})`));
    }
  }
});

Deno.test({
  name: "migration:new: the vault-format.md swaps of each family change only that family's text",
  ignore: VAULT_FORMAT_PAGE === null,
  fn: () => {
    const page = VAULT_FORMAT_PAGE ?? "";
    const keys = {
      tree: FORMAT_VERSIONS.treeSchema,
      threadIndex: FORMAT_VERSIONS.threadIndexSchema,
      threadMessages: FORMAT_VERSIONS.threadMessagesSchema,
    } as const;
    for (const family of ["tree", "threadIndex", "threadMessages"] as const) {
      const from = keys[family];
      const next = bumpVaultFormat(page, { from, to: from + 1 }, null, "x", family);
      assert(next !== page);
      assert(next.includes(`(now ${FORMAT_VERSIONS.boardSchema})`), "the board's number stays");
      // Raising it back by the same table is the identity.
      assertEquals(bumpVaultFormat(next, { from: from + 1, to: from }, null, "x", family), page);
    }
  },
});

Deno.test("migration:new: the files are written whole or not at all, and never over an existing step", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-scaffold-" });
  try {
    const plan = planScaffold(
      { description: "add a priority to blocks", fragment: false, protocol: false, archive: false },
      await readSources(ROOT),
    );
    await writePlan(folder, plan);
    for (const file of plan) {
      assertEquals(await Deno.readTextFile(join(folder, file.path)), file.content);
    }
    await assertRejects(() => writePlan(folder, plan), ScaffoldError, "already exists");
    const step = plan[0]?.content ?? "";
    assert(step.includes(PLACEHOLDER) && step.includes("defineStep"));
    const test = plan[1]?.content ?? "";
    assert(test.includes(PLACEHOLDER) && test.includes("assertConverges"));
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("migration:new: the templates quote the id and the schemas they start and end at", () => {
  const step = stepFileText("board041Foo", 40, 'say "hi" \\ and `ticks`');
  assert(
    step.includes('id: "board041Foo"') && step.includes("from: 40,") && step.includes("to: 41,"),
  );
  assert(
    step.includes('describe: "say \\"hi\\" \\\\ and `ticks`"'),
    "the description is a string literal",
  );
  const test = stepTestText("board041Foo", 40);
  assert(
    test.includes("fixtureAt(40)") && test.includes("v040.json") && test.includes("step.to, 41"),
  );
});
