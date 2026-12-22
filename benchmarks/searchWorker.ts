/**
 * @module
 * The search worker benchmark (ADR-0145 addendum): the search budgets held at 100,000 blocks
 * through the real core and the real search worker, not the engine alone (`benchmarks/search.ts`).
 * A vault of 100,000 blocks over 100 boards is made through the core, as a person's edits make
 * it, and then three cores open it in turn, each with the search folder a different way:
 *
 * 1. Built: the index has read every board. A keystroke's `search.query` round trip through the
 *    page bridge is timed (`search.query.100k.mid`), a word typed into a note is timed until
 *    `search.query` finds it (`search.edit-searchable`), and the worker reports its memory after a
 *    collection (`search.memory.100k`). An agent of the whole vault then searches the typed phrases
 *    through the real MCP gateway (#1491, ADR-0350): the core's `vault.search` is held to
 *    `search.query.100k.mid`, and `vault_search` with each hit's snippet read from its board to
 *    `mcp.read.p95`. The core then closes and saves the index.
 * 2. Rebuilt: a core with an empty search folder opens the vault, so every board is read from its
 *    history. The time to read them all is held to `search.rebuild.100k.weak`. Meanwhile a person
 *    types a letter every 25 ms and an edit lands every 100 ms: the keystrokes' 95th percentile is
 *    held to `search.query.100k.mid`, and their 99th percentile to `search.query.100k.weak`
 *    (with the slowest keystroke with every board read), the weak-laptop profile this repository
 *    settles on when no weak laptop is at hand (ADR-0145 addendum). The slowest keystroke while
 *    boards are read is reported and not held: it is set by stalls of the core's own thread as a
 *    vault opens, which the probe in the addendum found.
 * 3. Reopened: a core with the folder the second one saved opens the vault again. The time to the
 *    first answer is held to `search.reopen.first-answer.100k` and the time until every board has
 *    been compared with its history to `search.reopen.compared.100k`; keystrokes typed in between
 *    are held as in the second run.
 *
 * The whole run is made twice (#1485, ADR-0154 addendum), the second time on an encrypted vault:
 * the vault worker seals every file of the vault and the search worker seals every index file it
 * writes, under the key derived for device caches, and opens them on the reopened run. Both are held
 * to the same budgets, none raised, so the cost of sealing in the reopen (the saved index is read,
 * opened and decoded, against 50,000 blocks answered 1.2 to 1.5 s after the vault opens when it was
 * plain) and the query budgets, which sealing at load and save must not touch, are measured.
 *
 * It must run with `--v8-flags=--expose-gc` (the task does), or the worker's memory counts garbage
 * still waiting to go and is reported as not measured. Run it on a quiet machine, with
 * `deno task benchmark:search-worker [blocks]`; on Windows, `start /affinity 3 /b /wait` before the
 * command holds it to two cores, the weak-laptop profile's other half.
 *
 * With `--trace-handlers` (after the blocks and `plain`, as in `deno task benchmark:search-worker
 * 100000 plain --trace-handlers`) the core's thread's message handlers (and with `--trace-timers` its timer callbacks) are timed
 * (`handlerTrace.ts`), and each stall of 25 ms or more is printed with the handlers that started in it,
 * longest first, by message type and never by contents (#1532). It is for finding what stalls the
 * thread; use it instead of `--cpu-prof`, which makes the vault worker miss its ping.
 * On Windows a timer resolves on the system's tick of 15.6 ms, so a keystroke that waits on one reads 0, 16
 * or 31 ms and the stall watcher cannot see a stall under a tick; the goal is read from the handlers'
 * own timing, the `slow handler` lines, and from the keystroke's 95th percentile (ADR-0497).
 */
