/**
 * @module
 * The MCP benchmark (build prompt 04): fifty agents work on one 1,000-block board through
 * the gateway's real HTTP endpoint while a person's client watches, and two things are
 * measured. A read is the time from an agent calling `board_block_read` to its result. A
 * write is the time from an agent calling `board_block_move` to the change reaching every
 * client: the person's client and each of the fifty agents, through the agents' resource
 * subscriptions. Both p95s are held to their budgets in benchmarks/budgets.json. Run with
 * `deno task benchmark:mcp [seconds]`.
 *
 * Each agent reads twice a second and writes once every two seconds, at random moments.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import { type McpEndpoint, McpGateway, serveMcp } from "@notorious/mcp-gateway";
import { generateBoard, seededRandom } from "@notorious/model";
import { check, dictionary, ownField, unknownValue } from "@notorious/validation";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, pick, roundToTenth } from "./sampling.ts";
import { fallbackWhenExpected, FormatError } from "@notorious/validation/errors";

const BOARD = "01JB8Q00000000000000000BEN";
const AGENTS = 50;
const READS_PER_SECOND = 2;

/**
 * A tool's structured result, read field by field by the benchmark.
 */
const STRUCTURED_CONTENT = dictionary(unknownValue(), { max: 1_000 });
const WRITES_PER_SECOND = 0.5;

/**
 * One measured run.
 */
export interface McpResult {
  readonly agents: number;
  readonly seconds: number;
  readonly reads: number;
  readonly writes: number;
  readonly readP95Ms: number;
  readonly writeToAllP95Ms: number;
  readonly writeToAllMaxMs: number;
}

/**
 * When each client saw each batch of changes: the batch's last change and the time.
 */
type Arrivals = { seq: number; at: number }[];

/**
 * One agent: an MCP session over HTTP, and the changes its subscription has delivered.
 */
class BenchmarkAgent {
  readonly arrivals: Arrivals = [];
  #session = "";
  #next = 1;
  #events: ReadableStreamDefaultReader<string> | null = null;

  constructor(readonly url: string) {}

  async #post(method: string, params: Record<string, unknown>): Promise<unknown> {
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(this.#session === "" ? {} : { "mcp-session-id": this.#session }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: this.#next++, method, params }),
    });
    this.#session = response.headers.get("mcp-session-id") ?? this.#session;
    const reply: unknown = await response.json();
    return reply;
  }

  /**
   * Starts the session, subscribes to the board and starts listening for its changes.
   */
  async start(name: string): Promise<void> {
    await this.#post("initialize", { protocolVersion: "2025-06-18", clientInfo: { name } });
    await this.#post("resources/subscribe", { uri: `notorious://boards/${BOARD}` });
    const response = await fetch(this.url, {
      headers: { accept: "text/event-stream", "mcp-session-id": this.#session },
    });
    if (response.body === null) {
      throw new FormatError({ message: "the gateway sent an event stream with no body" });
    }
    this.#events = response.body.pipeThrough(new TextDecoderStream()).getReader();
    void this.#listen();
  }

  /**
   * Records the change counter of every notification as it arrives.
   */
  async #listen(): Promise<void> {
    let buffered = "";
    while (this.#events !== null) {
      // A stream the gateway drops partway fails its read with a TypeError, which ends listening.
      const { done, value } = await this.#events.read().catch((error: unknown) =>
        fallbackWhenExpected(error, { done: true, value: "" }, TypeError)
      );
      if (done) return;
      buffered += value;
      for (const match of buffered.matchAll(/"notorious\/seq":(\d+)/g)) {
        this.arrivals.push({ seq: Number(match[1]), at: performance.now() });
      }
      buffered = buffered.slice(buffered.lastIndexOf("\n") + 1);
    }
  }

  /**
   * Calls a tool and answers its structured result.
   */
  async tool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const reply = await this.#post("tools/call", { name, arguments: { board: BOARD, ...args } });
    const content = ownField(ownField(reply, "result"), "structuredContent");
    const read = check(STRUCTURED_CONTENT, content, `${name} result`);
    if (!read.ok) {
      throw new FormatError({ message: `${read.problem.path}: ${read.problem.message}` });
    }
    return read.value;
  }

  async stop(): Promise<void> {
    const events = this.#events;
    this.#events = null;
    await events?.cancel();
  }
}

/**
 * When `arrivals` first covered change `seq`, or undefined if it never did.
 */
function arrivedAt(arrivals: Arrivals, seq: number): number | undefined {
  return arrivals.find((arrival) => arrival.seq >= seq)?.at;
}

/**
 * The gateway on a free port, with one person's client on the same board.
 */
