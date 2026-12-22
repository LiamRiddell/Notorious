/**
 * @module
 * The agent content read benchmark (#1677, ADR-0437 §9): an agent reads rows 40,000 to 40,100
 * of a 50,000-row dataset through the real MCP gateway, the real core and the real content worker
 * pool, and the time from `vault_content_read` to its result is held to `mcp.read.p95`. The
 * vault is made on disk first, as a vault worker makes it: the dataset document with its asset,
 * filled with 50,000 rows of five cells. A core then opens it, a board is made, and a table block
 * pointing at the dataset is added through the board actor with the core's grant. An agent of the
 * whole vault reads the window through the gateway: the gateway reads the block as the agent, the
 * core opens the document in a content worker once, and every read after asks the worker for one
 * window. The first read, which loads the document from the vault, is reported and not held.
 * Run with `deno task benchmark:agent-content-read [rounds]`; results go to stdout as a table and
 * as JSON.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Agent
 *   participant Gateway
 *   participant Board as Board actor
 *   participant Core
 *   participant Pool as Content worker
 *   Agent->>Gateway: vault_content_read (rows 40,000 to 40,100)
 *   Gateway->>Board: read the block as the agent
 *   Gateway->>Core: one window
 *   Core->>Pool: open once, then one window
 *   Pool-->>Agent: 100 rows between data markers
 * ```
 */
// The table block and its dataset are the tables plugin's kind and type, so its model joins first.
import "../apps/desktop/plugins/modelJoin.ts";
import { BOARD_WORKER_URL } from "../apps/desktop/plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../apps/desktop/plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../apps/desktop/workers/workerUrls.ts";
import { join } from "@std/path";
import { encodeBase64 } from "@std/encoding";
import { allowSlowThreadStart } from "@notorious/core/testing";
import { AppCore, composeWorkerEntries } from "@notorious/core";
import { AgentSession, DEFAULT_BUDGET, McpGateway } from "@notorious/mcp-gateway";
import { ownField } from "@notorious/validation";
import { FormatError, InvalidOperationError } from "@notorious/validation/errors";
import {
  boardFolder,
  compactDocument,
  createContent,
  DocumentStore,
  MemoryAppState,
  newId,
  VaultService,
} from "@notorious/vault";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { fillDataset } from "./datasets.ts";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * How many rows the dataset holds.
 */
export const ROWS = 50_000;

/**
 * How many cells each row holds.
 */
const COLUMNS = 5;

/**
 * A window an agent reads: its first row, how many rows and which fields.
 */
export interface ReadWindow {
  readonly start: number;
  readonly count: number;
  readonly fields: readonly string[];
}

/**
 * What a run reads: the window, and how many times after the first read.
 */
interface ReadPlan {
  readonly window: ReadWindow;
  readonly rounds: number;
}

/**
 * The window the agent reads: rows 40,000 to 40,100.
 */
export const WINDOW: ReadWindow = Object.freeze({
  start: 40_000,
  count: 100,
  fields: Array.from({ length: COLUMNS }, (_, index) => `c${index}`),
});

/**
 * The table block that shows the dataset.
 */
const TABLE = "table0000";

/**
 * One measured run.
 */
export interface AgentContentReadResult {
  readonly rows: number;
  readonly rounds: number;
  /**
   * The cold start: the time to the first read's answer altogether, which starts the content
   * worker pool and loads the document, the refused tries included. A user sees it once, and it is
   * kept apart from the steady-state reads below, which are held to `mcp.read.p95`.
   */
  readonly firstReadMs: number;
  /**
   * How many tries the first read took: 1 when it was answered at once.
   */
  readonly firstReadTries: number;
  readonly readP50Ms: number;
  readonly readP95Ms: number;
  readonly readMaxMs: number;
}

/**
 * Makes a vault in `folder` with one dataset of `rows` rows, as this device's vault worker makes
 * it, and answers the dataset's id. The device's replica and its key for the vault go into
 * `appState`, where the core reads them, so the core opens the vault as the device that made it.
 */