// A generated board holds stickies, frames and shapes, the plugins' kinds, so its model joins first
// (ADR-0368), and each core starts its board-reading workers from the app's entries and plans its
// edits in the app's board worker with the plugins' commands, as the app's core does (ADR-0384).
import "../apps/desktop/plugins/modelJoin.ts";
import { BOARD_WORKER_URL } from "../apps/desktop/plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../apps/desktop/plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../apps/desktop/workers/workerUrls.ts";
import { join } from "@std/path";
import { allowSlowThreadStart } from "@notorious/core/testing";
import { AppCore, composeWorkerEntries, PageBridge, type SecretPort } from "@notorious/core";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { type CommandCall, SEARCH_RESULTS, type SearchResults } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { FormatError, InvalidOperationError, TimeoutError } from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import type { IndexedBlock } from "@notorious/search";
import { printLine, printTable } from "../tools/terminal.ts";
import { type Measurement, missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import {
  describeRun,
  type HandlerRun,
  slowestRuns,
  stallsOf,
  traceHandlers,
} from "./handlerTrace.ts";
import { type DescribeSplit, describeSplitOf } from "./describeSplit.ts";
import type { DescribeTiming } from "../packages/core/src/pageSearch.ts";
import { percentile, pick, roundToTenth } from "./sampling.ts";
import { BOARDS, keystrokesOf, searchCorpus, TYPED } from "./search.ts";
import { seededRandom } from "@notorious/model";

/**
 * How long a person waits between letters while the benchmark types: fast typing.
 */
export const KEYSTROKE_GAP_MS = 25;

/**
 * How long between the edits another writer makes while the benchmark types.
 */
export const WRITER_GAP_MS = 100;

/**
 * How many words are typed into notes and timed until found.
 */
export const EDIT_TRIALS = 40;

/**
 * The most a wait for the index may take before the benchmark gives up on it: far past every
 * budget, so a worker that never answers fails the run rather than hanging it.
 */
export const GIVE_UP_MS = 1_800_000;

/**
 * One measured run.
 */
export interface SearchWorkerResult {
  readonly blocks: number;
  readonly boards: number;
  /**
   * How many logical cores the machine has; the weak-laptop profile is a run on two.
   */
  readonly cores: number;
  /**
   * A keystroke's `search.query` round trip through the core, p95, with every board read.
   */
  readonly idleKeystrokeP95Ms: number;
  readonly idleKeystrokeMaxMs: number;
  /**
   * The keystrokes typed while boards were being read (rebuilt and reopened), with an edit
   * landing every 100 ms: how many, p95, p99 and the slowest.
   */
  readonly readingKeystrokes: number;
  readonly readingKeystrokeP95Ms: number;
  readonly readingKeystrokeP99Ms: number;
  readonly readingKeystrokeMaxMs: number;
  /**
   * The core's own thread while the vaults open and boards are read: the longest time its event
   * loop went without running a timer set 2 ms ahead, and how many times it went 25 ms or more
   * (#1487). Reported, not held: a keystroke waits behind such a stall.
   */
  readonly coreStallMaxMs: number;
  readonly coreStallCount: number;
  /**
   * The same stall while each board's 1,000 blocks are added as one change (a bulk paste), the
   * longest the core's thread went without running a timer.
   */
  readonly bulkStallMaxMs: number;
  readonly editSearchableP95Ms: number;
  readonly editSearchableMaxMs: number;
  /**
   * An agent's `vault_search` with every board read (#1491): the core's `vault.search` command
   * alone, and the tool end to end through the MCP gateway, which also reads each hit's block from
   * its board for the title and snippet; p95 and slowest of the tool, over the phrases typed.
   */
  readonly vaultSearchCommandP95Ms: number;
  readonly vaultSearchToolP95Ms: number;
  readonly vaultSearchToolMaxMs: number;
  /**
   * The page's `search.describe` for the 20 best hits of each phrase typed (ADR-0478), with every
   * board read: the core reads those hits' boards in the search worker and cuts each snippet; p95
   * and slowest, over the phrases.
   */
  readonly describeP95Ms: number;
  readonly describeMaxMs: number;
  /**
   * Where a describe's time went (ADR-0501): reported, not held.
   */
  readonly describeBoards: number;
  readonly describeHistoryP95Ms: number;
  readonly describeImportP95Ms: number;
  readonly describeImportSumP95Ms: number;
  readonly describeTransferP95Ms: number;
  readonly describeStateKbP95: number;
  /**
   * From opening the vault with no saved index until every board is read.
   */
  readonly rebuildMs: number;
  /**
   * From opening the vault with the saved index until a query finds something.
   */
  readonly reopenFirstAnswerMs: number;
  /**
   * From opening the vault with the saved index until every board is compared with its history.
   */
  readonly reopenComparedMs: number;
  /**
   * The worker's heap and the buffers outside it after a collection, or NaN when it could not
   * collect.
   */
  readonly memoryMb: number;
}

/**
 * A core running one benchmark phase and the folders it works in.
 */
interface Phase {
  readonly core: AppCore;
  readonly bridge: PageBridge;
}

/**
 * Where a run keeps its vault and the search folders of its phases.
 */
interface Places {
  readonly root: string;
  readonly vaults: string;
  readonly built: string;
  readonly rebuilt: string;
  /**
   * The key store holding an encrypted run's vault key, which the core makes with the vault, or
   * null for a plain run.
   */
  readonly encryption: { readonly kept: Map<string, string> } | null;
}

/**
 * The name of the vault every run makes.
 */
const VAULT_NAME = "Search benchmark vault";

/**
 * A key store in memory, standing in for Credential Manager, which the core reads an encrypted
 * vault's key from.
 */
function memorySecrets(kept: Map<string, string>): SecretPort {
  return {
    available: true,
    put: (target, secret) => Promise.resolve(void kept.set(target, secret)),
    get: (target) => Promise.resolve(kept.get(target) ?? null),
    remove: (target) => Promise.resolve(void kept.delete(target)),
  };
}

/**
 * Makes the run's vault and opens it in `core`: through the app's command for a plain run, or an
 * encrypted vault whose key is put in the key store for the core to read.
 */
async function makeVault(core: AppCore, places: Places): Promise<void> {
  // The core makes the vault, with every device's signing and, for an encrypted run, a key it puts
  // in the key store; a vault made some other way would be an older vault this version refuses.
  await core.createVault(VAULT_NAME, places.vaults, undefined, places.encryption !== null);
}

/**
 * Waits `ms` milliseconds.
 */
function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Starts a core with the search index kept in `searchFolder`, as the app starts it.
 */
async function startPhase(places: Places, searchFolder: string): Promise<Phase> {
  composeWorkerEntries(APP_WORKER_ENTRIES);
  allowSlowThreadStart();
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Benchmark",
    defaultLocation: places.vaults,
    journalFolder: join(places.root, "app data", "journal"),
    searchFolder,
    pluginCommands: CORE_PLUGIN_PACKAGES,
    boardWorker: BOARD_WORKER_URL,
    // The corpus holds table blocks, and tables are held in the alpha (ADR-0424): the developer
    // switch turns them on, as the content benchmarks do.
    unreleasedPlugins: true,
    ...(places.encryption === null ? {} : { secrets: memorySecrets(places.encryption.kept) }),
  }, () => newId());
  return { core, bridge: new PageBridge(core) };
}

