/**
 * @module
 * The collaboration benchmark (build prompt 03): one person and fourteen agents edit a
 * 1,000-block board in real time through the collaboration server, and the time from each
 * command being sent to its change arriving at every one of the fifteen clients is measured.
 * The p95 is held to `collab.change-to-all.15-writers` in benchmarks/budgets.json. Run with
 * `deno task benchmark:collaboration [seconds]`; results go to stdout as a table and as JSON.
 *
 * Writers act at a busy but human rate: the person types or drags ten times a second, each
 * agent edits twice a second, all at random moments. Clients are in process, so this
 * measures the server, the batching and Loro, not a thread hop.
 *
 * Each writer is connected as the app connects it (ADR-0128): the person through a collaboration
 * client that keeps a replica of the board, which their view is drawn from, and each agent
 * through the MCP gateway's board connection, which keeps no copy of the board and reads only
 * which changes arrived. A change has reached every client when each has taken it in that way.
 */
// A generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { Board, generateBoard, seededRandom } from "@notorious/model";
import type {
  BoardOperation,
  CommandCall,
  Commit,
  ServerMessage,
  Transport,
  Writer,
} from "@notorious/protocol";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import { BoardConnection } from "@notorious/mcp-gateway";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, pick, roundToTenth } from "./sampling.ts";
import { InvalidOperationError } from "@notorious/validation/errors";

const BOARD = "01JB8Q00000000000000000BEN";
const BUDGET_ID = "collab.change-to-all.15-writers";
const STYLE_BUDGET_ID = "collab.style-to-all.10k-blocks";
const DUPLICATE_BUDGET_ID = "collab.duplicate-to-all.1k-blocks";
const REMOVE_BUDGET_ID = "collab.remove-to-all.2k-blocks";
const MOVE_BUDGET_ID = "collab.move-to-all.10k-blocks";

/**
 * The frame the removal measurement deletes with its contents (#142): twenty frames inside it,
 * each holding 99 stickies, so 2,001 blocks go at once, as many times as REMOVE_ROUNDS.
 */
const REMOVED_FRAMES = 20;
const STICKIES_PER_FRAME = 99;
const REMOVE_ROUNDS = 8;

/**
 * How many blocks the duplicate measurement copies at once, and how many times (#192).
 */
const DUPLICATED_BLOCKS = 1_000;
const DUPLICATE_ROUNDS = 8;

/**
 * How many blocks the style measurement restyles at once, and how many times.
 */
const STYLED_BLOCKS = 10_000;
const STYLE_ROUNDS = 12;

/**
 * How many blocks the drag measurement moves at once, and how many times (#1324).
 */
const MOVED_BLOCKS = 10_000;
const MOVE_ROUNDS = 8;

/**
 * The clients on the board while it is restyled: the person and one agent watching.
 */
const STYLE_WRITERS = 2;

/**
 * Fills every kind takes, a sticky's included, used in turn so each round changes every block.
 */
const ROUND_FILLS = ["blue", "pink", "green", "red"] as const;
const AGENTS = 14;
const PERSON_PER_SECOND = 10;
const AGENT_PER_SECOND = 2;

/**
 * One measured run.
 */
export interface CollaborationResult {
  readonly writers: number;
  readonly seconds: number;
  readonly commands: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
}

/**
 * One writer on the board as the benchmark drives it: the session its changes are credited to,
 * and a way to send edits and to run commands as one change.
 */
interface BenchmarkWriter {
  readonly session: string;
  command(operations: readonly BoardOperation[]): Promise<ServerMessage>;
  run(commands: readonly CommandCall[]): Promise<ServerMessage>;
  history(step: "undo" | "redo"): Promise<ServerMessage>;
}

/**
 * The person, connected over `transport` through a collaboration client that keeps a replica
 * of the board, as their view does; `heard` is told each batch of changes once the replica has
 * taken it in.
 */
async function personWriter(
  transport: Transport,
  writer: Writer,
  heard: (commits: readonly Commit[]) => void,
): Promise<BenchmarkWriter> {
  const client = new CollaborationClient(transport);
  const peer = await client.hello(writer);
  await client.subscribe(BOARD);
  client.listen((message: ServerMessage) => {
    if (message.type === "changes") heard(message.commits);
  });
  return {
    session: peer.session,
    command: (operations) => client.command(BOARD, operations),
    run: (commands) => client.run(BOARD, commands),
    history: (step) => client.history(BOARD, step),
  };
}

