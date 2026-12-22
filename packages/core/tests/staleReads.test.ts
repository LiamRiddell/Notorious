/**
 * @module
 * A Code Mode run is `stale` when a block it changes was changed after the script read it, not only
 * after its first write (security review M6), through a real isolate, the gateway and the board
 * actor. The script reads a block, a person changes it, and the script then writes from what it
 * read: the commit is refused and the person's change stands. A board the script only read is
 * left with no transaction open, so the session's next run reads it without a `conflict`.
 */
import { assert, assertEquals } from "@std/assert";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, McpGateway, type Scope } from "@notorious/mcp-gateway";
import { IsolateLoader, runInTransaction, type RunTransaction } from "@notorious/mcp-code-mode";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000ST1";
const OTHER = "01JB8Q00000000000000000ST2";

/**
 * A server with two boards each holding note a, a gateway in front of it, and one loader.
 */
function setUp() {
  // Two boards with note a, open on one server as the core opens them.
  const server = new CollaborationServer();
  for (const id of [BOARD, OTHER]) {
    const board = Board.create();
    board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
    board.commit();
    server.openBoard(id, board);
  }
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }, { id: OTHER, name: "Other" }] },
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
  const actor = (id: string) => {
    const found = server.board(id);
    assert(found !== undefined);
    return found;
  };
  // A person on BOARD, who moves block a as the person's window does.
  const personMoves = async (x: number) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    await client.hello({ kind: "person", name: "Sam" });
    await client.subscribe(BOARD);
    const reply = await client.run(BOARD, [{
      command: "board.block.move",
      input: { id: "a", x, y: 0 },
    }]);
    assert(reply.type === "done", JSON.stringify(reply));
    // The move held the block for the person's editing lease; they let go, as a drag's end does.
    await client.unlock(BOARD, ["a"]);
  };
  const close = async () => {
    await loader.close();
    await gateway.closeAll();
    server.close();
  };
  return { gateway, session, loader, actor, personMoves, close };
}

/**
 * The run's transaction, with `after` called once each time a binding named `name` has answered:
 * a person's change that lands between the script's read and its write.
 */
function interrupted(
  transaction: RunTransaction,
  name: string,
  after: () => Promise<void>,
): RunTransaction {
  return {
    bindings: async (called, input) => {
      const answer = await transaction.bindings(called, input);
      if (called === name) await after();
      return answer;
    },
    commit: (note) => transaction.commit(note),
    preview: () => transaction.preview(),
    drop: () => transaction.drop(),
  };
}

const READ_THEN_WRITE = `const b = notorious.board("${BOARD}");
const read = await b.block.read({ ids: ["a"] }) as { blocks: { x: number }[] };
await b.block.move({ id: "a", x: read.blocks[0].x + 100, y: 0 });`;

Deno.test("stale reads: a change after the script read a block refuses the commit", async () => {
  const { gateway, session, loader, actor, personMoves, close } = setUp();
  try {
    const agent = session();
    const before = actor(BOARD).seq;
    const transaction = interrupted(
      gateway.runTransaction(agent),
      "board.block.read",
      () => personMoves(7),
    );
    const run = await runInTransaction(loader, READ_THEN_WRITE, transaction);
    assertEquals(run.ok, false, JSON.stringify(run));
    assertEquals(run.refused?.code, "stale", JSON.stringify(run));
    // The person's change stands, and the run's applied nothing.
    assertEquals(actor(BOARD).board.block("a")?.x, 7);
    assertEquals(actor(BOARD).seq, before + 1);
  } finally {
    await close();
  }
});

Deno.test("stale reads: with no change in between the same script commits", async () => {
  const { gateway, session, loader, actor, close } = setUp();
  try {
    const run = await runInTransaction(loader, READ_THEN_WRITE, gateway.runTransaction(session()));
    assert(run.ok, JSON.stringify(run));
    assertEquals(actor(BOARD).board.block("a")?.x, 100);
  } finally {
    await close();
  }
});

Deno.test("stale reads: a board the script only read has no transaction left open", async () => {
  const { gateway, session, loader, close } = setUp();
  try {
    const agent = session();
    const script = `const other = notorious.board("${OTHER}");
await other.block.read({ ids: ["a"] });
await notorious.board("${BOARD}").block.move({ id: "a", x: 3, y: 0 });`;
    const first = await runInTransaction(loader, script, gateway.runTransaction(agent));
    assert(first.ok, JSON.stringify(first));
    // Run again: the read of the other board is not refused as a run still under way there.
    const second = await runInTransaction(loader, script, gateway.runTransaction(agent));
    assert(second.ok, JSON.stringify(second));
    // A run that only reads, and one that throws after reading, leave nothing open either.
    const reads = `await notorious.board("${OTHER}").block.read({ ids: ["a"] }); return 1;`;
    assert((await runInTransaction(loader, reads, gateway.runTransaction(agent))).ok);
    const threw =
      `await notorious.board("${OTHER}").block.read({ ids: ["a"] }); throw new Error("x");`;
    assertEquals((await runInTransaction(loader, threw, gateway.runTransaction(agent))).ok, false);
    assert((await runInTransaction(loader, reads, gateway.runTransaction(agent))).ok);
  } finally {
    await close();
  }
});