/**
 * Stops a phase's core, which saves the index first.
 */
async function endPhase(phase: Phase): Promise<void> {
  phase.bridge.close();
  await phase.core.close();
  // The documents the core held are freed when the runtime collects them, a batch that takes
  // 300 to 400 ms on this thread for a vault of 100,000 blocks. It is collected here, before the
  // next phase is timed, so a stall the next phase reads is its own and not the last one's.
  collect();
  await pause(FINALIZE_PAUSE_MS);
}

/**
 * How long a phase's end waits for the runtime to free what it collected, in milliseconds.
 */
const FINALIZE_PAUSE_MS = 600;

/**
 * Collects garbage when the runtime was started with `--expose-gc` (the task does).
 */
function collect(): void {
  const collector: unknown = Reflect.get(globalThis, "gc");
  if (typeof collector === "function") Reflect.apply(collector, globalThis, []);
}

/**
 * The `add` call for a corpus block, laid out in rows of forty. The corpus calls a text block
 * "text"; the board calls it `textBlock`.
 */
export function addCall(block: IndexedBlock, at: number): CommandCall {
  const kind = block.kind === "text" ? "textBlock" : block.kind;
  const fields = {
    id: block.id,
    kind,
    x: (at % 40) * 340,
    y: Math.floor(at / 40) * 200,
    w: 320,
    h: 180,
    text: block.text,
    ...(block.title === "" ? {} : { title: block.title }),
  };
  return { command: "board.block.add", input: { block: fields } };
}

/**
 * Makes `count` boards in one project of the open vault and answers their ids.
 */
