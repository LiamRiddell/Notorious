/**
 * @module
 * A run's binding calls are paced (security review M1), through a real isolate, the gateway and the
 * board actor: 450 calls, 250 past the burst of 200, take at least a second at 200 calls a second,
 * and every one of them is answered.
 */
import { assert, assertEquals } from "@std/assert";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import {
  AgentSession,
  McpGateway,
  RUN_CALL_BURST,
  RUN_CALLS_PER_SECOND,
} from "@notorious/mcp-gateway";
import { IsolateLoader, runInTransaction } from "@notorious/mcp-code-mode";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000PC1";

/**
 * A script that reads block a `count` times, each call awaited.
 */
function reads(count: number): string {
  return `const b = notorious.board("${BOARD}");
let seen = 0;
for (let index = 0; index < ${count}; index++) {
  const read = await b.block.read({ ids: ["a"] }) as { blocks: unknown[] };
  seen += read.blocks.length;
}
return seen;`;
}

Deno.test("run pace: calls past the burst take their turns", async () => {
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
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
  const made = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start).session;
  assert(made instanceof AgentSession);
  gateway.attach(made, () => {});
  const loader = new IsolateLoader({ spare: false });
  try {
    const extra = 250;
    const count = RUN_CALL_BURST + extra;
    const waited = performance.now();
    const run = await runInTransaction(loader, reads(count), gateway.runTransaction(made));
    const took = performance.now() - waited;
    assert(run.ok, JSON.stringify(run));
    assertEquals(run.result.returned, count);
    // The calls past the burst were paced at the run's rate, whatever else the machine was doing.
    assert(took >= (extra * 1000) / RUN_CALLS_PER_SECOND - 100, `${took} ms`);
  } finally {
    await loader.close();
    await gateway.closeAll();
    server.close();
  }
});
