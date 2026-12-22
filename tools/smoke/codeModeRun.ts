/**
 * @module
 * The Code Mode smoke run on the packaged Windows app (#2476, ADR-0490, docs/architecture/code-mode-process.md):
 *
 *     deno task smoke:code-mode <notorious.exe> [--scratch <folder>]
 *
 * starts the built app in a scratch folder (`scratchFolders.ts`), never the person's own vaults,
 * makes a vault, makes an agent with the app's own agent commands, sets its mode to `code`, and
 * then, as an MCP client over HTTP with that agent's key, runs scripts with `notorious_run`
 * through the app's child process (the app started again with `--notorious-code-mode-child`):
 *
 * 1. A normal script runs and returns its answer.
 * 2. A script that throws ends with the typed error `codemode.script`, and the app still answers.
 * 3. A script that never ends is stopped by the script's own CPU bound (the loop is cut after
 *    2 seconds and its child ended), the app answers the page while it runs, and the child that
 *    ran it is gone afterward.
 * 4. A second endless script is canceled by the client's cancel notification, which kills its
 *    child; the app answers, and that child is gone.
 * 5. The app answers a normal command and a normal script on a fresh child.
 * 6. The app is closed as a person closes it, and no child process is left.
 *
 * The app offers no way to shorten the five minute wall time without code (the limits of a run
 * are `DEFAULT_LIMITS` in the loader and nothing in the gateway, an agent or the page sets them),
 * so the wedge is held to the CPU bound and the cancel path, and the run says so. It prints one
 * plain PASS or FAIL line for each check and ends with 0 only when every check passed. It ends
 * only processes it saw start under the app it started.
 *
 * ```mermaid
 * flowchart LR
 *   Scratch[a new scratch folder] --> App[start notorious.exe]
 *   App --> Vault[vault, agent, key, mode code]
 *   Vault --> Session[MCP session with the key]
 *   Session --> Normal[normal] --> Throwing[throws] --> Wedge[endless loop] --> Cancel[canceled loop]
 *   Cancel --> After[a command and a script after]
 *   After --> Quit[Exit] --> Left[no child left?]
 * ```
 */
import { basename, join, resolve } from "@std/path";
import { DEFAULT_MCP_PORT } from "@notorious/mcp-gateway";
import { check, fieldsOf, text } from "@notorious/validation";
import {
  ArgumentError,
  fallbackWhenExpected,
  InvalidOperationError,
  IOError,
  NotSupportedError,
  TimeoutError,
} from "@notorious/validation/errors";
import { type RunningApp, startApp, stopApp, waitForExit } from "./appProcess.ts";
import { McpSession, type TimedOutcome } from "./codeModeClient.ts";
import {
  chooseSource,
  endProcesses,
  listeningPorts,
  listProcesses,
  type ListSource,
} from "./codeModeProcesses.ts";
import {
  allPassed,
  CANCELED_CODE,
  checkGatewayUrl,
  CPU_CODE,
  endedWithin,
  ENDLESS_SCRIPT,
  NORMAL_ANSWER,
  NORMAL_SCRIPT,
  parseSmokeArguments,
  startedChildren,
  THROWING_SCRIPT,
  THROWN_CODE,
  type Verdict,
  verdictLine,
  WALL_CODE,
} from "./codeModeProtocol.ts";
import { makeProject, makeVault, quit } from "./everydaySteps.ts";
import {
  holderSentence,
  listenersOf,
  ownIdsOf,
  refuseTakenPort,
  strangersOnPort,
} from "./gatewayPort.ts";
import { type PageDriver, pause } from "./pageDriver.ts";
import {
  foldersToMake,
  type ScratchLayout,
  scratchLayout,
  scratchProblem,
} from "./scratchFolders.ts";
import { printError, printLine } from "../terminal.ts";