async function createBoards(core: AppCore, count: number): Promise<string[]> {
  const project = ownField(
    await core.runCommand("vault.project.create", { name: "Search benchmark" }),
    "created",
  );
  const boards: string[] = [];
  for (let at = 0; at < count; at++) {
    const board = ownField(
      await core.runCommand("vault.board.create", { name: `Board ${at}`, parent: project }),
      "board",
    );
    if (typeof board !== "string") {
      throw new FormatError({ message: "vault.board.create answered no board" });
    }
    boards.push(board);
  }
  return boards;
}

/**
 * Adds the corpus to the boards, a board at a time as one change each: block `block-<n>` goes to
 * the board `n % boards`, the way `searchCorpus` spreads them.
 */
async function fillBoards(
  core: AppCore,
  boards: readonly string[],
  corpus: readonly IndexedBlock[],
): Promise<void> {
  for (const [at, board] of boards.entries()) {
    const own = corpus.filter((block) => block.board === `board-${at}`);
    const result = await core.run(board, own.map(addCall), null);
    if (!result.ok) {
      throw new InvalidOperationError({
        message: `filling a board was refused: ${result.message}`,
      });
    }
  }
}

/**
 * One `search.query` through the page bridge as the field sends it, and how long it took.
 */
async function timedQuery(
  bridge: PageBridge,
  query: string,
): Promise<{ results: SearchResults; ms: number }> {
  const started = performance.now();
  const reply = await bridge.call("search.query", { query, limit: 20 });
  const ms = performance.now() - started;
  if (!reply.ok) throw new InvalidOperationError({ message: reply.error.message });
  return { results: SEARCH_RESULTS.read(reply.value, "search"), ms };
}

/**
 * Times the page's `search.describe` for the best 20 hits of each typed phrase, as the results
 * panel asks after its query (ADR-0478): the hits' boards are read from their histories.
 */
async function timeDescribe(
  bridge: PageBridge,
  core: AppCore,
): Promise<{ readonly times: number[]; readonly split: DescribeSplit }> {
  const times: number[] = [];
  const timings: (readonly DescribeTiming[])[] = [];
  for (const { query } of keystrokesOf()) {
    const { results } = await timedQuery(bridge, query);
    const hits = results.hits.map(({ board, id }) => ({ board, id }));
    if (hits.length === 0) continue;
    const started = performance.now();
    const reply = await bridge.call("search.describe", { hits, words: results.words });
    times.push(performance.now() - started);
    timings.push(core.pageSearch.lastTimings);
    if (!reply.ok) throw new InvalidOperationError({ message: reply.error.message });
  }
  return { times, split: describeSplitOf(timings, times) };
}

/**
 * Times every keystroke of the typed phrases, `rounds` times over, as a person pauses between
 * letters (`gap` is zero for the idle run, which asks as fast as answers come).
 */
async function typeKeystrokes(bridge: PageBridge, rounds: number, gap: number): Promise<number[]> {
  const times: number[] = [];
  for (let round = 0; round < rounds; round++) {
    for (const { query } of keystrokesOf()) {
      times.push((await timedQuery(bridge, query)).ms);
      if (gap > 0) await pause(gap);
    }
  }
  return times;
}

/**
 * A flag a loop reads to know the work it runs beside is over.
 */
interface Over {
  done: boolean;
}

/**
 * Runs `work` and, beside it, a person typing a letter every `KEYSTROKE_GAP_MS` and another
 * writer adding a letter to `note` every `WRITER_GAP_MS`; answers the time of each keystroke.
 */
async function withLoad(
  phase: Phase,
  target: { readonly board: string; readonly note: string },
  work: Promise<unknown>,
): Promise<number[]> {
  // Two loops run beside `work` until it ends: the person typing and the other writer editing.
  const over: Over = { done: false };
  const finished = work.finally(() => {
    over.done = true;
  });
  const typing = (async () => {
    const times: number[] = [];
    while (!over.done) {
      for (const { query } of keystrokesOf()) {
        if (over.done) break;
        times.push((await timedQuery(phase.bridge, query)).ms);
        await pause(KEYSTROKE_GAP_MS);
      }
    }
    return times;
  })();
  const writing = (async () => {
    for (let at = 0; !over.done; at++) {
      const insert = { id: target.note, at, text: "a" };
      await phase.core.run(
        target.board,
        [{ command: "board.text.insert", input: insert }],
        null,
      );
      await pause(WRITER_GAP_MS);
    }
  })();
  const [times] = await Promise.all([typing, writing, finished]);
  return times;
}

