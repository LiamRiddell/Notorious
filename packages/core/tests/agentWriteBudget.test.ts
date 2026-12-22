/**
 * An agent's write budget through the real board actor (#1755, ADR-0440): the actor tells an
 * agent how many bytes its change added and the gateway charges exactly that; an agent past its
 * budget is refused `budget_exceeded` and nothing applies, while a person's writes on the same
 * board go through; and a Code Mode run whose commit would pass the budget drops whole, the
 * board's change counter and blocks untouched.
 */
import { assert, assertEquals } from "@std/assert";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, McpGateway, type WriteBudgetLimits } from "@notorious/mcp-gateway";
import { IsolateLoader, runInTransaction } from "@notorious/mcp-code-mode";
import { COLLABORATION_PROTOCOL_VERSION, inProcessPair } from "@notorious/protocol";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000WB1";

/**
 * A server with one board, a gateway over it with `limits`, and an agent's session.
 */
function setUp(limits: WriteBudgetLimits) {
  const server = new CollaborationServer();
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
  board.commit();
  server.openBoard(BOARD, board);
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }] },
    connect: inProcessConnect(server),
    writeBudget: limits,
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
  const agent =
    gateway.initialize({ scope: { readOnly: false, boards: "all", vault: "v1" } }, start).session;
  assert(agent instanceof AgentSession);
  gateway.attach(agent, () => {});
  const actor = () => {
    const found = server.board(BOARD);
    assert(found !== undefined);
    return found;
  };
  return { server, gateway, agent, actor };
}

/**
 * A run adding note `id`.
 */
function add(id: string) {
  const block = { id, kind: "note", x: 0, y: 400, w: 160, h: 160, text: id };
  return {
    type: "run",
    board: BOARD,
    commands: [{ command: "board.block.add", input: { block } }],
    note: null,
  };
}

/**
 * A person connected to the server on its own, as the page is: it says hello, subscribes and
 * answers each request's reply.
 */
async function person(server: CollaborationServer) {
  const [serverEnd, transport] = inProcessPair();
  server.connect(serverEnd);
  const waiting = new Map<number, (reply: unknown) => void>();
  transport.onMessage((message) => {
    const id = typeof message === "object" && message !== null ? Reflect.get(message, "id") : null;
    if (typeof id === "number") waiting.get(id)?.(message);
  });
  let next = 1;
  const ask = (message: Record<string, unknown>) =>
    new Promise<unknown>((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      transport.send({ ...message, id });
    });
  await ask({
    type: "hello",
    protocol: COLLABORATION_PROTOCOL_VERSION,
    writer: { kind: "person", name: "Pat" },
  });
  await ask({ type: "subscribe", board: BOARD });
  return { ask, close: () => transport.close() };
}

Deno.test("agent write budget: the actor says what a change added, and the gateway charges it", async () => {
  const { server, gateway, agent } = setUp({
    conversationBytes: 1e9,
    vaultBytes: 1e9,
    bytesPerMinute: 1e9,
  });
  try {
    const reply = await agent.request(BOARD, add("n1"));
    assert(
      reply.type === "done" && typeof reply.bytes === "number" && reply.bytes > 0,
      JSON.stringify(reply),
    );
    assertEquals(agent.writeBudget?.spent(agent.writeSpender).conversation, reply.bytes);
  } finally {
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("agent write budget: past its budget an agent is refused and nothing applies, while a person writes on", async () => {
  const { server, gateway, agent, actor } = setUp({
    conversationBytes: 3_000,
    vaultBytes: 1e9,
    bytesPerMinute: 1e9,
  });
  const pat = await person(server);
  try {
    let refusedAt = -1;
    for (let index = 0; index < 200 && refusedAt < 0; index++) {
      const reply = await agent.request(BOARD, add(`n${index}`));
      if (reply.type === "refused") {
        assertEquals(reply.code, "budget_exceeded");
        refusedAt = index;
      }
    }
    assert(refusedAt > 0, "the agent wrote some first");
    const seq = actor().seq;
    assertEquals(actor().board.hasBlock(`n${refusedAt}`), false);
    // The person is never limited.
    for (let index = 0; index < 20; index++) {
      const reply = await pat.ask(add(`p${index}`));
      assertEquals(Reflect.get(Object(reply), "type"), "done");
    }
    assertEquals(actor().seq, seq + 20);
  } finally {
    pat.close();
    await gateway.closeAll();
    server.close();
  }
});

Deno.test("agent write budget: a Code Mode run that would pass the budget is refused at the call, and drops whole", async () => {
  // Thirty notes in one run, each within the budget, together past it: refused as they stage.
  const { server, gateway, agent, actor } = setUp({
    conversationBytes: 2_000,
    vaultBytes: 1e9,
    bytesPerMinute: 1e9,
  });
  const loader = new IsolateLoader({ spare: false });
  try {
    const before = actor().seq;
    const lines = [`const b = notorious.board("${BOARD}");`];
    for (let index = 0; index < 30; index++) {
      lines.push(
        `await b.block.add({ block: { id: "s${index}", kind: "note", x: ${
          index * 200
        }, y: 400, w: 160, h: 160, text: "s${index}" } });`,
      );
    }
    const run = await runInTransaction(loader, lines.join("\n"), gateway.runTransaction(agent));
    assertEquals(run.ok, false);
    assert(run.result.error?.message.includes("budget"), JSON.stringify(run).slice(0, 400));
    // The call that would pass the budget was refused when it was made, not at the commit.
    assert(run.result.calls < 30, `${run.result.calls} calls`);
    assertEquals(actor().seq, before);
    assertEquals(actor().board.hasBlock("s0"), false);
    assertEquals(actor().board.hasBlock("s29"), false);
  } finally {
    await loader.close();
    await gateway.closeAll();
    server.close();
  }
});