/**
 * The longest a script that never ends may take to be stopped, in milliseconds. The CPU bound is
 * 2,000 ms and a child silent past it and two seconds is ended as wedged, so this is far above
 * what a healthy run takes and far below the five minute wall time.
 */
export const WEDGE_LIMIT_MS = 15_000;

/**
 * The longest the page may take to answer a request while a script runs, in milliseconds.
 */
export const RESPONSIVE_LIMIT_MS = 2_000;

/**
 * When the canceled run is canceled, after it was sent, in milliseconds: well before its CPU
 * bound, so only the cancel can have ended it.
 */
export const CANCEL_AFTER_MS = 600;

/**
 * How long after Exit the run waits for the app to end, and then for the children to go.
 */
export const QUIT_WAIT_MS = 60_000;

/**
 * How long after the app has ended a child may take to go.
 */
export const CHILD_GRACE_MS = 10_000;

/**
 * What the agent commands answer: the agent's id, its key and the gateway's address.
 */
const AGENT_MADE = fieldsOf({
  agent: fieldsOf({ id: text({ min: 1, max: 100 }) }),
  key: text({ min: 1, max: 200 }),
  url: text({ min: 1, max: 200 }),
});

/**
 * What the run holds while it goes.
 */
interface Context {
  readonly app: RunningApp;
  readonly session: McpSession;
  readonly source: ListSource;
  readonly imageName: string;
  readonly before: ReadonlySet<number>;
  readonly report: (verdict: Verdict) => void;
  /**
   * Every child process id the run saw, so one left behind can be named and ended.
   */
  readonly seen: Set<number>;
  requestId: number;
}

/**
 * The scratch folder's layout, made, after the check that keeps it apart from the person's own
 * folders.
 */
async function prepareScratch(named: string | null): Promise<ScratchLayout> {
  const root = named ?? await Deno.makeTempDir({ prefix: "notorious-codemode-" });
  const problem = scratchProblem(root, (name) => Deno.env.get(name));
  if (problem !== null) throw new ArgumentError({ message: problem });
  const layout = scratchLayout(root);
  for (const folder of foldersToMake(layout)) await Deno.mkdir(folder, { recursive: true });
  return layout;
}

/**
 * Makes an agent with its key through the page's own command bridge, sets its mode to `code`, and
 * answers the key and the gateway's address.
 */
async function makeAgent(page: PageDriver): Promise<{ key: string; url: string }> {
  const made = await page.request("command.run", {
    command: "vault.agent.create",
    input: { name: "Code Mode smoke", permissions: { reach: "vault", write: true } },
  });
  const checked = check(AGENT_MADE, made, "vault.agent.create");
  if (!checked.ok) {
    throw new InvalidOperationError({
      message: `the agent was not made: ${checked.problem.message}`,
    });
  }
  await page.request("command.run", {
    command: "app.agent.mcp_mode.set",
    input: { agent: checked.value.agent.id, mode: "code" },
  });
  return { key: checked.value.key, url: checked.value.url };
}

/**
 * The ids of the child processes there are now, remembered in `seen`.
 */
async function childIds(context: Context, appId: number): Promise<Set<number>> {
  const rows = await listProcesses(context.source, context.imageName);
  const children = startedChildren(rows, {
    appId,
    hasCommandLines: context.source === "cim",
    imageName: context.imageName,
    before: context.before,
  });
  const ids = new Set(children.map((row) => row.processId));
  for (const id of ids) context.seen.add(id);
  return ids;
}

/**
 * Runs `script` as the next request, giving up on it after `timeoutMs`.
 */
function runScript(context: Context, script: string, timeoutMs: number): Promise<TimedOutcome> {
  context.requestId += 1;
  return context.session.run(script, context.requestId, timeoutMs);
}

/**
 * Whether the page answers `app.state` now, and how long it took.
 */
async function pageAnswers(page: PageDriver): Promise<number> {
  const started = performance.now();
  await page.request("app.state", {});
  return performance.now() - started;
}