/**
 * A word no corpus word looks like, for edit number `at`: letters only, so no tokenizer splits it.
 */
export function newWord(at: number): string {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  let word = "kestrel";
  let value = at + 1;
  while (value > 0) {
    word += letters[value % letters.length] ?? "a";
    value = Math.floor(value / letters.length);
  }
  return word;
}

/**
 * Types a new word into a note `trials` times, each timed from the edit until `search.query`
 * finds the note by that word.
 */
async function timeEdits(
  phase: Phase,
  target: { readonly board: string; readonly notes: readonly string[] },
  trials: number,
): Promise<number[]> {
  const times: number[] = [];
  for (let trial = 0; trial < trials; trial++) {
    const note = pick(target.notes, seededRandom(trial + 1), "note");
    const word = newWord(trial);
    const started = performance.now();
    const insert = { id: note, at: 0, text: `${word} ` };
    const result = await phase.core.run(
      target.board,
      [{ command: "board.text.insert", input: insert }],
      null,
    );
    if (!result.ok) throw new InvalidOperationError({ message: `an edit was refused` });
    let found = false;
    while (!found) {
      found = (await timedQuery(phase.bridge, word)).results.hits.some((hit) => hit.id === note);
      if (!found && performance.now() - started > GIVE_UP_MS) {
        throw new TimeoutError({ message: "an edit never became searchable" });
      }
    }
    times.push(performance.now() - started);
  }
  return times;
}

/**
 * Polls `search.query` until it finds something, and answers how long that took from `started`.
 * The first answer includes starting the search worker, which a person's first search after
 * launch waits for too; it is not a keystroke, so it is timed apart from them.
 */
async function timeFirstAnswer(phase: Phase, started: number): Promise<number> {
  // The first answer is the first query that finds a word the corpus holds on most boards.
  while ((await timedQuery(phase.bridge, "budget")).results.total === 0) {
    if (performance.now() - started > GIVE_UP_MS) {
      throw new TimeoutError({ message: "search never answered after the vault opened" });
    }
    await pause(2);
  }
  return performance.now() - started;
}

/**
 * How long a stall of the core's thread must last to be counted, in milliseconds.
 */
export const STALL_COUNTED_MS = 25;

/**
 * The handler runs a `--trace-handlers` run keeps (benchmarks/handlerTrace.ts), live; empty
 * otherwise, so a stall is only counted.
 */
let tracedRuns: readonly HandlerRun[] = [];

/**
 * Watches this thread, which hosts the core, for stalls: a timer set 2 ms ahead is run again and
 * again, and the time it ran late is a time the thread did nothing else. `stop` answers the
 * longest wait and how many were `STALL_COUNTED_MS` or more.
 */
export function watchStalls(): () => { readonly maxMs: number; readonly count: number } {
  let last = performance.now();
  let maxMs = 0;
  let count = 0;
  const named: string[] = [];
  const timer = setInterval(() => {
    const now = performance.now();
    const late = now - last;
    if (late >= STALL_COUNTED_MS) {
      count++;
      // With `--trace-handlers`, the handlers that started in the stall are named.
      const started = stallsOf(tracedRuns, last, now);
      const covered = started.reduce((sum, run) => sum + run.durationMs, 0);
      if (started.length > 0) {
        named.push(
          `${roundToTenth(late)} ms: ${started.map(describeRun).join("; ")}` +
            ` (the five cover ${roundToTenth(covered)} ms)`,
        );
      }
    }
    last = now;
    if (late > maxMs) maxMs = late;
  }, 2);
  return () => {
    clearInterval(timer);
    for (const line of named) printLine(`stall ${line}`);
    return { maxMs: roundToTenth(maxMs), count };
  };
}

/**
 * Opens the vault in `path` and answers how long until a query finds something and how long until
 * every board has been read or compared with its history, with the keystrokes typed meanwhile,
 * once the first answer is in, and the stalls of this thread throughout.
 */
