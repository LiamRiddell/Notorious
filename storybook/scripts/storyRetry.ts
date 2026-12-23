/**
 * @module
 * The second try a story gets on a hosted runner, and only there (ADR-0663). A shared runner with a
 * software renderer is slow and noisy, so a story that fails in a busy run is run again alone, once:
 * if it passes alone it is reported as unsteady in a warning and the job summary and the job goes on,
 * and if it fails again the job fails. This file reads which stories failed out of a finished Vitest
 * run, words the pattern that selects one story, and writes the report. Nothing else is loosened, a
 * run that does not hold the hosted runner setting (tools/hostedRunner.ts) never retries, and a story
 * that measures speed is gated on the reference machine (ADR-0658).
 */
import { fallbackWhenExpected } from "../../packages/validation/errors.ts";
import { ownField } from "../../packages/validation/module.ts";
import { printLine } from "../../tools/printing.ts";

/**
 * One story that failed: the file it is in, as the path Vitest ran, and its test name.
 */
export interface StoryFailure {
  readonly file: string;
  readonly name: string;
}

/**
 * How deep a Vitest task tree is read: a story file holds suites and tests only a few levels down,
 * so a deeper tree is not one of ours and is not followed.
 */
const MAX_TREE_DEPTH = 8;

/**
 * What a walk over the finished files found: the tests that failed, how many passed, and how many
 * files and suites failed on their own (`broken`), such as a file that could not be loaded.
 */
export interface TaskTally {
  readonly failures: StoryFailure[];
  readonly passed: number;
  readonly broken: number;
}

/**
 * What a walk gathers: the failures, the passed count, and the tasks already read, so a tree that
 * holds itself is read once.
 */
interface Walk {
  readonly failures: StoryFailure[];
  passed: number;
  broken: number;
  readonly seen: Set<unknown>;
}

/**
 * Whether a failed file or suite failed on its own, and not only because it holds a failed test:
 * nothing under it failed, or it carries an error of its own. Vitest marks every file and suite over
 * a failed test as failed too, and that is the test's failure, counted once.
 */
function failedItself(task: unknown, failedUnder: boolean): boolean {
  const result = ownField(task, "result");
  if (ownField(result, "state") !== "fail") return false;
  const errors = ownField(result, "errors");
  return !failedUnder || (Array.isArray(errors) && errors.length > 0);
}

/**
 * Walks `task` and the tasks under it, adding each test to `walked` by its result.
 */
function walk(task: unknown, file: string, depth: number, walked: Walk): void {
  if (depth > MAX_TREE_DEPTH || walked.seen.has(task)) return;
  walked.seen.add(task);
  const children = ownField(task, "tasks");
  if (Array.isArray(children)) {
    const before = walked.failures.length + walked.broken;
    for (const child of children) walk(child, file, depth + 1, walked);
    const failedUnder = walked.failures.length + walked.broken > before;
    if (failedItself(task, failedUnder)) walked.broken += 1;
    return;
  }
  if (ownField(task, "type") !== "test") return;
  const name = ownField(task, "name");
  const state = ownField(ownField(task, "result"), "state");
  if (typeof name !== "string") return;
  if (state === "fail") walked.failures.push({ file, name });
  else if (state === "pass") walked.passed += 1;
}

/**
 * The failed and passed tests among the files of a finished run (`state.getFiles()`). A file or
 * test that is not shaped like Vitest's is left out; only a test whose result says `fail` counts as
 * a failure, so a test that never ran is not run again as if it had failed.
 */
export function tallyTests(files: readonly unknown[]): TaskTally {
  const walked: Walk = { failures: [], passed: 0, broken: 0, seen: new Set() };
  for (const file of files) {
    const path = ownField(file, "filepath");
    if (typeof path === "string") walk(file, path, 0, walked);
  }
  return { failures: walked.failures, passed: walked.passed, broken: walked.broken };
}

/**
 * A pattern for Vitest's test name filter that holds `name` and nothing else: Vitest matches the
 * full name, the suite names then the test name joined by spaces, so the pattern is the name with
 * every character that means something in a pattern escaped, after the start or a space and at the end.
 */
export function namePattern(name: string): string {
  return `(^| )${name.replace(/[.*+?^${}()|[\]\\\/-]/g, "\\$&")}$`;
}