/**
 * Check 1: a normal script runs and returns its answer.
 */
async function normalScript(context: Context): Promise<void> {
  const outcome = await runScript(context, NORMAL_SCRIPT, 60_000);
  context.report({
    name: "a normal script runs and returns",
    passed: outcome.ok && outcome.returned === NORMAL_ANSWER,
    detail: `returned ${JSON.stringify(outcome.returned)} in ${Math.round(outcome.elapsedMs)} ms` +
      (outcome.errorCode === null ? "" : `, error ${outcome.errorCode}`),
  });
}

/**
 * Check 2: a script that throws ends with a typed error and the app still answers.
 */
async function throwingScript(context: Context): Promise<void> {
  const outcome = await runScript(context, THROWING_SCRIPT, 60_000);
  context.report({
    name: "a script that throws ends with a typed error",
    passed: !outcome.ok && outcome.errorCode === THROWN_CODE,
    detail: `error ${outcome.errorCode ?? "none"} after ${Math.round(outcome.elapsedMs)} ms`,
  });
  const ms = await pageAnswers(context.app.page);
  context.report({
    name: "the app answers after a script that threw",
    passed: ms < RESPONSIVE_LIMIT_MS,
    detail: `app.state answered in ${Math.round(ms)} ms`,
  });
}

/**
 * Asks the page for `app.state` every 250 ms until `finished` is true, and answers the slowest
 * answer, or the failure of one that never came.
 */
async function pollPage(page: PageDriver, finished: () => boolean): Promise<number> {
  let slowest = 0;
  while (!finished()) {
    // A request the page never answers counts as the slowest answer there can be.
    const answer = await pageAnswers(page).catch((error) =>
      fallbackWhenExpected(error, Number.POSITIVE_INFINITY, IOError, TimeoutError)
    );
    slowest = Math.max(slowest, answer);
    await pause(250);
  }
  return slowest;
}

/**
 * Runs the endless script, with `afterSend` called once it is sent, while the page is asked for
 * its state; answers the outcome, the slowest answer of the page, and the children that were
 * there before it and are not now.
 */
async function endlessRun(
  context: Context,
  afterSend: (requestId: number) => Promise<void>,
): Promise<{ outcome: TimedOutcome; slowest: number; gone: number[] }> {
  const appId = context.app.process.pid;
  const before = await childIds(context, appId);
  const running = runScript(context, ENDLESS_SCRIPT, WEDGE_LIMIT_MS * 2);
  let finished = false;
  const polling = pollPage(context.app.page, () => finished);
  const requestId = context.requestId;
  await afterSend(requestId);
  const outcome = await running.finally(() => finished = true);
  const slowest = await polling;
  const after = await childIds(context, appId);
  return { outcome, slowest, gone: [...before].filter((id) => !after.has(id)) };
}

/**
 * Check 3: a script that never ends is stopped within its limit by the CPU bound, the app answers
 * while it runs, and the child that ran it is gone.
 */
async function wedgedScript(context: Context): Promise<void> {
  const { outcome, slowest, gone } = await endlessRun(context, () => Promise.resolve());
  const code = outcome.errorCode ?? "none";
  context.report({
    name: "a script that never ends is stopped within its limit",
    passed: endedWithin(outcome.elapsedMs, WEDGE_LIMIT_MS) &&
      (code === CPU_CODE || code === WALL_CODE),
    detail: `${code} after ${Math.round(outcome.elapsedMs)} ms, limit ${WEDGE_LIMIT_MS} ms ` +
      "(the stop is the script's own 2000 ms CPU bound; the 5 minute wall time cannot be shortened without code)",
  });
  context.report({
    name: "the app answers while that script runs",
    passed: slowest < RESPONSIVE_LIMIT_MS,
    detail: `the slowest app.state answer took ${Math.round(slowest)} ms`,
  });
  context.report({
    name: "the child that ran it is gone",
    passed: gone.length > 0,
    detail: gone.length > 0
      ? `process ${gone.join(", ")} ended`
      : "no child process of before it ended",
  });
}