async function timeOpen(
  phase: Phase,
  path: string,
  target: { readonly board: string; readonly note: string },
): Promise<
  {
    firstAnswerMs: number;
    idleMs: number;
    keystrokes: number[];
    stalls: { readonly maxMs: number; readonly count: number };
  }
> {
  const stopWatching = watchStalls();
  const started = performance.now();
  await phase.core.openVault(path);
  const firstAnswerMs = await timeFirstAnswer(phase, started);
  const keystrokes = await withLoad(phase, target, phase.core.searchIdle());
  return {
    firstAnswerMs,
    idleMs: performance.now() - started,
    keystrokes,
    stalls: stopWatching(),
  };
}

/**
 * How many times each typed phrase is asked of `vault_search` in a timed round.
 */
export const VAULT_SEARCH_ROUNDS = 5;

/**
 * The gateway an agent reaches the core through, over the core's own adapters, and an agent of the
 * whole vault connected to it.
 */
function agentOf(core: AppCore): { readonly gateway: McpGateway; readonly session: AgentSession } {
  const gateway = new McpGateway({
    boards: {
      list: (vault) => core.agentBoards(vault),
      vaultBoards: (vault) => core.agentVaultBoards(vault),
    },
    connect: (target, vault) => core.connectAgent(target, vault),
    vault: (command, input, vault) => core.runAgentCommand(command, input, vault),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Benchmark" } } };
  const { session } = gateway.initialize({ scope: { readOnly: true, boards: "all" } }, start);
  if (!(session instanceof AgentSession)) {
    throw new InvalidOperationError({ message: "the gateway made no agent session" });
  }
  gateway.attach(session, () => {});
  return { gateway, session };
}

/**
 * One `vault_search` call for `query` by `session`, and how long it took; refused when the tool
 * answers an error.
 */
async function timedToolSearch(
  gateway: McpGateway,
  session: AgentSession,
  id: number,
  query: string,
): Promise<number> {
  const started = performance.now();
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id,
      method: "tools/call",
      params: { name: "vault_search", arguments: { query } },
    },
  });
  const ms = performance.now() - started;
  const result = response !== null && "result" in response ? response.result : undefined;
  if (Reflect.get(Object(result), "isError") === true) {
    throw new InvalidOperationError({ message: `vault_search was refused for ${query}` });
  }
  return ms;
}

/**
 * An agent of the whole vault that searches `TYPED` phrases, `VAULT_SEARCH_ROUNDS` times over,
 * through the real gateway (#1491): the core's `vault.search` command alone, and `vault_search`
 * end to end, which also reads each hit's block from its board over the agent's connection. One
 * round is made first and not counted, so the boards the hits are on are connected, as an agent
 * that has searched before finds them.
 */
export async function timeVaultSearch(
  core: AppCore,
): Promise<{ readonly command: number[]; readonly tool: number[] }> {
  const { gateway, session } = agentOf(core);
  const command: number[] = [];
  const tool: number[] = [];
  let request = 2;
  try {
    for (let round = -1; round < VAULT_SEARCH_ROUNDS; round++) {
      for (const query of TYPED) {
        const started = performance.now();
        await core.runCommand("vault.search", { query, limit: 20 });
        const commandMs = performance.now() - started;
        const toolMs = await timedToolSearch(gateway, session, request++, query);
        // The first round only connects the boards.
        if (round < 0) continue;
        command.push(commandMs);
        tool.push(toolMs);
      }
    }
    return { command, tool };
  } finally {
    await gateway.closeAll();
  }
}

/**
 * The summary of a list of times, in tenths of a millisecond.
 */
function summarize(times: readonly number[]): { p95: number; p99: number; max: number } {
  const sorted = [...times].sort((first, second) => first - second);
  return {
    p95: roundToTenth(percentile(sorted, 95)),
    p99: roundToTenth(percentile(sorted, 99)),
    max: roundToTenth(percentile(sorted, 100)),
  };
}

/**
 * Where the vault ended up: its folder, from the app's list of recent vaults.
 */
async function vaultPath(core: AppCore, name: string): Promise<string> {
  const recent = (await core.snapshot()).recent.find((vault) => vault.name === name);
  if (recent === undefined) {
    throw new InvalidOperationError({ message: "the benchmark vault is not in the recent list" });
  }
  return recent.path;
}

