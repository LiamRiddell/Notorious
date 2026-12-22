/**
 * An agent's content add written as the agent (ADR-0505, #2661), through a real board actor and
 * real content documents: the board change and the document's first content are one group, both
 * the agent's; the commit names the agent, in its thread; the new document's asset says an agent
 * made it, and the content is written through the agent's writer; the person's undo group never
 * holds the add. The connection the core makes for it is the core's alone: an agent's own message
 * cannot carry the link or the flag that lets the board take it. A refusal, a name the board
 * refuses and a board that is gone each end the call by name, with the connection closed.
 */
import "#sticky-kind";
import "./tableStandIn.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { FIXTURE_ROWS } from "#content-fixtures";
import {
  Board,
  contentPlainValue,
  createContentDocument,
  joinContentType,
  waitingFrees,
} from "@notorious/model";
import {
  CollaborationClient,
  CollaborationServer,
  ContentDocuments,
  inProcessPair,
  readCommitGroup,
  readCommitMessage,
} from "@notorious/collaboration-server";
import type { Transport } from "@notorious/protocol";
import { agentContentWriter } from "../src/agentContentWriter.ts";
import { SteerableTicket } from "./ticketStandIn.ts";
import { type AgentWho, type AgentWriterHost, runAsAgent } from "../src/agentWriter.ts";
import { writeResult } from "../src/writeResults.ts";
import { agentTransport } from "../src/agentConnection.ts";
import { addContentCommand, ContentGroups, type GroupPool } from "../src/contentGroups.ts";

const DATASET = { ...FIXTURE_ROWS, type: "dataset" };
joinContentType("tables", DATASET);

const BOARD = "01JD00000000000000000000A1";
const ASSET = "01JD0000000000000000000001";
const TABLE = { id: "t1", kind: "table" as const, x: 0, y: 0, w: 400, h: 200, title: "Costs" };
const FIRST = [{ operation: "set", root: "columns", key: "c1", value: "Name" }];
const WHO: AgentWho = { name: "Planner", thread: "t-plan-1", agent: "key-1", ticket: null };

/**
 * `end` as a transport that tells `hooks` of each message sent and of its closing, and goes on.
 */
function watched(
  end: Transport,
  hooks: { send?: (message: unknown) => void; close?: () => void },
): Transport {
  return {
    send: (message) => (hooks.send?.(message), end.send(message)),
    onMessage: (handler) => end.onMessage(handler),
    onClose: (handler) => end.onClose(handler),
    close: () => (hooks.close?.(), end.close()),
  };
}

/**
 * A board with a server, the content documents, the content groups, and the host the core would
 * give a run as an agent: every connection it makes is counted when it is closed.
 */
function setup() {
  // The board's server and actor, and the content documents the pool opens.
  const server = new CollaborationServer();
  const actor = server.openBoard(BOARD, Board.create());
  const documents = new ContentDocuments();
  const writers: { id: string; agent: boolean }[] = [];
  const pool: GroupPool = {
    edit: (token, document, planner, edits, link) =>
      documents.edit(token, document, planner, edits, link ?? null),
    undoGroup: (token, document, group) => documents.undoGroup(token, document, group),
    redoGroup: (token, document, group) => documents.redoGroup(token, document, group),
    save: () => Promise.resolve(true),
    grant: (document, board, writer) => {
      writers.push(writer);
      return Promise.resolve(documents.grant(document, board, writer));
    },
  };
  // The groups open each new document as the content worker would, from an empty dataset.
  const groups = new ContentGroups({
    pool: () => Promise.resolve(pool),
    open: (_board, pointer) => {
      const state = createContentDocument(DATASET, 1).exportSince(null);
      documents.open({
        document: pointer.document,
        type: pointer.type,
        state,
        installed: 1,
        floor: 0,
      });
      return Promise.resolve();
    },
  });
  const worked: string[] = [];
  const seen = { closed: 0, opened: 0, released: 0, worked, queuedAtClose: 0 };
  // The host the core gives a run as an agent: a fresh connection to the server for each call.
  const host: AgentWriterHost = {
    use: () => () => seen.released++,
    open: () => Promise.resolve(),
    connect: () => {
      const [serverEnd, clientEnd] = inProcessPair();
      server.connect(serverEnd);
      seen.opened++;
      return watched(clientEnd, {
        close: () => (seen.closed++, seen.queuedAtClose = waitingFrees()),
      });
    },
    worked: (board) => seen.worked.push(board),
  };
  return { server, actor, documents, groups, writers, host, seen };
}

