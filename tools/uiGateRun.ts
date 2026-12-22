/**
 * @module
 * The UI gate of `deno task verify` (ADR-0570). When the change
 * touches UI files it builds Storybook, runs `deno task ui:check` over the stories that draw them
 * and judges the findings against `tools/uiBaseline.json`:
 *
 * - an error of a blocking rule the baseline does not hold fails the gate;
 * - every other finding prints as the report a UI pull request description must answer;
 * - a baseline that grew, or that holds entries the code no longer has, fails the gate.
 *
 * `--shrink` takes stale entries off the baseline and never adds one. `--seed <report>=<ids>...`
 * extends the baseline with stories not seeded yet and changes none that are; `--seed-next` draws
 * the next 130 unseeded stories (a heavy job of about eleven minutes), seeds them and, when none are
 * left, marks the baseline complete. A machine
 * with no browser sets `NOTORIOUS_SKIP_UI_CHECK=1`, which prints a loud notice and skips the gate;
 * a pull request opened that way says so.
 */
import { fromFileUrl, join } from "@std/path";
import { check, dictionary, object, text } from "@notorious/validation";
import { fallbackWhenExpected, FormatError } from "@notorious/validation/errors";
import { printError, printLine } from "./terminal.ts";
import { NOTE_PREFIX } from "./verify.ts";
import {
  type Baseline,
  BASELINE_PATH,
  baselineText,
  emptyBaseline,
  GATE_VARIANTS,
  type GateReport,
  grown,
  isUiFile,
  judge,
  MOST_STORIES,
  readBaseline,
  readReport,
  seedBaseline,
  shrunk,
  storiesFor,
  type StoryEntry,
  type Verdict,
} from "./uiGate.ts";

/**
 * The environment variable that skips the gate on a machine with no browser.
 */
export const SKIP_VARIABLE = "NOTORIOUS_SKIP_UI_CHECK";

const ROOT = fromFileUrl(new URL("../", import.meta.url));
const DENO = Deno.execPath();
const NL = "\n";

/**
 * The notice printed when the gate is skipped on purpose. Its first line starts with "skipped", so
 * `deno task verify` calls the step skipped, and every line is a note verify shows even though the
 * step passes.
 */
export function skipNotice(): string[] {
  const bar = "!".repeat(78);
  return [
    "skipped: THE UI CHECK DID NOT RUN, " + SKIP_VARIABLE + " is set",
    bar,
    `!! ${SKIP_VARIABLE} is set: THE UI CHECK DID NOT RUN.`,
    "!! This is only for a machine with no browser. Say so in the pull request description,",
    "!! and run `deno task verify` where a browser is before the pull request is merged.",
    bar,
  ].map((line) => NOTE_PREFIX + line);
}