/**
 * Makes the vault, measures it built, and closes the core so the index is saved.
 */
async function measureBuilt(places: Places, corpus: readonly IndexedBlock[], boardCount: number) {
  const phase = await startPhase(places, places.built);
  try {
    await makeVault(phase.core, places);
    const boards = await createBoards(phase.core, boardCount);
    const stopWatching = watchStalls();
    await fillBoards(phase.core, boards, corpus);
    const bulkStall = stopWatching();
    await phase.core.searchIdle();
    // Warm the code, then time the keystrokes with every board read.
    await typeKeystrokes(phase.bridge, 1, 0);
    const keystrokes = await typeKeystrokes(phase.bridge, 3, 0);
    const notes = corpus.filter((block) => block.board === "board-0" && block.kind === "note");
    const edits = await timeEdits(phase, {
      board: boards[0] ?? "",
      notes: notes.map((block) => block.id),
    }, EDIT_TRIALS);
    await phase.core.searchIdle();
    const memory = await phase.core.searchMemory();
    const vaultSearch = await timeVaultSearch(phase.core);
    const described = await timeDescribe(phase.bridge, phase.core);
    const path = await vaultPath(phase.core, VAULT_NAME);
    return { boards, path, keystrokes, edits, memory, bulkStall, vaultSearch, described };
  } finally {
    await endPhase(phase);
  }
}

/**
 * Builds the vault of `count` blocks over `boardCount` boards through the core and measures the
 * search worker three ways: built, rebuilt from the boards' histories, and reopened from its
 * saved files; with `encrypted`, on a vault whose files and index files are sealed.
 */