/**
 * The parts `addContentCommand` runs through: the vault's worker making the document (its maker
 * kept in `seen`), and a run that goes where `run` says.
 */
function partsOf(
  made: unknown[],
  run: (...call: Parameters<Parameters<typeof addContentCommand>[1]["run"]>) => ReturnType<
    Parameters<typeof addContentCommand>[1]["run"]
  >,
) {
  return {
    thread: {
      createContent: (_type: string, _installed: number, maker: unknown) => {
        made.push(maker);
        return Promise.resolve(ASSET);
      },
    },
    enabled: () => true,
    run,
  };
}

const INPUT = { board: BOARD, block: TABLE, type: DATASET.type, edits: [...FIRST] };

Deno.test("agent writer: an agent's add is one group the agent wrote, under its name and thread", async () => {
  // Nothing waits to be freed first, so what waits when the connection closes is this one's copy.
  while (waitingFrees() > 0) await new Promise((done) => setTimeout(done, 5));
  const { server, actor, documents, groups, writers, host, seen } = setup();
  const made: unknown[] = [];
  const parts = partsOf(
    made,
    (board, commands, note, _group, _imported, grants, link) =>
      runAsAgent(host, WHO, board, commands, note, grants, link),
  );
  const answer = await addContentCommand(groups, parts, INPUT, WHO);
  assert(answer.ok, JSON.stringify(answer));
  assertEquals(actor.board.block("t1")?.content?.asset, ASSET);
  // The board commit names the agent, and its link is the one the content commit names.
  const commit = actor.board.document.changes().at(-1)?.message ?? null;
  assertEquals(readCommitMessage(commit).author, { kind: "agent", name: "Planner" });
  const group = readCommitGroup(commit);
  assert(group !== null, "the board commit names its group");
  const half = documents.actorOf(ASSET)?.document.changes().at(-1)?.message ?? null;
  assertEquals(readCommitGroup(half)?.group, group.group);
  // The document is the agent's, its content was written as the agent's writer, and not the person's.
  assertEquals(made, [{ name: "t1", addedBy: "agent:Planner", project: null }]);
  assertEquals(writers, [agentContentWriter(WHO.agent, WHO.name)]);
  assertEquals(writers[0], { id: "agent:key-1", agent: true });
  // The agent's group is remembered apart (#2730, ADR-0505; #3131 made the core do it), for the undo
  // by author; the person's own undo never steps it.
  assertEquals(groups.size, 1, "the agent's group is kept, apart from the person's");
  assert(!(await groups.stepped("undo", group.group)).ok, "the person's undo never holds it");
  // The connection was the core's for one call: opened once, closed once, the board let go.
  assertEquals([seen.opened, seen.closed, seen.released], [1, 1, 1]);
  assertEquals(seen.worked, [BOARD]);
  // The copy of the board it took was handed to be freed before it closed, not left behind.
  assert(seen.queuedAtClose >= 1, "the board's copy waits to be freed when the connection closes");
  server.close();
});

Deno.test("agent writer: the person's add is still the person's, remembered for their undo", async () => {
  const { server, actor, groups, writers } = setup();
  const made: unknown[] = [];
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const person = new CollaborationClient(clientEnd);
  await person.hello({ kind: "person", name: "Sam" });
  await person.subscribe(BOARD);
  const parts = partsOf(made, async (board, commands, note, group, _imported, grants, link) => {
    return writeResult(await person.run(board, commands, note, group, null, grants, link));
  });
  const answer = await addContentCommand(groups, parts, INPUT);
  assert(answer.ok, JSON.stringify(answer));
  assertEquals(made, [{ name: "t1", addedBy: "person", project: null }]);
  assertEquals(writers, [{ id: "person", agent: false }]);
  assertEquals(groups.size, 1);
  const commit = actor.board.document.changes().at(-1)?.message ?? null;
  assertEquals(readCommitMessage(commit).author, { kind: "person", name: "Sam" });
  server.close();
});