/**
 * An agent, connected over `transport` through the MCP gateway's board connection, which keeps
 * no copy of the board; `heard` is told each batch of changes as the connection records it.
 */
async function agentWriter(
  transport: Transport,
  writer: Writer,
  heard: (commits: readonly Commit[]) => void,
): Promise<BenchmarkWriter> {
  const connection = await BoardConnection.open(BOARD, transport, writer.name, {
    changed: (_seq, commits) => heard(commits),
    locksChanged: () => {},
    closed: () => {},
  });
  return {
    session: connection.session,
    command: (operations) =>
      connection.request({ type: "command", board: BOARD, operations, note: null }),
    run: (commands) => connection.request({ type: "run", board: BOARD, commands, note: null }),
    history: (step) => connection.request({ type: "history", board: BOARD, step }),
  };
}

/**
 * The fifteen writers of one run, the edits they send, and the latency measured so far.
 */
class WriterLoad {
  /**
   * For each command, keyed by session and request id: when it was sent, and how many
   * clients have yet to receive it.
   */
  readonly #sent = new Map<string, { at: number; waiting: number }>();
  /**
   * The change-to-all latency of each command that reached every client, in milliseconds.
   */
  readonly latencies: number[] = [];
  /**
   * One client per writer; the person is first.
   */
  readonly clients: BenchmarkWriter[] = [];
  /**
   * For each writer, by its place in `clients`, whether it has received a batch of changes since
   * `everyoneHears` last started waiting, and the waits under way.
   */
  #heard: boolean[] = [];
  readonly #waits = new Set<() => void>();
  /**
   * How many commands have been sent.
   */
  commands = 0;
  #nextBlock = 0;
  readonly #timers: ReturnType<typeof setTimeout>[] = [];
  /**
   * The request id each client will use next.
   */
  /**
   * Every block on the board; it grows as writers add blocks.
   */
  readonly #ids: string[];
  readonly #random: () => number;

  /**
   * Starts with no writers, on a board holding the blocks in `ids`.
   */
  constructor(ids: string[], random: () => number) {
    this.#ids = ids;
    this.#random = random;
  }

  /**
   * Connects `writer` to `server` as the app connects it, says hello, subscribes it to the board
   * and listens for the changes it receives: the person through a collaboration client with a
   * replica, an agent through the gateway's board connection (ADR-0128).
   */
  async connect(server: CollaborationServer, writer: Writer): Promise<void> {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const index = this.clients.length;
    const heard = (commits: readonly Commit[]) => this.#receive(index, commits);
    const client = writer.kind === "person"
      ? await personWriter(clientEnd, writer, heard)
      : await agentWriter(clientEnd, writer, heard);
    this.clients.push(client);
    this.#heard.push(false);
  }