export async function run(
  count: number,
  boardCount = BOARDS,
  encrypted = false,
): Promise<SearchWorkerResult> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-search-worker-" }));
  const places: Places = {
    root,
    vaults: join(root, "Documents"),
    built: join(root, "app data", "search built"),
    rebuilt: join(root, "app data", "search rebuilt"),
    encryption: encrypted ? { kept: new Map() } : null,
  };
  try {
    const corpus = searchCorpus(count).map((block, at) => ({
      ...block,
      board: `board-${at % boardCount}`,
    }));
    const built = await measureBuilt(places, corpus, boardCount);
    const note = corpus.find((block) => block.board === "board-0" && block.kind === "note");
    const target = { board: built.boards[0] ?? "", note: note?.id ?? "" };
    // Rebuilt: an empty search folder, so every board is read from its history.
    const rebuilt = await startPhase(places, places.rebuilt);
    let cold;
    try {
      cold = await timeOpen(rebuilt, built.path, target);
    } finally {
      await endPhase(rebuilt);
    }
    // Reopened: the folder the rebuilt core saved.
    const reopened = await startPhase(places, places.rebuilt);
    let warm;
    try {
      warm = await timeOpen(reopened, built.path, target);
    } finally {
      await endPhase(reopened);
    }
    return resultOf(count, boardCount, built, cold, warm);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The run's figures from what each phase measured.
 */
function resultOf(
  blocks: number,
  boards: number,
  built: Awaited<ReturnType<typeof measureBuilt>>,
  cold: Awaited<ReturnType<typeof timeOpen>>,
  warm: Awaited<ReturnType<typeof timeOpen>>,
): SearchWorkerResult {
  const idle = summarize(built.keystrokes);
  const reading = summarize([...cold.keystrokes, ...warm.keystrokes]);
  const edits = summarize(built.edits);
  const memory = built.memory;
  return {
    blocks,
    boards,
    cores: navigator.hardwareConcurrency,
    idleKeystrokeP95Ms: idle.p95,
    idleKeystrokeMaxMs: idle.max,
    readingKeystrokes: cold.keystrokes.length + warm.keystrokes.length,
    readingKeystrokeP95Ms: reading.p95,
    readingKeystrokeP99Ms: reading.p99,
    readingKeystrokeMaxMs: reading.max,
    coreStallMaxMs: Math.max(cold.stalls.maxMs, warm.stalls.maxMs),
    coreStallCount: cold.stalls.count + warm.stalls.count,
    bulkStallMaxMs: built.bulkStall.maxMs,
    editSearchableP95Ms: edits.p95,
    editSearchableMaxMs: edits.max,
    vaultSearchCommandP95Ms: summarize(built.vaultSearch.command).p95,
    vaultSearchToolP95Ms: summarize(built.vaultSearch.tool).p95,
    vaultSearchToolMaxMs: summarize(built.vaultSearch.tool).max,
    describeP95Ms: summarize(built.described.times).p95,
    describeMaxMs: summarize(built.described.times).max,
    ...built.described.split,
    rebuildMs: Math.round(cold.idleMs),
    reopenFirstAnswerMs: Math.round(warm.firstAnswerMs),
    reopenComparedMs: Math.round(warm.idleMs),
    // A heap read without a collection counts garbage as the index: not a measurement.
    memoryMb: memory === null || !memory.collected
      ? Number.NaN
      : roundToTenth((memory.heapBytes + memory.externalBytes) / 1_048_576),
  };
}

/**
 * Holds a group of measurements to their budgets; each line a miss names the `what` it measured.
 */
function missesOf(file: unknown, what: string, measurements: readonly Measurement[]): string[] {
  return missedBudgets(file, measurements).map((line) => `${what}: ${line}`);
}

/**
 * A line per budget `result` misses.
 */
export function checkBudgets(file: unknown, result: SearchWorkerResult): string[] {
  // One group a budget family: the keystroke, the agent's search, the page's describe, the worker.
  return [
    ...missesOf(file, "a keystroke with every board read", [
      { id: "search.query.100k.mid", value: result.idleKeystrokeP95Ms },
      { id: "search.query.100k.weak", value: result.idleKeystrokeMaxMs },
    ]),
    ...missesOf(file, "a keystroke while boards are read and edits land", [
      { id: "search.query.100k.mid", value: result.readingKeystrokeP95Ms },
      { id: "search.query.100k.weak", value: result.readingKeystrokeP99Ms },
    ]),
    ...missesOf(file, "vault_search with every board read", [
      { id: "search.query.100k.mid", value: result.vaultSearchCommandP95Ms },
      { id: "mcp.read.p95", value: result.vaultSearchToolP95Ms },
    ]),
    ...missesOf(file, "the page's search.describe with every board read", [
      {
        id: "search.describe.100k",
        value: result.describeP95Ms,
        unmeasured: "no describe was timed",
      },
    ]),
    ...missesOf(file, "the worker", [
      { id: "search.memory.100k", value: result.memoryMb, unmeasured: "memory was not measured" },
      { id: "search.edit-searchable", value: result.editSearchableP95Ms },
      { id: "search.rebuild.100k.weak", value: result.rebuildMs },
      { id: "search.reopen.first-answer.100k", value: result.reopenFirstAnswerMs },
      { id: "search.reopen.compared.100k", value: result.reopenComparedMs },
    ]),
  ];
}

if (import.meta.main) {
  const blocks = Number(Deno.args[0] ?? "100000");
  const count = Number.isInteger(blocks) && blocks > 0 ? blocks : 100_000;
  const budgets = await readBudgetsFile();
  const misses: string[] = [];
  // `--trace-handlers` names the message handlers and timers that run in each stall (#1532).
  const trace = Deno.args.includes("--trace-handlers")
    ? traceHandlers(Deno.args.includes("--trace-timers"))
    : null;
  tracedRuns = trace?.runs ?? [];
  // A vault of plain files, then an encrypted one, each held to the same budgets; `plain` as the
  // second argument runs the first alone.
  for (const encrypted of Deno.args[1] === "plain" ? [false] : [false, true]) {
    const result = await run(count, BOARDS, encrypted);
    printTable([result]);
    printLine(
      JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, encrypted, ...result }),
    );
    const label = encrypted ? "encrypted vault, " : "";
    misses.push(...checkBudgets(budgets, result).map((miss) => `${label}${miss}`));
  }
  if (trace !== null) {
    // Read from the handlers, since the stall watcher's timer ticks every 15.6 ms on Windows.
    for (const run of slowestRuns(trace.runs, 16)) printLine(`slow handler ${describeRun(run)}`);
    trace.stop();
  }
  reportMisses(misses);
}