/**
 * Check 4: a canceled endless script ends as canceled before its CPU bound, its child is killed,
 * and the app answers.
 */
async function canceledScript(context: Context): Promise<void> {
  const { outcome, slowest, gone } = await endlessRun(context, async () => {
    await pause(CANCEL_AFTER_MS);
    await context.session.cancel(context.requestId);
  });
  context.report({
    name: "a canceled script ends as canceled and its child is killed",
    passed: outcome.errorCode === CANCELED_CODE && gone.length > 0,
    detail: `${outcome.errorCode ?? "none"} after ${Math.round(outcome.elapsedMs)} ms, ` +
      (gone.length > 0 ? `process ${gone.join(", ")} ended` : "no child ended"),
  });
  context.report({
    name: "the app answers while the canceled script runs",
    passed: slowest < RESPONSIVE_LIMIT_MS,
    detail: `the slowest app.state answer took ${Math.round(slowest)} ms`,
  });
}

/**
 * Check 5: the app answers a normal command and runs a normal script on a fresh child.
 */
async function afterwards(context: Context): Promise<void> {
  const ms = await pageAnswers(context.app.page);
  const outcome = await runScript(context, NORMAL_SCRIPT, 60_000);
  context.report({
    name: "the app answers a normal command and script afterward",
    passed: ms < RESPONSIVE_LIMIT_MS && outcome.ok && outcome.returned === NORMAL_ANSWER,
    detail:
      `app.state in ${Math.round(ms)} ms, script returned ${JSON.stringify(outcome.returned)} ` +
      `in ${Math.round(outcome.elapsedMs)} ms`,
  });
}

/**
 * Check 6: the app ends when it is closed, and no child process of it is left.
 */
async function quitAndCount(context: Context): Promise<void> {
  const appId = context.app.process.pid;
  await context.session.close();
  await quit(context.app.page);
  const code = await waitForExit(context.app, QUIT_WAIT_MS);
  context.report({
    name: "the app ends when it is closed",
    passed: code === 0,
    detail: `exit code ${code}`,
  });
  const deadline = performance.now() + CHILD_GRACE_MS;
  let left = await childIds(context, appId);
  while (left.size > 0 && performance.now() < deadline) {
    await pause(500);
    left = await childIds(context, appId);
  }
  context.report({
    name: "no child process is left",
    passed: left.size === 0,
    detail: left.size === 0
      ? `none of the ${context.seen.size} the run saw is running (${context.source} listing)`
      : `process ${[...left].join(", ")} still running ${CHILD_GRACE_MS} ms after the app ended`,
  });
  // Only what the run saw start under its own app is ended.
  await endProcesses([...left].filter((id) => context.seen.has(id)));
}

/**
 * Refuses to start while another program listens on the gateway's port (#3108): the app would
 * run with no gateway of its own, and the key it makes would be sent to that other program's.
 */
async function refuseOtherGateway(source: ListSource, imageName: string): Promise<void> {
  const listeners = listenersOf(await listeningPorts(), DEFAULT_MCP_PORT);
  const names = new Map(
    (await listProcesses(source, imageName)).map((row) => [row.processId, row.name]),
  );
  refuseTakenPort(listeners, names, DEFAULT_MCP_PORT);
}

/**
 * Fails the run when the gateway the key is for is held by a process that is not the app it
 * started or one of its own (#3108), which another copy that started in between would be.
 */
