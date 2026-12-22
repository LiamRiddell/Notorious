/**
 * @module
 * The Core API conformance run (`deno task core:conformance`; docs/architecture/core.md, The
 * Core API). It starts the real core in a temporary folder and drives it the way any client
 * would, through plain JSON only: every message is written out as JSON and read back before it
 * crosses, and every reply and event the core sends is read through the protocol's own reader,
 * which checks each event's data against the schema published in docs/reference/core-api.json.
 * A core that sends anything its contract does not describe fails here.
 *
 * The scenario: follow the app, make a vault and follow it, make a board and follow it, run a
 * command on it and see the patch and the note's results, undo it, stop following it and see
 * nothing more of it, then the refusals every client may rely on.
 *
 * ```mermaid
 * flowchart LR
 *   Script[Conformance script] -->|JSON| Bridge[Page bridge]
 *   Bridge --> Core[App core and workers]
 *   Core -->|events| Bridge
 *   Bridge -->|JSON| Reader[readCoreServerMessage]
 *   Reader --> Script
 * ```
 */
import { join } from "@std/path";
import {
  CORE_METHODS,
  type CoreEvent,
  type CoreReply,
  type CoreServerMessage,
  readCoreServerMessage,
} from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, PageBridge } from "@notorious/core";
import { printLine } from "./terminal.ts";
import {
  FormatError,
  InvalidOperationError,
  NotFoundError,
  TimeoutError,
} from "@notorious/validation/errors";

/**
 * One step of the run, and what went wrong in it, if anything.
 */
export interface ConformanceStep {
  readonly name: string;
  readonly problem: string | null;
}

/**
 * A client of the core that speaks only JSON, as a process or a socket would.
 */
class JsonClient {
  readonly #bridge: PageBridge;
  #id = 1;
  #cursor = 0;

  constructor(bridge: PageBridge) {
    this.#bridge = bridge;
  }

  /**
   * Where events stand, so the next wait starts from now.
   */
  async start(): Promise<void> {
    this.#cursor = (await this.#bridge.next(-1)).cursor;
  }

