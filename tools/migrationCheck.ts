/**
 * @module
 * `deno task migration:check`, a gate in `deno task verify` (#1149, ADR-0303, ADR-0305). It fails
 * when:
 *
 * - a format version is written by hand instead of derived from `FORMAT_VERSIONS`;
 * - a schema (the board's, the vault tree's, the thread index's or a thread's) changed without a
 *   step, or a step has no schema (a gap, a repeat, a chain that does not reach the schema this
 *   build writes);
 * - a registered step has no file, a file under `steps/` is not registered, a step has no test,
 *   or a step or test still carries the template's placeholder;
 * - a frozen fixture is missing for a schema, or does not migrate to its expected output and the
 *   current shape of its document;
 * - a step is not idempotent on a document of its own schema;
 * - `docs/architecture/vault-format.md` quotes a schema other than the current one.
 *
 * Every family in `FAMILIES` (`@notorious/model`) is held to the same checks.
 *
 * `--update-golden` rewrites each fixture's expected output with what the registry now produces,
 * for a step that changes data on purpose; review the diff before committing it.
 */
// The plugin packages' model parts join first, as in every process that reads a board, so a fixture
// holding a plugin's kind (a sticky, a frame, a shape) migrates as the app reads it (ADR-0368,
// ADR-0384).
import "../apps/desktop/plugins/modelJoin.ts";
import { join } from "@std/path";
import {
  chainProblems,
  checkGolden,
  documentFromRoots,
  FAMILIES,
  type FamilyEntry,
  type FamilyName,
  type GoldenFixture,
  markCurrent,
  type Migration,
  originProblem,
  readGoldenFixture,
  rootsOfDocument,
  stepRepeatProblem,
} from "@notorious/model";
import { FORMAT_VERSIONS } from "@notorious/protocol";
import { printError, printLine } from "./terminal.ts";
import { PLACEHOLDER } from "./migrationTemplates.ts";
import { filesOf } from "./migrationFamilies.ts";
import { readOptionalText } from "./optionalPage.ts";

/**
 * Where things live, relative to the repository root.
 */
const STEPS = "packages/model/src/migrations/steps";
const TESTS = "packages/model/tests/migrations";
const FIXTURES = "packages/model/tests/fixtures";

/**
 * The files that must derive their version from `FORMAT_VERSIONS`, and the constant each holds.
 */
export const DERIVED_CONSTANTS: ReadonlyArray<readonly [string, string]> = [
  ["packages/model/src/schema.ts", "BOARD_SCHEMA"],
  ["packages/model/src/tree.ts", "TREE_SCHEMA"],
  ["packages/model/src/threadIndex.ts", "THREAD_INDEX_SCHEMA"],
  ["packages/model/src/threadMessages.ts", "THREAD_MESSAGES_SCHEMA"],
  ["packages/model/src/fragment.ts", "FRAGMENT_VERSION"],
  ["packages/protocol/src/collaboration.ts", "COLLABORATION_PROTOCOL_VERSION"],
  ["packages/vault/src/archive.ts", "ARCHIVE_FORMAT"],
  ["packages/vault/src/vault.ts", "VAULT_FORMAT_VERSION"],
];

/**
 * Lists the format constants in `source` that are written as a number instead of derived.
 */
export function handWrittenVersions(source: string, constant: string): string[] {
  const literal = new RegExp(`export const ${constant}(?:: number)? = \\d`);
  const derived = new RegExp(`export const ${constant} = FORMAT_VERSIONS\\.\\w+;`);
  if (literal.test(source)) return [`${constant} is a number written by hand`];
  if (!derived.test(source)) return [`${constant} must be FORMAT_VERSIONS.<name>`];
  return [];
}

/**
 * Lists what vault-format.md fails to say about the current schema of family `name`.
 */
export function pageProblems(page: string, schema: number, name: FamilyName = "board"): string[] {
  return filesOf(name).phrases(schema).filter((phrase) => !page.includes(phrase)).map((phrase) =>
    `vault-format.md does not say "${phrase}"`
  );
}

