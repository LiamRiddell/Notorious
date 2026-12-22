/**
 * The collaboration client's reply deadline (#269): a request the server never answers is
 * answered with a refusal once the deadline passes, and a late reply changes nothing. A
 * connection that ends answers every waiting request with why it ended (#1436): that the
 * board's end went, or the reason this end gave, never a bare "closed".
 */
import { assert, assertEquals } from "@std/assert";
import { MAX_REFUSAL_MESSAGE } from "@notorious/protocol";
import {
  CollaborationClient,
  CONNECTION_ENDED,
  inProcessPair,
  REPLY_DEADLINE_MS,
} from "../module.ts";

/**
 * A client on a server end that records each request and answers only when told to.
 */
function silentServer(deadlineMs?: number) {
  const [serverEnd, clientEnd] = inProcessPair();
  const received: unknown[] = [];
  serverEnd.onMessage((message) => received.push(message));
  const client = new CollaborationClient(clientEnd, deadlineMs);
  return { client, serverEnd, received };
}

Deno.test("client deadline: a request with no answer is refused once the deadline passes", async () => {
  const { client } = silentServer(30);
  const started = performance.now();
  const reply = await client.renew();
  assertEquals(reply.type, "refused");
  if (reply.type === "refused") {
    assertEquals(reply.code, "not_ready");
    assertEquals(reply.message, "the server did not answer in time");
  }
  assertEquals(performance.now() - started >= 25, true);
  client.close();
});

Deno.test("client deadline: an answer in time is the reply, and a late one changes nothing", async () => {
  const { client, serverEnd } = silentServer(30);
  const answered = client.renew();
  serverEnd.send({ type: "done", id: 1, seq: 0 });
  assertEquals((await answered).type, "done");
  // The second request times out; its answer arriving afterwards is dropped quietly.
  const late = await client.renew();
  assertEquals(late.type, "refused");
  serverEnd.send({ type: "done", id: 2, seq: 0 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  client.close();
});

/**
 * The code and message of a refusal, or the reply's type when it is no refusal.
 */
function refusalText(reply: Awaited<ReturnType<CollaborationClient["renew"]>>): string {
  return reply.type === "refused" ? `${reply.code}: ${reply.message}` : reply.type;
}

Deno.test("client deadline: a connection that closes answers every waiting request at once", async () => {
  const { client, serverEnd } = silentServer();
  const waiting = [client.renew(), client.renew()];
  serverEnd.close();
  for (const reply of await Promise.all(waiting)) {
    assertEquals(refusalText(reply), `not_ready: ${CONNECTION_ENDED}`);
  }
  assertEquals(refusalText(await client.renew()), `not_ready: ${CONNECTION_ENDED}`);
});

Deno.test("client deadline: a connection this end closes answers with the reason it gave", async () => {
  const { client } = silentServer();
  const waiting = [client.renew(), client.renew()];
  client.close("the board's worker started again");
  for (const reply of await Promise.all(waiting)) {
    assertEquals(refusalText(reply), "not_ready: the board's worker started again");
  }
  // A request made after is told the same, and a second close keeps the first reason.
  client.close("another reason");
  assertEquals(refusalText(await client.renew()), "not_ready: the board's worker started again");
});

Deno.test("client deadline: a close with no reason says the connection was closed", async () => {
  const { client } = silentServer();
  const waiting = client.renew();
  client.close();
  assertEquals(refusalText(await waiting), "not_ready: the connection was closed");
});

Deno.test("client deadline: hostile: a huge reason is cut to a refusal, never splitting a character", async () => {
  const { client } = silentServer();
  const waiting = client.renew();
  // An emoji straddles the limit: it is left out whole.
  client.close(`${"a".repeat(MAX_REFUSAL_MESSAGE - 1)}\u{1F600}${"b".repeat(10_000)}`);
  const reply = await waiting;
  assert(reply.type === "refused");
  assertEquals(reply.message, "a".repeat(MAX_REFUSAL_MESSAGE - 1));
});

Deno.test("client deadline: edge: a deadline that is no positive number keeps the default", async () => {
  for (const deadline of [0, -1, Number.NaN, Number.NEGATIVE_INFINITY]) {
    const { client, serverEnd } = silentServer(deadline);
    const waiting = client.renew();
    // Still waiting well inside the default deadline: the request is not refused at once.
    const first = await Promise.race([
      waiting.then(() => "answered"),
      new Promise((resolve) => setTimeout(() => resolve("waiting"), 20)),
    ]);
    assertEquals(first, "waiting", String(deadline));
    serverEnd.close();
    await waiting;
  }
  assertEquals(REPLY_DEADLINE_MS, 30_000);
});

Deno.test("client deadline: hostile: a huge deadline is held to what a timer can wait", async () => {
  const { client, serverEnd } = silentServer(Number.POSITIVE_INFINITY);
  const waiting = client.renew();
  serverEnd.close();
  assertEquals((await waiting).type, "refused");
});
