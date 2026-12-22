/**
 * An agent's retry never applies twice, and an agent whose connection drops misses nothing
 * (#269): a call that changes something, sent again with its id, reaches the board once; an id
 * sent again with other content is refused; a board connection that drops is opened again for
 * an agent that follows the board, which is told the board moved on; and an event stream
 * opened again with `Last-Event-ID` is sent what it missed, or told to read again.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import { AgentSession, boardUri, McpGateway, RECONNECT_FIRST_MS, serveMcp } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * What the fake board server reads of each message.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board server whose subscribe answers `board.seq`, counting the runs it is sent, whose open
 * connections a test can drop, and which can send a batch of changes.
 */
function fakeBoard() {
  const servers: Transport[] = [];
  const board = { seq: 0, runs: 0, servers };
  const connect = (): Transport => {
    const [server, client] = inProcessPair();
    board.servers.push(server);
    // Welcome the agent, answer a subscribe with the board's sequence number, and count every
    // run before answering it as done.
    server.onMessage((raw) => {
      const { type, id } = read(SENT, raw);
      if (type === "hello") {
        server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
        return;
      }
      if (type === "subscribe") {
        const state = new Uint8Array();
        const seq = board.seq;
        server.send({ type: "subscribed", id, board: BOARD, seq, state, locks: [], presence: [] });
        return;
      }
      if (type === "run") board.runs++;
      server.send({ type: "done", id, seq: ++board.seq, locks: [] });
    });
    return client;
  };
  const drop = () => {
    for (const server of board.servers.splice(0)) server.close();
  };
  return { board, connect, drop };
}

/**
 * A gateway on a fake board and one session on it, with the notifications it was sent.
 */
function setUp() {
  const fake = fakeBoard();
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () => fake.connect(),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Planner" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  const sent: Record<string, unknown>[] = [];
  gateway.attach(session, (message) => sent.push({ ...message }));
  return { gateway, session, sent, ...fake };
}

/**
 * Sends one request to the gateway and answers its response.
 */
async function send(
  gateway: McpGateway,
  session: AgentSession,
  id: number | string,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  return await gateway.handle(session, { kind: "request", request: { id, method, params } });
}

/**
 * A board_batch call adding the note `note`.
 */
function batch(note: string) {
  const block = { id: note, kind: "note", x: 0, y: 0, w: 320, h: 120 };
  return {
    name: "board_batch",
    arguments: { board: BOARD, commands: [{ command: "board.block.add", input: { block } }] },
  };
}

Deno.test("agent retry: a call that changes something, sent again with its id, reaches the board once", async () => {
  const { gateway, session, board } = setUp();
  const first = await send(gateway, session, 7, "tools/call", batch("n1"));
  const again = await send(gateway, session, 7, "tools/call", batch("n1"));
  assertEquals(again, first);
  assertEquals(board.runs, 1);
  // Sent at once, it still reaches the board once.
  const both = await Promise.all([
    send(gateway, session, 8, "tools/call", batch("n2")),
    send(gateway, session, 8, "tools/call", batch("n2")),
  ]);
  assertEquals(both[0], both[1]);
  assertEquals(board.runs, 2);
  await gateway.closeAll();
});

Deno.test("agent retry: an id sent again with other content is refused and reaches nothing", async () => {
  const { gateway, session, board } = setUp();
  await send(gateway, session, 9, "tools/call", batch("n1"));
  const reused = await send(gateway, session, 9, "tools/call", batch("n2"));
  assert(JSON.stringify(reused).includes("already used"));
  assertEquals(board.runs, 1);
  await gateway.closeAll();
});

Deno.test("agent retry: a read is run again, and string ids shaped like prototype words are ids like any other", async () => {
  const { gateway, session, board } = setUp();
  const list = { name: "board_list", arguments: {} };
  await send(gateway, session, 3, "tools/call", list);
  await send(gateway, session, 3, "tools/call", batch("n0"));
  assertEquals(board.runs, 1, "the read under id 3 was never remembered");
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      await send(gateway, session, word, "tools/call", batch(`n${word.length}`));
      await send(gateway, session, word, "tools/call", batch(`n${word.length}`));
    }
  });
  assertEquals(board.runs, 1 + PROTOTYPE_WORDS.length);
  await gateway.closeAll();
});