async function makeVaultWithDataset(
  folder: string,
  rows: number,
  appState: MemoryAppState,
): Promise<string> {
  // Every chunk is signed by the device that writes it, which the vault admitted (ADR-0404).
  const replica = newId();
  const vault = newId();
  const device = { replica, seed: crypto.getRandomValues(new Uint8Array(32)) };
  await appState.setSetting("device.replica", replica);
  await appState.setSetting(`device.key.v${vault}`, encodeBase64(device.seed));
  const service = await VaultService.start(folder, replica, true, null, null, vault, device);
  try {
    const maker = { name: "Benchmark dataset", addedBy: "person", project: null };
    const { document } = await createContent(
      service.contents,
      await service.assets(),
      "dataset",
      1,
      maker,
    );
    // The rows are written as this device's chunk, then compacted into a snapshot, as the
    // compaction worker leaves a document that has settled (ADR-0414 §5).
    const store = await DocumentStore.open(service.storage, boardFolder(document), replica);
    fillDataset(store.document, rows, COLUMNS);
    await store.save();
    await compactDocument(store, 1);
    store.document.free();
    return document;
  } finally {
    await service.close();
  }
}

/**
 * Makes a board in the open vault with a table block pointing at `document`, through the board
 * actor with the core's grant, and answers the board's id.
 */
async function boardShowing(core: AppCore, document: string): Promise<string> {
  // A board goes in a project, as the app makes one.
  const parent = ownField(
    await core.runCommand("vault.project.create", { name: "Data" }),
    "created",
  );
  const board = ownField(
    await core.runCommand("vault.board.create", { name: "Dataset", parent }),
    "board",
  );
  if (typeof board !== "string") {
    throw new FormatError({ message: "vault.board.create answered no board" });
  }
  // The table is added and pointed in one run the core vouches for, as `addWithContent` does.
  const block = { id: TABLE, kind: "table", x: 0, y: 0, w: 800, h: 400 };
  const result = await core.run(
    board,
    [
      { command: "board.block.add", input: { block } },
      { command: "board.block.point", input: { id: TABLE, asset: document } },
    ],
    null,
    null,
    false,
    [{ asset: document, type: "dataset" }],
  );
  if (!result.ok) {
    throw new InvalidOperationError({ message: `the table was refused: ${result.message}` });
  }
  return board;
}

/**
 * The gateway an agent reaches the core through, over the core's own runners, and an agent of the
 * whole vault connected to it.
 */
function agentOf(core: AppCore): { readonly gateway: McpGateway; readonly session: AgentSession } {
  const gateway = new McpGateway({
    boards: {
      list: (vault) => core.agentBoards(vault),
      vaultBoards: (vault) => core.agentVaultBoards(vault),
    },
    connect: (target, vault) => core.connectAgent(target, vault),
    vault: core.agentVaultRunner,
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
 * One `vault_content_read` of the window and how long it took; refused when the tool answers an
 * error or another window.
 */
async function timedRead(
  gateway: McpGateway,
  session: AgentSession,
  id: number,
  board: string,
  asked: ReadWindow,
): Promise<number> {
  const started = performance.now();
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id,
      method: "tools/call",
      params: { name: "vault_content_read", arguments: { board, block: TABLE, ...asked } },
    },
  });
  const ms = performance.now() - started;
  const result = response !== null && "result" in response ? response.result : undefined;
  const window = ownField(ownField(result, "structuredContent"), "window");
  const rows = ownField(window, "rows");
  if (ownField(window, "start") !== asked.start || !Array.isArray(rows)) {
    // What the tool said instead is part of the message, so a refusal reads as one.
    const said = JSON.stringify(ownField(result, "content") ?? result ?? null).slice(0, 300);
    throw new InvalidOperationError({ message: `vault_content_read answered no window: ${said}` });
  }
  if (rows.length !== asked.count) {
    throw new InvalidOperationError({ message: `the window held ${rows.length} rows` });
  }
  return ms;
}

/**
 * How long the benchmark waits between two reads of its own session: just over the refill of a
 * session's call budget (`DEFAULT_BUDGET`, 50 calls a second after a burst of 100), so a run of 200
 * reads is never answered `rate_limited` and no limit is raised for it. The wait is outside each
 * read's time.
 */
export const READ_GAP_MS = Math.ceil(1000 / DEFAULT_BUDGET.perSecond) + 5;

/**
 * How many times the first read is tried: it starts the content worker pool and loads the whole
 * document, which on a machine in use can outlast the core's 10 second window for an agent's read
 * and is answered as unreadable. A read that is refused is told again; the time answered is what
 * the first read cost altogether, the refused tries included, and it is held to no budget.
 */
const FIRST_READS = 3;

/**
 * What a first read should cost a person who has just asked an agent for a table: a pool that
 * starts with the vault, or a smaller first load, would bring it here. It is reported against this
 * and held to no budget (a quiet machine measures it; filed when it is over).
 */
export const COLD_START_TARGET_MS = 1_000;

/**
 * The first read, tried up to FIRST_READS times while it is answered with no window.
 */