  /**
   * Sends one client message as JSON and reads the reply through the protocol's reader.
   */
  async send(message: Record<string, unknown>): Promise<CoreReply> {
    const sent = JSON.parse(JSON.stringify({ ...message, id: this.#id++ }));
    const reply = readServer(await this.#bridge.receive(sent));
    if (reply.type !== "reply") {
      throw new FormatError({ message: "the core answered a message with an event" });
    }
    return reply;
  }

  /**
   * Runs a method and answers its value, failing on a refusal or on a value its method's reply
   * schema does not describe.
   */
  async call(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const described = CORE_METHODS.get(method);
    if (described === undefined) {
      throw new NotFoundError({ message: `${method} is not a Core API method` });
    }
    const reply = await this.send({ type: "request", method, params });
    if (!reply.ok) {
      throw new InvalidOperationError({ message: `${method} refused: ${reply.error.message}` });
    }
    return described.reply.read(reply.value, `${method} reply`);
  }

  /**
   * Follows a topic, failing on a refusal.
   */
  async follow(topic: string): Promise<void> {
    const reply = await this.send({ type: "subscribe", topic, after: null });
    if (!reply.ok) {
      throw new InvalidOperationError({ message: `${topic} refused: ${reply.error.message}` });
    }
  }

  /**
   * Every event since the last call, each read through the protocol's reader, waiting until
   * one named `name` has arrived.
   */
  async until(name: string): Promise<CoreEvent[]> {
    const events: CoreEvent[] = [];
    for (let tries = 0; tries < 20; tries++) {
      const answer = JSON.parse(JSON.stringify(await this.#bridge.next(this.#cursor)));
      this.#cursor = answer.cursor;
      for (const raw of answer.events) {
        const event = readServer(raw);
        if (event.type === "event") events.push(event);
      }
      if (events.some((event) => event.name === name)) return events;
    }
    throw new TimeoutError({ message: `no ${name} event arrived` });
  }
}

/**
 * Reads one message from the core through the protocol's reader, failing when it does not
 * fit the published contract.
 */
function readServer(raw: unknown): CoreServerMessage {
  const read = readCoreServerMessage(JSON.parse(JSON.stringify(raw)));
  if (!read.ok) {
    throw new FormatError({
      message: `the core sent something off contract: ${read.problem.message}`,
    });
  }
  return read.value;
}

/**
 * A field of a value the core answered, read without trusting its shape.
 */
function fieldOf(value: unknown, ...path: string[]): unknown {
  let at = value;
  for (const name of path) {
    at = typeof at === "object" && at !== null ? Reflect.get(at, name) : undefined;
  }
  return at;
}

/**
 * Fails with `message` unless `condition` holds.
 */
function expect(condition: boolean, message: string): void {
  if (!condition) throw new InvalidOperationError({ message: message });
}

/**
 * The scenario's state as it goes: the vault and board it made.
 */
interface Made {
  vault: string;
  project: string;
  board: string;
}

/**
 * Follows the app, makes a vault and follows it, makes a board and follows it.
 */
async function openEverything(client: JsonClient, root: string, made: Made): Promise<void> {
  // A board needs a project (ADR-0186), so the run makes one before the board.
  await client.follow("app");
  const app = await client.until("app.snapshot");
  // A change the app announces while it settles may follow the snapshot in the same batch.
  expect(
    app.find((event) => event.name === "app.snapshot")?.seq === 1,
    "a topic's first event is numbered 1",
  );
  const created = await client.call("command.run", {
    command: "app.vault.create",
    input: { name: "Conformance", location: join(root, "Documents") },
  });
  made.vault = String(fieldOf(created, "vault", "id"));
  await client.follow(`vault/${made.vault}`);
  await client.until("vault.snapshot");
  const project = await client.call("command.run", {
    command: "vault.project.create",
    input: { name: "Contract project" },
  });
  made.project = String(fieldOf(project, "created"));
  const tree = await client.call("command.run", {
    command: "vault.board.create",
    input: { name: "Contract", parent: made.project },
  });
  made.board = String(fieldOf(tree, "board"));
  await client.until("vault.tree");
  await client.follow(`board/${made.board}`);
  const board = await client.until("board.snapshot");
  expect(
    fieldOf(board.find((event) => event.name === "board.snapshot")?.data, "board") === made.board,
    "the snapshot is the board's",
  );
}

/**
 * Runs a command on the board, sees its patch and the note's results, and undoes it.
 */
async function editTheBoard(client: JsonClient, made: Made): Promise<void> {
  const add = {
    command: "board.block.add",
    input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "2 * 3" } },
  };
  const done = await client.call("board.run", { board: made.board, commands: [add], note: null });
  expect(fieldOf(done, "ok") === true, "the edit runs");
  const events = await client.until("board.results");
  const patch = events.find((event) => event.name === "board.patch");
  expect(fieldOf(patch?.data, "blocks", "0", "id") === "n1", "the patch carries the block");
  const seqs = events.filter((event) => event.topic === `board/${made.board}`).map((event) =>
    event.seq
  );
  expect(seqs.every((seq, index) => index === 0 || seq === (seqs[index - 1] ?? 0) + 1), "in order");
  await client.call("board.history", { board: made.board, step: "undo" });
  const undone = await client.until("board.patch");
  const removed = undone.find((event) => event.name === "board.patch");
  expect(fieldOf(removed?.data, "removed", "0") === "n1", "undo removes the block");
}

/**
 * Stops following the board, then sees that its changes no longer arrive while the vault's do.
 */
async function stopFollowing(client: JsonClient, made: Made): Promise<void> {
  const left = await client.send({ type: "unsubscribe", topic: `board/${made.board}` });
  expect(left.ok, "unsubscribe is answered");
  await client.call("board.history", { board: made.board, step: "redo" });
  await client.call("command.run", {
    command: "vault.board.create",
    input: { name: "Next", parent: made.project },
  });
  const after = await client.until("vault.tree");
  expect(!after.some((event) => event.topic.startsWith("board/")), "no board event arrives");
}

/**
 * The refusals a client may rely on, each with its code.
 */
async function refusals(client: JsonClient): Promise<void> {
  const cases: [Record<string, unknown>, string][] = [
    [{ type: "request", method: "no.such.method", params: {} }, "unknown_method"],
    [{ type: "request", method: "app.state", params: { extra: 1 } }, "invalid_message"],
    [{ type: "subscribe", topic: "nowhere/1", after: null }, "unknown_topic"],
    [{ type: "subscribe", topic: "board/__proto__", after: null }, "unknown_topic"],
    [{ type: "subscribe", topic: "agents", after: null }, "not_served"],
    [{ type: "launch" }, "invalid_message"],
  ];
  for (const [message, code] of cases) {
    const reply = await client.send(message);
    expect(!reply.ok && reply.error.code === code, `${JSON.stringify(message)} is ${code}`);
  }
}

/**
 * Runs the scenario against a fresh core and answers each step's outcome.
 */
export async function runConformance(): Promise<ConformanceStep[]> {
  const root = await Deno.makeTempDir({ prefix: "notorious-conformance-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Conformance", defaultLocation: root },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  const client = new JsonClient(bridge);
  const made: Made = { vault: "", project: "", board: "" };
  const steps: [string, () => Promise<void>][] = [
    ["follow the app, a vault and a board", () => openEverything(client, root, made)],
    ["edit, see the patch and results, undo", () => editTheBoard(client, made)],
    ["stop following a board", () => stopFollowing(client, made)],
    ["refuse by code", () => refusals(client)],
  ];
  // Each step needs the one before, so the run stops at the first that fails.
  const out: ConformanceStep[] = [];
  try {
    await client.start();
    for (const [name, run] of steps) {
      const problem = await run().then(() => null, (error) => String(error));
      out.push({ name, problem });
      if (problem !== null) break;
    }
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
  return out;
}

if (import.meta.main) {
  const steps = await runConformance();
  for (const step of steps) {
    printLine(`${step.problem === null ? "pass" : "FAIL"}  ${step.name}`);
    if (step.problem !== null) printLine(`      ${step.problem}`);
  }
  if (steps.length < 4 || steps.some((step) => step.problem !== null)) Deno.exit(1);
}
