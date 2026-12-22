/**
 * @module
 * The history benchmark (docs/architecture/core.md, History and replay): a replay session in
 * a real history worker scrubs a 10,000-block board's history while an agent writes to the
 * same board, live, in a real board worker. It measures the round trip of each seek from the
 * core's side, the way the core will ask for frames as a playhead is dragged, and holds the
 * p95 of a drag to `history.scrub.10k-blocks` in benchmarks/budgets.json: a frame's time. It
 * also times opening the session (`history.open.10k-blocks`), and opening it again after the
 * first closed and the board took a few more changes (`history.reopen.10k-blocks`), which reads
 * only those changes since the worker keeps what it read (ADR-0143).
 *
 * The history has the board built fifty blocks a change, then edits by two writers apart and
 * merged every ten changes (moves, text typed and removals), so it holds concurrent changes as
 * a synced board does. Run with `deno task benchmark:history [blocks] [edits]`.
 */
import { Board, CrdtDocument, seededRandom } from "@notorious/model";
import {
  BOARD_WORKER_URL,
  CollaborationClient,
  HISTORY_WORKER_URL,
  portTransport,
  ReplayClient,
} from "@notorious/collaboration-server";
import { WorkerChannel } from "@notorious/protocol";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

const BOARD = "01JB8Q00000000000000000H5T";

/**
 * How many blocks each building change adds.
 */
const BLOCKS_PER_CHANGE = 50;

/**
 * How often the agent writes to the live board while the playhead moves, per second.
 */
const AGENT_PER_SECOND = 20;

/**
 * How many changes the board takes between the first session closing and the next opening.
 */
export const CHANGES_BETWEEN_OPENS = 20;

/**
 * One frame at 60 frames a second, the pace a dragged playhead asks for frames at.
 */
const FRAME_MS = 16;

/**
 * One measured run.
 */
export interface HistoryResult {
  readonly blocks: number;
  readonly changes: number;
  /**
   * Opening the session: reading the whole history into its index.
   */
  readonly openMs: number;
  /**
   * The first frame: the whole board.
   */
  readonly firstFrameMs: number;
  readonly scrubP50Ms: number;
  readonly scrubP95Ms: number;
  /**
   * Seeks sent one after another with no pause, as fast as the worker answers.
   */
  readonly burstP95Ms: number;
  readonly jumpP95Ms: number;
  /**
   * Opening a session again once the first closed and the board took a few more changes.
   */
  readonly reopenMs: number;
  readonly agentWrites: number;
  readonly agentP95Ms: number;
}

const message = (kind: string, name: string, note: string) =>
  JSON.stringify({ author: { kind, name }, note });

/**
 * A board of `blocks` blocks with `edits` further changes by two writers, as history bytes.
 */
export function buildHistory(blocks: number, edits: number): Uint8Array {
  // Build the board fifty blocks a change, then let two writers edit apart and merge every ten.
  const random = seededRandom(17);
  const person = Board.create();
  for (let start = 0; start < blocks; start += BLOCKS_PER_CHANGE) {
    for (let i = start; i < Math.min(blocks, start + BLOCKS_PER_CHANGE); i++) {
      person.addBlock({
        id: `b${i}`,
        kind: "note",
        x: (i % 100) * 360,
        y: Math.floor(i / 100) * 300,
        w: 320,
        h: 200,
        title: `Note ${i}`,
        text: "Flights: 2 x 640\nHotel: 9 nights x 118\nRail pass: 310",
      });
    }
    person.commit(message("person", "Ana", "build"));
  }
  const document = CrdtDocument.create();
  document.import(person.document.exportSnapshot());
  const agent = Board.open(document);
  for (let edit = 0; edit < edits; edit++) {
    const writer = edit % 2 === 0 ? person : agent;
    const id = `b${Math.floor(random() * blocks)}`;
    if (!writer.hasBlock(id)) continue;
    const roll = random();
    if (roll < 0.4) writer.insertText(id, 0, "x");
    else if (roll < 0.98) writer.moveBlock(id, Math.floor(random() * 36_000), 0);
    else writer.removeBlock(id);
    writer.commit(message(writer === person ? "person" : "agent", "Writer", `edit ${edit}`));
    if (edit % 10 === 0) {
      person.document.import(agent.document.exportSince(null));
      agent.document.import(person.document.exportSince(null));
    }
  }
  person.document.import(agent.document.exportSince(null));
  return person.document.exportSnapshot();
}

/**
 * `bytes` with `count` more changes, each moving a block, as a board's history reads after a
 * writer went on working.
 */
export function grownHistory(bytes: Uint8Array, count: number): Uint8Array {
  const document = CrdtDocument.create();
  document.import(bytes);
  const board = Board.open(document);
  const ids = [...board.blocks().keys()];
  for (let change = 0; change < count; change++) {
    const id = ids[change % Math.max(1, ids.length)];
    if (id === undefined) break;
    board.moveBlock(id, change * 10, 0);
    board.commit(message("person", "Ana", `later ${change}`));
  }
  return board.document.exportSnapshot();
}

/**
 * A worker with no permissions at all, as the core fences the board and history workers.
 */
function fencedWorker(module: URL, name: string): Worker {
  return new Worker(module, {
    type: "module",
    name,
    deno: {
      permissions: {
        read: false,
        write: false,
        net: false,
        env: false,
        run: false,
        ffi: false,
        sys: false,
        import: false,
      },
    },
  });
}

/**
 * An agent writing to the live board in a board worker, measuring each write's round trip.
 */
class LiveAgent {
  readonly latencies: number[] = [];
  readonly #channel: WorkerChannel;
  readonly #client: CollaborationClient;
  #timer: ReturnType<typeof setTimeout> | undefined;