Deno.test("agent writer: an agent's own connection cannot carry the link or the flag, so it cannot tie its change to a document", async () => {
  const { server, actor } = setup();
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  // The transport the core gives every agent's connection, between the agent and the server.
  const sent: unknown[] = [];
  const own = watched(clientEnd, { send: (message) => sent.push(message) });
  const reach = {
    board: BOARD,
    scope: undefined,
    vault: { boardList: () => [], thread: { assetRequest: () => Promise.resolve(null) } },
    search: { placesOf: () => Promise.resolve([]) },
    host: {
      use: () => () => {},
      open: () => Promise.resolve(),
      connect: () => own,
      person: () => "Sam",
      own: () => {},
    },
  };
  const transport = agentTransport(own, {
    reach,
    refusal: () => null,
    worked: () => {},
    leave: () => {},
  });
  const agent = new CollaborationClient(transport);
  await agent.hello({ kind: "agent", name: "Planner" }, null, true);
  await agent.subscribe(BOARD);
  const block = { id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Ask" };
  const link = { group: "0123456789abcdef0123456789abcdef", deps: [] };
  const add = [{ command: "board.block.add", input: { block } }];
  const reply = await agent.run(BOARD, add, null, null, null, [], link);
  assertEquals(reply.type, "done");
  const commit = actor.board.document.changes().at(-1)?.message ?? null;
  assertEquals(readCommitGroup(commit), null);
  assertEquals(readCommitMessage(commit).author?.kind, "agent");
  // Nothing the agent's transport sent on carried either field.
  for (const message of sent) {
    assertEquals(Object.hasOwn(Object(message), "grouped"), false);
    assertEquals(Object.hasOwn(Object(message), "link"), false);
  }
  server.close();
});

Deno.test("agent writer: a run the board refuses is answered by name, and the connection still closes", async () => {
  const { server, groups, host, seen } = setup();
  const made: unknown[] = [];
  // A block of a kind the board does not have is refused by its run.
  const parts = partsOf(
    made,
    (board, commands, note, _group, _imported, grants, link) =>
      runAsAgent(
        host,
        WHO,
        board,
        commands.map((call) => ({ ...call, command: "board.block.nonexistent" })),
        note,
        grants,
        link,
      ),
  );
  const answer = await addContentCommand(groups, parts, INPUT, WHO);
  assertEquals(answer.ok, false);
  assertEquals([seen.opened, seen.closed, seen.released], [1, 1, 1]);
  assertEquals(seen.worked, [], "a refused run marks no board as worked on");
  server.close();
});

Deno.test("agent writer: a name the board refuses, or a board that is gone, ends the call and lets go", async () => {
  const { server, host, seen } = setup();
  // An empty name, a name made of invisible characters and a direction override are each refused.
  for (const name of ["", "   ", "‮evil", "\u0000"]) {
    await assertRejects(() => runAsAgent(host, { ...WHO, name }, BOARD, [], null, [], null));
  }
  // A board the server does not hold refuses the subscribe, by name.
  await assertRejects(() =>
    runAsAgent(host, WHO, "01JD00000000000000000000ZZ", [], null, [], null)
  );
  // A thread that is not a thread id is refused the same way.
  await assertRejects(() =>
    runAsAgent(host, { ...WHO, thread: "../../etc" }, BOARD, [], null, [], null)
  );
  assertEquals(seen.closed, seen.opened);
  assertEquals(seen.released, seen.opened);
  server.close();
});

Deno.test("agent writer: a session that says the write may no longer land before the hello makes nothing and opens nothing", async () => {
  const { server, actor, groups, host, seen } = setup();
  const ticket = new SteerableTicket();
  const who = { ...WHO, ticket };
  ticket.why = "this session has ended";
  const parts = partsOf(
    [],
    (board, commands, note, _group, _imported, grants, link) =>
      runAsAgent(host, who, board, commands, note, grants, link),
  );
  const answer = await addContentCommand(groups, parts, INPUT, who);
  assertEquals(answer.ok, false);
  assertEquals(answer.ok === false && answer.code, "not_allowed");
  assertEquals(answer.ok === false && answer.message, "this session has ended");
  assertEquals(actor.board.hasBlock("t1"), false);
  assertEquals(seen.opened, 0, "no connection was made for a write that could not land");
  assertEquals(seen.released, 1);
  server.close();
});

Deno.test("agent writer: a session that changes between the hello and the change (revoked, narrowed, thread decided) lands nothing and takes the first content back", async () => {
  for (
    const why of [
      "this session has ended",
      "the agent's scope no longer reaches that board",
      "the conversation moved on while this was made",
    ]
  ) {
    const { server, actor, documents, groups, host, seen } = setup();
    const ticket = new SteerableTicket();
    const who = { ...WHO, ticket };
    // Fine at the door, and gone by the time the change is to be sent.
    ticket.onCheck = (count) => void (ticket.why = count >= 2 ? why : null);
    const parts = partsOf(
      [],
      (board, commands, note, _group, _imported, grants, link) =>
        runAsAgent(host, who, board, commands, note, grants, link),
    );
    const answer = await addContentCommand(groups, parts, INPUT, who);
    assertEquals(answer.ok === false && answer.message, why);
    assertEquals(actor.board.hasBlock("t1"), false, why);
    // The first content was written before the board change and is taken back with it.
    const document = documents.actorOf(ASSET)?.document;
    assert(document !== undefined, "the document was opened and written");
    assertEquals(contentPlainValue(document, DATASET)["columns"] ?? {}, {}, why);
    assertEquals([seen.opened, seen.closed], [1, 1], why);
    assertEquals(ticket.landedAt, [], why);
    server.close();
  }
});

Deno.test("agent writer: a change that lands is told to the session's ticket, with its change number", async () => {
  const { server, groups, host } = setup();
  const ticket = new SteerableTicket();
  const who = { ...WHO, ticket };
  const parts = partsOf(
    [],
    (board, commands, note, _group, _imported, grants, link) =>
      runAsAgent(host, who, board, commands, note, grants, link),
  );
  const answer = await addContentCommand(groups, parts, INPUT, who);
  assert(answer.ok, JSON.stringify(answer));
  assertEquals(ticket.landedAt.length, 1);
  assertEquals(ticket.landedAt[0]?.board, BOARD);
  assertEquals(ticket.landedAt[0]?.seq, answer.ok ? answer.seq : -1);
  // Asked at the door and again before the change.
  assertEquals(ticket.checks, [BOARD, BOARD]);
  server.close();
});

Deno.test("agent writer: the agent's own session is read after the board opens, right before the hello", async () => {
  const { server, groups, host } = setup();
  const events: string[] = [];
  const ticket = new SteerableTicket();
  ticket.onHolder = () => void events.push("holder");
  const watching: typeof host = {
    ...host,
    open: (board) => (events.push("open"), host.open(board)),
    connect: (board) => (events.push("connect"), host.connect(board)),
  };
  const who = { ...WHO, ticket };
  const parts = partsOf(
    [],
    (board, commands, note, _group, _imported, grants, link) =>
      runAsAgent(watching, who, board, commands, note, grants, link),
  );
  const answer = await addContentCommand(groups, parts, INPUT, who);
  assert(answer.ok, JSON.stringify(answer));
  assertEquals(events, ["open", "holder", "connect"]);
  server.close();
});

Deno.test("agent writer: a hello the board refuses because the session ended in the gap is the session's refusal, with the first content taken back once", async () => {
  for (
    const why of [
      "this session has ended",
      "the conversation moved on while this was made",
      "the agent's scope no longer reaches that board",
    ]
  ) {
    const { server, actor, documents, groups, host, seen } = setup();
    const ticket = new SteerableTicket();
    // The session the core read is gone by the hello: no connected agent holds it, and the session
    // says why from then on.
    ticket.holderId = "s9999";
    ticket.onHolder = () => void (ticket.why = why);
    const who = { ...WHO, ticket };
    const parts = partsOf(
      [],
      (board, commands, note, _group, _imported, grants, link) =>
        runAsAgent(host, who, board, commands, note, grants, link),
    );
    const answer = await addContentCommand(groups, parts, INPUT, who);
    assertEquals(answer.ok === false && answer.code, "not_allowed", why);
    assertEquals(answer.ok === false && answer.message, why);
    assertEquals(actor.board.hasBlock("t1"), false, why);
    const document = documents.actorOf(ASSET)?.document;
    assert(document !== undefined);
    assertEquals(contentPlainValue(document, DATASET)["columns"] ?? {}, {}, why);
    assertEquals([seen.opened, seen.closed, seen.released], [1, 1, 1], why);
    server.close();
  }
});

Deno.test("agent writer: a hello the board refuses while the session is as it was stays the board's refusal", async () => {
  const { server, actor, groups, host, seen } = setup();
  const ticket = new SteerableTicket();
  ticket.holderId = "s9999";
  const who = { ...WHO, ticket };
  const parts = partsOf(
    [],
    (board, commands, note, _group, _imported, grants, link) =>
      runAsAgent(host, who, board, commands, note, grants, link),
  );
  await assertRejects(() => addContentCommand(groups, parts, INPUT, who));
  assertEquals(actor.board.hasBlock("t1"), false);
  assertEquals([seen.opened, seen.closed, seen.released], [1, 1, 1]);
  server.close();
});
