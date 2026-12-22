/**
 * @module
 * An agent is told it was mentioned (#208, ADR-0192 addendum): the board server's `mentioned`
 * message becomes a message on the agent's thread, written by the commenter, and a
 * `notifications/resources/updated` for the comments resource when the agent follows it, with the
 * thread and message ids and no text; a flood past 30 a minute is dropped; a failing thread post
 * or a gateway with no thread tools loses only that copy; a batch that changed a comment updates
 * the comments resource and one that did not leaves it alone.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  inProcessPair,
  type MentionedMessage,
  type ThreadMessageView,
  type Transport,
} from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import { AgentSession, boardUri, McpGateway, type ThreadRunner } from "../module.ts";
import { MENTION_BURST } from "../src/mentionDelivery.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * What the fake board server reads of each message.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board server that welcomes the agent and answers a subscribe, and can send it anything.
 */
function fakeBoard() {
  const servers: Transport[] = [];
  // Welcomes the agent and answers its subscribe; anything else is a request done.
  const connect = (): Transport => {
    const [server, client] = inProcessPair();
    servers.push(server);
    server.onMessage((raw) => {
      const { type, id } = read(SENT, raw);
      if (type === "hello") {
        server.send({ type: "welcome", id, peer: { kind: "agent", name: "Scout", session: "s1" } });
      } else if (type === "subscribe") {
        const state = new Uint8Array();
        server.send({
          type: "subscribed",
          id,
          board: BOARD,
          seq: 0,
          state,
          locks: [],
          presence: [],
        });
      } else server.send({ type: "done", id, seq: 1, locks: [] });
    });
    return client;
  };
  return { connect, servers };
}

/**
 * A thread runner that keeps what is posted, or refuses every post.
 */
function runner(refuse = false) {
  const posts: Array<{ thread: string; text: string; author: string; kind: string }> = [];
  const threads: ThreadRunner = {
    post: (thread, body, kind, author) => {
      if (refuse) return Promise.reject(new Error("the thread is full"));
      posts.push({ thread, text: body, author, kind });
      const message: ThreadMessageView = {
        id: "01JB8Q00000000000000000MSG",
        author: { kind: "person", name: author },
        at: 0,
        kind,
        text: body,
      };
      return Promise.resolve(message);
    },
    read: () => Promise.resolve({ messages: [], more: false }),
    activity: () => Promise.resolve({ entries: [], threads: [], states: [] }),
  };
  return { threads, posts };
}

/**
 * A gateway on the fake board and one session, subscribed to `follow`, with its notifications.
 */
async function setUp(options: { follow?: boolean; threads?: ThreadRunner } = {}) {
  const fake = fakeBoard();
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () => fake.connect(),
    ...(options.threads === undefined ? {} : { threads: options.threads }),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Scout" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  const sent: Record<string, unknown>[] = [];
  gateway.attach(session, (message) => sent.push({ ...message }));
  // Following the board connects it; following its comments is what the notification needs.
  const follow = options.follow === false ? boardUri(BOARD) : boardUri(BOARD, "comments");
  const request = { id: 2, method: "resources/subscribe", params: { uri: follow } };
  await gateway.handle(session, { kind: "request", request });
  return { gateway, session, sent, server: () => fake.servers[0] };
}

/**
 * A `mentioned` message from `name`.
 */
function mention(over: Partial<MentionedMessage> = {}): MentionedMessage {
  return {
    type: "mentioned",
    board: BOARD,
    thread: "t1",
    message: "m1",
    author: { kind: "person", name: "Sam" },
    text: "Take a look at this",
    at: 10,
    ...over,
  };
}

/**
 * Waits for the gateway to have handled what the fake server sent.
 */