  /**
   * Resolves once every client has received one batch of changes from now on.
   */
  everyoneHears(): Promise<void> {
    this.#heard = this.clients.map(() => false);
    return new Promise((resolve) => {
      const wait = () => {
        if (this.#heard.includes(false)) return;
        this.#waits.delete(wait);
        resolve();
      };
      this.#waits.add(wait);
    });
  }

  /**
   * Counts a batch of changes client `index` received against the commands waiting for it, and
   * records the latency of each command once every client has received it.
   */
  #receive(index: number, commits: readonly Commit[]): void {
    this.#heard[index] = true;
    for (const wait of [...this.#waits]) wait();
    const now = performance.now();
    for (const commit of commits) {
      const key = `${commit.session}:${commit.id}`;
      const entry = this.#sent.get(key);
      if (entry === undefined) continue;
      entry.waiting--;
      if (entry.waiting === 0) {
        this.latencies.push(now - entry.at);
        this.#sent.delete(key);
      }
    }
  }

  /**
   * A random edit: half are moves, then text typed, titles, and new notes.
   */
  #randomEdit(): BoardOperation {
    const choice = this.#random();
    const id = pick(this.#ids, this.#random, "block");
    if (choice < 0.5) {
      return {
        action: "move",
        id,
        x: Math.round(this.#random() * 4000),
        y: Math.round(this.#random() * 3000),
      };
    }
    if (choice < 0.8) return { action: "insert", id, at: 0, text: "x" };
    if (choice < 0.9) return { action: "title", id, title: `t${this.commands}` };
    const block = `n${this.#nextBlock++}`;
    this.#ids.push(block);
    return { action: "add", block: { id: block, kind: "note", x: 0, y: 0, w: 200, h: 100 } };
  }

  /**
   * Sends one random edit from `client`, whose request id for it is `requestId`.
   */
  #send(client: BenchmarkWriter, requestId: number): void {
    const { session } = client;
    const at = performance.now();
    // The request id the client will use is its next one; record before sending.
    this.#sent.set(`${session}:${requestId}`, { at, waiting: this.clients.length });
    this.commands++;
    client.command([this.#randomEdit()]).then((reply) => {
      if (reply.type === "refused") this.#sent.delete(`${session}:${requestId}`);
    });
  }

  /**
   * Starts every writer sending edits at random moments: the person at
   * PERSON_PER_SECOND, each agent at AGENT_PER_SECOND.
   */
  start(): void {
    this.clients.forEach((client, index) =>
      this.#schedule(client, index, index === 0 ? PERSON_PER_SECOND : AGENT_PER_SECOND)
    );
  }

  /**
   * Sends edits from client `index` at an average of `perSecond`, with exponential gaps
   * between them, after a random first delay of up to a second.
   */
  #schedule(client: BenchmarkWriter, index: number, perSecond: number): void {
    // Each client numbers its requests from 1; hello and subscribe used 1 and 2.
    let nextId = 3;
    const tick = () => {
      this.#send(client, nextId++);
      this.#timers[index] = setTimeout(tick, -Math.log(1 - this.#random()) * (1000 / perSecond));
    };
    this.#timers[index] = setTimeout(tick, this.#random() * 1000);
  }

  /**
   * Stops every writer; edits already sent still arrive.
   */
  stop(): void {
    this.#timers.forEach((timer) => clearTimeout(timer));
  }
}

/**
 * The person and the agents who write in a run.
 */
function roster(): Writer[] {
  return [
    { kind: "person", name: "Sam" },
    ...Array.from(
      { length: AGENTS },
      (_, i) => ({ kind: "agent" as const, name: `Agent ${i + 1}` }),
    ),
  ];
}

/**
 * Runs fifteen writers for `seconds` and measures change-to-all latency.
 */
export async function run(seconds: number): Promise<CollaborationResult> {
  const server = new CollaborationServer();
  const actor = server.openBoard(BOARD, generateBoard({ blocks: 1_000, seed: 7 }));
  const load = new WriterLoad([...actor.board.blocks().keys()], seededRandom(42));
  for (const writer of roster()) await load.connect(server, writer);

  // Write for the length of the run, then give the last edits time to arrive.
  load.start();
  await new Promise((done) => setTimeout(done, seconds * 1000));
  load.stop();
  await new Promise((done) => setTimeout(done, 200));
  server.close();

  const sorted = [...load.latencies].sort((left, right) => left - right);
  return {
    writers: load.clients.length,
    seconds,
    commands: load.commands,
    p50Ms: roundToTenth(percentile(sorted, 50)),
    p95Ms: roundToTenth(percentile(sorted, 95)),
    p99Ms: roundToTenth(percentile(sorted, 99)),
    maxMs: roundToTenth(sorted.at(-1) ?? Number.NaN),
  };
}

/**
 * Compares the run with its budget; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: CollaborationResult): string[] {
  return missedBudgets(file, [
    { id: BUDGET_ID, value: result.p95Ms, unmeasured: "no change was measured" },
  ]);
}

/**
 * One measured run of restyling a whole board: the time from `board.block.style` on every block
 * being sent to its change reaching every one of the fifteen clients.
 */
export interface StyleResult {
  readonly blocks: number;
  readonly writers: number;
  readonly rounds: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
}

/**
 * Restyles every block of a board (STYLED_BLOCKS of them) STYLE_ROUNDS times, as a person
 * choosing a fill for a whole selection, with `writers` clients on the board (the person and one
 * agent watching), and measures the time until the change has reached every client.
 */
export async function runStyle(
  writers = STYLE_WRITERS,
  blocks = STYLED_BLOCKS,
): Promise<StyleResult> {
  const server = new CollaborationServer();
  const actor = server.openBoard(BOARD, generateBoard({ blocks, seed: 7 }));
  const ids = [...actor.board.blocks().keys()];
  const load = new WriterLoad([...ids], seededRandom(42));
  for (const writer of roster().slice(0, writers)) await load.connect(server, writer);
  const person = load.clients[0];
  if (person === undefined) {
    throw new InvalidOperationError({ message: "the person did not connect" });
  }
  // Each round waits for the last to reach everyone, so rounds never queue behind each other.
  for (let round = 0; round < STYLE_ROUNDS; round++) {
    const fill = ROUND_FILLS[round % ROUND_FILLS.length] ?? "blue";
    const reached = load.everyoneHears();
    const sent = performance.now();
    const reply = await person.run([{
      command: "board.block.style",
      input: { ids, patch: { fill } },
    }]);
    if (reply.type === "refused") {
      throw new InvalidOperationError({ message: `the style was refused: ${reply.message}` });
    }
    await reached;
    load.latencies.push(performance.now() - sent);
  }
  server.close();
  const sorted = [...load.latencies].sort((left, right) => left - right);
  return {
    blocks: ids.length,
    writers: load.clients.length,
    rounds: STYLE_ROUNDS,
    p50Ms: roundToTenth(percentile(sorted, 50)),
    p95Ms: roundToTenth(percentile(sorted, 95)),
    maxMs: roundToTenth(sorted.at(-1) ?? Number.NaN),
  };
}

/**
 * Drags every block of a board (MOVED_BLOCKS of them) MOVE_ROUNDS times, as a person dragging a
 * whole selection: one `board.block.move` for each block, as the page sends them, in one run
 * (#1324). `writers` clients are on the board (the person and one agent watching); the time is
 * until the change has reached every client.
 */
export async function runMove(
  writers = STYLE_WRITERS,
  blocks = MOVED_BLOCKS,
): Promise<StyleResult> {
  const server = new CollaborationServer();
  const actor = server.openBoard(BOARD, generateBoard({ blocks, seed: 7 }));
  const ids = [...actor.board.blocks().keys()];
  const load = new WriterLoad([...ids], seededRandom(45));
  for (const writer of roster().slice(0, writers)) await load.connect(server, writer);
  const person = load.clients[0];
  if (person === undefined) {
    throw new InvalidOperationError({ message: "the person did not connect" });
  }
  const starts = ids.map((id) => ({ id, place: actor.board.placeOf(id) ?? { x: 0, y: 0 } }));
  // Each round moves every block one step further right, and waits for it to reach everyone.
  for (let round = 0; round < MOVE_ROUNDS; round++) {
    const calls = starts.map(({ id, place }) => ({
      command: "board.block.move",
      input: { id, x: place.x + (round + 1) * 10, y: place.y },
    }));
    const reached = load.everyoneHears();
    const sent = performance.now();
    const reply = await person.run(calls);
    if (reply.type === "refused") {
      throw new InvalidOperationError({ message: `the drag was refused: ${reply.message}` });
    }
    await reached;
    load.latencies.push(performance.now() - sent);
  }
  server.close();
  return summary(ids.length, load, MOVE_ROUNDS);
}

/**
 * A measured run's percentiles of the latencies `load` heard.
 */
function summary(blocks: number, load: WriterLoad, rounds: number): StyleResult {
  const sorted = [...load.latencies].sort((left, right) => left - right);
  return {
    blocks,
    writers: load.clients.length,
    rounds,
    p50Ms: roundToTenth(percentile(sorted, 50)),
    p95Ms: roundToTenth(percentile(sorted, 95)),
    maxMs: roundToTenth(sorted.at(-1) ?? Number.NaN),
  };
}

/**
 * Compares the drag run with its budget; returns a line per budget missed.
 */
export function checkMoveBudget(file: unknown, result: StyleResult): string[] {
  return missedBudgets(file, [
    { id: MOVE_BUDGET_ID, value: result.p95Ms, unmeasured: "no drag was measured" },
  ]);
}

/**
 * Duplicates DUPLICATED_BLOCKS blocks DUPLICATE_ROUNDS times with `writers` clients on the board
 * (the person and fourteen agents), each round one `board.block.duplicate` of the same blocks
 * one step further down, and measures the time until the copies have reached every client.
 */
export async function runDuplicate(
  writers = AGENTS + 1,
  blocks = DUPLICATED_BLOCKS,
): Promise<StyleResult> {
  const server = new CollaborationServer();
  const actor = server.openBoard(BOARD, generateBoard({ blocks, seed: 11 }));
  const ids = [...actor.board.blocks().keys()];
  const load = new WriterLoad([...ids], seededRandom(43));
  for (const writer of roster().slice(0, writers)) await load.connect(server, writer);
  const person = load.clients[0];
  if (person === undefined) {
    throw new InvalidOperationError({ message: "the person did not connect" });
  }
  // Each round waits for the last to reach everyone, and lands below the one before it.
  for (let round = 0; round < DUPLICATE_ROUNDS; round++) {
    const reached = load.everyoneHears();
    const sent = performance.now();
    const reply = await person.run([{
      command: "board.block.duplicate",
      input: { blocks: ids, offset: { x: 0, y: (round + 1) * 100_000 } },
    }]);
    if (reply.type === "refused") {
      throw new InvalidOperationError({ message: `the duplicate was refused: ${reply.message}` });
    }
    await reached;
    load.latencies.push(performance.now() - sent);
  }
  server.close();
  const sorted = [...load.latencies].sort((left, right) => left - right);
  return {
    blocks: ids.length,
    writers: load.clients.length,
    rounds: DUPLICATE_ROUNDS,
    p50Ms: roundToTenth(percentile(sorted, 50)),
    p95Ms: roundToTenth(percentile(sorted, 95)),
    maxMs: roundToTenth(sorted.at(-1) ?? Number.NaN),
  };
}

/**
 * A board holding one frame with REMOVED_FRAMES frames inside, each holding STICKIES_PER_FRAME
 * stickies, connected in a chain inside each frame and to a note outside.
 */
function framedBoard(): Board {
  // The outer frame and the note outside it, then each inner frame with its chain of stickies.
  const board = Board.create();
  board.addBlock({ id: "outer", kind: "frame", x: 0, y: 0, w: 40_000, h: 2_000 });
  board.addBlock({ id: "outside", kind: "note", x: 50_000, y: 0, w: 320, h: 200 });
  for (let frame = 0; frame < REMOVED_FRAMES; frame++) {
    const id = `f${frame}`;
    board.addBlock({
      id,
      kind: "frame",
      x: frame * 2_000,
      y: 100,
      w: 1_900,
      h: 1_800,
      parent: "outer",
    });
    // Nine stickies a row, each joined to the one before it.
    for (let card = 0; card < STICKIES_PER_FRAME; card++) {
      const x = frame * 2_000 + (card % 9) * 200;
      const y = 200 + Math.floor(card / 9) * 150;
      board.addBlock({ id: `${id}s${card}`, kind: "sticky", x, y, w: 180, h: 120, parent: id });
      if (card > 0) board.addConnector(`${id}c${card}`, `${id}s${card - 1}`, `${id}s${card}`);
    }
    board.addConnector(`${id}out`, `${id}s0`, "outside");
  }
  board.commit("benchmark board");
  return board;
}

/**
 * Removes a frame holding 2,000 blocks with its contents REMOVE_ROUNDS times with `writers`
 * clients on the board (the person and fourteen agents), undoing each removal before the next,
 * and measures the time until each removal has reached every client (#142).
 */
export async function runRemove(writers = AGENTS + 1): Promise<StyleResult> {
  const server = new CollaborationServer();
  // The board, then the person and fourteen agents on it, each hearing every change.
  const actor = server.openBoard(BOARD, framedBoard());
  const blocks = actor.board.blockCount;
  const load = new WriterLoad([...actor.board.blocks().keys()], seededRandom(44));
  for (const writer of roster().slice(0, writers)) await load.connect(server, writer);
  const person = load.clients[0];
  if (person === undefined) {
    throw new InvalidOperationError({ message: "the person did not connect" });
  }
  for (let round = 0; round < REMOVE_ROUNDS; round++) {
    const reached = load.everyoneHears();
    const sent = performance.now();
    const reply = await person.run([{
      command: "board.block.remove",
      input: { id: "outer", contents: true },
    }]);
    if (reply.type === "refused") {
      throw new InvalidOperationError({ message: `the removal was refused: ${reply.message}` });
    }
    await reached;
    load.latencies.push(performance.now() - sent);
    // The undo puts the frame back for the next round; it is not measured.
    const restored = load.everyoneHears();
    const undone = await person.history("undo");
    if (undone.type === "refused") {
      throw new InvalidOperationError({ message: `the undo was refused: ${undone.message}` });
    }
    await restored;
  }
  // The removal's latencies, the outer frame itself not counted among the blocks it took.
  server.close();
  const sorted = [...load.latencies].sort((left, right) => left - right);
  return {
    blocks: blocks - 1,
    writers: load.clients.length,
    rounds: REMOVE_ROUNDS,
    p50Ms: roundToTenth(percentile(sorted, 50)),
    p95Ms: roundToTenth(percentile(sorted, 95)),
    maxMs: roundToTenth(sorted.at(-1) ?? Number.NaN),
  };
}

/**
 * Compares the removal run with its budget; returns a line per budget missed.
 */
export function checkRemoveBudget(file: unknown, result: StyleResult): string[] {
  return missedBudgets(file, [
    { id: REMOVE_BUDGET_ID, value: result.p95Ms, unmeasured: "no removal was measured" },
  ]);
}

/**
 * Compares the duplicate run with its budget; returns a line per budget missed.
 */
export function checkDuplicateBudget(file: unknown, result: StyleResult): string[] {
  return missedBudgets(file, [
    { id: DUPLICATE_BUDGET_ID, value: result.p95Ms, unmeasured: "no duplicate was measured" },
  ]);
}

/**
 * Compares the style run with its budget; returns a line per budget missed.
 */
export function checkStyleBudget(file: unknown, result: StyleResult): string[] {
  return missedBudgets(file, [
    { id: STYLE_BUDGET_ID, value: result.p95Ms, unmeasured: "no style change was measured" },
  ]);
}

if (import.meta.main) {
  const seconds = Number(Deno.args[0] ?? "30");
  const result = await run(Number.isFinite(seconds) && seconds > 0 ? seconds : 30);
  const style = await runStyle();
  const duplicate = await runDuplicate();
  const removal = await runRemove();
  const drag = await runMove();
  const file = { deno: Deno.version.deno, os: Deno.build.os, arch: Deno.build.arch, ...result };
  printTable([result]);
  printTable([style, duplicate, removal, drag]);
  printLine(JSON.stringify({ ...file, style, duplicate, removal, drag }));
  const budgets = await readBudgetsFile();
  reportMisses(checkBudget(budgets, result));
  // Duplicating 1,000 blocks is measured and reported, not yet held: it is above its budget
  // today, and the owner settles the target (docs/open-questions.md, ADR-0061).
  for (const miss of checkDuplicateBudget(budgets, duplicate)) printLine(`not yet held: ${miss}`);
  // Restyling 10,000 blocks is measured and reported against its budget, not yet held to it:
  // it is above it today, and the owner settles the target (docs/open-questions.md, ADR-0056).
  for (const miss of checkStyleBudget(budgets, style)) printLine(`not yet held: ${miss}`);
  // Removing a frame holding 2,000 blocks is measured and reported, not yet held, like the two
  // above (docs/open-questions.md, ADR-0093).
  for (const miss of checkRemoveBudget(budgets, removal)) printLine(`not yet held: ${miss}`);
  // Dragging 10,000 blocks is measured and reported, not yet held, as restyling them is: the same
  // CRDT writes per block decide both (docs/open-questions.md, ADR-0112).
  for (const miss of checkMoveBudget(budgets, drag)) printLine(`not yet held: ${miss}`);
}
