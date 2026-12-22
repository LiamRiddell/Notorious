/**
 * @module
 * A call a script does not await never outlives its run (security review M3). The loader ends a
 * run after the calls it was sent, so a call made and not awaited lands inside the run's one
 * change, and a call that still reaches the gateway once its run ended is refused and opens no
 * transaction on the board. Through a real isolate, the gateway and the board actor.
 */
import { assert, assertEquals } from "@std/assert";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, McpGateway, type Scope } from "@notorious/mcp-gateway";
import { IsolateLoader, runInTransaction } from "@notorious/mcp-code-mode";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000RP1";

/**
 * A server with one board holding note a, a gateway in front of it, and one loader.
 */
function setUp() {
  // One board with note a, open on a server as the core opens it.
  const server = new CollaborationServer();
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
  board.commit();
  server.openBoard(BOARD, board);
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }] },
    connect: inProcessConnect(server),
  });
  // A session of one agent key that may write, attached so the gateway may notify it.
  const session = () => {
    const scope: Scope = { readOnly: false, boards: "all" };
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
    const made = gateway.initialize({ scope }, start).session;
    assert(made instanceof AgentSession);
    gateway.attach(made, () => {});
    return made;
  };
  const loader = new IsolateLoader({ spare: false });
  const actor = () => {
    const found = server.board(BOARD);
    assert(found !== undefined);
    return found;
  };
  const close = async () => {
    await loader.close();
    await gateway.closeAll();
    server.close();
  };
  return { gateway, session, loader, actor, close };
}

/**
 * A call that adds note `id`, written without `await`.
 */
function addNote(id: string): string {
  return `b.block.add({ block: { id: "${id}", kind: "note", x: 0, y: 400, w: 160, h: 80, text: "${id}" } });`;
}

const START = `const b = notorious.board("${BOARD}");\n`;

Deno.test("orphan calls: calls a script does not await land in the run's one change", async () => {
  const { gateway, session, loader, actor, close } = setUp();
  try {
    const agent = session();
    const before = actor().seq;
    const script = `${START}${addNote("o1")}\n${addNote("o2")}\n${addNote("o3")}\nreturn 1;`;
    const run = await runInTransaction(loader, script, gateway.runTransaction(agent));
    assert(run.ok, JSON.stringify(run));
    // All three were applied by the commit: one change, and no transaction left on the board.
    assertEquals(run.change?.seq, before + 1);
    for (const id of ["o1", "o2", "o3"]) assert(actor().board.hasBlock(id), id);
    // The session's next run on the board is not refused as `conflict` by an orphan.
    const next = await runInTransaction(
      loader,
      `${START}await b.block.move({ id: "a", x: 5, y: 0 });`,
      gateway.runTransaction(agent),
    );
    assert(next.ok, JSON.stringify(next));
    assertEquals(actor().seq, before + 2);
  } finally {
    await close();
  }
});

Deno.test("orphan calls: a call that reaches the gateway after its run ended is refused and opens nothing", async () => {
  const { gateway, session, loader, actor, close } = setUp();
  try {
    const agent = session();
    const before = actor().seq;
    const transaction = gateway.runTransaction(agent);
    // The call is made and not awaited, then the run ends before the call reaches the board.
    const late = transaction.bindings("board.block.add", {
      board: BOARD,
      block: { id: "late", kind: "note", x: 0, y: 0, w: 100, h: 100, text: "late" },
    });
    const ended = await transaction.commit(null);
    assertEquals(ended.ok, true);
    const answer = await late;
    assertEquals(answer.ok, false);
    assertEquals(actor().board.hasBlock("late"), false);
    assertEquals(actor().seq, before);
    // Nothing is open on the board for this session, so its next run is not refused.
    const next = await runInTransaction(
      loader,
      `${START}${addNote("after")}\nawait b.block.move({ id: "a", x: 9, y: 0 });`,
      gateway.runTransaction(agent),
    );
    assert(next.ok, JSON.stringify(next));
    assertEquals(actor().seq, before + 1);
  } finally {
    await close();
  }
});

Deno.test("orphan calls: a run dropped with calls in flight applies none of them", async () => {
  const { gateway, session, loader, actor, close } = setUp();
  try {
    const agent = session();
    const before = actor().seq;
    // The script fires calls it does not await and throws; the run is dropped whole.
    const script = `${START}${addNote("g1")}\n${addNote("g2")}\nthrow new Error("stop");`;
    const run = await runInTransaction(loader, script, gateway.runTransaction(agent));
    assertEquals(run.ok, false);
    assertEquals(actor().seq, before);
    assertEquals(actor().board.hasBlock("g1") || actor().board.hasBlock("g2"), false);
  } finally {
    await close();
  }
});