async function firstRead(
  gateway: McpGateway,
  session: AgentSession,
  board: string,
  asked: ReadWindow,
): Promise<{ readonly ms: number; readonly tries: number }> {
  const started = performance.now();
  for (let attempt = 1;; attempt++) {
    try {
      await timedRead(gateway, session, attempt + 1, board, asked);
      return { ms: performance.now() - started, tries: attempt };
    } catch (error) {
      // The last try is the benchmark's failure, with what the tool said.
      if (attempt >= FIRST_READS || !(error instanceof InvalidOperationError)) throw error;
    }
  }
}

/**
 * Times the first read of the plan's window by an agent, then its rounds of reads after it.
 */
async function timeReads(core: AppCore, board: string, plan: ReadPlan) {
  const { gateway, session } = agentOf(core);
  try {
    const first = await firstRead(gateway, session, board, plan.window);
    const times: number[] = [];
    for (let round = 0; round < plan.rounds; round++) {
      times.push(await timedRead(gateway, session, round + FIRST_READS + 2, board, plan.window));
      // The session's call budget stays as a real agent's: reads are paced under its refill.
      await new Promise((resume) => setTimeout(resume, READ_GAP_MS));
    }
    return { first: first.ms, tries: first.tries, times: times.sort((one, other) => one - other) };
  } finally {
    await gateway.closeAll();
  }
}

/**
 * Opens the vault in `folder` in a core started under `root`, makes the board showing
 * `document`, and times the reads.
 */
async function measure(
  root: string,
  folder: string,
  made: { readonly document: string; readonly appState: MemoryAppState },
  plan: ReadPlan,
) {
  composeWorkerEntries(APP_WORKER_ENTRIES);
  allowSlowThreadStart();
  const core = await AppCore.start({
    appState: made.appState,
    person: "Benchmark",
    defaultLocation: join(root, "vaults"),
    journalFolder: join(root, "app data", "journal"),
    searchFolder: join(root, "app data", "search"),
    pluginCommands: CORE_PLUGIN_PACKAGES,
    boardWorker: BOARD_WORKER_URL,
    // Tables are held in the alpha (ADR-0424); the developer switch turns them on.
    unreleasedPlugins: true,
  }, () => newId());
  try {
    await core.openVault(folder);
    return await timeReads(core, await boardShowing(core, made.document), plan);
  } finally {
    await core.close();
  }
}

/**
 * Makes the vault with a dataset of `rows` rows, opens it in a core, and times `rounds` reads of
 * `window` after the first.
 */
export async function run(
  rounds = 200,
  rows = ROWS,
  window: ReadWindow = WINDOW,
): Promise<AgentContentReadResult> {
  const root = await Deno.makeTempDir({ prefix: "notorious-agent-content-read-" });
  try {
    await Deno.mkdir(join(root, "vaults"), { recursive: true });
    const folder = join(root, "vaults", "Agent content read");
    const appState = new MemoryAppState();
    const document = await makeVaultWithDataset(folder, rows, appState);
    const made = { document, appState };
    const { first, tries, times } = await measure(root, folder, made, { window, rounds });
    return {
      rows,
      rounds,
      firstReadMs: roundToTenth(first),
      firstReadTries: tries,
      readP50Ms: roundToTenth(percentile(times, 50)),
      readP95Ms: roundToTenth(percentile(times, 95)),
      readMaxMs: roundToTenth(percentile(times, 100)),
    };
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The budgets a result misses, in words.
 */
export function checkBudgets(file: unknown, result: AgentContentReadResult): string[] {
  return missedBudgets(file, [{ id: "mcp.read.p95", value: result.readP95Ms }]);
}

/**
 * The line that says the cold start is over its target, or more than one try was needed to
 * answer it, or null when neither is so. Never a failure: it is the person's wait, reported.
 */
export function coldStartNote(result: AgentContentReadResult): string | null {
  const over = !(result.firstReadMs <= COLD_START_TARGET_MS);
  if (!over && result.firstReadTries <= 1) return null;
  const tries = result.firstReadTries > 1 ? `, after ${result.firstReadTries} tries` : "";
  return `cold start: the first read took ${result.firstReadMs} ms against ${COLD_START_TARGET_MS} ms` +
    `${tries}; not held, and never hidden by a retry`;
}

if (import.meta.main) {
  const asked = Number(Deno.args[0] ?? "200");
  const rounds = Number.isInteger(asked) && asked > 0 ? asked : 200;
  const result = await run(rounds);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudgets(await readBudgetsFile(), result));
  const cold = coldStartNote(result);
  if (cold !== null) printLine(cold);
}