/**
 * What the second try of one story came to.
 */
export interface RetryOutcome {
  readonly failure: StoryFailure;
  readonly theme: string;
  readonly passedAlone: boolean;
}

/**
 * The line that names a story that failed in the busy run and passed alone.
 */
export function unsteadyLine(outcome: RetryOutcome): string {
  const file = outcome.failure.file.replace(/^.*\/packages\//, "packages/");
  return `unsteady on a hosted runner, passed alone: ${file} > ${outcome.failure.name} (${outcome.theme})`;
}

/**
 * The line that names a story that failed again alone.
 */
export function failedAgainLine(outcome: RetryOutcome): string {
  const file = outcome.failure.file.replace(/^.*\/packages\//, "packages/");
  return `failed again alone on a hosted runner: ${file} > ${outcome.failure.name} (${outcome.theme})`;
}

/**
 * Adds `lines` to the job summary GitHub shows for the run, when the run has one and may write it.
 */
export function appendToJobSummary(lines: readonly string[], heading: string): void {
  if (lines.length === 0) return;
  try {
    const path = Deno.env.get("GITHUB_STEP_SUMMARY");
    if (path === undefined || path === "") return;
    const body = lines.map((line) => `- ${line}\n`).join("");
    Deno.writeTextFileSync(path, `### ${heading}\n\n${body}\n`, { append: true });
  } catch (error) {
    fallbackWhenExpected(error, undefined, Deno.errors.NotCapable, Deno.errors.NotFound);
  }
}

/**
 * Reports the outcomes of the second tries: a warning annotation and a summary line for each story
 * that passed alone, and a plain line for each that failed again. Answers how many failed again.
 */
export function reportRetries(outcomes: readonly RetryOutcome[]): number {
  const unsteady = outcomes.filter((outcome) => outcome.passedAlone).map(unsteadyLine);
  for (const line of unsteady) printLine(`::warning::${line}`);
  appendToJobSummary(unsteady, "Stories that were unsteady on a hosted runner");
  const again = outcomes.filter((outcome) => !outcome.passedAlone);
  for (const outcome of again) printLine(failedAgainLine(outcome));
  return again.length;
}

/**
 * How many links of an error's chain of causes are read: a chain longer than this is not Vitest's.
 */
const MAX_CAUSE_DEPTH = 6;

/**
 * What Vitest names the error of a browser connection that closed under a running file.
 */
const CONNECTION_CLOSED_CODE = "VITEST_BROWSER_CONNECTION_CLOSED";

/**
 * The words Vitest uses for a test file whose browser connection closed while it ran.
 */
const CONNECTION_CLOSED_WORDS = "Browser connection was closed";

/**
 * The words a file's import fails with once the browser behind it has gone: the page asked the dev
 * server for the file and no page was there to take the answer.
 */
const IMPORT_FETCH_WORDS = "Failed to fetch dynamically imported module";

/**
 * `error` and the errors that caused it, outermost first, as far as `MAX_CAUSE_DEPTH` goes and
 * never twice the same.
 */
function causeChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let next: unknown = error;
  while (next !== undefined && next !== null && chain.length < MAX_CAUSE_DEPTH) {
    if (chain.includes(next)) break;
    chain.push(next);
    next = ownField(next, "cause");
  }
  return chain;
}

/**
 * Whether any link of the error's chain says the browser connection was closed: by Vitest's code
 * or by its words. Anything that is not an error, or says nothing of the kind, is not.
 */
export function connectionClosed(error: unknown): boolean {
  return causeChain(error).some((link) => {
    const message = ownField(link, "message");
    return ownField(link, "code") === CONNECTION_CLOSED_CODE ||
      (typeof message === "string" && message.includes(CONNECTION_CLOSED_WORDS));
  });
}

/**
 * Whether the error of a file that could not be loaded is an import that failed to fetch.
 */
function importFetchFailed(error: unknown): boolean {
  return causeChain(error).some((link) => {
    const message = ownField(link, "message");
    return typeof message === "string" && message.includes(IMPORT_FETCH_WORDS);
  });
}

/**
 * The story file an unhandled error names, in the words Vitest uses when a file's run is cut off
 * ("Failed to run the test <path>."), or undefined for any other error.
 */
function fileNamedBy(error: unknown): string | undefined {
  const message = ownField(error, "message");
  if (typeof message !== "string") return undefined;
  const named = /^Failed to run the test (.+)\.$/.exec(message);
  return named?.[1];
}

/**
 * The story files a run lost to the page's connection (the paths Vitest ran), once each: a file
 * named by an unhandled error whose chain says the browser connection was closed, and a file that
 * failed on its own, with no failed test under it, because its import could not be fetched (the
 * page lost the server under it, which the public CI showed with no closed connection reported).
 * A file the run never came to is lost too: once the page has gone, Vitest says nothing of the
 * files still waiting, and the public CI ended with 29 of 295 in no count at all.
 * A file that failed for another reason is not lost: it fails. A file that really is broken fails
 * its import too, and is lost the first time and a failure the second: the run it is run again in
 * decides, so nothing a story file does wrong is passed over.
 */
export function filesLostWithConnection(
  files: readonly unknown[],
  unhandled: readonly unknown[],
): string[] {
  const lost = new Set<string>();
  for (const error of unhandled.filter(connectionClosed)) {
    const path = fileNamedBy(error);
    if (path !== undefined) lost.add(path);
  }
  for (const file of files) {
    const path = ownField(file, "filepath");
    if (typeof path !== "string" || tallyTests([file]).failures.length > 0) continue;
    const errors = ownField(ownField(file, "result"), "errors");
    const failed = ownField(ownField(file, "result"), "state") === "fail";
    if (failed && Array.isArray(errors) && errors.some(ownLoss)) lost.add(path);
    if (neverReached(file)) lost.add(path);
  }
  return [...lost];
}

/**
 * Whether the run ended with `file` still waiting: Vitest was to run it (its mode says so, where a
 * file it leaves out is marked skipped) and it holds no result, or one that says it is waiting or
 * running still.
 */
function neverReached(file: unknown): boolean {
  const mode = ownField(file, "mode");
  if (mode !== "run" && mode !== "queued") return false;
  const state = ownField(ownField(file, "result"), "state");
  return state === undefined || state === "run" || state === "queued";
}

/**
 * How many tasks among `files` say they failed: the files, the suites and the tests, each once, as
 * Vitest counts them (`getCountOfFailedTests`), so what a lost file left in Vitest's count is known.
 */
export function failedTasks(files: readonly unknown[]): number {
  const seen = new Set<unknown>();
  const count = (task: unknown, depth: number): number => {
    if (depth > MAX_TREE_DEPTH || seen.has(task)) return 0;
    seen.add(task);
    const own = ownField(ownField(task, "result"), "state") === "fail" ? 1 : 0;
    const children = ownField(task, "tasks");
    if (!Array.isArray(children)) return own;
    return children.reduce((total: number, child) => total + count(child, depth + 1), own);
  };
  return files.reduce((total: number, file) => total + count(file, 0), 0);
}

/**
 * Whether a file's own error says the browser went from under it.
 */
function ownLoss(error: unknown): boolean {
  return connectionClosed(error) || importFetchFailed(error);
}

/**
 * The line that names the story files a lost browser connection stopped, which are run again.
 */
export function lostFilesLine(files: readonly string[]): string {
  const names = files.map((file) => file.replace(/^.*\/packages\//, "packages/")).join(", ");
  return `the browser connection was lost while ${files.length} story file${
    files.length === 1 ? "" : "s"
  } ran, so they run again once: ${names}`;
}

/**
 * The line that names the story files a lost browser connection stopped and that ran the second time.
 */
export function recoveredFilesLine(files: readonly string[], theme: string): string {
  const names = files.map((file) => file.replace(/^.*\/packages\//, "packages/")).join(", ");
  return `unsteady on a hosted runner, the browser connection was lost and the files passed on a second try: ${names} (${theme})`;
}

/**
 * `files` without the ones whose path is in `lost`: the files a run reads for failures.
 */
export function filesBesides(files: readonly unknown[], lost: readonly string[]): unknown[] {
  return files.filter((file) => {
    const path = ownField(file, "filepath");
    return typeof path !== "string" || !lost.includes(path);
  });
}