/**
 * The file names in a folder, or none when it does not exist.
 */
async function names(path: string): Promise<string[]> {
  const found: string[] = [];
  try {
    for await (const entry of Deno.readDir(path)) if (entry.isFile) found.push(entry.name);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return found.sort();
}

/**
 * The file name of a family's registry, for a message.
 */
function registryName(family: FamilyName): string {
  return filesOf(family).registry.split("/").pop() ?? "registry.ts";
}

/**
 * The stems of the files in `folder` that belong to `family` (their names start with the family
 * and three digits), with `suffix` removed.
 */
async function ownStems(folder: string, suffix: RegExp, family: FamilyName): Promise<Set<string>> {
  const own = new RegExp(`^${family}\\d{3}`);
  const stems = (await names(folder)).map((name) => name.replace(suffix, ""));
  return new Set(stems.filter((stem) => own.test(stem)));
}

/**
 * Lists what is wrong between the registered steps of `family` and the files beside them.
 */
export async function fileProblems(
  root: string,
  steps: readonly Migration[],
  family: FamilyName = "board",
): Promise<string[]> {
  const problems: string[] = [];
  // Step 1: every registered step has its file and its test, and says why.
  const registered = steps.filter((step) => step.kind === "step");
  const onDisk = await ownStems(join(root, STEPS), /\.ts$/, family);
  const tests = await ownStems(join(root, TESTS), /\.test\.ts$/, family);
  for (const step of registered) {
    if (step.id === undefined) continue;
    if (!onDisk.has(step.id)) problems.push(`${step.id} is registered but has no file in steps/`);
    if (!tests.has(step.id)) problems.push(`${step.id} has no test in tests/migrations/`);
    if (step.why?.includes(PLACEHOLDER)) problems.push(`${step.id} still has the template's why`);
  }
  const ids = new Set(registered.map((step) => step.id));
  for (const name of onDisk) {
    if (!ids.has(name)) {
      problems.push(`steps/${name}.ts is not registered in ${registryName(family)}`);
    }
  }
  for (const [kind, folder, list] of [["step", STEPS, onDisk], ["test", TESTS, tests]] as const) {
    for (const name of list) {
      const path = join(root, folder, kind === "step" ? `${name}.ts` : `${name}.test.ts`);
      if ((await Deno.readTextFile(path)).includes(PLACEHOLDER)) {
        problems.push(`${name} (${kind}) still has a ${PLACEHOLDER} placeholder`);
      }
    }
  }
  return problems;
}

/**
 * Reads the fixtures `v001.json` up to the current schema from `folder`, and lists the ones that
 * are missing, misnumbered or extra.
 */
export async function readFixtures(
  root: string,
  current: number,
  folder = "boards",
): Promise<{ fixtures: GoldenFixture[]; problems: string[] }> {
  const problems: string[] = [];
  const fixtures: GoldenFixture[] = [];
  const present = new Set(await names(join(root, FIXTURES, folder)));
  for (let schema = 1; schema <= current; schema++) {
    const name = `v${String(schema).padStart(3, "0")}.json`;
    present.delete(name);
    try {
      const text = await Deno.readTextFile(join(root, FIXTURES, folder, name));
      const fixture = readGoldenFixture(text);
      if (fixture.schema !== schema) problems.push(`${name} says it is schema ${fixture.schema}`);
      const unsaid = originProblem(name, fixture);
      if (unsaid !== null) problems.push(unsaid);
      fixtures.push(fixture);
    } catch (error) {
      const reason = error instanceof Deno.errors.NotFound ? "is missing" : "cannot be read";
      problems.push(
        `fixture ${name} ${reason}${error instanceof TypeError ? `: ${error.message}` : ""}`,
      );
    }
  }
  for (const extra of present) problems.push(`fixture ${extra} is for a schema this build lacks`);
  return { fixtures, problems };
}

/**
 * Every problem the gate finds in one family: its chain, files, fixtures, idempotence and the
 * page text that quotes its schema.
 */
export async function familyProblems(
  root: string,
  entry: FamilyEntry,
  page: string | null,
): Promise<string[]> {
  const { name, steps, current } = entry;
  const prefix = name === "board" ? "" : `${entry.label}: `;
  const problems: string[] = [];
  problems.push(...chainProblems(steps, current));
  problems.push(...await fileProblems(root, steps, name));
  const { fixtures, problems: fixtureIssues } = await readFixtures(root, current, entry.fixtures);
  problems.push(...fixtureIssues);
  for (const fixture of fixtures) {
    problems.push(...checkGolden(fixture, steps, current, entry.golden));
  }
  for (const step of steps) {
    const fixture = fixtures.find((each) => each.schema === step.from);
    const problem = fixture === undefined ? null : stepRepeatProblem(step, fixture);
    if (problem !== null) problems.push(problem);
  }
  // The version text is checked where the page exists; the public tree has no architecture pages.
  if (page !== null) problems.push(...pageProblems(page, current, name));
  return problems.map((line) => prefix + line);
}

/**
 * Every problem the gate finds in the repository at `root`.
 */
export async function checkMigrations(root: string): Promise<string[]> {
  const problems: string[] = [];
  for (const [path, constant] of DERIVED_CONSTANTS) {
    const source = await Deno.readTextFile(join(root, path));
    problems.push(...handWrittenVersions(source, constant).map((line) => `${path}: ${line}`));
  }
  const page = await readOptionalText(join(root, "docs/architecture/vault-format.md"));
  for (const entry of FAMILIES) {
    if (entry.current !== FORMAT_VERSIONS[entry.versionKey]) {
      problems.push(`${entry.label} schema drifted from FORMAT_VERSIONS.${entry.versionKey}`);
    }
    problems.push(...await familyProblems(root, entry, page));
  }
  return problems;
}

/**
 * The same JSON with every object's keys in sorted order, so the file written does not depend on
 * the order the CRDT library lists a document's roots in, which differs between machines.
 */
export function withSortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withSortedKeys);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, each]) => [key, withSortedKeys(each)]),
  );
}

