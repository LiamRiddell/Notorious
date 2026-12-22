/**
 * @module
 * `deno task migration:new "describe the change"`: adds a schema step (#1149, ADR-0303, ADR-0305)
 * to the board, or with `--for tree`, `--for threadIndex` or `--for threadMessages` to that
 * document family. It writes the step's file, its test from the template, its fixture, registers the step, and
 * raises the format versions in the one file that holds them (`packages/protocol/src/versions.ts`)
 * together with the version text in `docs/architecture/vault-format.md`, so the numbers cannot
 * drift. Everything is planned and checked before the first file is written, so a refusal leaves
 * the tree as it was.
 *
 * Options after the description: `--for <family>` (board, tree, threadIndex or threadMessages;
 * the board when absent), `--fragment`, `--protocol` and `--archive` raise those formats
 * too (a change to what a copy, the wire or an archive piece carries); `--dry-run` prints the
 * plan and writes nothing.
 */
import { join } from "@std/path";
import { FORMAT_VERSIONS } from "@notorious/protocol";
import { FAMILIES, familyEntry, type FamilyName } from "@notorious/model";
import { printError, printLine } from "./terminal.ts";
import { stepFileText, stepTestText } from "./migrationTemplates.ts";
import { filesOf } from "./migrationFamilies.ts";
import { readOptionalText } from "./optionalPage.ts";
import { ArgumentError, fallbackWhenExpected } from "@notorious/validation/errors";

/**
 * What a developer asks for.
 */
export interface ScaffoldOptions {
  readonly description: string;
  /**
   * The document family the step belongs to; the board when absent.
   */
  readonly family?: FamilyName;
  readonly fragment: boolean;
  readonly protocol: boolean;
  readonly archive: boolean;
}

/**
 * A file the scaffold creates or replaces, with its whole new text.
 */
export interface PlannedFile {
  readonly path: string;
  readonly content: string;
}

/**
 * The files the scaffold reads before planning, by repository path.
 */
export interface ScaffoldSources {
  readonly registry: string;
  readonly versions: string;
  /**
   * The version text of the vault format page, or `null` where the public tree has no such page.
   */
  readonly vaultFormat: string | null;
  readonly previousFixture: string;
}

/**
 * Where everything lives, relative to the repository root.
 */
export const PATHS = Object.freeze({
  registry: "packages/model/src/migrations/registry.ts",
  steps: "packages/model/src/migrations/steps",
  tests: "packages/model/tests/migrations",
  fixtures: "packages/model/tests/fixtures/boards",
  fixtureRoot: "packages/model/tests/fixtures",
  versions: "packages/protocol/src/versions.ts",
  vaultFormat: "docs/architecture/vault-format.md",
});

const IMPORTS_MARKER = "// migration:imports";
const STEPS_MARKER = "// migration:steps";

/**
 * Why a request could not be planned.
 */
export class ScaffoldError extends ArgumentError {
  /**
   * Makes the refusal with what was wrong with the request.
   */
  constructor(message: string) {
    super({ message });
    this.name = "ScaffoldError";
  }
}

/**
 * The flags with no value, which `migration:new` knows.
 */
const PLAIN_FLAGS = ["--fragment", "--protocol", "--archive", "--dry-run"];

/**
 * Reads the command line: the description first, then the flags it knows. `--for` takes the
 * family's name as the next word (or `--for=name`).
 */
export function parseArguments(
  args: readonly string[],
): ScaffoldOptions & { family: FamilyName; dryRun: boolean } {
  const flags = new Set<string>();
  const words: string[] = [];
  let family: FamilyName = "board";
  // Step 1: sort the arguments into the family, the plain flags and the description's words.
  for (let at = 0; at < args.length; at++) {
    const argument = args[at] ?? "";
    if (argument === "--for" || argument.startsWith("--for=")) {
      const value = argument === "--for" ? args[++at] : argument.slice("--for=".length);
      const known = FAMILIES.find((entry) => entry.name === value);
      if (known === undefined) {
        const names = FAMILIES.map((entry) => entry.name).join(", ");
        throw new ScaffoldError(`--for takes one of ${names}`);
      }
      family = known.name;
    } else if (argument.startsWith("--")) {
      if (!PLAIN_FLAGS.includes(argument)) {
        throw new ScaffoldError(`${argument} is not an option of migration:new`);
      }
      flags.add(argument);
    } else {
      words.push(argument);
    }
  }
  // Step 2: the description is what is left, and must be readable in release notes.
  const description = words.join(" ").trim();
  if (description.length < 3 || description.length > 200) {
    throw new ScaffoldError('describe the change in 3 to 200 characters: migration:new "..."');
  }
  return {
    description,
    family,
    fragment: flags.has("--fragment"),
    protocol: flags.has("--protocol"),
    archive: flags.has("--archive"),
    dryRun: flags.has("--dry-run"),
  };
}