async function startEndpoint(): Promise<{
  server: CollaborationServer;
  endpoint: McpEndpoint;
  person: Arrivals;
  ids: string[];
}> {
  const server = new CollaborationServer();
  const actor = server.openBoard(BOARD, generateBoard({ blocks: 1_000, seed: 7 }));
  const connect = () => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    return clientEnd;
  };
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Benchmark" }] },
    connect,
    // The benchmark measures latency, not the per-agent budget.
    budget: { burst: 10_000, perSecond: 10_000 },
  });
  const endpoint = serveMcp({
    gateway,
    access: () => ({ scope: { readOnly: false, boards: "all" } }),
    port: 0,
  });
  const person: Arrivals = [];
  const client = new CollaborationClient(connect());
  await client.hello({ kind: "person", name: "Sam" });
  await client.subscribe(BOARD);
  client.listen((message) => {
    if (message.type === "changes") person.push({ seq: message.seq, at: performance.now() });
  });
  return { server, endpoint, person, ids: [...actor.board.blocks().keys()] };
}

/**
 * Sends reads and writes from every agent for `seconds`, at random moments.
 */
async function load(
  agents: readonly BenchmarkAgent[],
  ids: readonly string[],
  seconds: number,
): Promise<{ reads: number[]; writes: { seq: number; at: number }[] }> {
  const random = seededRandom(42);
  const reads: number[] = [];
  const writes: { seq: number; at: number }[] = [];
  const block = () => pick(ids, random, "block");
  // A read names each block once; the server refuses one that names a block twice.
  const blocks = (count: number) => {
    const named = new Set<string>();
    while (named.size < Math.min(count, ids.length)) named.add(block());
    return [...named];
  };
  const timers: ReturnType<typeof setTimeout>[] = [];
  // Each agent acts at an average rate, with exponential gaps between its calls.
  const every = (perSecond: number, act: (agent: BenchmarkAgent) => Promise<void>) => {
    for (const agent of agents) {
      const tick = () => {
        void act(agent);
        timers.push(setTimeout(tick, -Math.log(1 - random()) * (1000 / perSecond)));
      };
      timers.push(setTimeout(tick, random() * 1000));
    }
  };
  every(READS_PER_SECOND, async (agent) => {
    const at = performance.now();
    await agent.tool("board_block_read", { ids: blocks(3) });
    reads.push(performance.now() - at);
  });
  every(WRITES_PER_SECOND, async (agent) => {
    const at = performance.now();
    const x = Math.round(random() * 4000);
    const result = await agent.tool("board_block_move", { id: block(), x, y: 0 });
    if (typeof result["seq"] === "number") writes.push({ seq: result["seq"], at });
  });
  await new Promise((done) => setTimeout(done, seconds * 1000));
  timers.forEach((timer) => clearTimeout(timer));
  // Let the last changes arrive everywhere.
  await new Promise((done) => setTimeout(done, 500));
  return { reads, writes };
}

/**
 * Runs fifty agents for `seconds` and measures reads and writes.
 */
export async function run(seconds: number): Promise<McpResult> {
  const { server, endpoint, person, ids } = await startEndpoint();
  const agents = Array.from({ length: AGENTS }, () => new BenchmarkAgent(endpoint.url));
  for (const [index, agent] of agents.entries()) await agent.start(`Agent ${index + 1}`);
  const { reads, writes } = await load(agents, ids, seconds);
  // A write reaches everyone when the last of the person and the fifty agents has it.
  const everyone = [person, ...agents.map((agent) => agent.arrivals)];
  const toAll = writes.map(({ seq, at }) => {
    let last = at;
    for (const list of everyone) {
      const arrival = arrivedAt(list, seq);
      // A write someone never received never reached everyone.
      if (arrival === undefined) return Number.POSITIVE_INFINITY;
      last = Math.max(last, arrival);
    }
    return last - at;
  }).sort((left, right) => left - right);
  await Promise.all(agents.map((agent) => agent.stop()));
  await endpoint.close();
  server.close();
  const sortedReads = [...reads].sort((left, right) => left - right);
  return {
    agents: AGENTS,
    seconds,
    reads: reads.length,
    writes: writes.length,
    readP95Ms: roundToTenth(percentile(sortedReads, 95)),
    writeToAllP95Ms: roundToTenth(percentile(toAll, 95)),
    writeToAllMaxMs: roundToTenth(toAll.at(-1) ?? Number.NaN),
  };
}

/**
 * Compares the run with its budgets; returns a line per budget missed.
 */
export function checkBudgets(file: unknown, result: McpResult): string[] {
  return missedBudgets(file, [
    { id: "mcp.read.p95", value: result.readP95Ms },
    { id: "mcp.write-to-all", value: result.writeToAllP95Ms },
    { id: "mcp.agents-per-board", value: result.agents },
  ]);
}

if (import.meta.main) {
  const seconds = Number(Deno.args[0] ?? "20");
  const result = await run(Number.isFinite(seconds) && seconds > 0 ? seconds : 20);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudgets(await readBudgetsFile(), result));
}