/**
 * Rewrites every fixture's expected output with what the registry produces now, for every
 * family. Answers how many fixtures it rewrote.
 */
export async function updateGolden(root: string): Promise<number> {
  let written = 0;
  for (const entry of FAMILIES) {
    const { fixtures } = await readFixtures(root, entry.current, entry.fixtures);
    for (const fixture of fixtures) {
      const document = documentFromRoots(fixture.roots);
      entry.golden.migrate(document, entry.steps, entry.current);
      const expected = withSortedKeys(markCurrent(rootsOfDocument(document)));
      const name = `v${String(fixture.schema).padStart(3, "0")}.json`;
      const text = JSON.stringify(
        { schema: fixture.schema, origin: fixture.origin, roots: fixture.roots, expected },
        null,
        2,
      );
      await Deno.writeTextFile(join(root, FIXTURES, entry.fixtures, name), text + "\n");
      written++;
    }
  }
  return written;
}

if (import.meta.main) {
  if (Deno.args.includes("--update-golden")) {
    printLine(
      `Migrations: rewrote the expected output of ${await updateGolden(Deno.cwd())} fixtures.`,
    );
  } else {
    const problems = await checkMigrations(Deno.cwd());
    if (problems.length > 0) {
      printError(`Migrations: ${problems.length} problem(s)\n${problems.join("\n")}`);
      Deno.exit(1);
    }
    const summary = FAMILIES.map((entry) => `${entry.label} ${entry.current}`).join(", ");
    const steps = FAMILIES.reduce((total, entry) => total + entry.steps.length, 0);
    printLine(
      `Migrations: schemas ${summary}; ${steps} steps, every one chained, proved on a frozen document and idempotent.`,
    );
  }
}