/**
 * The step's name from its description: the first five words, capitalized and joined, letters and
 * digits only (`add a priority to blocks` becomes `AddAPriorityToBlocks`).
 */
export function stepName(description: string): string {
  const words = description.normalize("NFKD").replace(/[^A-Za-z0-9 ]+/g, " ").split(/\s+/)
    .filter((word) => word !== "").slice(0, 5);
  const name = words.map((word) => word[0]?.toUpperCase() + word.slice(1)).join("");
  if (!/^[A-Z]/.test(name)) {
    throw new ScaffoldError("the description must start with a letter, in English letters");
  }
  return name.slice(0, 60);
}

/**
 * Replaces the one line `name: number,` of the versions file, refusing a file that does not
 * have it exactly once.
 */
export function bumpVersion(text: string, name: string, from: number, to: number): string {
  const line = `  ${name}: ${from},`;
  const first = text.indexOf(line);
  if (first === -1 || text.indexOf(line, first + 1) !== -1) {
    throw new ScaffoldError(`versions.ts must hold the line "${line.trim()}" exactly once`);
  }
  return text.replace(line, `  ${name}: ${to},`);
}

/**
 * Raises the version text in vault-format.md that quotes the schema and the fragment version.
 */
export function bumpVaultFormat(
  text: string,
  schema: { readonly from: number; readonly to: number },
  fragment: { readonly from: number; readonly to: number } | null,
  description: string,
  family: FamilyName = "board",
): string {
  const swaps: Array<[string, string]> = filesOf(family).swaps(schema.from, schema.to);
  if (fragment !== null) {
    swaps.push([`"version": ${fragment.from},`, `"version": ${fragment.to},`]);
    swaps.push([
      `, as the schema steps above record`,
      ` and to ${fragment.to} for ${description.toLowerCase()}, as the schema steps above record`,
    ]);
  }
  let out = text;
  for (const [find, replace] of swaps) {
    if (!out.includes(find)) throw new ScaffoldError(`vault-format.md has no "${find}" to update`);
    out = out.replace(find, replace);
  }
  return out;
}

/**
 * Adds the step to the registry file above its two markers.
 */
export function register(text: string, id: string): string {
  if (!text.includes(IMPORTS_MARKER) || !text.includes(STEPS_MARKER)) {
    throw new ScaffoldError("registry.ts has lost its migration markers");
  }
  return text
    .replace(IMPORTS_MARKER, `import ${id} from "./steps/${id}.ts";\n${IMPORTS_MARKER}`)
    .replace(STEPS_MARKER, `${id},\n  ${STEPS_MARKER}`);
}

/**
 * The fixture for the new schema: the board of the one before, with the number raised. The
 * developer adds what the new schema holds; the older fixtures stay frozen.
 */
export function nextFixture(previous: string, to: number): string {
  const parsed: unknown = JSON.parse(previous);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ScaffoldError("the previous fixture is not an object");
  }
  const roots = Reflect.get(parsed, "roots");
  if (typeof roots !== "object" || roots === null) throw new ScaffoldError("fixture has no roots");
  const meta = Reflect.get(roots, "meta");
  if (typeof meta !== "object" || meta === null) throw new ScaffoldError("fixture has no meta");
  const raised = { ...roots, meta: { ...meta, schema: to } };
  // The newest fixture is migrated by no step, so what it expects is the board as stored, in the
  // plain form `expected` is kept in: the previous fixture's own expected output.
  const expected = Reflect.get(parsed, "expected");
  if (typeof expected !== "object" || expected === null) {
    throw new ScaffoldError("the previous fixture has no expected output");
  }
  // The developer adds the new schema's data by hand, so the fixture says it is hand-built.
  const origin = { kind: "hand-built" };
  return JSON.stringify({ schema: to, origin, roots: raised, expected }, null, 2) + "\n";
}

/**
 * Plans every file the scaffold writes, without writing any. The registry and fixture must
 * already be as a clean tree has them.
 */