Deno.test("agent resume: a dropped board connection is opened again, and the agent is told the board moved on", async () => {
  const { gateway, session, sent, board, drop } = setUp();
  await send(gateway, session, 2, "resources/subscribe", { uri: boardUri(BOARD) });
  assertEquals(session.boards, [BOARD]);
  // The board moves on while the agent is cut off (its worker restarted, say).
  drop();
  board.seq = 5;
  await new Promise((resolve) => setTimeout(resolve, RECONNECT_FIRST_MS * 3));
  assertEquals(session.boards, [BOARD], "connected again");
  const updated = sent.filter((message) => message["method"] === "notifications/resources/updated");
  assert(updated.length > 0, "told to read the board again");
  assertEquals(JSON.stringify(updated.at(-1)).includes('"notorious/seq":5'), true);
  await gateway.closeAll();
});

Deno.test("agent resume: a connection the agent does not follow is not opened again until used", async () => {
  const { gateway, session, drop } = setUp();
  await send(gateway, session, 2, "tools/call", batch("n1"));
  drop();
  await new Promise((resolve) => setTimeout(resolve, RECONNECT_FIRST_MS * 3));
  assertEquals(session.boards, []);
  await gateway.closeAll();
});

Deno.test("agent resume: a session that ends while a reconnect waits opens nothing again", async () => {
  const { gateway, session, board, drop } = setUp();
  await send(gateway, session, 2, "resources/subscribe", { uri: boardUri(BOARD) });
  drop();
  await gateway.closeAll();
  await new Promise((resolve) => setTimeout(resolve, RECONNECT_FIRST_MS * 3));
  assertEquals(board.servers.length, 0, "no connection opened after the session ended");
  assertEquals(session.boards, []);
});

/**
 * Reads server-sent events from a stream until `count` have arrived or a second passes.
 */
async function readEvents(response: Response, count: number): Promise<string[]> {
  const reader = response.body?.getReader();
  assert(reader !== undefined);
  const decoder = new TextDecoder();
  let text = "";
  const until = Date.now() + 1_000;
  while (
    Date.now() < until && text.split("\n\n").filter((part) => part.includes("data:")).length < count
  ) {
    const next = await Promise.race([
      reader.read(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 100)),
    ]);
    if (next === null || next.done === true) continue;
    text += decoder.decode(next.value);
  }
  await reader.cancel();
  return text.split("\n\n").filter((part) => part.includes("data:"));
}

Deno.test("agent resume: a stream opened again with Last-Event-ID is sent what it missed", async () => {
  const fake = fakeBoard();
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () => fake.connect(),
  });
  const endpoint = serveMcp({
    gateway,
    access: () => ({ scope: { readOnly: false, boards: "all" } }),
    port: 0,
  });
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const post = async (body: unknown) => {
    const response = await fetch(endpoint.url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const answer: unknown = await response.json();
    return { response, answer };
  };
  try {
    const { response } = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Planner" } },
    });
    headers["mcp-session-id"] = response.headers.get("mcp-session-id") ?? "";
    await post({
      jsonrpc: "2.0",
      id: 2,
      method: "resources/subscribe",
      params: { uri: boardUri(BOARD) },
    });
    // With no stream open, two edits are notified and kept.
    await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: batch("n1") });
    await post({ jsonrpc: "2.0", id: 4, method: "tools/call", params: batch("n2") });
    for (const server of fake.board.servers) {
      server.send({ type: "changes", board: BOARD, seq: 9, commits: [] });
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
    const all = await readEvents(
      await fetch(endpoint.url, { headers: { ...headers, "last-event-id": "0" } }),
      1,
    );
    assert(all.length >= 1 && all[0]?.startsWith("id: 1"), all.join("|"));
    // From the future: told to read every followed resource again.
    const resumed = await readEvents(
      await fetch(endpoint.url, { headers: { ...headers, "last-event-id": "999" } }),
      1,
    );
    assert(resumed.some((event) => event.includes("notorious/resumed")), resumed.join("|"));
  } finally {
    await endpoint.close();
  }
});