async function run(
  root: string,
  command: string,
  args: string[],
): Promise<{ code: number; out: string }> {
  const result = await new Deno.Command(command, {
    args,
    cwd: root,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const decoder = new TextDecoder();
  return { code: result.code, out: decoder.decode(result.stdout) + decoder.decode(result.stderr) };
}

async function git(root: string, args: string[]): Promise<string | null> {
  const result = await run(root, "git", args);
  return result.code === 0 ? result.out : null;
}

/**
 * The commit the branch started from: the merge base with `origin/develop`, else `develop`, else
 * `origin/main` or `main` (the public repository has only `main`); null when none exists, which
 * the gate treats as a failure, never as a pass.
 */
export async function baseCommit(root: string): Promise<string | null> {
  for (const ref of ["origin/develop", "develop", "origin/main", "main"]) {
    const found = await git(root, ["merge-base", "HEAD", ref]);
    if (found !== null) return found.trim();
  }
  return null;
}

/**
 * The names a `git ... -z` command printed: NUL separated, so a name with a space, a quote or a
 * newline arrives whole.
 */
export function namesFrom(output: string): string[] {
  return output.split("\0").filter((name) => name !== "");
}

/**
 * The files this change touches: committed since the base, edited, staged and new.
 */
export async function changedFiles(root: string, base: string): Promise<string[]> {
  const lists = [
    await git(root, ["diff", "-z", "--name-only", base]) ?? "",
    await git(root, ["diff", "-z", "--name-only", "HEAD"]) ?? "",
    await git(root, ["ls-files", "-z", "--others", "--exclude-standard"]) ?? "",
  ];
  return [...new Set(lists.flatMap(namesFrom))];
}

async function readBaselineFile(root: string): Promise<Baseline | null> {
  return await Deno.readTextFile(join(root, BASELINE_PATH)).then(
    readBaseline,
    (error: unknown) => fallbackWhenExpected(error, null, Deno.errors.NotFound),
  );
}

async function baselineAt(root: string, base: string): Promise<Baseline | null> {
  const text = await git(root, ["show", `${base}:${BASELINE_PATH}`]);
  return text === null ? null : readBaseline(text);
}

/**
 * Extends the baseline with full `ui:check` runs, each given as `report.json=ids.txt` (the ids the
 * run was asked to draw, comma separated). It adds stories not seeded yet and changes none that are;
 * `--complete` says every story that exists is now seeded.
 */
async function seed(root: string, args: readonly string[]): Promise<number> {
  const pairs = args.filter((arg) => !arg.startsWith("--"));
  const runs = await Promise.all(pairs.map(async (pair) => {
    const [file = "", idsFile = ""] = pair.split("=");
    const stories = (await Deno.readTextFile(idsFile)).split(",").map((id) => id.trim())
      .filter(Boolean);
    return { report: readReport(await Deno.readTextFile(file), stories), stories };
  }));
  const existing = await readBaselineFile(root) ?? emptyBaseline();
  const extended = seedBaseline(existing, runs);
  const baseline = { ...extended, complete: extended.complete || args.includes("--complete") };
  await Deno.writeTextFile(join(root, BASELINE_PATH), baselineText(baseline));
  const count = Object.values(baseline.violations).reduce((sum, keys) => sum + keys.length, 0);
  printLine(
    `${BASELINE_PATH}: ${baseline.seeded.length} stories seeded, ${count} known violations`,
  );
  return 0;
}

/**
 * How long the gate's `ui:check` run may take, in seconds: eight minutes, so the whole step, with
 * the Storybook build before it, stays well inside what a person waits for.
 */
export const GATE_DEADLINE_SECONDS = 480;

const INDEX = object({
  entries: dictionary(object({ importPath: text({ max: 2_000 }) }), { max: 100_000 }),
});

/**
 * Reads the text of Storybook's `index.json` through a schema. Each entry carries more than the gate
 * reads (title, name, tags), so only its `importPath` is taken before the schema checks it; text
 * that is not an index is an error, never an empty set of stories.
 */
export function readIndexText(source: string): { entries: Record<string, StoryEntry> } {
  const parsed: unknown = JSON.parse(source);
  const entries = ownField(parsed, "entries");
  const taken: Record<string, unknown> = Object.create(null);
  if (typeof entries === "object" && entries !== null) {
    for (const [id, entry] of Object.entries(entries)) {
      taken[id] = { importPath: ownField(entry, "importPath") };
    }
  }
  const read = check(INDEX, { entries: entries === null ? null : taken }, "index");
  if (!read.ok) {
    throw new FormatError({ message: `the story index is not readable: ${read.problem.path}` });
  }
  return { entries: read.value.entries };
}

async function readIndex(root: string): Promise<{ entries: Record<string, StoryEntry> }> {
  return readIndexText(await Deno.readTextFile(join(root, "dist/storybook/static/index.json")));
}

function ownField(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, name)
    ? Object.getOwnPropertyDescriptor(value, name)?.value
    : null;
}

/**
 * Runs `ui:check` over the stories, answering its exit code and the report file's text.
 */
async function drawStories(
  root: string,
  ids: readonly string[],
  deadline = GATE_DEADLINE_SECONDS,
): Promise<{ code: number; text: string }> {
  const json = ".uicheck/gate.json";
  await Deno.mkdir(join(root, ".uicheck"), { recursive: true });
  await Deno.remove(join(root, json)).catch((error: unknown) =>
    fallbackWhenExpected(error, undefined, Deno.errors.NotFound)
  );
  const checked = await run(root, DENO, [
    "task",
    "ui:check",
    "--stories",
    ids.join(","),
    "--json",
    json,
    "--variants",
    GATE_VARIANTS.join(","),
    "--no-probes",
    "--deadline",
    String(deadline),
  ]);
  const text = await Deno.readTextFile(join(root, json)).catch((error: unknown) =>
    fallbackWhenExpected(error, "", Deno.errors.NotFound)
  );
  if (text === "") printError(checked.out.split("\n").slice(-20).join("\n"));
  return { code: checked.code, text };
}

function printFindings(title: string, lines: readonly string[]): void {
  if (lines.length === 0) return;
  printLine(`\n${title}`);
  for (const line of lines.slice(0, 60)) printLine(line);
  if (lines.length > 60) printLine(`  ... and ${lines.length - 60} more (.uicheck/gate.json)`);
}

/**
 * Prints what the run found: the blocking errors, the report to answer and the stale entries.
 */
function printVerdict(
  report: GateReport,
  verdict: Verdict,
  ids: readonly string[],
  started: number,
) {
  // The summary line, the notice of stories outside the baseline, then the three lists, then each
  // target that failed to draw.
  const seconds = Math.round((performance.now() - started) / 1000);
  printLine(
    `ui check: ${ids.length} stories, ${report.findings.length} findings, ` +
      `${verdict.known} known violations on the baseline, ${seconds} s`,
  );
  const line = (finding: { rule: string; target: string; variant: string; message: string }) =>
    `  ${finding.target} [${finding.variant}] ${finding.rule}: ${finding.message}`;
  if (verdict.unseeded.length > 0) {
    printLine(
      `${verdict.unseeded.length} drawn stories are not in the baseline yet, so their errors only ` +
        `report: ${verdict.unseeded.slice(0, 5).join(", ")}${
          verdict.unseeded.length > 5 ? ", ..." : ""
        }`,
    );
  }
  printFindings("BLOCKING (fix these):", verdict.blocking.map(line));
  printFindings(
    "REPORT (answer each in the pull request description: fixed, or why it is not a defect):",
    verdict.report.map(line),
  );
  printFindings(
    "STALE baseline entries (the code no longer has them; run `deno task ui:gate --shrink`):",
    verdict.stale.map((entry) => `  ${entry.story}: ${entry.key}`),
  );
  for (const failure of report.failures) printError(`FAILED ${failure.target}: ${failure.reason}`);
}

/**
 * The stories the change reaches, from the Storybook build (made first unless `--no-build`), or
 * a failed build's exit code.
 */
async function reachedStories(
  root: string,
  changed: readonly string[],
  build: boolean,
): Promise<{ ids: string[]; total: number } | number> {
  if (build) {
    const built = await run(root, DENO, ["task", "storybook:build"]);
    if (built.code !== 0) {
      printError(built.out.split("\n").slice(-20).join("\n"));
      return 1;
    }
  }
  const index = await readIndex(root);
  // A component used by many stories reaches the stories that import it: read each story file once.
  const sources: Record<string, string> = Object.create(null);
  const storyFiles = new Set(Object.values(index.entries).map((entry) => entry.importPath));
  for (const importPath of storyFiles) {
    const file = importPath.replace(/^(\.\.\/)+/, "");
    sources[file] = await Deno.readTextFile(join(root, file)).catch((error: unknown) =>
      fallbackWhenExpected(error, "", Deno.errors.NotFound)
    );
  }
  return storiesFor(changed, index.entries, MOST_STORIES, sources);
}

/**
 * How many unseeded stories one `--seed-next` run draws: about five seconds each, so a run stays
 * inside the 15 minute cap of a heavy job.
 */
export const SEED_CHUNK = 130;

/**
 * Draws the next chunk of stories the baseline has not seeded, extends the baseline with them and,
 * when none are left unseeded, marks it complete. It needs the Storybook build (`deno task
 * storybook:build`). A story that did not draw stays unseeded and comes round again.
 */
async function seedNext(root: string, size: number): Promise<number> {
  const index = await readIndex(root);
  const existing = await readBaselineFile(root) ?? emptyBaseline();
  const done = new Set(existing.seeded);
  const left = Object.keys(index.entries).sort().filter((id) => !done.has(id));
  const ids = left.slice(0, size);
  if (ids.length === 0) {
    printLine("ui check: every story is seeded");
    return 0;
  }
  const { text } = await drawStories(root, ids, 800);
  if (text === "") return 1;
  const extended = seedBaseline(existing, [{ report: readReport(text, ids), stories: ids }]);
  const remaining = left.length - (extended.seeded.length - existing.seeded.length);
  const baseline = { ...extended, complete: remaining === 0 };
  await Deno.writeTextFile(join(root, BASELINE_PATH), baselineText(baseline));
  printLine(
    `${BASELINE_PATH}: ${baseline.seeded.length} stories seeded, ${remaining} left` +
      `${baseline.complete ? ", complete" : ""}`,
  );
  return 0;
}

/**
 * Prints the notes `deno task verify` shows on a pass: how many stories were drawn, how many
 * findings there were, how many of them the pull request description must answer.
 */
function printNotes(verdict: Verdict, ids: readonly string[], seconds: number) {
  const note = (line: string) => printLine(NOTE_PREFIX + line);
  note(
    `${ids.length} stories, ${verdict.known} known violations, ${verdict.blocking.length} blocking, ` +
      `${verdict.report.length} findings to answer in the pull request description, ${seconds} s`,
  );
  if (verdict.unseeded.length > 0) {
    note(`${verdict.unseeded.length} of them are not in the baseline yet and only report`);
  }
  if (verdict.report.length > 0) {
    note("the findings are listed in the output above and in .uicheck/gate.json");
  }
}

/**
 * The baseline must not have grown against its copy at the branch's base. Answers the message of a
 * growth, or null.
 */
async function growth(root: string, base: string, baseline: Baseline): Promise<string | null> {
  const added = grown((await baselineAt(root, base)) ?? emptyBaseline(), baseline);
  return added.length === 0
    ? null
    : `${BASELINE_PATH} grew; known violations only shrink:${NL}  ${added.join(`${NL}  `)}`;
}

/**
 * Runs the gate in the repository at `root`; answers the exit code. The steps, in order: a base
 * that cannot be found fails; a baseline that grew fails (before anything else can skip the run);
 * the skip variable skips; a change with no UI file skips; then the stories the change reaches are
 * drawn and their findings judged against the baseline.
 */
export async function main(args: readonly string[], root: string = ROOT): Promise<number> {
  const seedAt = args.indexOf("--seed");
  if (seedAt >= 0) return await seed(root, args.slice(seedAt + 1));
  if (args.includes("--seed-next")) return await seedNext(root, SEED_CHUNK);
  // The base first: without it nothing can be judged, so the gate fails rather than passes.
  const started = performance.now();
  const base = await baseCommit(root);
  if (base === null) {
    printError(
      "ui check: cannot find the branch's base (origin/develop or develop), so it cannot tell " +
        "what changed. Fetch develop (`git fetch origin develop`) and run it again.",
    );
    return 1;
  }
  const baseline = await readBaselineFile(root) ?? emptyBaseline();
  const grew = await growth(root, base, baseline);
  if (grew !== null) {
    printError(grew);
    return 1;
  }
  if (Deno.env.get(SKIP_VARIABLE) === "1") {
    for (const line of skipNotice()) printLine(line);
    return 0;
  }
  // Then what changed: no UI file means nothing to draw.
  const changed = await changedFiles(root, base);
  if (!changed.some(isUiFile)) {
    printLine(`${NOTE_PREFIX}no UI file changed, so it did not run`);
    return 0;
  }
  const reached = await reachedStories(root, changed, !args.includes("--no-build"));
  if (typeof reached === "number") return reached;
  const { ids, total } = reached;
  if (ids.length === 0) {
    printLine(`${NOTE_PREFIX}no story draws the changed UI files, so it checked nothing`);
    return 0;
  }
  if (total > ids.length) {
    printLine(
      `ui check: ${total} stories draw this change; it drew ${ids.length}, spread evenly over them`,
    );
  }
  const { text } = await drawStories(root, ids);
  if (text === "") return 1;
  const report = readReport(text, ids);
  const verdict = judge(report, baseline);
  printVerdict(report, verdict, ids, started);
  printNotes(verdict, ids, Math.round((performance.now() - started) / 1000));
  const broken = verdict.blocking.length > 0 || report.failures.length > 0;
  if (args.includes("--shrink") && verdict.stale.length > 0) {
    await Deno.writeTextFile(
      join(root, BASELINE_PATH),
      baselineText(shrunk(baseline, verdict.stale)),
    );
    printLine(`${BASELINE_PATH}: ${verdict.stale.length} entries taken off`);
    return broken ? 1 : 0;
  }
  return broken || verdict.stale.length > 0 ? 1 : 0;
}

if (import.meta.main) Deno.exit(await main(Deno.args));
