/**
 * @module
 * An agent's plugin command on a pointed block's content through the gateway (#1668): a command
 * that carries a `contentPlan` (here a table's row add) is run in the dataset the block points at,
 * by the core, under the agent's own writer. The block is read as the agent, so the asset is the one
 * the board's own block names, never one the agent gives; a locked block, a board out of scope, a
 * plugin that is off or outside the agent's groups, content another plugin owns, a refusal by the
 * plan and a core that fails or answers nonsense are each refused by name with nothing changed. A
 * block that points at nothing keeps the command's board plan, and the core is never asked.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  AGENT_CONTENT_RUN,
  createPluginRegistry,
  type EditCommand,
  list,
  object,
  optional,
  text,
} from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { inProcessPair } from "@notorious/protocol";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { IOError } from "@notorious/validation/errors";
import {
  AgentSession,
  McpGateway,
  type Scope,
  type VaultRunner,
  type WriteBudgetLimits,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000TTH";
const ASSET = "01JB8Q00000000000000000DAT";
const FORGED = "01JB8Q00000000000000000FGD";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A block as a read answers it, pointing at `asset` when one is given.
 */
function block(id: string, kind: string, asset?: string, locked = false) {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 300,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked,
    lockedBy: locked ? { kind: "person", name: "Pat" } : null,
    ...(asset === undefined ? {} : { content: { asset } }),
  };
}

const BLOCKS = [
  block("t1", "table", ASSET),
  block("t2", "table"),
  block("t3", "table", ASSET, true),
  block("d1", "table", FORGED),
];

/**
 * The table's row add as the tables plugin declares it: a command on a block with a plan of the
 * same name in its dataset.
 */
const ROW_ADD: EditCommand = {
  kind: "edit",
  name: "board.table.row.add",
  title: "Add a row to a table",
  description: "Adds a row.",
  effect: "write",
  input: object({
    id: text({ max: 64 }),
    cells: optional(list(object({ column: text({ max: 64 }), value: text({ max: 100 }) }), {
      max: 10,
    })),
  }),
  plan: () => [],
  contentPlan: { plan: "row.add", block: "id" },
};

/**
 * A board server that answers a read with the blocks asked for, counting the messages it took.
 */
function boardServer(board: string, taken: string[]) {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const id = isRecord(raw) && typeof raw["id"] === "number" ? raw["id"] : 0;
    const type = isRecord(raw) && typeof raw["type"] === "string" ? raw["type"] : "?";
    if (type === "hello") {
      server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
    } else if (type === "subscribe") {
      const state = new Uint8Array();
      server.send({ type: "subscribed", id, board, seq: 0, state, locks: [], presence: [] });
    } else if (type === "read") {
      taken.push("read");
      const asked = isRecord(raw) && Array.isArray(raw["blocks"]) ? raw["blocks"] : [];
      const held = BLOCKS.filter((each) => asked.includes(each.id));
      server.send({ type: "blocks", id, board, seq: 1, blocks: held, connectors: [] });
    } else {
      taken.push(type);
      server.send({ type: "done", id, board, seq: 2 });
    }
  });
  return client;
}

/**
 * What the core answers when the plan ran: the tables plugin owns a table's dataset, which the
 * forged asset is not.
 */
function coreAnswer(input: unknown): unknown {
  const groups = isRecord(input) ? input["groups"] : null;
  const owner = isRecord(input) && input["asset"] === FORGED ? "diagrams" : "tables";
  const allowed = groups === null || (Array.isArray(groups) && groups.includes(owner));
  return {
    owner,
    type: owner === "tables" ? "dataset" : "diagram",
    on: true,
    allowed,
    ...(allowed ? { result: { ok: true, edits: 3 } } : {}),
  };
}

/**
 * A gateway with the tables plugin on and the row add registered, whose vault runner records its
 * calls, and a session with `scope`.
 */
function setUp(
  scope: Scope,
  reply: (input: unknown) => unknown = coreAnswer,
  writeBudget?: WriteBudgetLimits,
) {
  const host = new PluginHost({ everyPluginOn: true });
  const ran: { command: string; input: unknown }[] = [];
  const taken: string[] = [];
  const runner: VaultRunner = (command, input) => {
    ran.push({ command, input });
    return Promise.resolve(reply(input));
  };
  const registry = createPluginRegistry(host);
  registry.register(ROW_ADD);
  const gateway = new McpGateway({
    registry,
    boards: { list: () => [{ id: BOARD, name: "Board" }, { id: OTHER, name: "Other" }] },
    connect: (board) => boardServer(board, taken),
    vault: runner,
    budget: { burst: 1_000_000, perSecond: 1_000_000 },
    ...(writeBudget === undefined ? {} : { writeBudget }),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, ran, taken };
}

let nextId = 10;

/**
 * What a tool call answered: refused or not, its structured content and its text.
 */
interface Called {
  readonly error: boolean;
  readonly content: Record<string, unknown>;
  readonly text: string;
}

/**
 * Calls a tool.
 */
async function call(gateway: McpGateway, session: AgentSession, args: unknown): Promise<Called> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id: nextId++,
      method: "tools/call",
      params: { name: "board_table_row_add", arguments: args },
    },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  const parts = isRecord(result) && Array.isArray(result["content"]) ? result["content"] : [];
  return {
    error: isRecord(result) && result["isError"] === true,
    content: isRecord(content) ? content : {},
    text: parts.map((part) => isRecord(part) ? String(part["text"] ?? "") : "").join("\n"),
  };
}

