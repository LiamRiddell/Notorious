/**
 * @module
 * The Code Mode evaluation (#1772, ADR-0413 decision 19): 24 board tasks, run three times in each
 * mode through the built-in agent's loop against the model the owner added, scored on the board
 * and not on the model's word, and judged against the pass criteria for making Code Mode the
 * default for new keys. Opt-in and local, never in `verify` or CI. Run with
 * `deno task evaluate:code-mode --reference [--repeats <n>] [--tasks 1,2,3]` to run the reference
 * scripts with no model, which proves the tasks and spends nothing, or, for a real run, with the
 * owner's explicit `--model <name> --endpoint <url> (--key-entry Notorious/model/<id> | --no-key)`:
 * nothing of the owner's app state is ever read. The report is kept under `benchmarks/evaluations/code-mode/`, naming the provider and
 * the model id and holding no key; a report that would hold one is never written.
 */
import { logFailure } from "@notorious/validation/errorReports";
import { printLine } from "../tools/terminal.ts";
import { type ModelDriver, ScriptedDriver } from "./evaluation/modelDriver.ts";
import { openOwnerDriver, readOwnerInput } from "./evaluation/ownerDriver.ts";
import { CredentialStore } from "../apps/desktop/credentialThread.ts";
import { refuseLeak, type ReportContext, reportJson, reportMarkdown } from "./evaluation/report.ts";
import { judge } from "./evaluation/score.ts";
import { EVALUATION_TASKS, referenceDriver, runEvaluation } from "./evaluation/suite.ts";
import { DEFAULT_REPEATS, type RunRecord } from "./evaluation/types.ts";

/**
 * Where the reports are kept.
 */
const REPORT_FOLDER = "benchmarks/evaluations/code-mode";

/**
 * The value after `flag` in `args`, or undefined.
 */
function option(args: readonly string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  return at < 0 ? undefined : args[at + 1];
}

/**
 * The build, as a short commit id, or "unknown" when git cannot be asked.
 */
async function buildId(): Promise<string> {
  try {
    const out = await new Deno.Command("git", { args: ["rev-parse", "--short", "HEAD"] }).output();
    return out.success ? new TextDecoder().decode(out.stdout).trim() : "unknown";
  } catch (error) {
    logFailure(error);
    return "unknown";
  }
}

/**
 * One line a run's record prints as it is made.
 */
function progress(record: RunRecord): string {
  const mode = record.mode === "code" ? "code" : "tools";
  const result = record.success ? "ok" : `FAILED (${record.problems.length} problems)`;
  return `task ${record.task} ${mode} run ${record.repeat}: ${result}, ${record.turns} turns, ` +
    `${record.inputTokens + record.outputTokens} tokens, ${record.wallMs} ms`;
}

/**
 * Writes the report beside its JSON, after checking that neither holds a key.
 */
async function keepReport(
  context: ReportContext,
  records: readonly RunRecord[],
  driver: ModelDriver,
): Promise<string> {
  const verdict = judge(records, EVALUATION_TASKS);
  const markdown = reportMarkdown(context, EVALUATION_TASKS, records, verdict);
  const json = reportJson(context, records, verdict);
  refuseLeak(markdown, driver);
  refuseLeak(json, driver);
  await Deno.mkdir(REPORT_FOLDER, { recursive: true });
  const base = `${REPORT_FOLDER}/${context.date}${
    driver.provider === "scripted" ? "-reference" : ""
  }`;
  await Deno.writeTextFile(`${base}.md`, markdown);
  await Deno.writeTextFile(`${base}.json`, json);
  return base;
}

/**
 * Runs the evaluation as the command line asks.
 */
async function main(args: readonly string[]): Promise<void> {
  const reference = args.includes("--reference");
  const repeats = Number(option(args, "--repeats") ?? DEFAULT_REPEATS);
  const tasks = option(args, "--tasks")?.split(",").map(Number);
  // A real run needs the owner's explicit model, address and key entry; nothing is read without them.
  const owner = reference
    ? undefined
    : await openOwnerDriver(readOwnerInput(args), new CredentialStore());
  // Names the model in the report; a reference run has none, so it is named for what it is.
  const driver: ModelDriver = owner ??
    new ScriptedDriver(() => ({ ok: true, text: "" }), "reference");
  printLine(`Evaluating Code Mode with ${driver.provider}, ${driver.model}.`);
  const records = await runEvaluation({
    driver: owner ?? ((task) => referenceDriver(task)),
    repeats: Number.isInteger(repeats) && repeats > 0 ? repeats : DEFAULT_REPEATS,
    ...(tasks === undefined ? {} : { tasks }),
    ...(reference ? { modes: ["code"] as const } : {}),
    onRecord: (record) => printLine(progress(record)),
  });
  const context: ReportContext = {
    date: new Date().toISOString().slice(0, 10),
    machine: `${Deno.build.os} ${Deno.build.arch}, Deno ${Deno.version.deno}`,
    build: await buildId(),
    provider: driver.provider,
    model: driver.model,
    repeats: Number.isInteger(repeats) && repeats > 0 ? repeats : DEFAULT_REPEATS,
  };
  printLine(`Report kept as ${await keepReport(context, records, driver)}.md`);
}

if (import.meta.main) {
  try {
    await main(Deno.args);
  } catch (error) {
    // The failure is logged by its kind and code, never with a key, and the run ends failed.
    logFailure(error);
    Deno.exit(1);
  }
}
