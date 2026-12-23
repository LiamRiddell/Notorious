/**
 * @module
 * The dev loop's agent: it takes each comment, message and reply the owner makes in the feedback
 * panel, runs the owner's installed Claude Code on it inside this checkout (so it reads CLAUDE.md,
 * AGENTS.md, the project's settings, skills, hooks and MCP servers exactly as an interactive session
 * here would, under the owner's own login: this code never reads, stores or logs a key or token),
 * shows what it does in the panel as it happens, and marks the item fixed once the page has built
 * the change. It records which files each change touched, so the panel's Undo can put them back.
 *
 * ```mermaid
 * flowchart LR
 *   Panel[Owner's panel] --> Store[(.feedback)]
 *   Store --> Loop[Agent loop]
 *   Loop -->|prompt on stdin| Claude[claude -p, stream-json]
 *   Claude -->|edits files| Repo[Checkout]
 *   Loop -->|progress, files, done| Store
 *   Repo --> Watcher[Page watcher] --> Tabs[Open tabs update]
 * ```
 */
import { dirname, join, relative, resolve } from "@std/path";
import { ArgumentError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { FEEDBACK_LIMITS, RUN_ANYWAY_REPLY, UNDO_MESSAGE } from "../devFeedback/schema.ts";
import { ChangeStore, isChangePath, MAX_CHANGE_FILES } from "../devFeedback/changeStore.ts";
import { type FeedbackStore } from "../devFeedback/store.ts";
import {
  gateFailurePrompt,
  gateLine,
  type GateResult,
  type GateRunner,
  runLightGates,
} from "./gates.ts";
import { guardSettings, readOnlySettings } from "./safety.ts";
import { replyOfLine, showLines, watchFeedback } from "../devFeedback/watching.ts";
import { BUILD_WAIT_MS, type BuildWait, startBuildWait } from "./buildWait.ts";
import { editedFiles, readStreamLine, type StreamMeaning } from "./claudeStream.ts";
import {
  ALLOWED_TOOLS,
  CHILD_ENVIRONMENT_NAMES,
  childEnvironment,
  claudeArguments,
  NO_SERVERS_CONFIG,
  NO_SERVERS_FILE,
} from "./claudeCommand.ts";
import { SpeculativeGates } from "./speculativeGates.ts";
import { followUpPrompt, promptFor } from "./prompts.ts";
import { StepTracker } from "./steps.ts";
import { type Change, undo } from "./undoChange.ts";
import { ThreadHub } from "./threadHub.ts";
import { threadCap } from "./threadScheduler.ts";
import { spawnWarmClaude } from "./warmClaude.ts";
import { StaleSessions } from "./staleSessions.ts";
import { RECOVERY_WORDS, type SessionSpawner, WarmSessionPool } from "./warmSession.ts";
import { appendTiming, markGates, RunTimer } from "./timing.ts";
import { stopRequested, watchForStop } from "./stopWatch.ts";
import { directPick, directResult } from "./directPick.ts";
import { agentOnly, putBackOffTopic } from "./settleHelpers.ts";
import { dispatchDesign, pendingPick, pickPrompt } from "./variations.ts";
import { finishRun, type Say } from "./finishRun.ts";
import { requestText } from "./focus.ts";
import { dirtyFiles, snapshotTree, touchedBetween, type TouchedFile } from "./snapshot.ts";

export { ALLOWED_TOOLS, CHILD_ENVIRONMENT_NAMES, childEnvironment };

/**
 * Who the loop is, in claims and notes.
 */
export const AGENT_NAME = "claude-dev-loop";

/**
 * The thread a run belongs to, for a runner that keeps a warm session for it (ADR-0638): the
 * thread's id, and the whole prompt to use when the session has to start fresh, because `prompt`
 * given beside it may be only a short follow-up that the warm session has the context for.
 */
export interface ThreadTurn {
  readonly id: string;
  readonly fullPrompt: string;
}

/**
 * Runs the owner's Claude Code on `prompt` in `root` and hands each output line to `onLine`;
 * answers whether it ended cleanly. A runner that is given `thread` may keep a session open for it.
 * Tests give a stand-in.
 */
export type ClaudeRunner = (
  prompt: string,
  root: string,
  onLine: (line: string) => void,
  signal: AbortSignal,
  settingsPath?: string,
  thread?: ThreadTurn,
) => Promise<boolean>;

/**
 * The runner that spawns the installed `claude` command. The settings of the user, the project and
 * the local checkout are all loaded, as in an interactive session, and the prompt goes on stdin.
 */
export function spawnClaude(
  prompt: string,
  root: string,
  onLine: (line: string) => void,
  signal: AbortSignal,
  settingsPath?: string,
): Promise<boolean> {
  return spawnClaudeWith(prompt, root, onLine, signal, claudeArguments(false, settingsPath));
}

/**
 * The runner of the read only variation step: `claude` with the step's settings and no tool
 * servers, which the owner's other tools (a code graph, a design tool) would only slow to start.
 * The empty list sits beside the settings file; with no settings file it runs as `spawnClaude`.
 */
export function spawnReadOnlyClaude(
  prompt: string,
  root: string,
  onLine: (line: string) => void,
  signal: AbortSignal,
  settingsPath?: string,
): Promise<boolean> {
  const noServers = settingsPath === undefined
    ? undefined
    : join(dirname(settingsPath), NO_SERVERS_FILE);
  return spawnClaudeWith(
    prompt,
    root,
    onLine,
    signal,
    claudeArguments(false, settingsPath, noServers, true),
  );
}

/**
 * Starts `claude` with `args`, writes `prompt` to its stdin and hands each output line to `onLine`;
 * answers whether it ended cleanly. Stopping `signal` kills the child.
 */
async function spawnClaudeWith(
  prompt: string,
  root: string,
  onLine: (line: string) => void,
  signal: AbortSignal,
  args: string[],
): Promise<boolean> {
  // The prompt goes on stdin, the owner's settings are all loaded as in an interactive session,
  // and the child gets the allowlisted environment only.
  const child = new Deno.Command("claude", {
    args,
    cwd: root,
    clearEnv: true,
    env: childEnvironment(Deno.env),
    stdin: "piped",
    stdout: "piped",
    stderr: "null",
  }).spawn();
  const stop = () => child.kill();
  signal.addEventListener("abort", stop, { once: true });
  try {
    const writer = child.stdin.getWriter();
    await writer.write(new TextEncoder().encode(prompt));
    await writer.close();
    let rest = "";
    const decoder = new TextDecoder();
    for await (const chunk of child.stdout) {
      rest += decoder.decode(chunk, { stream: true });
      const parts = rest.split("\n");
      rest = parts.pop() ?? "";
      parts.forEach(onLine);
    }
    if (rest !== "") onLine(rest);
    return (await child.status).success;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/**
 * What the loop needs.
 */
export interface AgentLoopOptions {
  readonly store: FeedbackStore;
  readonly root: string;
  readonly signal: AbortSignal;
  readonly run?: ClaudeRunner;
  /**
   * The build status file the page watcher writes, which the loop waits on after a change.
   */
  readonly statusPath: string;
  readonly buildWaitMs?: number;
  /**
   * The settings file passed to the agent with `--settings`: the deny list and the guard hook
   * (safety.ts). The loop writes it into the store's folder when it starts.
   */
  readonly settingsPath?: string;
  /**
   * The settings file of a read only step (design mode's variations); the loop writes it into the
   * store's folder when it starts.
   */
  readonly readOnlySettingsPath?: string;
  /**
   * Runs the read only step of design mode. It is always a cold call of its own and never a
   * thread's warm session, which can write (ADR-0639); the loop sets it to the test's runner or
   * the real `claude`.
   */
  readonly designRun?: ClaudeRunner;
  /**
   * Runs the light gates on the touched files; the real fmt, lint and check unless a test gives
   * another.
   */
  readonly gates?: GateRunner;
  /**
   * The warm sessions the loop keeps, one for each thread. The loop makes them itself when it runs
   * the real `claude`; tests that give their own `run` have none.
   */
  readonly sessions?: WarmSessionPool;
  /**
   * How many threads may run at once; the setting `NOTORIOUS_DEV_THREADS` (1 to 8) or 3.
   */
  readonly threadCap?: number;
  /**
   * The scheduler, the file leases and the thread settings, made by the loop.
   */
  readonly hub?: ThreadHub;
  /**
   * Ends a thread's session when its change is committed or reverted (set by the loop).
   */
  readonly stale?: StaleSessions;
  /**
   * Starts a warm session. The owner's `claude` unless a test gives a stand-in.
   */
  readonly warmSpawn?: SessionSpawner;
  readonly log?: (line: string) => void;
}

/**
 * Runs the loop until `options.signal` aborts. Items are handled one at a time, in order.
 */
export async function runAgentLoop(options: AgentLoopOptions): Promise<void> {
  const changes: Change[] = [];
  // The deny list and the guard hook are written before the first run, and passed to every run.
  const settingsPath = options.settingsPath ?? join(options.store.root, "devloop.settings.json");
  await Deno.writeTextFile(settingsPath, guardSettings(options.root));
  // The variation step of design mode runs with these, which also deny every tool that writes.
  const readOnlyPath = join(options.store.root, "devloop.readonly.settings.json");
  await Deno.writeTextFile(readOnlyPath, readOnlySettings(options.root));
  await Deno.writeTextFile(join(options.store.root, NO_SERVERS_FILE), NO_SERVERS_CONFIG);
  // No run is in progress as the loop starts, so a mark a dead loop left behind is cleared.
  await new ChangeStore(options.store.root).clearAllRunning();
  const sessions = warmSessionsFor(options);
  const changeRecords = new ChangeStore(options.store.root);
  const run = options.run ?? sessionRunner(sessions);
  const hub = options.hub ?? new ThreadHub({
    folder: options.store.root,
    root: options.root,
    cap: options.threadCap ?? threadCap(Deno.env.get("NOTORIOUS_DEV_THREADS")),
    tell: (thread, words) =>
      options.store.addToThread(thread, "noted", "agent", words.slice(0, 300)),
    nameOf: async (thread) => `thread ${(await options.store.get(thread)).number}`,
  });
  await hub.open();
  options = {
    ...options,
    settingsPath,
    hub,
    readOnlySettingsPath: readOnlyPath,
    // A test's own runner, else the real claude, cold: never the warm session pool.
    designRun: options.designRun ?? options.run ?? spawnReadOnlyClaude,
    ...(sessions === undefined ? {} : { sessions }),
    ...(sessions === undefined ? {} : { stale: new StaleSessions(sessions, changeRecords) }),
    ...(run === undefined ? {} : { run }),
  };
  options.stale?.watch(options.signal);
  // Items waiting for the owner to confirm a run on a checkout with uncommitted changes.
  const waiting = new Set<string>();
  let queue = Promise.resolve();
  const handleLine = (line: string) => {
    queue = queue.then(() => handle(options, changes, waiting, line))
      .catch((error: unknown) => loggedFallback(error, undefined, "process"));
  };
  try {
    await watchFeedback({ store: options.store, emit: handleLine, signal: options.signal });
    await queue;
    // The runs the loop dispatched finish (or are stopped by the signal) before it returns.
    await hub.scheduler.idle();
  } finally {
    // No session outlives the loop, and no lease or settings file is left behind.
    sessions?.closeAll();
    await hub.close();
  }
}

/**
 * The pool of warm sessions for a loop that runs the real `claude`: none when a test gave its own
 * runner, or when the owner turned warm sessions off with `NOTORIOUS_DEV_WARM=off`, in which case
 * every run starts cold as before. A session that died tells its thread so.
 */
function warmSessionsFor(options: AgentLoopOptions): WarmSessionPool | undefined {
  if (options.sessions !== undefined) return options.sessions;
  if (options.run !== undefined || Deno.env.get("NOTORIOUS_DEV_WARM") === "off") return undefined;
  return new WarmSessionPool({
    spawn: options.warmSpawn ?? spawnWarmClaude,
    onRecovered: (threadId) =>
      void options.store.addToThread(threadId, "noted", "agent", RECOVERY_WORDS).catch((
        error: unknown,
      ) => loggedFallback(error, undefined, "process")),
  });
}

/**
 * The runner that uses the warm sessions: a run that names its thread goes to that thread's
 * session, any other starts cold.
 */
function sessionRunner(sessions: WarmSessionPool | undefined): ClaudeRunner | undefined {
  if (sessions === undefined) return undefined;
  return (prompt, root, onLine, signal, settingsPath, thread) =>
    thread === undefined ? spawnClaude(prompt, root, onLine, signal, settingsPath) : sessions.run(
      thread.id,
      { prompt, fullPrompt: thread.fullPrompt },
      { root, settingsPath },
      onLine,
      signal,
    );
}

/**
 * The id a watch line names.
 */
export function idOfLine(line: string): string | null {
  return /^feedback (?:new|message|reopened|reply) #\d+ (fb-[0-9a-z]{6,12}-[0-9a-f]{6})\b/.exec(
    line,
  )?.[1] ??
    null;
}

async function handle(
  options: AgentLoopOptions,
  changes: Change[],
  waiting: Set<string>,
  line: string,
): Promise<void> {
  const id = idOfLine(line);
  if (id === null) return;
  const { store } = options;
  const view = await store.get(id);
  if (view.kind === "message" && view.text.trim() === UNDO_MESSAGE) {
    return await undo(options, AGENT_NAME, changes, id);
  }
  const isReply = line.startsWith("feedback reply");
  const design = await dispatchDesign(
    {
      store,
      root: options.root,
      signal: options.signal,
      run: options.designRun ?? spawnClaude,
      settingsPath: options.readOnlySettingsPath,
      who: AGENT_NAME,
    },
    view,
    isReply,
  );
  if (design === "handled") return;
  if (isReply && waiting.has(id)) {
    // The only reply read as an answer to the question is the exact confirmation. It is the reply
    // this line carries that counts, never the newest one in the thread: two replies that land
    // between two reads of the store come as two lines, and the second must not be taken for the
    // first (it would start the run twice).
    const said = replyOfLine(line)?.trim();
    if (said !== RUN_ANYWAY_REPLY) return;
    waiting.delete(id);
    return dispatch(options, changes, id, false);
  }
  if (!isReply) {
    const dirty = await ownerDirtyFiles(options);
    if (dirty.length > 0) return await askFirst(options, waiting, id, dirty);
    try {
      await store.claim(id, AGENT_NAME);
    } catch (error) {
      // Another agent has it, which is its right; anything else is logged.
      loggedFallback(error, undefined, "process", ArgumentError);
      return;
    }
  }
  dispatch(options, changes, id, isReply);
}

/**
 * Hands a run to the scheduler and returns: the run starts when a slot is free (at once when fewer
 * than the cap are working), so the loop goes on reading the panel while threads work.
 */
function dispatch(
  options: AgentLoopOptions,
  changes: Change[],
  id: string,
  isReply: boolean,
): void {
  const { hub } = options;
  // A Stop pressed while the run waits for a slot counts: it is watched for from now.
  const queuedAt = Date.now();
  const run = () => change(options, changes, id, isReply, queuedAt);
  if (hub === undefined) void run();
  else void hub.scheduler.submit(id, run);
}

/**
 * The uncommitted files that are the owner's: every dirty file except those a thread holds now or
 * changed and has not yet had committed or reverted, which are the threads' own work.
 */
async function ownerDirtyFiles(options: AgentLoopOptions): Promise<string[]> {
  const dirty = await dirtyFiles(options.root);
  if (dirty.length === 0 || options.hub === undefined) return dirty;
  const owned = options.hub.heldFiles();
  for (const path of await new ChangeStore(options.store.root).openFiles()) {
    owned.add(path.toLowerCase());
  }
  return dirty.filter((path) => !owned.has(path.toLowerCase()));
}

/**
 * Claims the item and tells the owner what a run could touch, because the checkout has changes
 * that are not committed. The run waits for the reply "Run anyway".
 */
async function askFirst(
  options: AgentLoopOptions,
  waiting: Set<string>,
  id: string,
  dirty: readonly string[],
): Promise<void> {
  await options.store.claim(id, AGENT_NAME).catch((error: unknown) =>
    loggedFallback(error, undefined, "process", ArgumentError)
  );
  const shown = dirty.slice(0, 8).join(", ");
  const more = dirty.length > 8 ? ` and ${dirty.length - 8} more` : "";
  const words = `Your checkout has ${dirty.length} uncommitted file(s): ${shown}${more}. ` +
    `I edit this checkout in place, and Undo restores only the files I change. ` +
    `Press "${RUN_ANYWAY_REPLY}" to go ahead, or commit or stash first.`;
  waiting.add(id);
  await options.store.addToThread(id, "noted", "agent", words.slice(0, FEEDBACK_LIMITS.note));
}

/**
 * How many times a failed check is sent back to the agent before the owner is told.
 */
export const GATE_RETRIES = 2;

/**
 * A path the agent's edit tool named, as the snapshot names files: relative to the repository,
 * forward slashes.
 */
function agentPath(root: string, file: string): string {
  return relative(resolve(root), resolve(root, file)).replaceAll("\\", "/");
}

/**
 * One run of the agent on `prompt`: turns its stream into progress lines and answers its final
 * words and whether it finished cleanly.
 */
async function runAgent(
  options: AgentLoopOptions,
  turn: AgentTurn,
  steps: StepTracker,
  signal: AbortSignal,
  timer: RunTimer,
  early: SpeculativeGates,
): Promise<{ readonly done: boolean; readonly answer: string; readonly edited: string[] }> {
  let answer = "";
  const edited: string[] = [];
  let ok = false;
  const onLine = (raw: string) => {
    timer.mark("firstLine", true);
    const touched = editedFiles(raw);
    if (touched.length > 0) {
      timer.mark("firstEdit", true);
      timer.mark("lastEdit");
    }
    edited.push(...touched);
    early.feed(raw);
    options.hub?.observe(turn.thread.id, raw);
    // Every tool the agent uses and every word it says becomes a step or a line of the thread now.
    steps.feed(raw);
    const meaning: StreamMeaning = readStreamLine(raw);
    if (meaning.kind === "progress") timer.mark("firstStep", true);
    if (meaning.kind === "done") {
      answer = meaning.text;
      ok = meaning.ok;
      timer.mark("result");
    }
  };
  const run = options.run ?? spawnClaude;
  timer.mark("spawned");
  const exited = await run(
    turn.prompt,
    options.root,
    onLine,
    signal,
    options.settingsPath,
    turn.thread,
  )
    .catch((error: unknown) => loggedFallback(error, false, "process"));
  return { done: exited && ok, answer, edited };
}

/**
 * What one run of an item needs, gathered so the attempts can be a function of their own.
 */
interface Run {
  readonly options: AgentLoopOptions;
  readonly changes: Change[];
  readonly id: string;
  readonly isReply: boolean;
  readonly say: Say;
  readonly before: string;
  readonly started: number;
  readonly steps: StepTracker;
  readonly stopper: AbortController;
  readonly runSignal: AbortSignal;
  readonly timer: RunTimer;
  /**
   * Clears the thread's running mark, before the run's last word (ADR-0619).
   */
  readonly stopRunning: () => Promise<void>;
}

/**
 * One run on a thread. The thread is marked as running until the run's last word is said, so the
 * panel's Done and Revert wait for it (ADR-0619).
 */
async function change(
  options: AgentLoopOptions,
  changes: Change[],
  id: string,
  isReply: boolean,
  queuedAt: number = Date.now(),
): Promise<void> {
  const records = new ChangeStore(options.store.root);
  const stopRunning = () =>
    records.clearRunning(id).catch((error: unknown) => loggedFallback(error, undefined, "process"));
  // Everything that can fail is inside the try, so the thread's running mark and its leases are
  // let go of however the run ends, a failure of the setup included.
  try {
    await records.markRunning(id).catch((error: unknown) =>
      loggedFallback(error, undefined, "process")
    );
    // The thread's own settings name it to the guard hook, so its writes wait for its leases.
    // A design thread's also fences the vendored kit, which a sync overwrites.
    const design = (await options.store.get(id)).capture?.design !== undefined;
    const own = options.hub === undefined
      ? options
      : { ...options, settingsPath: await options.hub.settingsFor(id, design) };
    // A Done or a Revert since the last run left the session's picture of the files out of date.
    await options.stale?.check(id).catch((error: unknown) =>
      loggedFallback(error, undefined, "process")
    );
    await runChange(own, changes, id, isReply, stopRunning, queuedAt);
  } catch (error) {
    // A failure before or around the run is logged, and the thread is told in plain words, so it
    // never sits claimed with nothing said. The files are as they were.
    loggedFallback(error, undefined, "process");
    await options.store.addToThread(
      id,
      "noted",
      "agent",
      "I could not start this run, so nothing was changed. Your work is safe. Send your message again.",
    ).catch((failure: unknown) => loggedFallback(failure, undefined, "process"));
  } finally {
    await stopRunning();
    // However the run ended, a crash included, the files it held go to the threads waiting for them.
    await options.hub?.release(id);
    await options.stale?.note(id).catch((error: unknown) =>
      loggedFallback(error, undefined, "process")
    );
  }
}

async function runChange(
  options: AgentLoopOptions,
  changes: Change[],
  id: string,
  isReply: boolean,
  stopRunning: () => Promise<void>,
  queuedAt: number,
): Promise<void> {
  const { store, root } = options;
  const say: Say = (kind, text) =>
    store.addToThread(id, kind, "agent", text.slice(0, 300)).catch((error: unknown) =>
      loggedFallback(error, undefined, "process")
    );
  // The run starts the moment it is claimed: a Stop pressed during the snapshot below still counts.
  const started = Date.now();
  const timer = new RunTimer();
  timer.mark("claimed");
  await say("progress", "Reading your request");
  // One snapshot before the first run covers every retry, so Undo puts back the whole change.
  const before = await snapshotTree(root);
  timer.mark("snapshot");
  // The Stop button aborts this run only; the owner's signal for the whole loop ends it too.
  const stopper = new AbortController();
  // A Stop is looked for from the time the thread queued, so one pressed while it waited for a slot
  // (or for the snapshot) still ends the run, which starts already stopped.
  const stopSince = new Date(Math.min(queuedAt, started)).toISOString();
  const closeStopWatch = watchForStop(store, id, stopSince, stopper);
  if (await stopRequested(store, id, stopSince)) stopper.abort();
  const steps = new StepTracker((kind, text) => store.addToThread(id, kind, "agent", text));
  try {
    await attempts({
      options,
      changes,
      id,
      isReply,
      say,
      before,
      started,
      steps,
      stopper,
      runSignal: AbortSignal.any([options.signal, stopper.signal]),
      timer,
      stopRunning,
    });
  } finally {
    closeStopWatch();
    await appendTiming(join(store.root, "timing.jsonl"), timer.record());
    // A step still open when the run ends, by a crash too, is closed so the thread shows no work.
    await steps.close(stopper.signal.aborted ? "stopped" : "failed");
  }
}

/**
 * Works out which files the agent's run moved for the request, puts an edit the request did not
 * need back before it is remembered (so Undo never holds it), and remembers the change as soon as
 * files moved, finished or not, so Undo always works.
 */
async function settleFiles(
  run: Run,
  request: string,
  agentFiles: ReadonlySet<string>,
  after: string,
): Promise<{ kept: TouchedFile[]; putBack: string[] }> {
  const { options, changes, id, say, before } = run;
  const moved = await touchedBetween(options.root, before, after);
  const own = await agentOnly(moved, agentFiles, say);
  const split = await putBackOffTopic(options, say, request, { before, after }, own);
  // Runs of several threads interleave in the list, so a repeat of this run's own entry is found by
  // its thread and its starting tree, not by its place.
  const repeat = changes.findLastIndex((change) => change.id === id && change.before === before);
  if (repeat >= 0) changes.splice(repeat, 1);
  if (split.kept.length > 0) changes.push({ id, before, after, files: split.kept });
  return split;
}

/**
 * What the agent is asked on one attempt: the words to send now, and the whole prompt that stands
 * in for them when its warm session has to start again.
 */
interface AgentTurn {
  readonly prompt: string;
  readonly thread: ThreadTurn;
}

/**
 * What the attempts of one run gather as they go.
 */
interface Gathered {
  // The answer to the owner's request is the first attempt's; a later one only repairs failed checks.
  answer: string;
  checks: string;
  files: TouchedFile[];
  build: BuildWait | null;
  readonly putBack: string[];
  readonly agentFiles: Set<string>;
}

/**
 * How one attempt ended: the run is over (stopped, failed, or checks never passed), the checks
 * passed, or the agent is sent back with what failed.
 */
type AttemptEnd = { readonly kind: "over" } | { readonly kind: "passed" } | {
  readonly kind: "retry";
  readonly next: AgentTurn;
};

/**
 * The checks for `files`: the early run when the stream proved it current, else a run now.
 */
async function runChecks(
  run: Run,
  early: SpeculativeGates,
  files: readonly TouchedFile[],
): Promise<GateResult[]> {
  const ready = early.take(files);
  if (ready !== null) {
    run.timer.speculative = true;
    const results = await ready;
    run.timer.mark("gatesDone");
    markGates(run.timer, results);
    return results;
  }
  run.timer.mark("gatesStart");
  const results = await (run.options.gates ?? runLightGates)(run.options.root, files);
  run.timer.mark("gatesDone");
  markGates(run.timer, results);
  return results;
}

async function attempts(run: Run): Promise<void> {
  const { options, id, isReply, say, started } = run;
  const view = await options.store.get(id);
  const request = requestText(view);
  // A Pick waiting on the thread (design mode's reply that names the variation to write) goes in
  // the first prompt of the turn, warm or cold, because the owner's reply alone does not carry it.
  const pick = await pendingPick(options.store.root, id);
  const pickText = pick === null ? [] : await pickPrompt(options.root, view, pick);
  const fullPrompt = promptFor([...showLines(view), ...pickText]);
  // A thread whose session is warm already holds the request, so only the owner's reply is sent;
  // the whole prompt travels beside it for the day the session has to start again.
  run.timer.warm = options.sessions?.isWarm(id) === true;
  const followUp = followUpPrompt(view, fullPrompt);
  const warmPrompt = followUp === fullPrompt ? followUp : [followUp, ...pickText].join("\n");
  let turn: AgentTurn = {
    prompt: run.timer.warm ? warmPrompt : fullPrompt,
    thread: { id, fullPrompt },
  };
  const gathered: Gathered = {
    answer: "",
    checks: "",
    files: [],
    build: null,
    putBack: [],
    agentFiles: new Set(),
  };
  const direct = pick === null ? null : await directPick(options.root, view, pick);
  for (let attempt = 0; attempt <= GATE_RETRIES; attempt++) {
    const end = await attemptOnce(run, { attempt, turn, request, gathered, direct });
    if (end.kind === "over") return;
    if (end.kind === "passed") break;
    turn = end.next;
  }
  await run.stopRunning();
  const { answer, checks, files, putBack, build } = gathered;
  await finishRun(options, say, run.timer, {
    id,
    isReply,
    started,
    files,
    answer,
    checks,
    request,
    putBack,
    build,
    pick,
  });
}

/**
 * The inputs of one attempt.
 */
interface Attempt {
  readonly attempt: number;
  readonly turn: AgentTurn;
  readonly request: string;
  readonly gathered: Gathered;
  /**
   * What a canvas block's pick wrote without the agent; used on the first attempt only.
   */
  readonly direct?: Awaited<ReturnType<typeof directPick>>;
}

/**
 * One go at the request: the agent runs, the files it moved are settled, and the checks run on
 * them. A run that was stopped, failed, or never passed its checks is over; failed checks send the
 * agent back with what they reported.
 */
async function attemptOnce(run: Run, attempt: Attempt): Promise<AttemptEnd> {
  const { options, before } = run;
  const { root } = options;
  // Each attempt starts from the tree as it is, so an edit the owner made while the checks ran
  // is outside the agent's run, and the record's gap check finds it.
  const start = attempt.attempt === 0 ? before : await snapshotTree(root);
  const early = new SpeculativeGates(
    root,
    options.gates ?? runLightGates,
    (file) => agentPath(root, file),
  );
  early.onStart(() => run.timer.mark("gatesStart"));
  try {
    const settled = await runAndSettle(run, attempt, early, start);
    if (settled.end !== null) return settled.end;
    return await checkRun(run, attempt, early, settled.remember);
  } finally {
    early.cancel();
  }
}

/**
 * Remembers the run in the thread's change record with the checks' result so far.
 */
type Remember = (checks: string, checksPassed: boolean) => Promise<void>;

/**
 * Runs the agent once and settles the files it moved. Answers how the attempt ended when it did
 * (stopped, or the agent failed), else how to remember it.
 */
async function runAndSettle(
  run: Run,
  attempt: Attempt,
  early: SpeculativeGates,
  start: string,
): Promise<{ readonly end: AttemptEnd | null; readonly remember: Remember }> {
  const { options, id, say, steps, stopper } = run;
  const { gathered } = attempt;
  const result = attempt.attempt === 0 && attempt.direct
    ? directResult(attempt.direct, options.root, run.timer)
    : await runAgent(options, attempt.turn, steps, run.runSignal, run.timer, early);
  // Steps and words are on the thread before any status is written after them (a stopped or failed run
  // closes its open steps first), so the thread never shows a step after the fix or the stop.
  if (stopper.signal.aborted) await steps.close("stopped");
  else if (!result.done) await steps.close("failed");
  else await steps.flush();
  if (attempt.attempt === 0 || gathered.answer === "") gathered.answer = result.answer;
  for (const file of result.edited) gathered.agentFiles.add(agentPath(options.root, file));
  const after = await snapshotTree(options.root);
  const split = await settleFiles(run, attempt.request, gathered.agentFiles, after);
  gathered.files = split.kept;
  for (const path of split.putBack) {
    if (!gathered.putBack.includes(path)) gathered.putBack.push(path);
  }
  const remember: Remember = (checks, checksPassed) =>
    rememberRun(options, id, { before: start, after, files: gathered.files, checks, checksPassed });
  if (stopper.signal.aborted && !options.signal.aborted) {
    await remember("", false);
    await stopped(run, gathered.files);
    return { end: { kind: "over" }, remember };
  }
  if (!result.done) {
    await remember("", false);
    await run.stopRunning();
    await say("noted", `I could not finish this. ${gathered.answer}`.trim());
    await say("progress", "Failed");
    return { end: { kind: "over" }, remember };
  }
  return { end: null, remember };
}

/**
 * Runs the checks on the files the agent moved, with the wait for the page's build beside them,
 * and decides what their result means.
 */
async function checkRun(
  run: Run,
  attempt: Attempt,
  early: SpeculativeGates,
  remember: Remember,
): Promise<AttemptEnd> {
  const { options, say } = run;
  const { gathered } = attempt;
  // The page's build and the checks run side by side; a failure goes back to the agent, then to
  // the owner. A wait left from an earlier attempt is dropped first.
  gathered.build?.cancel();
  gathered.build = startBuildWait(
    gathered.files,
    options.statusPath,
    run.started,
    options.buildWaitMs ?? BUILD_WAIT_MS,
    options.signal,
  );
  const results = await runChecks(run, early, gathered.files);
  gathered.checks = gateLine(results);
  await say("progress", gathered.checks);
  await remember(gathered.checks, results.every((gate) => gate.passed));
  return await afterChecks(run, attempt.attempt, results, attempt.turn, gathered);
}

/**
 * What the agent is told, beside the failure, when its session had to start again on a retry.
 */
const RETRY_CONTEXT = "Your earlier edit for this request is already in the files.";

/**
 * Decides what failed or passed checks mean for the run: passed, back to the agent while it has
 * retries left, else over with the owner told.
 */
async function afterChecks(
  run: Run,
  attempt: number,
  results: readonly GateResult[],
  turn: AgentTurn,
  gathered: Gathered,
): Promise<AttemptEnd> {
  if (results.every((gate) => gate.passed)) return { kind: "passed" };
  // A run that is not done has no page to wait for.
  gathered.build?.cancel();
  gathered.build = null;
  if (attempt < GATE_RETRIES) {
    const failure = gateFailurePrompt(results);
    const fullPrompt = `${turn.thread.fullPrompt}

${RETRY_CONTEXT}
${failure}`;
    return { kind: "retry", next: { prompt: failure, thread: { id: turn.thread.id, fullPrompt } } };
  }
  await run.stopRunning();
  await run.say(
    "noted",
    `The checks still fail, so I am not calling this done. ${gateLine(results)}`,
  );
  await run.say("progress", "Checks failed");
  return { kind: "over" };
}

/**
 * Ends a run the owner stopped: says what stays, and sets the thread aside (a reply goes on).
 */
async function stopped(run: Run, files: readonly TouchedFile[]): Promise<void> {
  await run.stopRunning();
  const kept = files.length === 0
    ? "Nothing was changed."
    : `${files.length} file(s) were already changed and stay; Undo puts them back.`;
  await run.say("noted", `Stopped. ${kept}`);
  await run.say("progress", "Stopped");
  await run.options.store.dismiss(run.id, "owner", "Stopped by you");
}

/**
 * Records one run in the thread's change record, which the server's Done and Revert read. A run
 * that moved no file records nothing. A failure to record is logged and never stops the loop. A
 * file the record cannot hold (an unsafe path, or more files than it keeps) is told in the thread,
 * because Done and Revert will not cover it.
 */
async function rememberRun(
  options: AgentLoopOptions,
  id: string,
  run: {
    readonly before: string;
    readonly after: string;
    readonly files: readonly TouchedFile[];
    readonly checks: string;
    readonly checksPassed: boolean;
  },
): Promise<void> {
  const all = run.files.map((file) => file.path);
  const kept = all.filter(isChangePath).slice(0, MAX_CHANGE_FILES);
  if (kept.length < all.length) {
    const left = all.filter((path) => !kept.includes(path)).slice(0, 8).join(", ");
    await options.store.addToThread(
      id,
      "noted",
      "agent",
      `Done and Revert do not cover these files, so handle them yourself: ${left}.`.slice(0, 300),
    ).catch((error: unknown) => loggedFallback(error, undefined, "process"));
  }
  if (kept.length === 0) return;
  await new ChangeStore(options.store.root).record(id, { ...run, files: kept }).catch((
    error: unknown,
  ) => loggedFallback(error, undefined, "process"));
}

/**
 * The status file's usual place beside a bundle folder, for callers that have only the folder.
 */
export function statusPathIn(folder: string): string {
  return join(folder, "page.status.json");
}