/**
 * Runs `run` with the error log routed to the lines it returns.
 */
async function logged(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    await run();
  } finally {
    restore();
  }
  return lines;
}

const WRITER: Scope = { readOnly: false, boards: "all" };
const ROW = { board: BOARD, id: "t1", cells: [{ column: "Name", value: "Gamma" }] };

Deno.test("content run: a row add on a pointed table runs in its dataset, as the block's own pointer names it", async () => {
  const { gateway, session, ran, taken } = setUp(WRITER);
  const called = await call(gateway, session, ROW);
  assertFalse(called.error, called.text);
  assertEquals(called.content["edits"], 3);
  assertEquals(ran.length, 1);
  assertEquals(ran[0]?.command, AGENT_CONTENT_RUN);
  assertEquals(ran[0]?.input, {
    board: BOARD,
    block: "t1",
    kind: "table",
    asset: ASSET,
    plan: "row.add",
    by: "Research",
    input: { cells: [{ column: "Name", value: "Gamma" }] },
    groups: null,
  });
  // The block was read as the agent and nothing was written to the board.
  assertEquals(taken, ["read"]);
  await gateway.closeAll();
});

Deno.test("content run: a block that points at nothing keeps the board's plan and the core is never asked", async () => {
  const { gateway, session, ran, taken } = setUp(WRITER);
  await call(gateway, session, { ...ROW, id: "t2" });
  assertEquals(ran, []);
  assert(taken.includes("run"), "the board was sent the plan's edits");
  await gateway.closeAll();
});

Deno.test("content run: a locked block, a board out of scope and a read-only agent change nothing", async () => {
  const locked = setUp(WRITER);
  const refused = await call(locked.gateway, locked.session, { ...ROW, id: "t3" });
  assert(refused.error);
  assertEquals(locked.ran, []);
  const scoped = setUp({ readOnly: false, boards: [BOARD] });
  const outside = await call(scoped.gateway, scoped.session, { ...ROW, board: OTHER });
  assert(outside.error);
  assertEquals(scoped.ran, []);
  const reading = setUp({ readOnly: true, boards: "all" });
  const readOnly = await call(reading.gateway, reading.session, ROW);
  assert(readOnly.error);
  assertEquals(reading.ran, []);
  for (const each of [locked, scoped, reading]) await each.gateway.closeAll();
});

Deno.test("content run: a session without the tables group is refused, and content of another plugin reads as none", async () => {
  const groups = setUp(
    { readOnly: false, boards: "all", groups: ["tables"] },
    () => ({ owner: "tables", type: "dataset", on: true, allowed: false }),
  );
  const refused = await call(groups.gateway, groups.session, ROW);
  assert(refused.error);
  assertStringIncludes(refused.text, "you may not change content of the tables plugin");
  // The forged block's document is the diagrams plugin's, which the table's command does not own.
  const forged = setUp(WRITER);
  const none = await call(forged.gateway, forged.session, { ...ROW, id: "d1" });
  assert(none.error);
  assertStringIncludes(none.text, "shows no content you can change");
  const off = setUp(
    WRITER,
    () => ({ owner: "tables", type: "dataset", on: false, allowed: false }),
  );
  const switched = await call(off.gateway, off.session, ROW);
  assert(switched.error);
  assertStringIncludes(switched.text, "plugin is off");
  for (const each of [groups, forged, off]) await each.gateway.closeAll();
});