  private constructor(channel: WorkerChannel, client: CollaborationClient) {
    this.#channel = channel;
    this.#client = client;
  }

  static async start(state: Uint8Array): Promise<LiveAgent> {
    const channel = new WorkerChannel(fencedWorker(BOARD_WORKER_URL, "board"));
    const changes = new MessageChannel();
    changes.port1.onmessage = () => {};
    await channel.call(
      { type: "collaboration.open", board: BOARD, state },
      [changes.port2],
      60_000,
    );
    const connection = new MessageChannel();
    channel.post({ type: "collaboration.connect" }, [connection.port2]);
    const client = new CollaborationClient(portTransport(connection.port1));
    await client.hello({ kind: "agent", name: "Live agent" });
    await client.subscribe(BOARD);
    const agent = new LiveAgent(channel, client);
    agent.#write(0);
    return agent;
  }

  #write(count: number): void {
    this.#timer = setTimeout(async () => {
      const at = performance.now();
      const id = `b${count % 1_000}`;
      const reply = await this.#client.command(
        BOARD,
        [{ action: "move", id, x: count, y: 0 }],
        null,
      );
      if (reply.type === "done") this.latencies.push(performance.now() - at);
      this.#write(count + 1);
    }, 1000 / AGENT_PER_SECOND);
  }

  stop(): void {
    clearTimeout(this.#timer);
    this.#client.close();
    this.#channel.close();
  }
}

/**
 * Times each seek's round trip, in milliseconds. With `frameMs`, seeks are paced one a frame,
 * as a playhead dragged by hand asks for them.
 */
async function timeSeeks(
  client: ReplayClient,
  session: string,
  points: readonly number[],
  frameMs = 0,
): Promise<number[]> {
  const times: number[] = [];
  for (const index of points) {
    if (frameMs > 0) await new Promise((done) => setTimeout(done, frameMs));
    const at = performance.now();
    await client.seek(session, { index });
    times.push(performance.now() - at);
  }
  return times.sort((left, right) => left - right);
}

/**
 * A drag: the playhead moving back and forth a few changes a frame, as a hand drags it.
 */
function dragPoints(changes: number, count: number): number[] {
  const random = seededRandom(23);
  const points: number[] = [];
  let at = Math.floor(changes / 2);
  for (let i = 0; i < count; i++) {
    at = Math.min(changes - 1, Math.max(0, at + Math.floor(random() * 41) - 20));
    points.push(at);
  }
  return points;
}

/**
 * Builds the history, opens a session and scrubs it while an agent writes live.
 */
export async function run(
  blocks = 10_000,
  edits = 5_000,
  dragSeeks = 300,
): Promise<HistoryResult> {
  const bytes = buildHistory(blocks, edits);
  const agent = await LiveAgent.start(bytes);
  const channel = new WorkerChannel(fencedWorker(HISTORY_WORKER_URL, "history"));
  const client = new ReplayClient(channel);
  try {
    let at = performance.now();
    const opened = await client.open("bench", BOARD, bytes);
    const openMs = performance.now() - at;
    at = performance.now();
    await client.seek("bench", { index: opened.changes - 1 });
    const firstFrameMs = performance.now() - at;
    // Dragging at one seek a frame for a few seconds, so the agent writes all through it.
    const drag = await timeSeeks(client, "bench", dragPoints(opened.changes, dragSeeks), FRAME_MS);
    const burst = await timeSeeks(client, "bench", dragPoints(opened.changes, 1_000));
    const random = seededRandom(29);
    const jumps = Array.from({ length: 100 }, () => Math.floor(random() * opened.changes));
    const jump = await timeSeeks(client, "bench", jumps);
    // History closes, the board takes a few changes, and History opens again.
    await client.close("bench");
    const grown = grownHistory(bytes, CHANGES_BETWEEN_OPENS);
    at = performance.now();
    await client.open("bench-again", BOARD, grown);
    const reopenMs = performance.now() - at;
    const writes = [...agent.latencies].sort((left, right) => left - right);
    return {
      blocks,
      changes: opened.changes,
      openMs: roundToTenth(openMs),
      firstFrameMs: roundToTenth(firstFrameMs),
      scrubP50Ms: roundToTenth(percentile(drag, 50)),
      scrubP95Ms: roundToTenth(percentile(drag, 95)),
      burstP95Ms: roundToTenth(percentile(burst, 95)),
      jumpP95Ms: roundToTenth(percentile(jump, 95)),
      reopenMs: roundToTenth(reopenMs),
      agentWrites: writes.length,
      agentP95Ms: roundToTenth(percentile(writes, 95)),
    };
  } finally {
    agent.stop();
    channel.close();
  }
}

/**
 * Compares the run with its budget; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: HistoryResult): string[] {
  return missedBudgets(file, [
    {
      id: "history.scrub.10k-blocks",
      value: result.scrubP95Ms,
      unmeasured: "no seek was measured",
    },
    { id: "history.open.10k-blocks", value: result.openMs, unmeasured: "no open was measured" },
    {
      id: "history.reopen.10k-blocks",
      value: result.reopenMs,
      unmeasured: "no second open was measured",
    },
  ]);
}

if (import.meta.main) {
  const blocks = Number(Deno.args[0] ?? "10000");
  const edits = Number(Deno.args[1] ?? "5000");
  const result = await run(
    Number.isInteger(blocks) && blocks > 0 ? blocks : 10_000,
    Number.isInteger(edits) && edits >= 0 ? edits : 5_000,
  );
  const file = { deno: Deno.version.deno, os: Deno.build.os, arch: Deno.build.arch, ...result };
  printTable([result]);
  printLine(JSON.stringify(file));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