async function requireOwnGateway(
  context: Pick<Context, "app" | "source" | "imageName" | "before">,
  url: string,
): Promise<void> {
  const port = Number(checkGatewayUrl(url).port);
  if (!Number.isInteger(port) || port < 1) {
    throw new InvalidOperationError({ message: "the gateway address names no port" });
  }
  const appId = context.app.process.pid;
  const rows = await listProcesses(context.source, context.imageName);
  const own = ownIdsOf(rows, appId, context.source === "cim", context.before);
  const strangers = strangersOnPort(listenersOf(await listeningPorts(), port), own);
  const [first] = strangers;
  if (first === undefined) return;
  const name = rows.find((row) => row.processId === first)?.name ?? null;
  throw new InvalidOperationError({
    message: `${holderSentence(first, name)} ${port}, not the app the run started. ` +
      "Close the other Notorious and run the smoke again.",
    context: { port },
  });
}

/**
 * Starts the app and its vault, agent and session, and answers what the checks hold.
 */
async function openContext(
  executable: string,
  layout: ScratchLayout,
  report: (verdict: Verdict) => void,
): Promise<Context> {
  const imageName = basename(executable);
  const source = await chooseSource(imageName);
  printLine(`process list: ${source}`);
  await refuseOtherGateway(source, imageName);
  const before = new Set((await listProcesses(source, imageName)).map((row) => row.processId));
  const started = performance.now();
  const app = await startApp(executable, layout, join(layout.root, "app.log"));
  try {
    await makeVault(app.page, layout);
    await makeProject(app.page);
    const { key, url } = await makeAgent(app.page);
    await requireOwnGateway({ app, source, imageName, before }, url);
    const session = await McpSession.open(url, key);
    report({
      name: "the packaged app starts with a vault, an agent and an MCP session",
      passed: true,
      detail: `ready in ${Math.round(performance.now() - started)} ms`,
    });
    return { app, session, source, imageName, before, report, seen: new Set(), requestId: 1 };
  } catch (error) {
    // A start that did not finish leaves no app running.
    await stopApp(app);
    throw error;
  }
}

/**
 * Runs every check against the app at `executable`, in a scratch folder, and answers the verdicts.
 */
export async function runCodeModeSmoke(
  executable: string,
  scratch: string | null,
): Promise<Verdict[]> {
  // Each verdict is kept for the exit code and printed as it is reached.
  const verdicts: Verdict[] = [];
  const report = (verdict: Verdict) => {
    verdicts.push(verdict);
    printLine(verdictLine(verdict));
  };
  const layout = await prepareScratch(scratch);
  printLine(`The Code Mode smoke run, in ${layout.root}`);
  const context = await openContext(executable, layout, report);
  try {
    await normalScript(context);
    await throwingScript(context);
    await wedgedScript(context);
    await canceledScript(context);
    await afterwards(context);
    await quitAndCount(context);
  } catch (error) {
    report({
      name: "the run finished",
      passed: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  } finally {
    await context.session.close();
    await stopApp(context.app);
    await endProcesses(await strayChildren(context));
  }
  return verdicts;
}

/**
 * The children the run saw that are still running, for the last clean up after a run that failed
 * in the middle; never a process the run did not see start.
 */
async function strayChildren(context: Context): Promise<number[]> {
  const rows = await listProcesses(context.source, context.imageName).catch((error) =>
    fallbackWhenExpected(error, [], IOError, TimeoutError)
  );
  return rows.map((row) => row.processId).filter((id) => context.seen.has(id));
}

if (import.meta.main) {
  try {
    if (Deno.build.os !== "windows") {
      throw new NotSupportedError({ message: "the smoke run drives the Windows build" });
    }
    const options = parseSmokeArguments(Deno.args);
    const verdicts = await runCodeModeSmoke(resolve(options.executable), options.scratch);
    printLine(
      allPassed(verdicts) ? "Code Mode's packaged child works." : "The run found problems.",
    );
    if (!allPassed(verdicts)) Deno.exit(1);
  } catch (error) {
    printError(`smoke:code-mode: ${error instanceof Error ? error.message : String(error)}`);
    Deno.exit(1);
  }
}