async function settleGateway(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

Deno.test("agent mention: a thread message from the commenter, and a notification with ids only", async () => {
  const { threads, posts } = runner();
  const { gateway, session, sent, server } = await setUp({ threads });
  server()?.send(mention());
  await settleGateway();
  assertEquals(posts.length, 1);
  assertEquals(posts[0]?.thread, session.thread);
  assertEquals(posts[0]?.author, "Sam");
  assertEquals(posts[0]?.kind, "message");
  assert(posts[0]?.text.includes("comment thread t1"));
  assert(posts[0]?.text.includes(`board ${BOARD}`));
  assert(posts[0]?.text.endsWith("Take a look at this"));
  const updated = sent.filter((message) => message["method"] === "notifications/resources/updated");
  assertEquals(updated.length, 1);
  const body = JSON.stringify(updated[0]);
  assert(body.includes(boardUri(BOARD, "comments")));
  assert(body.includes('"thread":"t1"') && body.includes('"message":"m1"'));
  assert(!body.includes("Take a look"), "the text is read from the board or the thread");
  await gateway.closeAll();
});

Deno.test("agent mention: an agent that does not follow the comments still gets its thread message", async () => {
  const { threads, posts } = runner();
  const { gateway, sent, server } = await setUp({ threads, follow: false });
  server()?.send(mention());
  await settleGateway();
  assertEquals(posts.length, 1);
  assertEquals(
    sent.filter((message) => String(JSON.stringify(message)).includes("/comments")).length,
    0,
  );
  await gateway.closeAll();
});

Deno.test("agent mention: past the burst in a minute the rest are dropped", async () => {
  const { threads, posts } = runner();
  const { gateway, server } = await setUp({ threads });
  for (let at = 0; at < MENTION_BURST + 10; at++) server()?.send(mention({ message: `m${at}` }));
  await settleGateway();
  assertEquals(posts.length, MENTION_BURST);
  await gateway.closeAll();
});

Deno.test("agent mention: a refused thread post or no thread tools loses only that copy", async () => {
  const refusing = await setUp({ threads: runner(true).threads });
  refusing.server()?.send(mention());
  await settleGateway();
  assertEquals(
    refusing.sent.filter((message) => message["method"] === "notifications/resources/updated")
      .length,
    1,
  );
  await refusing.gateway.closeAll();
  const bare = await setUp();
  bare.server()?.send(mention());
  await settleGateway();
  assertEquals(
    bare.sent.filter((message) => message["method"] === "notifications/resources/updated").length,
    1,
  );
  await bare.gateway.closeAll();
});

Deno.test("agent mention: commenters named like inherited properties and markup are only text", async () => {
  const { threads, posts } = runner();
  const { gateway, server } = await setUp({ threads });
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      server()?.send(mention({ author: { kind: "agent", name: word }, text: `<b>${word}</b>` }));
    }
    await settleGateway();
  });
  assertEquals(posts.map((post) => post.author), [...PROTOTYPE_WORDS].slice(0, MENTION_BURST));
  assert(posts.every((post) => post.text.includes("<b>")), "markup is kept as written");
  await gateway.closeAll();
});

Deno.test("agent comments: a batch that changed a comment updates the comments resource, one that did not leaves it", async () => {
  const { gateway, sent, server } = await setUp();
  // A first batch with no comment change, then a second that has one.
  const commit = { session: "s9", id: 1, seq: 1, blocks: [], note: null };
  server()?.send({
    type: "changes",
    board: BOARD,
    seq: 1,
    update: new Uint8Array(),
    commits: [commit],
  });
  await settleGateway();
  const comments = () =>
    sent.filter((message) =>
      message["method"] === "notifications/resources/updated" &&
      JSON.stringify(message).includes("/comments")
    ).length;
  assertEquals(comments(), 0);
  server()?.send({
    type: "changes",
    board: BOARD,
    seq: 2,
    update: new Uint8Array(),
    commits: [{ ...commit, seq: 2, comments: true }],
  });
  await settleGateway();
  assertEquals(comments(), 1);
  await gateway.closeAll();
});