Deno.test("content run: a plan's refusal is told in its own words, and a bare asset id changes nothing", async () => {
  const refusing = setUp(WRITER, () => ({
    owner: "tables",
    type: "dataset",
    on: true,
    allowed: true,
    result: {
      ok: false,
      edits: 0,
      reason: "bad_edit",
      message: "column Name cannot hold that text",
    },
  }));
  const called = await call(refusing.gateway, refusing.session, ROW);
  assert(called.error);
  assertStringIncludes(called.text, "column Name cannot hold that text");
  // The block's pointer, never a field the agent adds, names the asset.
  const sneaky = setUp(WRITER);
  const extra = await call(sneaky.gateway, sneaky.session, { ...ROW, asset: FORGED });
  assert(extra.error, "an unknown field is refused");
  for (const word of PROTOTYPE_WORDS) {
    const hostile = await call(sneaky.gateway, sneaky.session, { ...ROW, id: word });
    assert(hostile.error, word);
  }
  assertEquals(sneaky.ran, []);
  for (const each of [refusing, sneaky]) await each.gateway.closeAll();
});

Deno.test("content run: a core that fails or answers nonsense is refused in the gateway's words and logged", async () => {
  for (
    const reply of [
      () => "nothing",
      () => ({ owner: "tables" }),
      () => {
        throw new IOError({ message: "the worker went away" });
      },
    ]
  ) {
    const { gateway, session } = setUp(WRITER, reply);
    const lines = await logged(async () => {
      const called = await call(gateway, session, ROW);
      assert(called.error);
      assertFalse(called.text.includes("worker"), "the core's own words stay in the log");
    });
    assert(lines.length > 0, "the fault was logged");
    await gateway.closeAll();
  }
});

Deno.test("content run: an agent rewriting one cell thousands of times is refused at its budget and the core is asked no more", async () => {
  // A budget of 20 KB: each rewrite is about 90 bytes of input, so it is refused after about 220.
  const limits = { conversationBytes: 20_000, vaultBytes: 1e9, bytesPerMinute: 1e9 };
  const { gateway, session, ran } = setUp(WRITER, coreAnswer, limits);
  let accepted = 0;
  let refusedBy: string | null = null;
  for (let at = 0; at < 3_000 && refusedBy === null; at++) {
    const called = await call(gateway, session, {
      ...ROW,
      cells: [{ column: "Name", value: `v${at}` }],
    });
    if (!called.error) accepted += 1;
    else refusedBy = called.text;
  }
  assert(accepted > 50 && accepted < 400, `accepted ${accepted}`);
  assertStringIncludes(refusedBy ?? "", "budget_exceeded");
  // The refused write never reached the core, and the conversation's count stays at its limit.
  assertEquals(ran.length, accepted);
  assert((session.writeBudget?.spent(session.writeSpender).conversation ?? 0) <= 20_000);
  await gateway.closeAll();
});

Deno.test("content run: every session of a vault shares its total, so many conversations meet it too", async () => {
  const limits = { conversationBytes: 1e9, vaultBytes: 1_000, bytesPerMinute: 1e9 };
  const { gateway, session, ran } = setUp(WRITER, coreAnswer, limits);
  for (let at = 0; at < 30; at++) await call(gateway, session, ROW);
  const before = ran.length;
  assert(before > 0 && before < 30, `ran ${before}`);
  const refused = await call(gateway, session, ROW);
  assert(refused.error);
  assertEquals(ran.length, before);
  await gateway.closeAll();
});

Deno.test("content run: the session holds the plan while the core runs it, so a thread move waits for it and a session that moved is refused", async () => {
  const host = new PluginHost({ everyPluginOn: true });
  const registry = createPluginRegistry(host);
  registry.register(ROW_ADD);
  const gate = Promise.withResolvers<unknown>();
  const seen: { check: string | null; mayLand: boolean }[] = [];
  const runner: VaultRunner = (_command, _input, _vault, _agent, scope) => {
    // The core is handed the session's ticket with the call, and asks it where it writes.
    const ticket = scope?.ticket;
    return gate.promise.then((answer) => {
      seen.push({ check: ticket?.check(BOARD) ?? "no ticket", mayLand: ticket !== undefined });
      return answer;
    });
  };
  const gateway = new McpGateway({
    registry,
    boards: { list: () => [{ id: BOARD, name: "Board" }] },
    connect: (board) => boardServer(board, []),
    vault: runner,
    budget: { burst: 1_000_000, perSecond: 1_000_000 },
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: WRITER }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  const running = call(gateway, session, ROW);
  await new Promise((done) => setTimeout(done, 30));
  // The person decides the thread while the core is still making the change.
  let moved = false;
  const moving = session.moveThread("thread-9", "discarded").then(() => (moved = true));
  await new Promise((done) => setTimeout(done, 30));
  assertEquals(moved, false, "the move waits for the plan under way");
  gate.resolve(coreAnswer({ asset: ASSET, groups: null }));
  await running;
  await moving;
  assertEquals(seen.length, 1);
  assert(seen[0]?.mayLand);
  // Asked after the move, the same ticket says the conversation moved on.
  assertEquals(seen[0]?.check, "the conversation moved on while this was made");
  await gateway.closeAll();
});