export function planScaffold(
  options: ScaffoldOptions,
  sources: ScaffoldSources,
): PlannedFile[] {
  // Step 1: name the step and raise the versions in the one file that holds them.
  const family = options.family ?? "board";
  const entry = familyEntry(family);
  const from = FORMAT_VERSIONS[entry.versionKey];
  const to = from + 1;
  const id = `${family}${String(to).padStart(3, "0")}${stepName(options.description)}`;
  let versions = bumpVersion(sources.versions, entry.versionKey, from, to);
  const bumps = [
    ["fragment", options.fragment],
    ["protocol", options.protocol],
    ["archive", options.archive],
  ] as const;
  for (const [name, wanted] of bumps) {
    if (wanted) {
      versions = bumpVersion(versions, name, FORMAT_VERSIONS[name], FORMAT_VERSIONS[name] + 1);
    }
  }
  const fragment = options.fragment
    ? { from: FORMAT_VERSIONS.fragment, to: FORMAT_VERSIONS.fragment + 1 }
    : null;
  return [
    {
      path: `${PATHS.steps}/${id}.ts`,
      content: stepFileText(id, from, options.description, family),
    },
    { path: `${PATHS.tests}/${id}.test.ts`, content: stepTestText(id, from, family) },
    {
      path: `${PATHS.fixtureRoot}/${entry.fixtures}/v${String(to).padStart(3, "0")}.json`,
      content: nextFixture(sources.previousFixture, to),
    },
    { path: filesOf(family).registry, content: register(sources.registry, id) },
    { path: PATHS.versions, content: versions },
    ...(sources.vaultFormat === null ? [] : [{
      path: PATHS.vaultFormat,
      content: bumpVaultFormat(
        sources.vaultFormat,
        { from, to },
        fragment,
        options.description,
        family,
      ),
    }]),
  ];
}

/**
 * Reads the sources a plan needs from the repository at `root`.
 */
export async function readSources(
  root: string,
  family: FamilyName = "board",
): Promise<ScaffoldSources> {
  const entry = familyEntry(family);
  const from = FORMAT_VERSIONS[entry.versionKey];
  const fixture = `${PATHS.fixtureRoot}/${entry.fixtures}/v${String(from).padStart(3, "0")}.json`;
  const read = (path: string) => Deno.readTextFile(join(root, path));
  return {
    registry: await read(filesOf(family).registry),
    versions: await read(PATHS.versions),
    vaultFormat: await readOptionalText(join(root, PATHS.vaultFormat)),
    previousFixture: await read(fixture),
  };
}

/**
 * Writes the plan. A file that is created must not exist yet; one that is replaced must.
 */
export async function writePlan(root: string, plan: readonly PlannedFile[]): Promise<void> {
  for (const file of plan.slice(0, 3)) {
    const exists = await Deno.stat(join(root, file.path)).then(
      () => true,
      (error: unknown) => fallbackWhenExpected(error, false, Deno.errors.NotFound),
    );
    if (exists) throw new ScaffoldError(`${file.path} already exists; nothing was written`);
  }
  for (const file of plan) {
    await Deno.mkdir(join(root, file.path, ".."), { recursive: true });
    await Deno.writeTextFile(join(root, file.path), file.content);
  }
}

/**
 * What to do next, printed after the files are written.
 */
export function nextSteps(options: ScaffoldOptions, id: string): string[] {
  const entry = familyEntry(options.family ?? "board");
  const lines = [
    `Edit ${PATHS.steps}/${id}.ts: write migrate(), say why in "why", declare the shapes.`,
    `Edit ${PATHS.tests}/${id}.test.ts: replace the placeholder with what this step changes.`,
    `Add what schema ${FORMAT_VERSIONS[entry.versionKey] + 1} holds to the new fixture, then run:`,
    "  deno task migration:check",
    "Add the vault-format.md bullet, an ADR, a line to docs/plan-changes.md and a changeset.",
  ];
  if (options.fragment || options.protocol) {
    lines.push("Regenerate the references: deno task mcp:reference and deno task core:reference.");
  }
  return lines;
}

if (import.meta.main) {
  try {
    const options = parseArguments(Deno.args);
    const plan = planScaffold(options, await readSources(Deno.cwd(), options.family));
    if (options.dryRun) {
      for (const file of plan) printLine(`would write ${file.path}`);
    } else {
      await writePlan(Deno.cwd(), plan);
      for (const file of plan) printLine(`wrote ${file.path}`);
      const id = plan[0]?.path.split("/").pop()?.replace(/\.ts$/, "") ?? "";
      for (const line of nextSteps(options, id)) printLine(line);
    }
  } catch (error) {
    printError(error instanceof Error ? error.message : "migration:new failed");
    Deno.exit(1);
  }
}
